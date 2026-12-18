import type { DebugOverrides } from "../realtime/types";

const VOICES = [
  "longanlingxin",
  "longanlingxi",
  "longanxiaoxin",
  "longanqian",
  "longanlufeng"
] as const;

type Props = {
  open: boolean;
  value: DebugOverrides;
  onChange: (next: DebugOverrides) => void;
};

export function DebugPanel({ open, value, onChange }: Props) {
  if (!open) return null;
  return (
    <aside className="debug-panel">
      <div className="debug-title">Voice lab (Qwen)</div>
      <label>
        Voice
        <select
          value={value.voice ?? "longanlingxin"}
          onChange={event => onChange({ ...value, voice: event.target.value })}
        >
          {VOICES.map(voice => <option key={voice} value={voice}>{voice}</option>)}
        </select>
      </label>
      <label>
        Turn detection
        <select
          value={value.turnDetection ?? "server_vad"}
          onChange={event => onChange({
            ...value,
            turnDetection: event.target.value as DebugOverrides["turnDetection"]
          })}
        >
          <option value="server_vad">server_vad (3s thinking pause)</option>
          <option value="smart_turn">smart_turn (automatic)</option>
        </select>
      </label>
      <p>Needs <code>ALLOW_DEBUG_OVERRIDES=true</code> on the server. Start a new lesson after changing.</p>
    </aside>
  );
}
