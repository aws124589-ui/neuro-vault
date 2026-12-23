// node dbl.mjs <port> <x> <y>：真正的雙擊（clickCount 1 再 2）
const [port, x, y] = process.argv.slice(2).map(Number);
const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(pages.find((p) => /localhost:1420|tauri.localhost/.test(p.url)).webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const send = (method, params) => new Promise((r) => { const my = ++id; ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id === my) r(m); }); ws.send(JSON.stringify({ id: my, method, params })); });
const ev = (type, n, buttons) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: n });
await ev("mouseMoved", 0, 0); await ev("mousePressed", 1, 1); await ev("mouseReleased", 1, 0); await ev("mousePressed", 2, 1); await ev("mouseReleased", 2, 0);
console.log("dbl", x, y); process.exit(0);
