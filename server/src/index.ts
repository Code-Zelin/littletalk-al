import express from "express";
import cors from "cors";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { config } from "./config.js";
import { getLesson } from "./lessons.js";
import { LearningStore } from "./learningStore.js";
import { attachRealtimeProxy } from "./qwenProxy.js";

const app = express();
app.use(cors({ origin: config.webOrigin }));
app.use(express.json({ limit: "32kb" }));

app.get("/api/health", (_req, res) =>
  res.json({
    ok: true,
    provider: "token-plan",
    model: config.realtimeModel,
    keyConfigured: Boolean(config.apiKey)
  })
);

app.get("/api/lessons/:id", (req, res) => {
  const lesson = getLesson(req.params.id);
  if (!lesson) return res.status(404).json({ code: "lesson_not_found", error: "Lesson not found." });
  res.json(lesson);
});

app.get("/api/knowledge/context", async (req, res) => {
  try {
    const lesson = getLesson(typeof req.query.lessonId === "string" ? req.query.lessonId : undefined);
    if (!lesson) return res.status(404).json({ code: "lesson_not_found", error: "Lesson not found." });
    const { context } = await knowledgeStore.getContext(lesson);
    res.json(context);
  } catch (error) {
    console.error("Could not read learning context:", error);
    res.status(500).json({ code: "knowledge_unavailable", error: "Could not read local learning memory." });
  }
});

app.get("/api/knowledge/recall", async (req, res) => {
  const query = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 500) : "";
  if (!query) return res.status(400).json({ error: "Please provide a memory search query." });
  try {
    res.json(await knowledgeStore.recallConversation(query, { limit: 12 }));
  } catch (error) {
    console.error("Could not search conversation memory:", error);
    res.status(500).json({ error: "Could not search local conversation memory." });
  }
});

app.post("/api/sessions/:id/finish", async (req, res) => {
  try {
    const existing = await knowledgeStore.getSession(req.params.id);
    if (!existing) return res.status(404).json({ error: "Lesson history not found." });
    const session = await knowledgeStore.finishSession(existing.id, getLesson(existing.lessonId));
    res.json(session);
  } catch (error) {
    console.error("Could not save lesson report:", error);
    res.status(500).json({ error: "Could not save the lesson report. Please retry." });
  }
});

app.get("/api/sessions", async (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 30) || 30));
  try {
    res.json(await knowledgeStore.listSessions(limit));
  } catch (error) {
    console.error("Could not list learning sessions:", error);
    res.status(500).json({ code: "knowledge_unavailable", error: "Could not read local lesson history." });
  }
});

app.get("/api/sessions/:id", async (req, res) => {
  try {
    const session = await knowledgeStore.getSession(req.params.id);
    if (!session) return res.status(404).json({ code: "session_not_found", error: "Lesson history not found." });
    res.json(session);
  } catch (error) {
    console.error("Could not read learning session:", error);
    res.status(500).json({ code: "knowledge_unavailable", error: "Could not read local lesson history." });
  }
});

/** Client-side voice latency / connection metrics. Logged for now; persisted once the database lands. */
app.post("/api/metrics", (req, res) => {
  console.log("[metrics]", JSON.stringify(req.body));
  res.status(204).end();
});

const server = createServer(app);
const knowledgeStore = new LearningStore(resolve(process.cwd(), config.knowledgeStorePath));
attachRealtimeProxy(server, knowledgeStore);

await knowledgeStore.rebuildConversationMemory().catch(error => {
  console.error("Could not index saved conversations:", error);
});
await knowledgeStore.recoverInterruptedSessions(getLesson).catch(error => {
  console.error("Could not recover interrupted learning sessions:", error);
});
server.listen(config.port, () => {
  console.log(`LittleTalk API server listening on http://localhost:${config.port}`);
  console.log(`Realtime proxy: ws://localhost:${config.port}/api/realtime/session → ${config.realtimeModel}`);
});
