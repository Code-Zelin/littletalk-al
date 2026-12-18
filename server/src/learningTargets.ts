import type { Lesson } from "./lessons.js";

export const patternId = (pattern: string) => `pattern:${pattern.replace(/_+/g, "…")}`;

// Language goals are independent of calendar days and topic checklists.
const PATTERNS = [
  { pattern: "I like ___.", prerequisites: [] },
  { pattern: "It is ___.", prerequisites: [] },
  { pattern: "I am ___.", prerequisites: [] },
  { pattern: "They are ___.", prerequisites: ["It is ___."] },
  { pattern: "I have ___.", prerequisites: [] },
  { pattern: "I can ___.", prerequisites: [] },
  { pattern: "There is ___.", prerequisites: ["It is ___."] },
  { pattern: "There are ___.", prerequisites: ["They are ___.", "There is ___."] }
];

export function learningTargets(lesson: Lesson) {
  const patterns = [...PATTERNS, ...lesson.targetPatterns
    .filter(pattern => !PATTERNS.some(target => target.pattern === pattern))
    .map(pattern => ({ pattern, prerequisites: [] }))];
  return patterns.map(target => ({
    id: patternId(target.pattern),
    pattern: target.pattern,
    prerequisites: target.prerequisites.map(patternId)
  }));
}

export function normalizeEnglish(text: string) {
  return text.toLowerCase().replace(/[’‘]/g, "'")
    .replace(/\bi'm\b/g, "i am").replace(/\bit's\b/g, "it is")
    .replace(/\bthey're\b/g, "they are").replace(/\bthere's\b/g, "there is");
}

export function containsWord(text: string, word: string) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`, "i").test(normalizeEnglish(text));
}

export function matchesPattern(text: string, pattern: string) {
  const parts = pattern.trim().replace(/[.!?]+$/, "")
    .split(/_+|…/).map(part => part.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (parts.length < 2) return false;
  // Slots require actual words; a bare "I like" is not sentence evidence.
  const expression = parts.join("\\s+[a-z]+(?:[ '-][a-z]+){0,7}\\s*");
  const normalized = normalizeEnglish(text);
  if (/\b(?:i am|it is|they are)\s+(?:like|have|can|is|am|are)\b/.test(normalized)) return false;
  return new RegExp(`\\b${expression}(?=[.!?,;]|$)`, "i").test(normalized);
}
