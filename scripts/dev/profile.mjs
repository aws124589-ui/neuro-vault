// 用 DevTools 協定錄 N 秒的 CPU 剖析，印出自身耗時最多的函式。
// 用法：node profile.mjs <port> [秒數=3]
const [port, secs = "3"] = process.argv.slice(2);
const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = pages.find((p) => /localhost:1420|tauri.localhost/.test(p.url));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const pending = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (pending.has(m.id)) pending.get(m.id)(m);
});
const send = (method, params) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
await send("Profiler.enable");
await send("Profiler.start");
await new Promise((r) => setTimeout(r, Number(secs) * 1000));
const { result } = await send("Profiler.stop");
const p = result.profile;
const self = new Map();
const dt = (p.endTime - p.startTime) / p.samples.length;
const byId = new Map(p.nodes.map((n) => [n.id, n]));
for (const s of p.samples) {
  const n = byId.get(s);
  const cf = n.callFrame;
  const key = `${cf.functionName || "(anon)"} ${cf.url.split("/").pop().split("?")[0]}:${cf.lineNumber + 1}`;
  self.set(key, (self.get(key) ?? 0) + dt);
}
const total = p.endTime - p.startTime;
[...self].sort((a, b) => b[1] - a[1]).slice(0, 25).forEach(([k, v]) => console.log(`${((v / total) * 100).toFixed(1).padStart(5)}%  ${k}`));
ws.close();
