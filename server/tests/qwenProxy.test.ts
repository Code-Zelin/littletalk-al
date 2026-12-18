import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { config } from "../src/config.js";
import { attachRealtimeProxy } from "../src/qwenProxy.js";
import { LearningStore } from "../src/learningStore.js";

function inbox(socket: WebSocket) {
  const messages: any[] = [];
  socket.on("message", raw => messages.push(JSON.parse(raw.toString())));
  return async (predicate: (event: any) => boolean) => {
    const deadline = performance.now() + 2000;
    while (performance.now() < deadline) {
      const index = messages.findIndex(predicate);
      if (index >= 0) return messages.splice(index, 1)[0];
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    throw new Error("Timed out waiting for a mock gateway event.");
  };
}

test("proxy applies patient VAD and gates contextual help around real child turns", { timeout: 10_000 }, async t => {
  let clock = 100_000;
  t.mock.method(Date, "now", () => clock);
  const saved = { ...config };
  const fake = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(fake, "listening");
  Object.assign(config, {
    apiKey: "local-test-key",
    realtimeWsUrl: `ws://127.0.0.1:${(fake.address() as AddressInfo).port}/realtime`,
    turnDetection: "server_vad",
    vadSilenceMs: 3000
  });

  const received: any[] = [];
  let replyCount = 0;
  fake.on("connection", socket => {
    socket.send(JSON.stringify({ type: "session.created" }));
    socket.on("message", raw => {
      const event = JSON.parse(raw.toString());
      received.push(event);
      if (event.type === "session.update") {
        socket.send(JSON.stringify({ type: "session.updated" }));
      } else if (event.type === "response.create") {
        replyCount += 1;
        socket.send(JSON.stringify({ type: "response.created", response: { id: `reply-${replyCount}` } }));
        socket.send(JSON.stringify({ type: "response.done", response: { id: `reply-${replyCount}`, status: "completed" } }));
      } else if (event.type === "input_audio_buffer.append") {
        socket.send(JSON.stringify({ type: "test.barrier", id: event.audio }));
      }
    });
  });

  const server = createServer();
  const directory = await mkdtemp(join(tmpdir(), "littletalk-proxy-"));
  const store = new LearningStore(join(directory, "knowledge.json"));
  const proxy = attachRealtimeProxy(server, store);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const upstreamConnected = once(fake, "connection");
  const client = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/api/realtime/session`);
  const next = inbox(client);
  t.after(async () => {
    client.terminate();
    for (const socket of proxy.clients) socket.terminate();
    for (const socket of fake.clients) socket.terminate();
    await Promise.all([
      new Promise<void>(resolve => proxy.close(() => resolve())),
      new Promise<void>(resolve => fake.close(() => resolve())),
      new Promise<void>(resolve => server.close(() => resolve()))
    ]);
    Object.assign(config, saved);
    await store.listSessions(); // Drain close-event writes before removing this fixture.
    await rm(directory, { recursive: true, force: true });
  });
  const [upstream] = await upstreamConnected as [WebSocket];
  await next(event => event.type === "response.done" && event.response.id === "reply-1");

  assert.deepEqual(received[0].session.turn_detection, {
    type: "server_vad", threshold: config.vadThreshold, silence_duration_ms: 3000
  });
  assert.equal(received[1].type, "conversation.item.create", "opening has a user item before response.create");

  let barrier = 0;
  const sync = async () => {
    const id = `barrier-${++barrier}`;
    client.send(JSON.stringify({ type: "input_audio_buffer.append", audio: id }));
    await next(event => event.type === "test.barrier" && event.id === id);
  };
  const guide = (step: number) => client.send(JSON.stringify({ type: "littletalk.guide", step }));

  guide(1);
  await sync();
  assert.equal(replyCount, 1, "no early hint");

  clock += 12_000;
  guide(1);
  await next(event => event.type === "response.done" && event.response.id === "reply-2");
  const hint = received.filter(event => event.type === "response.create").at(-1);
  assert.match(hint.response.instructions, /most recent interest/);
  assert.equal(received.some(event => event.type === "littletalk.guide"), false, "local controls never reach Qwen");

  guide(2);
  await sync();
  assert.equal(replyCount, 2, "second hint gives longer thinking time");
  clock += 20_000;
  guide(2);
  await next(event => event.type === "response.done" && event.response.id === "reply-3");
  clock += 60_000;
  guide(1);
  guide(3);
  await sync();
  assert.equal(replyCount, 3, "two hints are the limit without child participation");

  upstream.send(JSON.stringify({ type: "input_audio_buffer.speech_started", item_id: "child-1" }));
  await next(event => event.type === "input_audio_buffer.speech_started");
  guide(1);
  await sync();
  assert.equal(replyCount, 3, "a speaking child always has priority");

  upstream.send(JSON.stringify({ type: "input_audio_buffer.speech_stopped", item_id: "child-1" }));
  upstream.send(JSON.stringify({ type: "response.created", response: { id: "child-reply" } }));
  upstream.send(JSON.stringify({ type: "response.done", response: { id: "child-reply", status: "completed" } }));
  await next(event => event.type === "response.done" && event.response.id === "child-reply");
  clock += 12_000;
  guide(1);
  await next(event => event.type === "response.done" && event.response.id === "reply-4");
  assert.equal(replyCount, 4, "a new child turn re-enables relevant help");

  upstream.send(JSON.stringify({ type: "response.created", response: { id: "late-asr-reply" } }));
  upstream.send(JSON.stringify({ type: "response.audio_transcript.done", response_id: "late-asr-reply", transcript: "I like fish too!" }));
  upstream.send(JSON.stringify({ type: "response.done", response: { id: "late-asr-reply", status: "completed" } }));
  await next(event => event.type === "response.done" && event.response.id === "late-asr-reply");
  client.send(JSON.stringify({ type: "littletalk.finish" }));
  await sync();
  upstream.send(JSON.stringify({ type: "conversation.item.input_audio_transcription.completed", item_id: "child-1", transcript: "I like fish." }));
  const acknowledgement = await next(event => event.type === "littletalk.saved");
  assert.ok(acknowledgement.report.summary.includes("1 次孩子回应"));
  const lesson = await store.getSession(acknowledgement.sessionId);
  assert.equal(lesson?.status, "completed");
  const childIndex = lesson!.turns.findIndex(turn => turn.id === "child:child-1");
  const teacherIndex = lesson!.turns.findIndex(turn => turn.id === "emma:late-asr-reply");
  assert.ok(childIndex < teacherIndex, "late transcription stays at speech-start position");
  assert.equal(lesson!.evidence.find(item => item.target === "pattern:I like ….")?.support, "independent");
});

test("live advancement waits for playback, survives reconnect, and seeds the next lesson", { timeout: 10_000 }, async t => {
  const original = { ...config };
  const directory = await mkdtemp(join(tmpdir(), "littletalk-continuity-"));
  const store = new LearningStore(join(directory, "knowledge.json"));
  const fake = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(fake, "listening");
  Object.assign(config, {
    apiKey: "local-test-key",
    realtimeWsUrl: `ws://127.0.0.1:${(fake.address() as AddressInfo).port}/realtime`
  });
  let sequence = 0;
  const received: any[] = [];
  fake.on("connection", socket => {
    socket.send(JSON.stringify({ type: "session.created" }));
    socket.on("message", raw => {
      const event = JSON.parse(raw.toString());
      received.push(event);
      if (event.type === "session.update") {
        socket.send(JSON.stringify({ type: "session.updated" }));
      } else if (event.type === "response.create") {
        const id = `opening-${++sequence}`;
        socket.send(JSON.stringify({ type: "response.created", response: { id } }));
        socket.send(JSON.stringify({ type: "response.done", response: { id, status: "completed" } }));
      } else if (event.type === "input_audio_buffer.append") {
        socket.send(JSON.stringify({ type: "test.barrier", id: event.audio }));
      }
    });
  });
  const server = createServer();
  const proxy = attachRealtimeProxy(server, store);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/api/realtime/session`;
  const clients: WebSocket[] = [];
  t.after(async () => {
    for (const socket of [...clients, ...proxy.clients, ...fake.clients]) socket.terminate();
    await Promise.all([
      new Promise<void>(resolve => proxy.close(() => resolve())),
      new Promise<void>(resolve => fake.close(() => resolve())),
      new Promise<void>(resolve => server.close(() => resolve()))
    ]);
    Object.assign(config, original);
    await store.listSessions();
    await rm(directory, { recursive: true, force: true });
  });
  const open = async (id: string, reconnect = false) => {
    const connected = once(fake, "connection");
    const client = new WebSocket(`${base}?sessionId=${id}${reconnect ? "&reconnect=1" : ""}`);
    clients.push(client);
    const next = inbox(client);
    const [upstream] = await connected as [WebSocket];
    await next(event => event.type === "littletalk.ready");
    await next(event => event.type === "session.updated");
    return { client, next, upstream };
  };
  const first = await open("adaptive");
  const emit = (event: unknown) => first.upstream.send(JSON.stringify(event));
  for (const [id, transcript] of [["a", "I like fish."], ["b", "I like toys."]]) {
    emit({ type: "input_audio_buffer.speech_started", item_id: id });
    emit({ type: "input_audio_buffer.speech_stopped", item_id: id });
    emit({ type: "conversation.item.input_audio_transcription.completed", item_id: id, transcript });
    await first.next(event => event.type === "conversation.item.input_audio_transcription.completed" && event.item_id === id);
  }
  emit({ type: "response.created", response: { id: "answer" } });
  await first.next(event => event.type === "response.created" && event.response.id === "answer");
  first.client.send(JSON.stringify({ type: "littletalk.playback_idle", responseId: "answer" }));
  first.client.send(JSON.stringify({ type: "input_audio_buffer.append", audio: "while-generating" }));
  await first.next(event => event.type === "test.barrier" && event.id === "while-generating");
  assert.equal(received.filter(event => event.type === "session.update").length, 1, "generation blocks teaching updates");
  emit({ type: "response.done", response: { id: "answer", status: "completed" } });
  await first.next(event => event.type === "response.done" && event.response.id === "answer");
  assert.equal((await store.getSession("adaptive"))?.adjustments?.length ?? 0, 0, "generation ending is not playback ending");
  const replyCount = received.filter(event => event.type === "response.create").length;
  first.client.send(JSON.stringify({ type: "littletalk.playback_idle", responseId: "answer" }));
  await first.next(event => event.type === "session.updated");
  assert.equal(received.filter(event => event.type === "session.update").length, 2);
  assert.equal(received.filter(event => event.type === "response.create").length, replyCount, "update does not trigger speech");
  assert.match(received.filter(event => event.type === "session.update").at(-1).session.instructions, /LIVE TEACHING ADJUSTMENT/);

  first.client.close();
  await once(first.client, "close");
  const resumed = await open("adaptive", true);
  assert.equal((await store.listSessions()).length, 1, "reconnect keeps the logical lesson");
  assert.match(received.filter(event => event.type === "session.update").at(-1).session.instructions, /already tried pattern:It is/);
  assert.ok(received.some(event => event.type === "conversation.item.create" &&
    event.item.role === "system" && event.item.content[0].text.includes("I like toys.")));
  resumed.client.send(JSON.stringify({ type: "littletalk.finish" }));
  await resumed.next(event => event.type === "littletalk.saved");

  const nextDay = await open("next-lesson");
  const instructions = received.filter(event => event.type === "session.update").at(-1).session.instructions;
  assert.match(instructions, /Recent lessons/);
  assert.match(instructions, /main focus pattern:It is/);
  assert.match(instructions, /Child-stated interests:.*fish/);
  nextDay.client.send(JSON.stringify({ type: "littletalk.finish" }));
  await nextDay.next(event => event.type === "littletalk.saved");
});

test("a related topic recalls an older interest during voice chat without starting speech or cancelling the child", { timeout: 10_000 }, async t => {
  const originalConfig = { ...config };
  const directory = await mkdtemp(join(tmpdir(), "littletalk-recall-proxy-"));
  const store = new LearningStore(join(directory, "knowledge.json"));
  const lesson = (await import("../src/lessons.js")).getLesson("lesson-001")!;
  await store.startSession({ id: "earlier", lesson, reconnect: false, memoryContext: "" });
  await store.recordTurn("earlier", {
    id: "old-child", speaker: "You", text: "我喜欢我的世界。 I like Minecraft.", at: "2026-11-01T02:01:00Z"
  }, lesson);
  await store.recordTurn("earlier", {
    id: "old-emma", speaker: "Emma", text: "In Minecraft you can build houses. Let's imagine a little house.", at: "2026-11-01T02:01:10Z"
  }, lesson);
  await store.finishSession("earlier", lesson);

  const fake = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(fake, "listening");
  Object.assign(config, {
    apiKey: "local-test-key",
    realtimeWsUrl: `ws://127.0.0.1:${(fake.address() as AddressInfo).port}/realtime`
  });
  const received: any[] = [];
  fake.on("connection", socket => {
    socket.send(JSON.stringify({ type: "session.created" }));
    socket.on("message", raw => {
      const event = JSON.parse(raw.toString());
      received.push(event);
      if (event.type === "session.update") socket.send(JSON.stringify({ type: "session.updated" }));
      if (event.type === "response.create") {
        socket.send(JSON.stringify({ type: "response.created", response: { id: "opening" } }));
        socket.send(JSON.stringify({ type: "response.done", response: { id: "opening", status: "completed" } }));
      }
      if (event.type === "conversation.item.create" && event.item.role === "system" &&
        event.item.content[0].text.includes("RECALLED CONVERSATION EVIDENCE")) {
        socket.send(JSON.stringify({ type: "test.memory_received" }));
      }
      if (event.type === "conversation.item.create" && event.item.role === "system" &&
        event.item.content[0].text.includes("chemistry.dissolving")) {
        socket.send(JSON.stringify({ type: "test.discovery_received" }));
      }
    });
  });
  const server = createServer();
  const proxy = attachRealtimeProxy(server, store);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const upstreamConnected = once(fake, "connection");
  const client = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/api/realtime/session?sessionId=current`);
  const next = inbox(client);
  t.after(async () => {
    for (const socket of [client, ...proxy.clients, ...fake.clients]) socket.terminate();
    await Promise.all([
      new Promise<void>(resolve => proxy.close(() => resolve())),
      new Promise<void>(resolve => fake.close(() => resolve())),
      new Promise<void>(resolve => server.close(() => resolve()))
    ]);
    Object.assign(config, originalConfig);
    await store.listSessions();
    await rm(directory, { recursive: true, force: true });
  });
  const [upstream] = await upstreamConnected as [WebSocket];
  await next(event => event.type === "littletalk.ready");
  const instructions = received.find(event => event.type === "session.update").session.instructions;
  assert.match(instructions, /Minecraft/);
  assert.match(instructions, /A turn does not have to end in a question/);
  assert.match(instructions, /little stories, simple explanations/);

  upstream.send(JSON.stringify({ type: "input_audio_buffer.speech_started", item_id: "new-topic" }));
  upstream.send(JSON.stringify({ type: "input_audio_buffer.speech_stopped", item_id: "new-topic" }));
  upstream.send(JSON.stringify({
    type: "conversation.item.input_audio_transcription.completed", item_id: "new-topic", transcript: "Let's build a house with blocks."
  }));
  await next(event => event.type === "test.memory_received");
  const memory = received.filter(event => event.type === "conversation.item.create" && event.item.role === "system").at(-1);
  assert.match(memory.item.content[0].text, /我喜欢我的世界。 I like Minecraft/);
  assert.match(memory.item.content[0].text, /"sessionId":"earlier"/);
  assert.match(memory.item.content[0].text, /OPTIONAL CONNECTED DISCOVERIES/);
  upstream.send(JSON.stringify({ type: "input_audio_buffer.speech_started", item_id: "science" }));
  upstream.send(JSON.stringify({ type: "input_audio_buffer.speech_stopped", item_id: "science" }));
  upstream.send(JSON.stringify({
    type: "conversation.item.input_audio_transcription.completed", item_id: "science", transcript: "Why does salt dissolve?"
  }));
  await next(event => event.type === "test.discovery_received");
  const science = received.filter(event => event.type === "conversation.item.create" && event.item.role === "system").at(-1);
  assert.match(science.item.content[0].text, /acs\.org/);
  assert.match(science.item.content[0].text, /No live news lookup/);
  assert.equal(received.filter(event => event.type === "response.create").length, 1, "recall never requests another spoken turn");
  assert.equal(received.filter(event => event.type === "response.cancel").length, 0, "recall does not interrupt");
  client.send(JSON.stringify({ type: "littletalk.finish" }));
  await next(event => event.type === "littletalk.saved");
});

test("teacher-led focus and a Chinese bridge reach future turns without extra speech, then persist into the next lesson", { timeout: 10_000 }, async t => {
  const originalConfig = { ...config };
  const directory = await mkdtemp(join(tmpdir(), "littletalk-teaching-proxy-"));
  const store = new LearningStore(join(directory, "knowledge.json"));
  const fake = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(fake, "listening");
  Object.assign(config, { apiKey: "local-test-key",
    realtimeWsUrl: `ws://127.0.0.1:${(fake.address() as AddressInfo).port}/realtime` });
  const received: any[] = [];
  fake.on("connection", socket => {
    socket.send(JSON.stringify({ type: "session.created" }));
    socket.on("message", raw => {
      const event = JSON.parse(raw.toString());
      received.push(event);
      if (event.type === "session.update") socket.send(JSON.stringify({ type: "session.updated" }));
      if (event.type === "response.create") {
        socket.send(JSON.stringify({ type: "response.created", response: { id: "opening" } }));
        socket.send(JSON.stringify({ type: "response.done", response: { id: "opening", status: "completed" } }));
      }
      if (event.type === "conversation.item.create" && event.item.role === "system" &&
        event.item.content[0].text.includes("CURRENT TEACHING FOCUS")) {
        socket.send(JSON.stringify({ type: "test.teaching_received", text: event.item.content[0].text }));
      }
    });
  });
  const server = createServer();
  const proxy = attachRealtimeProxy(server, store);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const clients: WebSocket[] = [];
  t.after(async () => {
    for (const socket of [...clients, ...proxy.clients, ...fake.clients]) socket.terminate();
    await Promise.all([new Promise<void>(resolve => proxy.close(() => resolve())),
      new Promise<void>(resolve => fake.close(() => resolve())),
      new Promise<void>(resolve => server.close(() => resolve()))]);
    Object.assign(config, originalConfig);
    await store.listSessions();
    await rm(directory, { recursive: true, force: true });
  });
  const open = async (sessionId: string) => {
    const connected = once(fake, "connection");
    const client = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/api/realtime/session?sessionId=${sessionId}`);
    clients.push(client);
    const next = inbox(client);
    const [upstream] = await connected as [WebSocket];
    await next(event => event.type === "littletalk.ready");
    return { client, next, upstream };
  };
  const first = await open("learning");
  assert.match(received.find(event => event.type === "session.update").session.instructions, /TEACHER-LED LEARNING/);
  const emit = (event: unknown) => first.upstream.send(JSON.stringify(event));
  const child = (id: string, transcript: string) => {
    emit({ type: "input_audio_buffer.speech_started", item_id: id });
    emit({ type: "input_audio_buffer.speech_stopped", item_id: id });
    emit({ type: "conversation.item.input_audio_transcription.completed", item_id: id, transcript });
  };
  child("roof", "我想要一个屋顶。");
  const cue = await first.next(event => event.type === "test.teaching_received" && event.text.includes("child:roof"));
  assert.match(cue.text, /"activeTarget":"pattern:I like/);
  assert.match(cue.text, /CHINESE EXPRESSION SUPPORT CUE/);
  assert.match(cue.text, /memory hook/);
  assert.ok(!cue.text.includes("OPTIONAL CONNECTED DISCOVERIES"), "defer new facts during the bridge");
  emit({ type: "response.created", response: { id: "roof-model" } });
  emit({ type: "response.audio_transcript.done", response_id: "roof-model", transcript: "You can say 'a roof'. Make a roof with your hands!" });
  emit({ type: "response.done", response: { id: "roof-model", status: "completed" } });
  await first.next(event => event.type === "test.teaching_received" && event.text.includes('"models":["a roof"]'));
  child("attempt", "A roof.");
  const after = await first.next(event => event.type === "test.teaching_received" && event.text.includes("child:attempt"));
  assert.match(after.text, /"priority":"curriculum"/);
  assert.match(after.text, /"activeTarget":"pattern:I like/);
  assert.equal(received.filter(event => event.type === "response.create").length, 1, "application context never triggers speech");
  assert.equal(received.filter(event => event.type === "response.cancel").length, 0);
  assert.equal(received.filter(event => event.type === "session.update").length, 1, "context does not change VAD or voice settings");
  first.client.send(JSON.stringify({ type: "littletalk.finish" }));
  const saved = await first.next(event => event.type === "littletalk.saved");
  assert.equal(saved.report.languageBridges[0].state, "modelled-and-tried");
  first.client.close();
  await once(first.client, "close");
  const nextDay = await open("learning-next");
  const instructions = received.filter(event => event.type === "session.update").at(-1).session.instructions;
  assert.match(instructions, /EARLIER CHINESE-TO-ENGLISH SUPPORT OPPORTUNITIES/);
  assert.match(instructions, /我想要一个屋顶/);
  assert.match(instructions, /not independent mastery/);
  nextDay.client.send(JSON.stringify({ type: "littletalk.finish" }));
  await nextDay.next(event => event.type === "littletalk.saved");
});
