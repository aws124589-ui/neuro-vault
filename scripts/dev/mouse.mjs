// node mouse.mjs <port> click <x> <y> <mods> | drag <x1> <y1> <x2> <y2> <mods> | key <key>
// mods：CDP 修飾鍵位元（Ctrl=2、Shift=8）
const [port, kind, ...a] = process.argv.slice(2);
const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(pages.find((p) => /localhost:1420|tauri.localhost/.test(p.url)).webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const send = (method, params) => new Promise((r) => { const my = ++id; ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id === my) r(m); }); ws.send(JSON.stringify({ id: my, method, params })); });
const ev = (type, x, y, modifiers, buttons) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1, modifiers });
if (kind === "click") {
  const [x, y, m] = a.map(Number);
  await ev("mouseMoved", x, y, m, 0); await ev("mousePressed", x, y, m, 1); await ev("mouseReleased", x, y, m, 0);
} else if (kind === "rclick") {
  const [x, y] = a.map(Number);
  const r = (type, buttons) => send("Input.dispatchMouseEvent", { type, x, y, button: "right", buttons, clickCount: 1 });
  await r("mouseMoved", 0); await r("mousePressed", 2); await r("mouseReleased", 0);
} else if (kind === "rdrag") {
  const [x1, y1, x2, y2, m] = a.map(Number);
  const r = (type, x, y, buttons) => send("Input.dispatchMouseEvent", { type, x, y, button: "right", buttons, clickCount: 1, modifiers: m || 0 });
  await r("mouseMoved", x1, y1, 0); await r("mousePressed", x1, y1, 2);
  for (let i = 1; i <= 10; i++) await r("mouseMoved", x1 + ((x2 - x1) * i) / 10, y1 + ((y2 - y1) * i) / 10, 2);
  await r("mouseReleased", x2, y2, 0);
} else if (kind === "drag") {
  const [x1, y1, x2, y2, m] = a.map(Number);
  await ev("mouseMoved", x1, y1, m, 0); await ev("mousePressed", x1, y1, m, 1);
  for (let i = 1; i <= 10; i++) await ev("mouseMoved", x1 + ((x2 - x1) * i) / 10, y1 + ((y2 - y1) * i) / 10, m, 1);
  await ev("mouseReleased", x2, y2, m, 0);
} else if (kind === "key") {
  const vk = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Delete: 46, Backspace: 8 }[a[0]];
  const base = vk ? { key: a[0], code: a[0], windowsVirtualKeyCode: vk } : { key: a[0], text: a[0] };
  await send("Input.dispatchKeyEvent", { type: vk ? "rawKeyDown" : "keyDown", ...base });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}
console.log("ok", kind, a.join(" "));
process.exit(0);
