import { config, type TurnDetectionMode } from "./config.js";
import type { Lesson } from "./lessons.js";
import { buildTutorInstructions } from "./prompt.js";

export type SessionOverrides = { voice?: string; turnDetection?: TurnDetectionMode };

function buildTurnDetection(mode: TurnDetectionMode) {
  if (mode === "smart_turn") {
    return { type: "smart_turn" };
  }
  return {
    type: "server_vad",
    threshold: config.vadThreshold,
    silence_duration_ms: config.vadSilenceMs
  };
}

/** Session payload for Qwen-Audio Realtime `session.update`. */
export function buildQwenSession(lesson: Lesson, overrides: SessionOverrides = {}, memoryContext = "") {
  return {
    modalities: ["audio", "text"],
    instructions: buildTutorInstructions(lesson, memoryContext),
    voice: overrides.voice ?? config.voice,
    input_audio_format: "pcm",
    output_audio_format: "pcm",
    speech_rate: config.speechRate,
    turn_detection: buildTurnDetection(overrides.turnDetection ?? config.turnDetection)
  };
}

export function buildUpstreamUrl() {
  const url = new URL(config.realtimeWsUrl);
  url.searchParams.set("model", config.realtimeModel);
  return url.toString();
}
