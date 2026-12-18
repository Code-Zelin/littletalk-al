import { useCallback, useEffect, useRef, useState } from "react";
import { base64ToInt16, PcmPlayer, startMicCapture } from "./pcm";
import { ConversationPacer } from "./conversationPacer";
import { saveLesson } from "./lessonPersistence";
import type {
  AvatarState,
  DebugOverrides,
  ErrorKind,
  Line,
  SessionMetrics,
  SessionStatus,
  TutorError,
  Usage
} from "./types";

const LESSON_SECONDS = 30 * 60;
const MAX_RECONNECTS = 3;
const RECONNECT_BASE_DELAY_MS = 1_500;
const MAX_LINES = 40;
const IDLE_TIMEOUT_MS = 15 * 60_000;

type Options = {
  lessonId: string;
  debugOverrides?: DebugOverrides;
  onMetrics?: (metrics: SessionMetrics) => void;
};

function classifyError(code: string | undefined, message: string, fallback: ErrorKind = "unknown"): TutorError {
  const kind: ErrorKind =
    code === "mic_denied" || code === "mic_missing" || code === "mic_busy" ||
    code === "quota_exceeded" || code === "rate_limited" || code === "server_config" ||
    code === "network" || code === "connection_lost"
      ? code
      : fallback;
  return { kind, message };
}

function micError(err: unknown): TutorError {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return { kind: "mic_denied", message: "Please allow the microphone, then try again." };
  }
  if (name === "NotFoundError") {
    return { kind: "mic_missing", message: "No microphone was found. Ask a grown-up to check." };
  }
  if (name === "NotReadableError") {
    return { kind: "mic_busy", message: "The microphone is busy. Close other apps and try again." };
  }
  return { kind: "unknown", message: err instanceof Error ? err.message : "Could not open the microphone." };
}

function emptyUsage(): Usage {
  return { inputAudioTokens: 0, inputTextTokens: 0, cachedTokens: 0, outputAudioTokens: 0, outputTextTokens: 0 };
}

function emptyMetrics(): SessionMetrics {
  return { connectMs: null, firstAudioMs: null, latenciesMs: [], reconnects: 0, usage: emptyUsage() };
}

function summarizeRecent(lines: Line[], max = 8): string {
  return lines
    .filter(line => line.text.trim())
    .slice(-max)
    .map(line => `${line.speaker}: ${line.text}`)
    .join("\n");
}

function sessionUrl(sessionId: string, lessonId: string, debugOverrides: DebugOverrides | undefined, reconnect: boolean, lines: Line[], secondsLeft: number) {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const url = new URL(`${protocol}//${window.location.host}/api/realtime/session`);
  url.searchParams.set("sessionId", sessionId);
  url.searchParams.set("lessonId", lessonId);
  if (debugOverrides?.voice) url.searchParams.set("voice", debugOverrides.voice);
  if (debugOverrides?.turnDetection) url.searchParams.set("turnDetection", debugOverrides.turnDetection);
  if (reconnect) {
    url.searchParams.set("reconnect", "1");
    url.searchParams.set("minutesLeft", String(Math.max(1, Math.ceil(secondsLeft / 60))));
    url.searchParams.set("resumeSummary", summarizeRecent(lines));
  }
  return url.toString();
}

export function useRealtimeTutor({ lessonId, debugOverrides, onMetrics }: Options) {
  const [status, setStatus] = useState<SessionStatus>("idle");
  const [avatarState, setAvatarState] = useState<AvatarState>("idle");
  const [muted, setMuted] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(LESSON_SECONDS);
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<TutorError | null>(null);
  const [needsTapToHear, setNeedsTapToHear] = useState(false);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [audioContext, setAudioContext] = useState<AudioContext | null>(null);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [savedVersion, setSavedVersion] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const stopCaptureRef = useRef<(() => void) | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const playerRef = useRef<PcmPlayer | null>(null);
  const mutedRef = useRef(false);
  const statusRef = useRef<SessionStatus>("idle");
  const linesRef = useRef<Line[]>([]);
  const secondsRef = useRef(LESSON_SECONDS);
  const reconnectAttemptRef = useRef(0);
  const intentionalCloseRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const timerPausedRef = useRef(true);
  const metricsRef = useRef<SessionMetrics>(emptyMetrics());
  const startClickedAtRef = useRef(0);
  const speechStoppedAtRef = useRef<number | null>(null);
  const currentEmmaIdRef = useRef<string | null>(null);
  const pendingYouIdRef = useRef<string | null>(null);
  const endingRef = useRef(false);
  const speakingWatchRef = useRef<number | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const savingRef = useRef(false);
  const pacerRef = useRef(new ConversationPacer());
  const childSpeakingRef = useRef(false);
  const responseActiveRef = useRef(false);
  const activeResponseIdRef = useRef<string | null>(null);
  const ignoredResponsesRef = useRef(new Set<string>());
  const endTimerRef = useRef<number | null>(null);
  const goodbyeResponseRef = useRef<string | null>(null);
  const awaitingGoodbyeRef = useRef(false);
  const playbackNotifiedRef = useRef<string | null>(null);

  const setStatusSafe = useCallback((next: SessionStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const patchLine = useCallback((id: string, patch: Partial<Line>) => {
    setLines(prev => {
      const next = prev.map(line => (line.id === id ? { ...line, ...patch } : line));
      linesRef.current = next;
      return next;
    });
  }, []);

  /** Reserve a You bubble as soon as the child starts talking, so late ASR cannot land after Emma's reply. */
  const ensureYouPlaceholder = useCallback((itemId?: string) => {
    const id = itemId ? `you-${itemId}` : pendingYouIdRef.current ?? `you-pending-${Date.now()}`;
    pendingYouIdRef.current = id;
    setLines(prev => {
      if (prev.some(line => line.id === id)) {
        linesRef.current = prev;
        return prev;
      }
      const next = [...prev, { id, speaker: "You" as const, text: "", pending: true }].slice(-MAX_LINES);
      linesRef.current = next;
      return next;
    });
    return id;
  }, []);

  const finalizeYouTranscript = useCallback((transcript: string, itemId?: string) => {
    const text = transcript.trim();
    if (!text) return;
    const preferredId = itemId ? `you-${itemId}` : pendingYouIdRef.current;
    setLines(prev => {
      let next: Line[];
      if (preferredId && prev.some(line => line.id === preferredId)) {
        next = prev.map(line =>
          line.id === preferredId ? { ...line, text, pending: false } : line
        );
      } else {
        const youLine: Line = {
          id: preferredId ?? `you-${Date.now()}`,
          speaker: "You",
          text,
          pending: false
        };
        // If Emma already started answering this turn, slip the user line in just before her.
        const emmaIdx = currentEmmaIdRef.current
          ? prev.findIndex(line => line.id === currentEmmaIdRef.current)
          : -1;
        next = emmaIdx >= 0
          ? [...prev.slice(0, emmaIdx), youLine, ...prev.slice(emmaIdx)]
          : [...prev, youLine];
        next = next.slice(-MAX_LINES);
      }
      linesRef.current = next;
      return next;
    });
    pendingYouIdRef.current = null;
  }, []);

  const appendEmmaDelta = useCallback((responseId: string, delta: string) => {
    const key = `emma-${responseId}`;
    currentEmmaIdRef.current = key;
    setLines(prev => {
      const existing = prev.find(line => line.id === key);
      if (existing) {
        const next = prev.map(line => (line.id === key ? { ...line, text: line.text + delta, pending: true } : line));
        linesRef.current = next;
        return next;
      }
      // Keep any empty You placeholder above Emma's new reply.
      const next = [...prev, { id: key, speaker: "Emma" as const, text: delta, pending: true }].slice(-MAX_LINES);
      linesRef.current = next;
      return next;
    });
  }, []);

  const clearTimers = () => {
    if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
    if (speakingWatchRef.current) window.clearInterval(speakingWatchRef.current);
    if (endTimerRef.current) window.clearTimeout(endTimerRef.current);
    reconnectTimerRef.current = null;
    speakingWatchRef.current = null;
    endTimerRef.current = null;
  };

  const releaseMic = useCallback(() => {
    stopCaptureRef.current?.();
    stopCaptureRef.current = null;
    micStreamRef.current?.getTracks().forEach(track => track.stop());
    micStreamRef.current = null;
  }, []);

  const releaseAudio = useCallback(() => {
    playerRef.current = null;
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
      setAudioContext(null);
    }
    setRemoteStream(null);
  }, []);

  const reportMetrics = useCallback(() => {
    onMetrics?.(metricsRef.current);
    void fetch("/api/metrics", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lessonId, provider: "token-plan", ...metricsRef.current, at: Date.now() })
    }).catch(() => undefined);
  }, [lessonId, onMetrics]);

  const persistLesson = useCallback(async (socket: WebSocket | null = null) => {
    const id = sessionIdRef.current;
    if (!id || savingRef.current) return;
    savingRef.current = true;
    setSaveStatus("saving");
    try {
      await saveLesson(id, socket);
      if (sessionIdRef.current === id) {
        setSaveStatus("saved");
        setSavedVersion(value => value + 1);
      }
    } catch {
      if (sessionIdRef.current === id) setSaveStatus("error");
    } finally {
      savingRef.current = false;
      try { socket?.close(); } catch { /* ignore */ }
    }
  }, []);

  const hardStop = useCallback((next: SessionStatus = "ended") => {
    const socket = wsRef.current;
    wsRef.current = null;
    if ((next === "ended" || next === "error") && sessionIdRef.current) {
      void persistLesson(socket);
    } else {
      try { socket?.close(); } catch { /* ignore */ }
    }
    intentionalCloseRef.current = true;
    clearTimers();
    timerPausedRef.current = true;
    endingRef.current = false;
    pacerRef.current.reset();
    childSpeakingRef.current = false;
    responseActiveRef.current = false;
    activeResponseIdRef.current = null;
    ignoredResponsesRef.current.clear();
    releaseMic();
    releaseAudio();
    setAvatarState("idle");
    setMuted(false);
    mutedRef.current = false;
    setNeedsTapToHear(false);
    setStatusSafe(next);
    if (next === "ended" || next === "error") reportMetrics();
  }, [persistLesson, releaseAudio, releaseMic, reportMetrics, setStatusSafe]);

  const ensureAudioContext = useCallback(async () => {
    if (audioCtxRef.current) {
      if (audioCtxRef.current.state === "suspended") {
        try { await audioCtxRef.current.resume(); }
        catch { setNeedsTapToHear(true); }
      }
      return audioCtxRef.current;
    }
    const Ctx = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) throw new Error("This browser cannot play lesson audio.");
    const ctx = new Ctx();
    audioCtxRef.current = ctx;
    setAudioContext(ctx);
    try { await ctx.resume(); }
    catch { setNeedsTapToHear(true); }
    return ctx;
  }, []);

  const watchPlayback = useCallback(() => {
    if (speakingWatchRef.current) return;
    speakingWatchRef.current = window.setInterval(() => {
      const playing = playerRef.current?.playing;
      if (playing) {
        setAvatarState(prev => (prev === "listening" ? prev : "speaking"));
      } else if (endingRef.current && goodbyeResponseRef.current && !responseActiveRef.current) {
        hardStop("ended");
      } else {
        if (statusRef.current === "live" && !childSpeakingRef.current && !responseActiveRef.current &&
          activeResponseIdRef.current && playbackNotifiedRef.current !== activeResponseIdRef.current &&
          wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: "littletalk.playback_idle", responseId: activeResponseIdRef.current }));
          playbackNotifiedRef.current = activeResponseIdRef.current;
        }
        setAvatarState(prev => (prev === "listening" || prev === "thinking" ? prev : "idle"));
        if (currentEmmaIdRef.current && !responseActiveRef.current) {
          patchLine(currentEmmaIdRef.current, { pending: false });
          currentEmmaIdRef.current = null;
        }
      }
    }, 120);
  }, [hardStop, patchLine]);

  const handleServerEvent = useCallback((data: any) => {
    const responseId = data.response_id ?? data.response?.id;
    const ignored = responseId
      ? ignoredResponsesRef.current.has(responseId)
      : activeResponseIdRef.current !== null && ignoredResponsesRef.current.has(activeResponseIdRef.current);
    switch (data.type) {
      case "littletalk.ready":
        if (metricsRef.current.connectMs === null && startClickedAtRef.current) {
          metricsRef.current.connectMs = Math.round(performance.now() - startClickedAtRef.current);
        }
        setError(null);
        timerPausedRef.current = false;
        setStatusSafe("live");
        reconnectAttemptRef.current = 0;
        break;
      case "littletalk.memory_unavailable":
      case "littletalk.save_failed":
        setSaveStatus("error");
        break;
      case "input_audio_buffer.speech_started": {
        childSpeakingRef.current = true;
        pacerRef.current.childStarted();
        if (activeResponseIdRef.current && responseActiveRef.current) {
          ignoredResponsesRef.current.add(activeResponseIdRef.current);
          if (ignoredResponsesRef.current.size > 50) {
            ignoredResponsesRef.current.delete(ignoredResponsesRef.current.values().next().value!);
          }
        }
        const emmaId = currentEmmaIdRef.current;
        if (emmaId) patchLine(emmaId, { interrupted: true, pending: false });
        currentEmmaIdRef.current = null;
        playerRef.current?.flush();
        ensureYouPlaceholder(typeof data.item_id === "string" ? data.item_id : undefined);
        setAvatarState("listening");
        break;
      }
      case "input_audio_buffer.speech_stopped":
        childSpeakingRef.current = false;
        pacerRef.current.childStopped();
        speechStoppedAtRef.current = performance.now();
        ensureYouPlaceholder(typeof data.item_id === "string" ? data.item_id : undefined);
        setAvatarState(prev => (prev === "speaking" ? prev : "thinking"));
        break;
      case "response.created": {
        responseActiveRef.current = true;
        activeResponseIdRef.current = data.response?.id ?? null;
        watchPlayback();
        if (endingRef.current && awaitingGoodbyeRef.current) {
          goodbyeResponseRef.current = activeResponseIdRef.current;
          awaitingGoodbyeRef.current = false;
        }
        pacerRef.current.responseStarted();
        // A reply already requested during a race must yield to the child's voice.
        if (childSpeakingRef.current) {
          if (activeResponseIdRef.current) ignoredResponsesRef.current.add(activeResponseIdRef.current);
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({ type: "response.cancel" }));
          }
        }
        break;
      }
      case "conversation.item.input_audio_transcription.delta": {
        const id = ensureYouPlaceholder(typeof data.item_id === "string" ? data.item_id : undefined);
        const partial = (data.text || data.delta || data.stash || "").trim();
        if (partial) patchLine(id, { text: partial, pending: true });
        break;
      }
      case "response.audio.delta": {
        if (ignored || childSpeakingRef.current) break;
        if (data.delta && playerRef.current) {
          playerRef.current.enqueue(base64ToInt16(data.delta));
          watchPlayback();
          const now = performance.now();
          if (metricsRef.current.firstAudioMs === null && startClickedAtRef.current) {
            metricsRef.current.firstAudioMs = Math.round(now - startClickedAtRef.current);
          }
          if (speechStoppedAtRef.current !== null) {
            metricsRef.current.latenciesMs = [
              ...metricsRef.current.latenciesMs.slice(-49),
              Math.round(now - speechStoppedAtRef.current)
            ];
            speechStoppedAtRef.current = null;
          }
          setAvatarState(prev => (prev === "listening" ? prev : "speaking"));
        }
        break;
      }
      case "response.audio.done":
        // Playback may still be draining from the queue; watchPlayback clears speaking.
        break;
      case "response.audio_transcript.delta":
        if (ignored || childSpeakingRef.current) break;
        if (data.delta) appendEmmaDelta(data.response_id ?? data.item_id ?? "current", data.delta);
        break;
      case "response.audio_transcript.done":
        if (ignored) break;
        if (currentEmmaIdRef.current) patchLine(currentEmmaIdRef.current, { pending: false });
        break;
      case "conversation.item.input_audio_transcription.completed":
        if (data.transcript) {
          finalizeYouTranscript(data.transcript, typeof data.item_id === "string" ? data.item_id : undefined);
        }
        break;
      case "response.done": {
        if (!responseId || responseId === activeResponseIdRef.current) {
          responseActiveRef.current = false;
          pacerRef.current.responseFinished(
            !ignored && data.response?.status !== "cancelled" && data.response?.status !== "failed"
          );
        }
        if (endingRef.current && responseId === goodbyeResponseRef.current) watchPlayback();
        const usage = data.response?.usage;
        if (usage) {
          const u = metricsRef.current.usage;
          u.inputAudioTokens += usage.input_details?.audio_tokens ?? usage.input_token_details?.audio_tokens ?? 0;
          u.inputTextTokens += usage.input_details?.text_tokens ?? usage.input_token_details?.text_tokens ?? 0;
          u.outputAudioTokens += usage.output_details?.audio_tokens ?? usage.output_token_details?.audio_tokens ?? 0;
          u.outputTextTokens += usage.output_details?.text_tokens ?? usage.output_token_details?.text_tokens ?? 0;
        }
        break;
      }
      case "error": {
        console.error("Realtime error event:", data);
        const code = data.error?.code as string | undefined;
        const message = data.error?.message ?? "Emma hit a snag. Please try again.";
        // Auth / config errors must not enter the reconnect loop.
        if (code === "server_config" || code === "quota_exceeded" || code === "rate_limited" || code === "session_ended") {
          intentionalCloseRef.current = true;
          setError(classifyError(code, message));
          hardStop("error");
        } else if (code === "connection_lost") {
          setError(classifyError(code, message, "connection_lost"));
        } else {
          // Non-fatal upstream validation errors (e.g. stale response.create) — log only.
          console.warn("Ignored non-fatal realtime error:", code, message);
        }
        break;
      }
      default:
        break;
    }
  }, [appendEmmaDelta, ensureYouPlaceholder, finalizeYouTranscript, hardStop, patchLine, setStatusSafe, watchPlayback]);

  const scheduleReconnect = useCallback((connectFn: (isReconnect: boolean) => Promise<void>) => {
    if (intentionalCloseRef.current) return;
    if (reconnectAttemptRef.current >= MAX_RECONNECTS) {
      setError({ kind: "connection_lost", message: "We lost Emma. Please start the lesson again." });
      hardStop("error");
      return;
    }

    const attempt = reconnectAttemptRef.current;
    const delay = RECONNECT_BASE_DELAY_MS * Math.pow(2, attempt);
    reconnectAttemptRef.current = attempt + 1;
    metricsRef.current.reconnects += 1;
    timerPausedRef.current = true;
    pacerRef.current.reset();
    setStatusSafe("reconnecting");
    setAvatarState("idle");

    reconnectTimerRef.current = window.setTimeout(() => {
      void connectFn(true).catch(err => {
        console.error("Reconnect failed:", err);
        scheduleReconnect(connectFn);
      });
    }, delay);
  }, [hardStop, setStatusSafe]);

  const connectPeer = useCallback(async (isReconnect: boolean) => {
    intentionalCloseRef.current = false;
    setError(null);
    setStatusSafe(isReconnect ? "reconnecting" : "connecting");
    pacerRef.current.reset();
    childSpeakingRef.current = false;
    responseActiveRef.current = false;
    activeResponseIdRef.current = null;
    playbackNotifiedRef.current = null;
    ignoredResponsesRef.current.clear();
    playerRef.current?.flush();

    if (!isReconnect) {
      startClickedAtRef.current = performance.now();
      sessionIdRef.current = crypto.randomUUID();
      setSaveStatus("idle");
      metricsRef.current = emptyMetrics();
      setLines([]);
      linesRef.current = [];
      setSecondsLeft(LESSON_SECONDS);
      secondsRef.current = LESSON_SECONDS;
      reconnectAttemptRef.current = 0;
      endingRef.current = false;
      goodbyeResponseRef.current = null;
      awaitingGoodbyeRef.current = false;
    }

    const previousSocket = wsRef.current;
    wsRef.current = null;
    try { previousSocket?.close(); } catch { /* ignore */ }
    stopCaptureRef.current?.();
    stopCaptureRef.current = null;

    const ctx = await ensureAudioContext();
    const player = playerRef.current ?? new PcmPlayer(ctx);
    playerRef.current = player;
    setRemoteStream(player.stream);

    let mic = micStreamRef.current;
    if (!mic || mic.getAudioTracks().every(track => track.readyState !== "live")) {
      try {
        mic = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        });
        micStreamRef.current = mic;
      } catch (err) {
        setError(micError(err));
        hardStop("error");
        throw err;
      }
    }

    const url = sessionUrl(
      sessionIdRef.current ?? (sessionIdRef.current = crypto.randomUUID()),
      lessonId,
      debugOverrides,
      isReconnect,
      linesRef.current,
      secondsRef.current
    );

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url);
      wsRef.current = ws;
      let opened = false;

      const fail = (err: Error) => {
        reject(err);
      };

      ws.onopen = () => {
        if (wsRef.current !== ws) { ws.close(); resolve(); return; }
        opened = true;
        stopCaptureRef.current = startMicCapture(ctx, mic!, base64 => {
          if (mutedRef.current) return;
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "input_audio_buffer.append", audio: base64 }));
          }
        });
        resolve();
      };

      ws.onmessage = event => {
        if (wsRef.current !== ws) return;
        try {
          handleServerEvent(JSON.parse(typeof event.data === "string" ? event.data : String(event.data)));
        } catch (err) {
          console.warn("Bad realtime event", err);
        }
      };

      ws.onerror = () => fail(new Error("Could not connect to Emma."));

      ws.onclose = () => {
        if (wsRef.current !== ws) return;
        if (!opened) { reject(new Error("Voice connection closed.")); return; }
        if (intentionalCloseRef.current || endingRef.current) return;
        if (statusRef.current === "live" || statusRef.current === "reconnecting" || statusRef.current === "connecting") {
          scheduleReconnect(connectPeer);
        }
      };
    });
  }, [debugOverrides, ensureAudioContext, handleServerEvent, hardStop, lessonId, scheduleReconnect, setStatusSafe]);

  const start = useCallback(async () => {
    try {
      await connectPeer(false);
    } catch (err) {
      console.error(err);
      if (statusRef.current !== "error") {
        setError({ kind: "network", message: err instanceof Error ? err.message : "Something went wrong." });
        hardStop("error");
      }
    }
  }, [connectPeer, hardStop]);

  const requestEnd = useCallback(() => {
    if (statusRef.current !== "live" && statusRef.current !== "reconnecting") {
      hardStop("ended");
      return;
    }
    intentionalCloseRef.current = true;
    clearTimers();
    timerPausedRef.current = true;
    pacerRef.current.pause();
    endingRef.current = true;
    goodbyeResponseRef.current = null;
    awaitingGoodbyeRef.current = true;
    setStatusSafe("ending");
    setAvatarState("thinking");

    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) {
      if (responseActiveRef.current) ws.send(JSON.stringify({ type: "response.cancel" }));
      responseActiveRef.current = false;
      playerRef.current?.flush();
      releaseMic();
      ws.send(JSON.stringify({
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "(The lesson timer is ending. Please say goodbye.)" }]
        }
      }));
      ws.send(JSON.stringify({
        type: "response.create",
        response: {
          instructions: "The lesson is ending now. Thank the child warmly in one short sentence and say goodbye. Do not ask a new question. Do not mention this system note."
        }
      }));
      endTimerRef.current = window.setTimeout(() => {
        if (endingRef.current) hardStop("ended");
      }, 8_000);
    } else {
      hardStop("ended");
    }
  }, [hardStop, releaseMic, setStatusSafe]);

  const toggleMute = useCallback(() => {
    const track = micStreamRef.current?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    mutedRef.current = !track.enabled;
    setMuted(!track.enabled);
  }, []);

  const unlockAudio = useCallback(async () => {
    try {
      await playerRef.current?.unlock();
      if (audioCtxRef.current?.state === "suspended") await audioCtxRef.current.resume();
      setNeedsTapToHear(false);
    } catch {
      setNeedsTapToHear(true);
    }
  }, []);

  useEffect(() => {
    if (status !== "live") return;
    const pacer = pacerRef.current;
    const id = window.setInterval(() => {
      const ws = wsRef.current;
      const available = statusRef.current === "live" && !endingRef.current &&
        !mutedRef.current && !document.hidden && audioCtxRef.current?.state === "running" &&
        ws?.readyState === WebSocket.OPEN;
      const step = pacer.tick(performance.now(), available, playerRef.current?.playing ?? false);
      if (step && ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "littletalk.guide", step }));
      }
    }, 250);
    return () => {
      window.clearInterval(id);
      pacer.pause();
    };
  }, [status]);

  useEffect(() => {
    if (status !== "live") return;
    const id = window.setInterval(() => {
      if (timerPausedRef.current) return;
      setSecondsLeft(current => {
        const next = Math.max(0, current - 1);
        secondsRef.current = next;
        if (next === 0 && !endingRef.current) requestEnd();
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [requestEnd, status]);

  useEffect(() => {
    let hiddenAt: number | null = null;
    const onVisibility = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        return;
      }
      if (hiddenAt && Date.now() - hiddenAt > IDLE_TIMEOUT_MS && statusRef.current === "live") {
        setError({ kind: "unknown", message: "The lesson paused because the page was away too long." });
        hardStop("ended");
      }
      hiddenAt = null;
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [hardStop]);

  useEffect(() => {
    const finishOnLeave = () => {
      if (!sessionIdRef.current || !["live", "ending", "reconnecting"].includes(statusRef.current)) return;
      navigator.sendBeacon(`/api/sessions/${encodeURIComponent(sessionIdRef.current)}/finish`);
    };
    window.addEventListener("pagehide", finishOnLeave);
    return () => window.removeEventListener("pagehide", finishOnLeave);
  }, []);

  const hardStopRef = useRef(hardStop);
  hardStopRef.current = hardStop;
  useEffect(() => () => hardStopRef.current("ended"), []);

  return {
    status,
    avatarState,
    muted,
    secondsLeft,
    lessonSeconds: LESSON_SECONDS,
    lines,
    error,
    needsTapToHear,
    remoteStream,
    audioContext,
    saveStatus,
    savedVersion,
    retrySave: persistLesson,
    start,
    stop: requestEnd,
    toggleMute,
    unlockAudio
  };
}
