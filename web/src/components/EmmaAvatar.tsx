import { useCallback, useRef } from "react";
import { useAudioLevel } from "../realtime/useAudioLevel";
import type { AvatarState } from "../realtime/types";

type Props = {
  state: AvatarState;
  audioContext: AudioContext | null;
  remoteStream: MediaStream | null;
};

const CAPTIONS: Record<AvatarState, string> = {
  idle: "Emma is ready!",
  listening: "Emma is listening…",
  thinking: "Emma is thinking…",
  speaking: "Emma is talking…"
};

export function EmmaAvatar({ state, audioContext, remoteStream }: Props) {
  const stageRef = useRef<HTMLDivElement>(null);

  const onLevel = useCallback((level: number) => {
    stageRef.current?.style.setProperty("--mouth-open", level.toFixed(3));
  }, []);

  useAudioLevel(state === "speaking" ? audioContext : null, state === "speaking" ? remoteStream : null, onLevel);

  return (
    <div ref={stageRef} className={`avatar-stage is-${state}`} style={{ ["--mouth-open" as string]: 0 }}>
      <div className="sparkle s1">✦</div>
      <div className="sparkle s2">✧</div>
      <div className="avatar-halo" />
      <div className="emma">
        <div className="hair-back" />
        <div className="face">
          <div className="hair-top" />
          <div className="bang" />
          <div className="eyes"><i /><i /></div>
          <div className="cheeks"><i /><i /></div>
          <div className="mouth" />
        </div>
        <div className="neck" />
        <div className="body"><div className="collar" /><div className="button-dot" /></div>
      </div>
      <div className="avatar-caption">
        <span className={`online-dot ${state === "listening" || state === "speaking" ? "live" : ""}`} />
        {CAPTIONS[state]}
      </div>
    </div>
  );
}
