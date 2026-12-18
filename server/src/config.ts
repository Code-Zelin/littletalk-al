import "dotenv/config";

const num = (value: string | undefined, fallback: number) => {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/** Qwen-Audio 3.0 system voices (Token Plan realtime). */
export const SUPPORTED_VOICES = [
  "longanqian",
  "longanlingxin",
  "longanlingxi",
  "longanxiaoxin",
  "longanlufeng"
] as const;

export type TurnDetectionMode = "smart_turn" | "server_vad";

export const config = {
  port: num(process.env.PORT, 3001),
  webOrigin: process.env.WEB_ORIGIN ?? "http://localhost:5173",

  /** Token Plan key, usually starts with sk-sp-. Also accepts DASHSCOPE_API_KEY for local DashScope testing. */
  apiKey: process.env.TOKEN_PLAN_API_KEY || process.env.DASHSCOPE_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN,

  realtimeModel: process.env.REALTIME_MODEL ?? "qwen-audio-3.0-realtime-plus",
  /** Default: China Token Plan (Beijing). Singapore keys need token-plan.ap-southeast-1.maas.aliyuncs.com. */
  realtimeWsUrl:
    process.env.REALTIME_WS_URL ??
    "wss://token-plan.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime",

  voice: process.env.TUTOR_VOICE ?? "longanlingxin",
  speechRate: process.env.TUTOR_SPEECH_RATE ? num(process.env.TUTOR_SPEECH_RATE, 0.9) : 0.9,

  turnDetection: (process.env.TURN_DETECTION === "smart_turn" ? "smart_turn" : "server_vad") as TurnDetectionMode,
  vadThreshold: num(process.env.VAD_THRESHOLD, 0.5),
  // Qwen accepts 200–6000 ms. A young learner needs longer than the old 900 ms.
  vadSilenceMs: Math.min(6000, Math.max(200, num(process.env.VAD_SILENCE_MS, 3000))),

  tokenRequestsPerMinute: num(process.env.TOKEN_REQUESTS_PER_MINUTE, 6),
  upstreamTimeoutMs: num(process.env.UPSTREAM_TIMEOUT_MS, 15_000),
  knowledgeStorePath: process.env.KNOWLEDGE_STORE_PATH ?? "data/knowledge.json",

  /** Lets the ?debug=1 panel switch voice / turn detection per session. Never enable in production. */
  allowDebugOverrides: process.env.ALLOW_DEBUG_OVERRIDES === "true"
};
