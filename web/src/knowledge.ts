export type SessionReport = {
  summary: string;
  topics: string[];
  words: { value: string; evidence: string[] }[];
  patterns: { value: string; state: "independent" | "after-model" | "not-observed"; evidence: string[] }[];
  strengths: string[];
  practiceNext: string[];
  nextLesson: string[];
  progressAdjustment: string;
  progressNote: string;
  generatedAt: string;
  discoveries?: DiscoveryDiscussion[];
  explorationWords?: { word: string; teacherQuotes: string[]; learnerQuotes: string[] }[];
  languageBridges?: LanguageBridge[];
};

export type LanguageBridge = {
  turnId: string;
  at: string;
  original: string;
  fragments: string[];
  teacherTurns: { turnId: string; quote: string }[];
  englishModels: { text: string; turnId: string }[];
  attempts: { turnId: string; quote: string; matchedModels: string[] }[];
  state: "needs-confirmation" | "modelled" | "modelled-and-tried";
};

export type LessonHistory = {
  id: string;
  lessonId: string;
  theme: string;
  startedAt: string;
  endedAt?: string;
  status: "active" | "disconnected" | "completed" | "incomplete";
  turns: { id: string; speaker: "Emma" | "You"; text: string; at: string; interrupted?: boolean }[];
  report?: SessionReport;
};

export type LearningContext = {
  interests: string[];
  rememberedTopics: RememberedTopic[];
  recalledMemories: MemoryMatch[];
  memoryStats: { utterances: number; topics: number };
  discoveryHistory?: { id: string; title: string; domain: string; lastDiscussedAt: string }[];
  expressionSupport?: (LanguageBridge & { sessionId: string })[];
  dueReview: string[];
  targetProgress: { target: string; state: "observed" | "supported" | "independent" | "stable" }[];
  adaptivePlan?: { reviewTargets: string[]; mainTarget: string; optionalChallenge?: string; reason: string };
};

export type RememberedTopic = {
  name: string;
  state: "liked" | "disliked" | "mentioned";
  mentions: number;
  lastMentionedAt: string;
  sessionId: string;
  turnId: string;
  quote: string;
};

export type MemoryMatch = {
  id: string;
  sessionId: string;
  turnId: string;
  at: string;
  quote: string;
  context: { turnId: string; speaker: "Emma"; text: string }[];
  currentTopics: RememberedTopic[];
  matchedOn: "original" | "conversation-link" | "knowledge-link" | "recent";
  linkedFrom?: string;
};

export type DiscoveryDiscussion = {
  id: string;
  title: string;
  domain: string;
  evidence: { turnId: string; quote: string; at: string }[];
  connections: { id: string; title: string }[];
  source: { name: string; url: string; checkedOn: string; publishedOn?: string };
};

export async function searchConversationMemory(query: string, signal?: AbortSignal): Promise<MemoryMatch[]> {
  const response = await fetch(`/api/knowledge/recall?q=${encodeURIComponent(query)}`, { signal });
  if (!response.ok) throw new Error("暂时无法搜索记忆，请重试。");
  return response.json();
}

export async function fetchLearningContext(lessonId: string): Promise<LearningContext> {
  const response = await fetch(`/api/knowledge/context?lessonId=${encodeURIComponent(lessonId)}`);
  if (!response.ok) throw new Error("暂时无法读取学习计划，请重试。");
  return response.json();
}

export async function fetchLessonHistory(limit = 10): Promise<LessonHistory[]> {
  const response = await fetch(`/api/sessions?limit=${limit}`);
  if (!response.ok) throw new Error("Could not load lesson history.");
  return response.json();
}
