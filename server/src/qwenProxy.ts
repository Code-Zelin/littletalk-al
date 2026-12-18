import type { IncomingMessage, Server } from "node:http";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { WebSocketServer, WebSocket } from "ws";
import { config, SUPPORTED_VOICES, type TurnDetectionMode } from "./config.js";
import { LearningStore, type StoredTurn } from "./learningStore.js";
import { getLesson } from "./lessons.js";
import { buildGuidanceInstructions } from "./prompt.js";
import { buildQwenSession, buildUpstreamUrl, type SessionOverrides } from "./realtimeSession.js";

type ClientMeta = {
  sessionId: string;
  lessonId: string;
  overrides: SessionOverrides;
  resumeSummary?: string;
  minutesLeft?: number;
  isReconnect?: boolean;
};

function parseMeta(req: IncomingMessage): ClientMeta | { error: string; code: string } {
  const host = req.headers.host ?? "localhost";
  const url = new URL(req.url ?? "/", `http://${host}`);
  const lessonId = url.searchParams.get("lessonId") ?? "lesson-001";
  const lesson = getLesson(lessonId);
  if (!lesson) return { error: "Lesson not found.", code: "lesson_not_found" };

  const overrides: SessionOverrides = {};
  if (config.allowDebugOverrides) {
    const voice = url.searchParams.get("voice");
    if (voice && (SUPPORTED_VOICES as readonly string[]).includes(voice)) overrides.voice = voice;
    const turn = url.searchParams.get("turnDetection");
    if (turn === "smart_turn" || turn === "server_vad") overrides.turnDetection = turn as TurnDetectionMode;
  }

  return {
    sessionId: url.searchParams.get("sessionId")?.slice(0, 120) || randomUUID(),
    lessonId,
    overrides,
    resumeSummary: url.searchParams.get("resumeSummary") ?? undefined,
    minutesLeft: url.searchParams.get("minutesLeft")
      ? Number(url.searchParams.get("minutesLeft"))
      : undefined,
    isReconnect: url.searchParams.get("reconnect") === "1"
  };
}

function sendJson(socket: WebSocket, payload: unknown) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
}

function closeWithError(client: WebSocket, code: string, error: string, closeCode = 1011) {
  sendJson(client, { type: "error", error: { code, message: error } });
  client.close(closeCode, error.slice(0, 120));
}

/**
 * Browser <-> LittleTalk server <-> Token Plan realtime.
 * The long-lived API key never leaves the server.
 */
export function attachRealtimeProxy(
  server: Server,
  learningStore = new LearningStore(resolve(process.cwd(), config.knowledgeStorePath))
) {
  const wss = new WebSocketServer({ server, path: "/api/realtime/session" });
  const activeClients = new Map<string, WebSocket>();
  const disconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  wss.on("close", () => {
    for (const timer of disconnectTimers.values()) clearTimeout(timer);
    disconnectTimers.clear();
  });

  wss.on("connection", async (client, req) => {
    // Install listeners before reading disk: mic frames and page-close events
    // can arrive while the learning context is being loaded.
    const earlyMessages: string[] = [];
    let handleClientMessage: ((text: string) => void) | undefined;
    let clientClosed = false;
    client.on("message", raw => {
      const text = raw.toString();
      if (handleClientMessage) handleClientMessage(text);
      else if (earlyMessages.length < 200) earlyMessages.push(text);
    });
    client.on("close", () => { clientClosed = true; });
    client.on("error", () => { clientClosed = true; });
    if (!config.apiKey) {
      closeWithError(client, "server_config", "TOKEN_PLAN_API_KEY is not configured on the server.", 1011);
      return;
    }

    const meta = parseMeta(req);
    if ("error" in meta) {
      closeWithError(client, meta.code, meta.error, 1008);
      return;
    }

    const lesson = getLesson(meta.lessonId)!;
    const disconnectTimer = disconnectTimers.get(meta.sessionId);
    if (disconnectTimer) clearTimeout(disconnectTimer);
    disconnectTimers.delete(meta.sessionId);
    activeClients.set(meta.sessionId, client);
    let memoryContext = "";
    let currentTeachingPrompt = "";
    try {
      const memory = await learningStore.getContext(lesson);
      memoryContext = memory.prompt;
      const { session } = await learningStore.startSession({
        id: meta.sessionId,
        lesson,
        reconnect: meta.isReconnect ?? false,
        memoryContext,
        adaptivePlan: memory.context.adaptivePlan
      });
      if (meta.isReconnect && session.turns.length) {
        meta.resumeSummary = session.turns.filter(turn => turn.text.trim()).slice(-10)
          .map(turn => `${turn.speaker}: ${turn.text}`).join("\n");
      }
      const priorAdjustment = session.adjustments?.at(-1);
      if (priorAdjustment) {
        memoryContext += `\nThis lesson already tried ${priorAdjustment.to} after ${priorAdjustment.from}. Continue that small challenge with support; do not introduce another new target today.`;
      }
      currentTeachingPrompt = (await learningStore.getTeachingFocus(meta.sessionId, lesson)).prompt;
    } catch (error) {
      console.error("Could not load local learning memory:", error);
      if ((await learningStore.getSession(meta.sessionId).catch(() => undefined))?.report) {
        closeWithError(client, "session_ended", "This lesson has already ended. Start a new lesson.", 1008);
        return;
      }
      sendJson(client, { type: "littletalk.memory_unavailable" });
    }

    let upstream: WebSocket | null = null;
    let closed = false;
    let childSpeaking = false;
    let responseActive = false;
    let hintsSent = 0;
    let lastResponseFinishedAt: number | null = null;
    let lastFinishedResponseId: string | undefined;
    let adaptationChecking = false;
    let playbackIdle = false;
    let pendingAdjustment: string | undefined;
    let lastLearnerText = "";
    let lastTeacherText = "";
    let recallRevision = 0;
    let lastTeachingPrompt = currentTeachingPrompt;
    const sentMemoryQuotes = new Set<string>();

    const recallForNextTurn = (query: string, focusQuery = query) => {
      if (!query.trim()) return;
      const revision = ++recallRevision;
      void learningStore.getRecallPrompt(query, meta.sessionId, focusQuery).then(({ matches, prompt, discoveryPrompt, discoveryIds, teachingPrompt }) => {
        if (closed || finishing || revision !== recallRevision ||
          upstream?.readyState !== WebSocket.OPEN) return;
        const signature = `memory:${JSON.stringify(matches.map(match => ({
          id: match.id, quote: match.quote, state: match.currentTopics.map(topic => topic.state)
        })))}`;
        const knowledgeSignature = `discovery:${discoveryIds.join(",")}`;
        const pieces: string[] = [];
        if (prompt && !sentMemoryQuotes.has(signature)) {
          pieces.push(prompt);
          sentMemoryQuotes.add(signature);
        }
        if (discoveryPrompt && !sentMemoryQuotes.has(knowledgeSignature)) {
          pieces.push(discoveryPrompt);
          sentMemoryQuotes.add(knowledgeSignature);
        }
        if (teachingPrompt && teachingPrompt !== lastTeachingPrompt) {
          // Current lesson direction follows background so interests cannot
          // silently replace the persisted learning objective.
          pieces.push(teachingPrompt);
          lastTeachingPrompt = teachingPrompt;
          currentTeachingPrompt = teachingPrompt;
        }
        if (!pieces.length) return;
        // Add evidence for subsequent turns only. This never requests speech,
        // changes VAD, cancels a reply, or interrupts the child's thinking.
        sendJson(upstream, {
          type: "conversation.item.create",
          item: { type: "message", role: "system", content: [{ type: "input_text", text: pieces.join("\n\n") }] }
        });
      }).catch(error => console.error("Could not recall earlier conversation:", error));
    };
    const emmaTranscriptByResponse = new Map<string, StoredTurn>();
    const childStartedAt = new Map<string, string>();
    const pendingTranscripts = new Set<string>();
    const pendingFromClient: string[] = [];
    let activeResponseId: string | undefined;
    let finishing = false;
    let finishTimer: ReturnType<typeof setTimeout> | undefined;
    let configureFallback: ReturnType<typeof setTimeout> | undefined;
    let greetingFallback: ReturnType<typeof setTimeout> | undefined;

    const saveTurn = (turn: StoredTurn) => {
      void learningStore.recordTurn(meta.sessionId, { ...turn }, lesson).catch(error => {
        console.error("Could not save lesson turn:", error);
        sendJson(client, { type: "littletalk.save_failed" });
      });
    };

    const applyPendingAdjustment = () => {
      if (!pendingAdjustment || !playbackIdle || childSpeaking || responseActive || closed || finishing ||
        upstream?.readyState !== WebSocket.OPEN) return;
      memoryContext += pendingAdjustment;
      pendingAdjustment = undefined;
      sendJson(upstream, { type: "session.update", session: buildQwenSession(lesson, meta.overrides, `${memoryContext}\n${currentTeachingPrompt}`) });
    };

    const finish = async () => {
      if (finishTimer) clearTimeout(finishTimer);
      try {
        for (const turn of emmaTranscriptByResponse.values()) if (turn.text) saveTurn(turn);
        const saved = await learningStore.finishSession(meta.sessionId, lesson);
        if (!saved?.report) throw new Error("No lesson report was saved.");
        sendJson(client, { type: "littletalk.saved", sessionId: meta.sessionId, report: saved.report });
      } catch (error) {
        console.error("Could not finish learning session:", error);
        sendJson(client, { type: "littletalk.save_failed" });
      }
    };

    const shutdown = () => {
      if (closed) return;
      closed = true;
      clearTimeout(configureFallback);
      clearTimeout(greetingFallback);
      clearTimeout(finishTimer);
      for (const turn of emmaTranscriptByResponse.values()) {
        if (turn.text) saveTurn({ ...turn, interrupted: true });
      }
      try { upstream?.close(); } catch { /* ignore */ }
      try { client.close(); } catch { /* ignore */ }
    };

    client.on("close", () => {
      shutdown();
      if (activeClients.get(meta.sessionId) !== client) return;
      activeClients.delete(meta.sessionId);
      if (finishing) return;
      void learningStore.disconnectSession(meta.sessionId).catch(console.error);
      // Let the browser's reconnect attempts reuse the logical lesson first.
      const timer = setTimeout(() => {
        disconnectTimers.delete(meta.sessionId);
        if (!activeClients.has(meta.sessionId)) {
          void learningStore.finishSession(meta.sessionId, lesson, true).catch(console.error);
        }
      }, 30_000);
      timer.unref();
      disconnectTimers.set(meta.sessionId, timer);
    });
    client.on("error", shutdown);
    if (clientClosed) {
      shutdown();
      if (activeClients.get(meta.sessionId) === client) activeClients.delete(meta.sessionId);
      void learningStore.finishSession(meta.sessionId, lesson, true).catch(console.error);
      return;
    }

    try {
      upstream = new WebSocket(buildUpstreamUrl(), {
        headers: { Authorization: `Bearer ${config.apiKey}` },
        handshakeTimeout: config.upstreamTimeoutMs
      });
    } catch (error) {
      console.error("Failed to open Token Plan socket:", error);
      closeWithError(client, "upstream_unreachable", "Could not reach the voice service.");
      return;
    }

    upstream.on("unexpected-response", (_req, res) => {
      const status = res.statusCode ?? 0;
      console.error(`Token Plan handshake failed: HTTP ${status} (${buildUpstreamUrl()})`);
      if (status === 401 || status === 403) {
        closeWithError(
          client,
          "server_config",
          "Voice login failed. Check TOKEN_PLAN_API_KEY and REALTIME_WS_URL region (Beijing vs Singapore).",
          1008
        );
      } else {
        closeWithError(client, "upstream_unreachable", `Voice service rejected the connection (${status}).`);
      }
    });

    let sessionUpdateSent = false;
    let greetingSent = false;

    const flushPending = () => {
      if (!upstream || upstream.readyState !== WebSocket.OPEN) return;
      for (const message of pendingFromClient.splice(0)) upstream.send(message);
    };

    const sendGreeting = () => {
      if (closed || finishing || greetingSent || !upstream || upstream.readyState !== WebSocket.OPEN) return;
      greetingSent = true;
      responseActive = true;

      // Token Plan rejects response.create until there is at least one user message.
      if (meta.isReconnect && meta.resumeSummary) {
        sendJson(upstream, {
          type: "conversation.item.create",
          item: {
            type: "message",
            role: "system",
            content: [{
              type: "input_text",
              text: `About ${meta.minutesLeft ?? "?"} minutes remain. Recent conversation:\n${meta.resumeSummary}`
            }]
          }
        });
        sendJson(upstream, {
          type: "conversation.item.create",
          item: {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text: "(The child is back after a short disconnect and is waiting for you.)" }]
          }
        });
        sendJson(upstream, {
          type: "response.create",
          response: {
            instructions: "You are back after a short disconnect. Briefly say you're back, then pick up the shared story or activity with a tiny example. Offer a playful way to join in; a question is optional. Do not ask the child to choose what to do next. Do not mention this system note."
          }
        });
      } else {
        sendJson(upstream, {
          type: "conversation.item.create",
          item: {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text: "(The child just joined and is waiting for your greeting. Do not read this note aloud.)" }]
          }
        });
        sendJson(upstream, {
          type: "response.create",
          response: {
            instructions: `Greet the child warmly as Emma. Follow today's adaptive main focus from your session instructions. If recorded history is available, naturally reconnect with one recorded interest or recent topic; otherwise start about ${lesson.theme}. Set a tiny playful scene or discovery and offer a sound, role or little phrase to join in. A question is optional. Use at most three short sentences. Do not ask the child to invent a topic or mention any system note.`
          }
        });
      }
      flushPending();
      sendJson(client, { type: "littletalk.ready", lessonId: lesson.id, model: config.realtimeModel });
    };

    const sendSessionUpdate = () => {
      if (sessionUpdateSent || !upstream || upstream.readyState !== WebSocket.OPEN) return;
      sessionUpdateSent = true;
      sendJson(upstream, {
        type: "session.update",
        session: buildQwenSession(lesson, meta.overrides, `${memoryContext}\n${currentTeachingPrompt}`)
      });
    };

    upstream.on("message", raw => {
      const text = typeof raw === "string" ? raw : raw.toString("utf8");
      if (client.readyState === WebSocket.OPEN) client.send(text);

      try {
        const event = JSON.parse(text);
        if (event.type === "input_audio_buffer.speech_started") {
          childSpeaking = true;
          playbackIdle = false;
          hintsSent = 0;
          if (activeResponseId) {
            const turn = emmaTranscriptByResponse.get(activeResponseId);
            if (turn) { turn.interrupted = true; saveTurn(turn); }
          }
          if (event.item_id) {
            const at = new Date().toISOString();
            childStartedAt.set(event.item_id, at);
            pendingTranscripts.add(event.item_id);
            saveTurn({ id: `child:${event.item_id}`, speaker: "You", text: "", at });
          }
        }
        if (event.type === "input_audio_buffer.speech_stopped") childSpeaking = false;
        if (event.type === "response.created") {
          responseActive = true;
          playbackIdle = false;
          activeResponseId = event.response?.id;
          if (activeResponseId) {
            const turn: StoredTurn = {
              id: `emma:${activeResponseId}`, speaker: "Emma", text: "",
              at: new Date().toISOString(), interrupted: childSpeaking
            };
            emmaTranscriptByResponse.set(activeResponseId, turn);
            saveTurn(turn);
          }
        }
        if (event.type === "response.audio_transcript.delta" && event.delta) {
          const responseId = event.response_id ?? event.item_id ?? "current";
          const turn = emmaTranscriptByResponse.get(responseId) ?? {
            id: `emma:${responseId}`, speaker: "Emma" as const, text: "", at: new Date().toISOString()
          };
          turn.text += event.delta;
          emmaTranscriptByResponse.set(responseId, turn);
        }
        if (event.type === "response.audio_transcript.done") {
          const responseId = event.response_id ?? event.item_id ?? "current";
          const prior = emmaTranscriptByResponse.get(responseId);
          const transcript = String(event.transcript ?? prior?.text ?? "").trim();
          if (transcript) {
            saveTurn({
              id: `emma:${responseId}`,
              speaker: "Emma",
              text: transcript,
              at: prior?.at ?? new Date().toISOString(),
              interrupted: prior?.interrupted
            });
          }
          if (prior) prior.text = transcript;
          if (transcript) {
            lastTeacherText = transcript;
            recallForNextTurn(`${lastLearnerText}\n${transcript}`, transcript);
          }
        }
        if (event.type === "conversation.item.input_audio_transcription.completed") {
          const transcript = String(event.transcript ?? "").trim();
          if (transcript) {
            lastLearnerText = transcript;
            const turn: StoredTurn = {
              id: `child:${event.item_id ?? randomUUID()}`,
              speaker: "You",
              text: transcript,
              at: childStartedAt.get(event.item_id) ?? new Date().toISOString()
            };
            void learningStore.recordTurn(meta.sessionId, turn, lesson).then(() => {
              recallForNextTurn(`${lastTeacherText}\n${transcript}`, transcript);
            }).catch(error => {
              console.error("Could not save child turn:", error);
              sendJson(client, { type: "littletalk.save_failed" });
            });
          } else {
            void learningStore.recordTranscriptionFailure(meta.sessionId).catch(error => {
              console.error("Could not save transcription failure:", error);
            });
          }
          pendingTranscripts.delete(event.item_id);
          if (finishing && pendingTranscripts.size === 0) void finish();
        }
        if (event.type === "conversation.item.input_audio_transcription.failed") {
          pendingTranscripts.delete(event.item_id);
          void learningStore.recordTranscriptionFailure(meta.sessionId).catch(console.error);
          if (finishing && pendingTranscripts.size === 0) void finish();
        }
        if (event.type === "response.done") {
          const responseId = event.response?.id ?? activeResponseId;
          const turn = responseId && emmaTranscriptByResponse.get(responseId);
          if (turn?.text) saveTurn({ ...turn, interrupted: turn.interrupted || event.response?.status === "cancelled" });
          if (!responseId || responseId === activeResponseId) {
            responseActive = false;
            lastResponseFinishedAt = Date.now();
            lastFinishedResponseId = responseId;
          }
          if (responseId) emmaTranscriptByResponse.delete(responseId);
        }
        if (event.type === "session.created") sendSessionUpdate();
        if (event.type === "session.updated") sendGreeting();
        if (event.type === "error") console.error("Token Plan error:", event);
      } catch {
        /* non-JSON binary shouldn't happen on this protocol */
      }
    });

    // Fallback if the gateway is slow or omits session.created.
    configureFallback = setTimeout(() => {
      sendSessionUpdate();
      greetingFallback = setTimeout(sendGreeting, 400);
    }, 1200);

    upstream.on("close", (code, reason) => {
      clearTimeout(configureFallback);
      if (closed) return;
      sendJson(client, {
        type: "error",
        error: {
          code: "connection_lost",
          message: `Voice service closed (${code}${reason?.length ? `: ${reason.toString()}` : ""}).`
        }
      });
      client.close(1011, "upstream closed");
    });

    upstream.on("error", error => {
      clearTimeout(configureFallback);
      console.error("Token Plan socket error:", error);
      if (!closed) closeWithError(client, "upstream_unreachable", "Could not reach the voice service.");
    });

    handleClientMessage = text => {
      try {
        const event = JSON.parse(text);
        if (event.type === "littletalk.finish") {
          if (finishing) return;
          finishing = true;
          if (pendingTranscripts.size) finishTimer = setTimeout(() => void finish(), 1500);
          else void finish();
          return;
        }
        if (event.type === "littletalk.playback_idle") {
          if (adaptationChecking || finishing || childSpeaking || responseActive ||
            !lastFinishedResponseId || event.responseId !== lastFinishedResponseId) return;
          playbackIdle = true;
          applyPendingAdjustment();
          adaptationChecking = true;
          void learningStore.advanceWithinSession(meta.sessionId).then(async adjustment => {
            if (!adjustment) return;
            recallRevision += 1; // Discard background read under the earlier goal.
            currentTeachingPrompt = (await learningStore.getTeachingFocus(meta.sessionId, lesson)).prompt;
            pendingAdjustment = `\nLIVE TEACHING ADJUSTMENT: The child used ${adjustment.from} in two different contexts without a nearby model. At the next natural opportunity, try ${adjustment.to} with a tiny example. This is the only new challenge for this lesson. If difficult, return to ${adjustment.from} with support. Do not speak because of this update; wait for the next conversation turn.`;
            applyPendingAdjustment();
          }).catch(console.error).finally(() => { adaptationChecking = false; });
          return;
        }
        if (event.type === "littletalk.guide") {
          const step = event.step;
          const minimumQuietMs = hintsSent === 0 ? 12_000 : 20_000;
          if (
            !greetingSent || finishing || closed || !upstream || upstream.readyState !== WebSocket.OPEN ||
            childSpeaking || responseActive || (step !== 1 && step !== 2) ||
            step !== hintsSent + 1 || lastResponseFinishedAt === null ||
            Date.now() - lastResponseFinishedAt < minimumQuietMs
          ) return;

          hintsSent = step;
          responseActive = true;
          // The gateway needs a user item before each explicitly requested turn.
          // Keep this application cue out of the child's visible transcript.
          sendJson(upstream, {
            type: "conversation.item.create",
            item: {
              type: "message",
              role: "user",
              content: [{
                type: "input_text",
                text: "(Teacher cue: offer a little help with the current activity. Do not read this cue aloud.)"
              }]
            }
          });
          sendJson(upstream, {
            type: "response.create",
            response: { instructions: `${buildGuidanceInstructions(step)}\n${currentTeachingPrompt}` }
          });
          return;
        }
        // Application controls are never part of the model's protocol.
        if (typeof event.type === "string" && event.type.startsWith("littletalk.")) return;
      } catch {
        return;
      }
      if (!greetingSent || !upstream || upstream.readyState !== WebSocket.OPEN) {
        // Buffer early mic chunks until the session is ready.
        if (pendingFromClient.length < 200) pendingFromClient.push(text);
        return;
      }
      upstream.send(text);
    };
    for (const text of earlyMessages) handleClientMessage(text);
  });

  return wss;
}
