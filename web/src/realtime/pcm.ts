/** Convert Float32 samples in [-1, 1] to little-endian Int16 PCM bytes. */
export function floatTo16BitPcm(input: Float32Array): ArrayBuffer {
  const buffer = new ArrayBuffer(input.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < input.length; i++) {
    const sample = Math.max(-1, Math.min(1, input[i]));
    view.setInt16(i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return buffer;
}

export function int16ToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToInt16(base64: string): Int16Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Int16Array(bytes.buffer);
}

/** Linear downsample from `fromRate` to `toRate`. */
export function downsample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const length = Math.floor(input.length / ratio);
  const output = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(Math.floor((i + 1) * ratio), input.length);
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    output[i] = sum / Math.max(1, end - start);
  }
  return output;
}

/**
 * Captures microphone PCM at 16 kHz mono and posts base64 chunks via `onChunk`.
 * Uses ScriptProcessor for broad browser support (fine for a tutor prototype).
 */
export function startMicCapture(
  context: AudioContext,
  stream: MediaStream,
  onChunk: (base64Pcm: string) => void
) {
  const source = context.createMediaStreamSource(stream);
  const processor = context.createScriptProcessor(4096, 1, 1);
  const mute = context.createGain();
  mute.gain.value = 0;

  processor.onaudioprocess = event => {
    const input = event.inputBuffer.getChannelData(0);
    const pcm16k = downsample(input, context.sampleRate, 16_000);
    onChunk(int16ToBase64(floatTo16BitPcm(pcm16k)));
  };

  source.connect(processor);
  processor.connect(mute);
  mute.connect(context.destination);

  return () => {
    processor.onaudioprocess = null;
    try { processor.disconnect(); } catch { /* ignore */ }
    try { source.disconnect(); } catch { /* ignore */ }
    try { mute.disconnect(); } catch { /* ignore */ }
  };
}

/** Queues 24 kHz Int16 PCM and plays it through an AudioContext, exposing a MediaStream for analysers. */
export class PcmPlayer {
  readonly stream: MediaStream;
  private readonly context: AudioContext;
  private readonly destination: MediaStreamAudioDestinationNode;
  private gain: GainNode;
  private nextTime = 0;
  private active = 0;
  private generation = 0;

  constructor(context: AudioContext) {
    this.context = context;
    this.destination = context.createMediaStreamDestination();
    this.gain = context.createGain();
    this.gain.connect(context.destination);
    this.gain.connect(this.destination);
    this.stream = this.destination.stream;
  }

  get playing() {
    return this.active > 0;
  }

  enqueue(int16: Int16Array) {
    if (int16.length === 0) return;
    const floats = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) floats[i] = int16[i] / 0x8000;

    const buffer = this.context.createBuffer(1, floats.length, 24_000);
    buffer.copyToChannel(floats, 0);

    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.gain);
    const gen = this.generation;

    const startAt = Math.max(this.context.currentTime + 0.02, this.nextTime);
    source.start(startAt);
    this.nextTime = startAt + buffer.duration;
    this.active += 1;
    source.onended = () => {
      if (gen !== this.generation) return;
      this.active = Math.max(0, this.active - 1);
    };
  }

  /** Drop queued audio immediately (barge-in). */
  flush() {
    this.generation += 1;
    this.active = 0;
    this.nextTime = this.context.currentTime;
    try { this.gain.disconnect(); } catch { /* ignore */ }
    this.gain = this.context.createGain();
    this.gain.connect(this.context.destination);
    this.gain.connect(this.destination);
  }

  async unlock() {
    if (this.context.state === "suspended") await this.context.resume();
  }
}
