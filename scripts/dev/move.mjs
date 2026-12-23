// node move.mjs <port> <x> <y>：只移動滑鼠
const [port, x, y] = process.argv.slice(2).map(Number);
const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(pages.find((p) => /localhost:1420|tauri.localhost/.test(p.url)).webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
ws.send(JSON.stringify({ id: 1, method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x, y } }));
await new Promise((r) => ws.addEventListener("message", r));
process.exit(0);
