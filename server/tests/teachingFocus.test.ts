import assert from "node:assert/strict";
import test from "node:test";
import { getLesson } from "../src/lessons.js";
import type { AdaptivePlan, StoredTurn, TargetEvidence } from "../src/learningStore.js";
import { teachingFocus, teachingFocusPrompt } from "../src/teachingFocus.js";
import { buildGuidanceInstructions, buildTutorInstructions } from "../src/prompt.js";

const lesson = getLesson("lesson-001")!;
const plan: AdaptivePlan = { mainTarget: "pattern:It is ….", reviewTargets: [], optionalChallenge: "pattern:They are ….", reason: "test" };
const turn = (id: string, speaker: "You" | "Emma", text: string, interrupted = false): StoredTurn =>
  ({ id, speaker, text, interrupted, at: "2026-11-15T02:00:00Z" });
const focus = (turns: StoredTurn[], evidence: TargetEvidence[] = [], adjustments?: { from: string; to: string }[]) =>
  teachingFocus({ lesson, adaptivePlan: plan, turns, evidence, adjustments });

test("interests change the scene, never the persisted lesson objective", () => {
  const result = focus([turn("1", "You", "I like Minecraft."), turn("2", "You", "Why do fish breathe in water?")]);
  assert.equal(result.activeTarget, plan.mainTarget);
  assert.equal(result.move, "model-and-invite");
  assert.match(teachingFocusPrompt(result), /not permission for\nendless chat/);
  assert.match(buildTutorInstructions(lesson), /TEACHER-LED LEARNING, NOT ENDLESS CHAT/);
  assert.match(buildGuidanceInstructions(1), /active learning focus/);
});

test("three completed teacher turns without the target produce a gentle lexical reminder", () => {
  const result = focus([
    turn("1", "Emma", "Fish breathe through gills."),
    turn("2", "You", "Why?"),
    turn("3", "Emma", "Gills take oxygen from water."),
    turn("4", "Emma", "Imagine bubbles drifting up.")
  ]);
  assert.equal(result.turnsWithoutFocus, 3);
  assert.equal(result.move, "weave-back");
  assert.match(teachingFocusPrompt(result), /only a lexical reminder, not proof of drift/);
  const back = focus([turn("1", "Emma", "It's red. A little red fish!")]);
  assert.equal(back.turnsWithoutFocus, 0);
  assert.notEqual(back.move, "weave-back");
  const interrupted = focus([turn("1", "Emma", "An unfinished story", true)]);
  assert.equal(interrupted.turnsWithoutFocus, 0);
});

test("Chinese expression support holds the learning goal through confirmation, then returns to practice", () => {
  const dialogue = [turn("1", "You", "我想要红色的。"), turn("2", "Emma", "Do you mean 'red'?"), turn("3", "You", "Yes.")];
  assert.equal(focus(dialogue).priority, "expression");
  assert.equal(focus(dialogue).activeTarget, plan.mainTarget);
  assert.match(teachingFocusPrompt(focus(dialogue)), /Defer new discovery facts/);
  assert.equal(focus([...dialogue, turn("4", "You", "Red.")]).priority, "curriculum");
  assert.equal(focus([...dialogue, turn("4", "You", "I like robots.")]).priority, "curriculum", "do not drag a bridge across a changed learner idea");
});

test("pause, emotion and accompanying-parent guidance take priority without downgrading the goal", () => {
  for (const text of ["让我想一想。", "我害怕。", "我是家长，要引导孩子学习。到这里暂停。 "]) {
    const result = focus([turn("1", "You", text)]);
    assert.equal(result.priority, "care-or-control", text);
    assert.equal(result.activeTarget, plan.mainTarget);
    assert.match(teachingFocusPrompt(result), /Do not demand a practice turn/);
  }
  assert.equal(focus([turn("1", "You", "《我的世界》")]).priority, "curriculum");
});

test("supported uses do not unlock a challenge and only a saved adjustment changes the active goal", () => {
  const evidence: TargetEvidence[] = ["fish", "toys"].map((context, i) => ({
    target: plan.mainTarget, quote: `It is ${i ? "small" : "red"}.`, support: "after-model", context, at: "2026-11-15T02:00:00Z"
  }));
  const result = focus([], evidence);
  assert.equal(result.activeTarget, plan.mainTarget);
  assert.equal(result.independentContexts, 0);
  assert.equal(result.move, "changed-context-use");
  const advanced = focus([], evidence, [{ from: plan.mainTarget, to: plan.optionalChallenge! }]);
  assert.equal(advanced.activeTarget, plan.optionalChallenge);
  assert.equal(advanced.fallbackTarget, plan.mainTarget);
});
