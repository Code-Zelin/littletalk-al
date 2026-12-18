import assert from "node:assert/strict";
import test from "node:test";
import { saveLesson } from "../src/realtime/lessonPersistence.js";

class Socket extends EventTarget {
  readyState = 1;
  messages: string[] = [];
  send(text: string) { this.messages.push(text); }
  ack(id = "lesson") {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({
      type: "littletalk.saved", sessionId: id, report: { summary: "saved" }
    }) }));
  }
}

test("saving waits for a matching persistence ACK", async () => {
  const socket = new Socket();
  let settled = false;
  const saving = saveLesson("lesson", socket, { fetch: async () => { throw new Error("HTTP should not be needed"); } })
    .then(() => { settled = true; });
  socket.ack("another-lesson");
  await Promise.resolve();
  assert.equal(settled, false);
  socket.ack();
  await saving;
  assert.equal(settled, true);
  assert.equal(JSON.parse(socket.messages[0]).type, "littletalk.finish");
});

test("a dropped socket retries via HTTP and rejects an unsaved report", async () => {
  const socket = new Socket();
  const calls: string[] = [];
  const saving = saveLesson("lesson", socket, { fetch: async (url, options) => {
    calls.push(String(url));
    assert.equal(options?.method, "POST");
    return new Response(JSON.stringify({ report: { summary: "saved" } }));
  } });
  socket.dispatchEvent(new Event("close"));
  await saving;
  assert.deepEqual(calls, ["/api/sessions/lesson/finish"]);
  await assert.rejects(saveLesson("lesson", null, {
    fetch: async () => new Response(JSON.stringify({ report: null }))
  }), /尚未生成/);
});

test("ACK timeout uses an idempotent HTTP fallback", async () => {
  const socket = new Socket();
  let requests = 0;
  await saveLesson("lesson", socket, { timeoutMs: 10, fetch: async () => {
    requests++;
    return new Response(JSON.stringify({ report: { summary: "saved" } }));
  } });
  assert.equal(requests, 1);
});
