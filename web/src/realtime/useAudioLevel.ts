import { useEffect, useRef } from "react";

/**
 * Streams a smoothed 0–1 loudness value for `stream` to `onLevel` on every animation frame.
 * Writes go straight to the callback (usually a CSS variable) so React does not re-render at 60fps.
 */
export function useAudioLevel(
  context: AudioContext | null,
  stream: MediaStream | null,
  onLevel: (level: number) => void
) {
  const onLevelRef = useRef(onLevel);
  onLevelRef.current = onLevel;

  useEffect(() => {
    if (!context || !stream || stream.getAudioTracks().length === 0) {
      onLevelRef.current(0);
      return;
    }

    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);

    const samples = new Float32Array(analyser.fftSize);
    let smoothed = 0;
    let frame = 0;

    const tick = () => {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      const rms = Math.sqrt(sum / samples.length);
      const target = Math.min(1, Math.max(0, (rms - 0.01) * 9));
      // Open quickly, close a little slower, so the mouth does not flicker between syllables.
      smoothed += (target - smoothed) * (target > smoothed ? 0.6 : 0.25);
      onLevelRef.current(smoothed < 0.02 ? 0 : smoothed);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      source.disconnect();
      onLevelRef.current(0);
    };
  }, [context, stream]);
}
