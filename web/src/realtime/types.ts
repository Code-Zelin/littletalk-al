export type SessionStatus = "idle" | "connecting" | "live" | "reconnecting" | "ending" | "ended" | "error";

export type AvatarState = "idle" | "listening" | "thinking" | "speaking";

export type Line = {
  id: string;
  speaker: "Emma" | "You";
  text: string;
  pending?: boolean;
  interrupted?: boolean;
};

export type ErrorKind =
  | "mic_denied"
  | "mic_missing"
  | "mic_busy"
  | "quota_exceeded"
  | "rate_limited"
  | "server_config"
  | "network"
  | "connection_lost"
  | "unknown";

export type TutorError = { kind: ErrorKind; message: string };

export type Usage = {
  inputAudioTokens: number;
  inputTextTokens: number;
  cachedTokens: number;
  outputAudioTokens: number;
  outputTextTokens: number;
};

export type SessionMetrics = {
  connectMs: number | null;
  firstAudioMs: number | null;
  latenciesMs: number[];
  reconnects: number;
  usage: Usage;
};

export type DebugOverrides = { voice?: string; turnDetection?: "smart_turn" | "server_vad" };
