import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { DISCOVERIES, discussedDiscoveries, discoveryPrompt, selectDiscoveries } from "../src/discovery.js";
import { LearningStore } from "../src/learningStore.js";
import { getLesson } from "../src/lessons.js";
import { buildTutorInstructions } from "../src/prompt.js";

test("world exploration offers relevant, connected background without restricting other curiosities", () => {
  assert.equal(selectDiscoveries("搭积木造房子")[0]?.id, "engineering.stable-towers");
  assert.equal(selectDiscoveries("Why does salt dissolve?")[0]?.id, "chemistry.dissolving");
  assert.equal(selectDiscoveries("机器人摄像头怎样看路")[0]?.id, "technology.robot-vision");
  assert.deepEqual(selectDiscoveries("An unfamiliar imaginary animal called Zorbin"), []);
  const knownIds = new Set(DISCOVERIES.map(node => node.id));
  assert.equal(knownIds.size, DISCOVERIES.length);
  for (const node of DISCOVERIES) {
    assert.ok(node.related.length > 0);
    for (const edge of node.related) assert.ok(knownIds.has(edge.id), `${node.id} links to an existing idea`);
    assert.ok(new URL(node.source.url).protocol === "https:");
  }
  const instructions = buildTutorInstructions(getLesson("lesson-001")!);
  assert.match(instructions, /child's ordinary remarks seriously/);
  assert.match(instructions, /English is the language of the shared exploration/);
  assert.match(instructions, /A question about\nscience, a story, technology or a feeling takes priority/);
  assert.match(instructions, /Do not diagnose a sound or score pronunciation from a transcript alone/);
});

test("explanations are recorded from real completed teacher utterances, never a suggestion or child quote", () => {
  const at = "2026-11-15T01:00:00Z";
  assert.deepEqual(discussedDiscoveries([
    { id: "word", speaker: "Emma", text: "Have you heard of gravity?", at },
    { id: "quiz", speaker: "Emma", text: "Does gravity pull things down?", at },
    { id: "child", speaker: "You", text: "Gravity pulls things down.", at },
    { id: "cut", speaker: "Emma", text: "Gravity pulls things down.", at, interrupted: true }
  ]), []);
  const points = discussedDiscoveries([
    { id: "real", speaker: "Emma", text: "Earth's gravity pulls things down. Down goes our little block!", at }
  ]);
  assert.equal(points.length, 1);
  assert.equal(points[0].id, "physics.gravity");
  assert.equal(points[0].evidence[0].turnId, "real");
  assert.ok(points[0].connections.some(item => item.id === "engineering.stable-towers"));
});

test("older interests can reconnect through one knowledge bridge and retain their provenance", async t => {
  const directory = await mkdtemp(join(tmpdir(), "littletalk-discovery-links-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "knowledge.json");
  const store = new LearningStore(path);
  const lesson = getLesson("lesson-001")!;
  await store.startSession({ id: "old", lesson, reconnect: false, memoryContext: "" });
  await store.recordTurn("old", { id: "c", speaker: "You", text: "I like Rainbow Builder.", at: "2026-11-01T02:00:00Z" }, lesson);
  await store.recordTurn("old", {
    id: "e", speaker: "Emma", text: "Let's imagine a block house in that game.", at: "2026-11-01T02:01:00Z"
  }, lesson);
  await store.finishSession("old", lesson);
  const hits = await new LearningStore(path).recallConversation("Why do things fall because of gravity?");
  const remembered = hits.find(item => item.quote === "I like Rainbow Builder.");
  assert.equal(remembered?.matchedOn, "knowledge-link");
  assert.equal(remembered?.sessionId, "old");
  assert.ok(remembered?.linkedFrom?.includes("积木塔"));
  const prompt = await store.getRecallPrompt("gravity", "next");
  assert.match(prompt.prompt, /possible teaching bridge, not a past event/);
  assert.ok(prompt.discoveryIds.includes("physics.gravity"));
  const newTopic = await store.getRecallPrompt("block house fish gills\nrobot camera", "next", "robot camera");
  assert.equal(newTopic.discoveryIds[0], "technology.robot-vision", "the new question leads despite old topic words");
});

test("discovery reports survive restart and do not claim that sourced ideas were taught or mastered", async t => {
  const directory = await mkdtemp(join(tmpdir(), "littletalk-discovery-history-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "knowledge.json");
  const store = new LearningStore(path);
  const lesson = getLesson("lesson-001")!;
  await store.startSession({ id: "empty", lesson, reconnect: false, memoryContext: "" });
  const available = await store.getRecallPrompt("Why do fish breathe in water?");
  assert.ok(available.discoveryIds.includes("biology.fish-gills"));
  const empty = await store.finishSession("empty", lesson);
  assert.deepEqual(empty?.report?.discoveries, [], "suggesting an idea is not evidence it was discussed");
  await store.startSession({ id: "explore", lesson, reconnect: false, memoryContext: "" });
  const quote = "Fish take oxygen from water through their gills. Our little fish can breathe!";
  await store.recordTurn("explore", {
    id: "gills", speaker: "Emma", text: quote, at: "2026-11-15T02:00:00Z"
  }, lesson);
  const saved = await store.finishSession("explore", lesson);
  assert.equal(saved?.report?.discoveries?.[0].evidence[0].quote, quote);
  assert.deepEqual(saved?.report?.explorationWords?.find(item => item.word === "gills")?.learnerQuotes, [],
    "hearing a new science word does not become a learner use");
  assert.equal(saved?.evidence.length, 0, "teacher explanation does not become learner mastery evidence");
  const restarted = new LearningStore(path);
  const next = await restarted.getContext(lesson);
  assert.ok(next.context.discoveryHistory.some(item => item.id === "biology.fish-gills"));
  assert.match(next.prompt, /not a claim of learner mastery/);
});

test("historical technology sources stay dated and never pretend to be live news", () => {
  const robot = DISCOVERIES.find(node => node.id === "technology.robot-vision")!;
  const prompt = discoveryPrompt([robot]);
  assert.ok(robot.source.publishedOn);
  assert.match(prompt, /2021-07-01/);
  assert.match(prompt, /No live news lookup is available here/);
  assert.match(prompt, /not make an item current\nnews/);
});
