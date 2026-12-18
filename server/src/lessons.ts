import { readFileSync, readdirSync } from "node:fs";

export type Lesson = {
  id: string;
  theme: string;
  durationMinutes: number;
  targetWords: { text: string; emoji?: string }[];
  targetPatterns: string[];
  stages: { name: string; minutes: number }[];
};

const LESSONS_DIR = new URL("../lessons/", import.meta.url);

const lessons = new Map<string, Lesson>(
  readdirSync(LESSONS_DIR)
    .filter(file => file.endsWith(".json"))
    .map(file => {
      const lesson = JSON.parse(readFileSync(new URL(file, LESSONS_DIR), "utf8")) as Lesson;
      return [lesson.id, lesson];
    })
);

export const DEFAULT_LESSON_ID = "lesson-001";

export function getLesson(id: string | undefined): Lesson | undefined {
  return lessons.get(id ?? DEFAULT_LESSON_ID);
}
