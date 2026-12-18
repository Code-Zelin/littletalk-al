import "dotenv/config";
import WebSocket from "ws";

const key = process.env.TOKEN_PLAN_API_KEY || "";
const model = process.env.REALTIME_MODEL || "qwen-audio-3.0-realtime-plus";
const hosts = [
  "wss://token-plan.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime",
  "wss://token-plan.ap-southeast-1.maas.aliyuncs.com/api-ws/v1/realtime"
];

console.log(JSON.stringify({
  keyPresent: Boolean(key),
  keyLength: key.length,
  keyPrefix: key.slice(0, 6),
  hasWhitespace: /\s/.test(key),
  looksTokenPlan: key.startsWith("sk-sp-")
}, null, 2));

if (!key) process.exit(1);

function probe(base) {
  const url = `${base}?model=${encodeURIComponent(model)}`;
  return new Promise(resolve => {
    const ws = new WebSocket(url, {
      headers: { Authorization: `Bearer ${key}` },
      handshakeTimeout: 12_000
    });
    const done = result => {
      try { ws.close(); } catch { /* ignore */ }
      resolve({ host: base, ...result });
    };
    ws.on("open", () => done({ ok: true, status: 101 }));
    ws.on("unexpected-response", (_req, res) => {
      let body = "";
      res.on("data", chunk => { body += chunk; });
      res.on("end", () => done({ ok: false, status: res.statusCode, body: body.slice(0, 200) }));
    });
    ws.on("error", err => done({ ok: false, status: 0, body: err.message }));
  });
}

const results = [];
for (const host of hosts) results.push(await probe(host));
console.log(JSON.stringify(results, null, 2));
const winner = results.find(r => r.ok);
if (winner) {
  console.log(`\nUSE THIS REALTIME_WS_URL=${winner.host}`);
} else {
  console.log("\nNo host accepted this key. Recheck TOKEN_PLAN_API_KEY (must be sk-sp- from Token Plan).");
}
