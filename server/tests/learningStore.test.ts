import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { getLesson } from "../src/lessons.js";
import { LearningStore, type StoredTurn } from "../src/learningStore.js";

test("local knowledge survives a new store instance and builds a report from child evidence", async t => {
  const directory = await mkdtemp(join(tmpdir(), "littletalk-knowledge-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "knowledge.json");
  const lesson = getLesson("lesson-001")!;
  const first = new LearningStore(path);
  await first.startSession({
    id: "session-1",
    lesson,
    reconnect: false,
    memoryContext: ""
  });
  const turns: StoredTurn[] = [
    { id: "emma-1", speaker: "Emma", text: "I like fish too! Blue fish are pretty.", at: "2026-11-14T10:00:00.000Z" },
    { id: "child-1", speaker: "You", text: "I like red fish.", at: "2026-11-14T10:00:08.000Z" },
    { id: "emma-2", speaker: "Emma", text: "It is red. What color is your fish?", at: "2026-11-14T10:00:12.000Z" },
    { id: "child-2", speaker: "You", text: "It is small.", at: "2026-11-14T10:00:20.000Z" }
  ];
  for (const turn of turns) await first.recordTurn("session-1", turn, lesson);
  const saved = await first.finishSession("session-1", lesson);

  assert.equal(saved?.status, "completed");
  assert.match(saved?.report?.summary ?? "", /fish/);
  assert.ok(saved?.report?.strengths.some(item => item.includes("I like red fish")));
  assert.ok(saved?.report?.patterns.some(pattern => pattern.value.includes("It is")));

  const second = new LearningStore(path);
  const memory = await second.getContext();
  assert.ok(memory.prompt.includes("fish"));
  assert.ok(memory.prompt.includes("Recent lessons"));
  assert.ok(memory.context.recentLessons.length === 1);

  const raw = JSON.parse(await readFile(path, "utf8")) as { sessions: Record<string, unknown> };
  assert.ok(raw.sessions["session-1"]);
});

test("duplicate reconnect events do not duplicate a stored turn", async t => {
  const directory = await mkdtemp(join(tmpdir(), "littletalk-knowledge-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "knowledge.json");
  const lesson = getLesson("lesson-001")!;
  const store = new LearningStore(path);
  await store.startSession({ id: "session-2", lesson, reconnect: false, memoryContext: "" });
  const turn: StoredTurn = {
    id: "child-duplicate",
    speaker: "You",
    text: "fish",
    at: "2026-11-14T10:00:00.000Z"
  };
  await store.recordTurn("session-2", turn, lesson);
  await store.recordTurn("session-2", turn, lesson);
  const saved = await store.finishSession("session-2", lesson);
  assert.equal(saved?.turns.filter(item => item.id === turn.id).length, 1);
});

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "littletalk-adaptive-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "knowledge.json");
  let clock = new Date("2026-11-14T02:00:00Z");
  const store = new LearningStore(path, () => clock);
  const lesson = getLesson("lesson-001")!;
  const start = async (id: string) => {
    const plan = await store.getAdaptivePlan(lesson);
    await store.startSession({ id, lesson, reconnect: false, memoryContext: "", adaptivePlan: plan });
  };
  const turn = async (sessionId: string, id: string, speaker: "You" | "Emma", text: string) => {
    clock = new Date(clock.getTime() + 10_000);
    await store.recordTurn(sessionId, { id, speaker, text, at: clock.toISOString() }, lesson);
  };
  return { store, lesson, path, start, turn, date: (date: string) => { clock = new Date(date); } };
}

test("a new child gets one main focus; echoing keeps it and does not accelerate", async t => {
  const f = await fixture(t);
  const initial = await f.store.getAdaptivePlan(f.lesson);
  assert.equal(initial.mainTarget, "pattern:I like ….");
  await f.start("echo");
  await f.turn("echo", "e1", "Emma", "I like fish. Say I like fish.");
  await f.turn("echo", "c1", "You", "I like fish.");
  await f.turn("echo", "e2", "Emma", "I like cats. Cats or dogs?");
  await f.turn("echo", "c2", "You", "I like cats.");
  assert.equal(await f.store.advanceWithinSession("echo"), undefined, "echoing never triggers a live challenge");
  await f.store.finishSession("echo", f.lesson);
  assert.equal((await f.store.getAdaptivePlan(f.lesson)).mainTarget, initial.mainTarget);
  const progress = (await f.store.getContext()).context.targetProgress;
  assert.equal(progress.find(item => item.target === initial.mainTarget)?.state, "supported");
});

test("changed-context use advances the next lesson without declaring same-day mastery", async t => {
  const f = await fixture(t);
  await f.start("fast");
  await f.turn("fast", "e1", "Emma", "What animals do you enjoy?");
  await f.turn("fast", "c1", "You", "I like fish.");
  await f.turn("fast", "e2", "Emma", "What toys do you enjoy?");
  await f.turn("fast", "c2", "You", "I like robots.");
  const adjustment = await f.store.advanceWithinSession("fast");
  assert.equal(adjustment?.to, "pattern:It is ….");
  assert.equal(await f.store.advanceWithinSession("fast"), undefined, "only one challenge per lesson");
  const saved = await f.store.finishSession("fast", f.lesson);
  assert.ok(saved?.report?.progressAdjustment.includes("本节课从"));
  const plan = await f.store.getAdaptivePlan(f.lesson);
  assert.equal(plan.mainTarget, "pattern:It is ….");
  assert.ok(saved?.report?.nextLesson.some(item => item.includes("It is")));
  assert.ok(!saved?.report?.nextLesson.some(item => item.includes("本次主目标")));
  const progress = (await f.store.getContext()).context.targetProgress;
  assert.equal(progress.find(item => item.target === "pattern:I like ….")?.state, "independent");
});

test("stable goals remain due for review and a supported reuse does not erase ability", async t => {
  const f = await fixture(t);
  for (const [id, date, statement] of [
    ["day1", "2026-11-14T02:00:00Z", "I like fish."],
    ["day2", "2026-11-15T02:00:00Z", "I like toys."]
  ]) {
    f.date(date);
    await f.start(id);
    await f.turn(id, `${id}-c`, "You", statement);
    await f.store.finishSession(id, f.lesson);
  }
  f.date("2026-11-23T02:00:00Z");
  const due = await f.store.getContext(f.lesson);
  assert.ok(due.context.dueReview.includes("I like …."));
  assert.ok(due.context.adaptivePlan?.reviewTargets.includes("pattern:I like …."));
  await f.start("supported-review");
  await f.turn("supported-review", "e", "Emma", "I like fish. Repeat it.");
  await f.turn("supported-review", "c", "You", "I like fish.");
  await f.store.finishSession("supported-review", f.lesson);
  assert.equal((await f.store.getContext()).context.targetProgress.find(item => item.target === "pattern:I like ….")?.state, "stable");
});

test("late ASR fills the speech-start position and recomputes report support once", async t => {
  const f = await fixture(t);
  await f.start("late");
  await f.turn("late", "e1", "Emma", "What animals do you enjoy?");
  await f.turn("late", "c1", "You", "");
  await f.turn("late", "e2", "Emma", "I like fish too!");
  await f.store.finishSession("late", f.lesson);
  await f.turn("late", "c1", "You", "I like fish.");
  await f.store.finishSession("late", f.lesson);
  const saved = await f.store.getSession("late");
  assert.deepEqual(saved?.turns.map(turn => turn.id), ["e1", "c1", "e2"]);
  const evidence = saved?.evidence.filter(item => item.target === "pattern:I like ….");
  assert.equal(evidence?.length, 1);
  assert.equal(evidence?.[0].support, "independent");
  assert.equal(evidence?.[0].turnId, "c1");
  const raw = JSON.parse(await readFile(f.path, "utf8"));
  assert.equal(raw.profile.targets["pattern:I like …."].independentUses, 1);
  assert.match(saved?.report?.summary ?? "", /1 次孩子回应/);
  await assert.rejects(f.start("late"), /already ended/);
});

test("incomplete stems, grammar mistakes and dislikes do not become positive learning evidence", async t => {
  const f = await fixture(t);
  await f.start("cautious");
  await f.turn("cautious", "c1", "You", "I like");
  await f.turn("cautious", "c2", "You", "It is");
  await f.turn("cautious", "c3", "You", "It are red.");
  await f.turn("cautious", "c4", "You", "I don't like fish.");
  await f.turn("cautious", "c5", "You", "我喜欢猫。");
  const saved = await f.store.finishSession("cautious", f.lesson);
  assert.equal(saved?.evidence.filter(item => item.target.startsWith("pattern:")).length, 0);
  assert.ok(saved?.report?.practiceNext.some(item => item.includes("It is")));
  const context = await f.store.getContext();
  assert.ok(!context.context.interests.includes("fish"));
  assert.ok(context.context.interests.includes("猫"), "open-ended interests retain the speaker's original language");
});

test("future patterns and contractions are observed and interrupted sessions survive restart", async t => {
  const f = await fixture(t);
  await f.start("interrupted");
  await f.turn("interrupted", "c1", "You", "I'm happy.");
  await f.turn("interrupted", "c2", "You", "They're small.");
  await f.store.disconnectSession("interrupted");
  assert.equal((await f.store.getContext()).context.recentLessons[0].status, "disconnected");
  const restarted = new LearningStore(f.path);
  await restarted.recoverInterruptedSessions();
  const session = await restarted.getSession("interrupted");
  assert.equal(session?.status, "incomplete");
  assert.ok(session?.report?.patterns.some(item => item.value === "I am …." && item.evidence.includes("I'm happy.")));
  assert.ok(session?.report?.patterns.some(item => item.value === "They are …."));
});

test("Chinese expression support survives late ASR, duplicate turns, reporting and restart", async t => {
  const f = await fixture(t);
  await f.start("bridge");
  await f.turn("bridge", "c1", "You", "");
  await f.turn("bridge", "e1", "Emma", "Do you mean 'a roof'?");
  await f.turn("bridge", "c2", "You", "对。");
  await f.turn("bridge", "e2", "Emma", "You can say 'a roof'. Make a roof with your hands!");
  await f.turn("bridge", "c3", "You", "A roof.");
  await f.store.finishSession("bridge", f.lesson);
  assert.deepEqual((await f.store.getSession("bridge"))?.report?.languageBridges, []);
  await f.turn("bridge", "c1", "You", "我想要一个屋顶。");
  await f.turn("bridge", "c1", "You", "我想要一个屋顶。");
  const restarted = new LearningStore(f.path);
  const saved = await restarted.getSession("bridge");
  assert.equal(saved?.report?.languageBridges?.length, 1);
  const bridge = saved!.report!.languageBridges![0];
  assert.equal(bridge.turnId, "c1");
  assert.equal(bridge.state, "modelled-and-tried");
  assert.equal(bridge.attempts.length, 1);
  assert.equal(bridge.attempts[0].turnId, "c3");
  assert.ok(bridge.teacherTurns.some(turn => turn.quote.includes("hands")));
  const context = await restarted.getContext(f.lesson);
  assert.equal(context.context.expressionSupport[0].sessionId, "bridge");
  assert.match(context.prompt, /EARLIER CHINESE-TO-ENGLISH SUPPORT OPPORTUNITIES/);
  assert.match(context.prompt, /我想要一个屋顶/);
  assert.ok(!context.context.targetProgress.some(item => /roof/.test(item.target)), "a bridge does not fabricate mastery evidence for a new word");
});

test("a Chinese bridge defers discovery facts but does not change the persisted main objective", async t => {
  const f = await fixture(t);
  await f.start("focus");
  await f.turn("focus", "c1", "You", "鱼在水里怎么呼吸？");
  const help = await f.store.getRecallPrompt("fish gills", "focus");
  assert.deepEqual(help.discoveryIds, []);
  assert.equal(help.discoveryPrompt, "");
  assert.match(help.teachingPrompt, /pattern:I like/);
  assert.match(help.teachingPrompt, /Chinese-to-English bridge/);
  await f.turn("focus", "e1", "Emma", "Do you mean 'breathe'?");
  await f.turn("focus", "c2", "You", "Breathe.");
  const next = await f.store.getRecallPrompt("fish gills", "focus");
  assert.ok(next.discoveryIds.includes("biology.fish-gills"));
  assert.match(next.teachingPrompt, /pattern:I like/);
  const saved = await f.store.finishSession("focus", f.lesson);
  assert.equal(saved?.report?.languageBridges?.[0].state, "modelled-and-tried");
});
