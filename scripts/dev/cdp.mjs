// 透過 WebView2 的 DevTools 協定，在 Tauri 視窗裡依序執行 JS 並印出結果。
// 用法：node cdp.mjs <port> "<js 1>" "<js 2>" ...
const [port, ...exprs] = process.argv.slice(2);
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
const send = (method, params) =>
  new Promise((r) => {
    pending.set(++id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
const fs = await import("node:fs");
for (const expr of exprs) {
  if (expr.startsWith("shotclip:")) {
    // shotclip:x,y,w,h,scale=檔名
    const [box, file] = expr.slice(9).split("=");
    const [x, y, width, height, scale] = box.split(",").map(Number);
    const r = await send("Page.captureScreenshot", { format: "png", clip: { x, y, width, height, scale } });
    fs.writeFileSync(file, Buffer.from(r.result.data, "base64"));
    console.log("截圖 → " + file);
    continue;
  }
  if (expr.startsWith("shot:")) {
    const r = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(expr.slice(5), Buffer.from(r.result.data, "base64"));
    console.log(`截圖 → ${expr.slice(5)}`);
    continue;
  }
  if (expr.startsWith("drag:")) {
    // drag:<js 回傳 [x1,y1,x2,y2] 的運算式>，以真實滑鼠事件拖曳
    const r = await send("Runtime.evaluate", { expression: expr.slice(5), returnByValue: true });
    const [x1, y1, x2, y2] = r.result.result.value;
    const m = (type, x, y) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
    await m("mouseMoved", x1, y1);
    await m("mousePressed", x1, y1);
    for (let i = 1; i <= 10; i++) await m("mouseMoved", x1 + ((x2 - x1) * i) / 10, y1 + ((y2 - y1) * i) / 10);
    await new Promise((res) => setTimeout(res, 400));
    await m("mouseReleased", x2, y2);
    console.log(`拖曳 (${x1},${y1}) → (${x2},${y2})`);
    continue;
  }
  if (expr.startsWith("setvar:")) {
    // setvar:<變數名>=<檔案路徑>：把檔案內容放到 window[變數名]
    const [name, file] = expr.slice(7).split("=");
    await send("Runtime.evaluate", { expression: `window[${JSON.stringify(name)}] = ${JSON.stringify(fs.readFileSync(file, "utf8"))}; 1` });
    console.log(`已載入 ${file} → window.${name}`);
    continue;
  }
  if (expr === "key:paste") {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "v", code: "KeyV", modifiers: 2, windowsVirtualKeyCode: 86, commands: ["paste"] });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "v", code: "KeyV", modifiers: 2, windowsVirtualKeyCode: 86 });
    console.log("貼上");
    continue;
  }
  if (expr.startsWith("wait:")) {
    await new Promise((r) => setTimeout(r, +expr.slice(5)));
    continue;
  }
  const res = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
  const out = res.result?.exceptionDetails ? `例外：${res.result.exceptionDetails.exception?.description}` : res.result?.result?.value;
  console.log(JSON.stringify(out));
}
ws.close();
