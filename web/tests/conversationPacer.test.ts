import assert from "node:assert/strict";
import test from "node:test";
import { ConversationPacer } from "../src/realtime/conversationPacer.ts";

function afterTutorTurn() {
  const pacer = new ConversationPacer();
  pacer.responseStarted();
  pacer.responseFinished(true);
  return pacer;
}

test("leaves twelve seconds of thinking time after the audio actually ends", () => {
  const pacer = afterTutorTurn();
  assert.equal(pacer.tick(0, true, true), null);
  assert.equal(pacer.tick(15_000, true, true), null);
  assert.equal(pacer.tick(16_000, true, false), null);
  assert.equal(pacer.tick(27_999, true, false), null);
  assert.equal(pacer.tick(28_000, true, false), 1);
  assert.equal(pacer.tick(60_000, true, false), null, "does not enqueue repeated hints");
});

test("does not mistake a gap in streamed audio for the end of a teacher turn", () => {
  const pacer = new ConversationPacer();
  pacer.responseStarted();
  assert.equal(pacer.tick(0, true, false), null);
  assert.equal(pacer.tick(60_000, true, false), null);
  pacer.responseFinished(true);
  assert.equal(pacer.tick(60_000, true, false), null);
  assert.equal(pacer.tick(72_000, true, false), 1);
});

test("a child's voice cancels the hint countdown and waits for their answer", () => {
  const pacer = afterTutorTurn();
  pacer.tick(0, true, false);
  pacer.tick(11_999, true, false);
  pacer.childStarted();
  assert.equal(pacer.tick(12_000, true, false), null);
  assert.equal(pacer.tick(40_000, true, false), null);
  pacer.childStopped();
  assert.equal(pacer.tick(80_000, true, false), null, "waits for the model, not another question");
});

test("offers a second, easier hint after twenty seconds and then stops prompting", () => {
  const pacer = afterTutorTurn();
  pacer.tick(0, true, false);
  assert.equal(pacer.tick(12_000, true, false), 1);
  pacer.responseStarted();
  pacer.responseFinished(true);
  pacer.tick(18_000, true, false);
  assert.equal(pacer.tick(37_999, true, false), null);
  assert.equal(pacer.tick(38_000, true, false), 2);
  pacer.responseStarted();
  pacer.responseFinished(true);
  pacer.tick(44_000, true, false);
  assert.equal(pacer.tick(500_000, true, false), null);

  pacer.childStarted();
  pacer.childStopped();
  pacer.responseStarted();
  pacer.responseFinished(true);
  pacer.tick(501_000, true, false);
  assert.equal(pacer.tick(513_000, true, false), 1, "real participation enables a new help cycle");
});

test("mute, hidden pages, and blocked playback pause and restart thinking time", () => {
  const pacer = afterTutorTurn();
  pacer.tick(0, true, false);
  pacer.tick(11_999, false, false);
  assert.equal(pacer.tick(100_000, false, false), null);
  assert.equal(pacer.tick(101_000, true, false), null);
  assert.equal(pacer.tick(112_999, true, false), null);
  assert.equal(pacer.tick(113_000, true, false), 1);
});

test("an old reply finishing cannot erase a newer child turn", () => {
  const pacer = afterTutorTurn();
  pacer.responseStarted();
  pacer.childStarted();
  pacer.childStopped();
  pacer.responseFinished(true);
  assert.equal(pacer.tick(0, true, false), null);
  assert.equal(pacer.tick(60_000, true, false), null);
});

test("a cancelled hint yields to speech even if the child resumes before it is created", () => {
  const pacer = afterTutorTurn();
  pacer.tick(0, true, false);
  assert.equal(pacer.tick(12_000, true, false), 1);
  pacer.childStarted();
  pacer.responseStarted();
  pacer.childStopped();
  pacer.responseFinished(false);
  assert.equal(pacer.tick(15_000, true, false), null);
  assert.equal(pacer.tick(60_000, true, false), null);
});

test("reconnecting or ending clears pending help and waits for a fresh response", () => {
  const pacer = afterTutorTurn();
  pacer.tick(0, true, false);
  pacer.reset();
  assert.equal(pacer.tick(12_000, true, false), null);
  assert.equal(pacer.tick(60_000, true, false), null);
});
