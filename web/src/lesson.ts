export type Lesson = {
  id: string;
  theme: string;
  durationMinutes: number;
  targetWords: { text: string; emoji?: string }[];
  targetPatterns: string[];
  stages: { name: string; minutes: number }[];
};

export async function fetchLesson(id: string): Promise<Lesson> {
  const response = await fetch(`/api/lessons/${encodeURIComponent(id)}`);
  if (!response.ok) throw new Error(`Could not load lesson (${response.status}).`);
  return response.json();
}
