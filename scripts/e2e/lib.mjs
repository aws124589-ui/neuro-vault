// 端對端測試的共用工具：啟動測試用的程式、透過 DevTools 協定操作畫面、關閉或強制結束、直接讀資料庫檔。
// 程式跑在獨立的資料夾（環境變數 NEUROVAULT_TEST_DIR，只有開發版認得），不碰使用者真正的知識庫。
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const EXE = path.join(ROOT, "src-tauri", "target-e2e", "debug", "neurovault.exe");
/** 測試用的密碼（只用在測試資料夾裡的知識庫） */
export const TEST_PW = "e2e-test-pass-2468";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let nextPort = Number(process.env.E2E_PORT) || 9330; // run scenarios side by side by giving each process its own range
/** 啟動過的程式（劇本失敗時由 run.mjs 全部強制結束） */
export const launched = [];

/** 建立一個空的測試資料夾 */
export function tempDir(name) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `nv-e2e-${name}-`));
  // 第一次啟動的「AI 安裝引導」會擋住畫布：先記成看過了
  fs.mkdirSync(path.join(d, "config"), { recursive: true });
  fs.writeFileSync(path.join(d, "config", "settings.json"), JSON.stringify({ lang: "zh-TW", aiSetupSeen: true }));
  return d;
}

export function vaultFile(dir) {
  return path.join(dir, "data", "vault", "vault.db");
}

/** 直接開資料庫檔（程式關掉之後才讀）；回傳 DatabaseSync */
export function openDb(dir) {
  return new DatabaseSync(vaultFile(dir), { readOnly: true });
}

/** 啟動程式，等到畫面載入完成。回傳操作用的物件 */
export async function launch(dir) {
  if (!fs.existsSync(EXE)) throw new Error(`找不到測試用的程式：${EXE}\n先執行 npm run e2e:build`);
  const port = nextPort++;
  const child = spawn(EXE, [], {
    env: {
      ...process.env,
      NEUROVAULT_TEST_DIR: dir,
      // WebView2 的資料也放在測試資料夾，和使用者開著的程式分開
      WEBVIEW2_USER_DATA_FOLDER: path.join(dir, "webview"),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
    },
    stdio: "ignore",
  });
  let exited = false;
  child.on("exit", () => (exited = true));
  let page;
  for (let i = 0; i < 150 && !page; i++) {
    await sleep(200);
    if (exited) throw new Error("程式啟動後馬上結束了");
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      page = list.find((p) => /tauri\.localhost|localhost:1420/.test(p.url));
    } catch {
      // 偵錯埠還沒開
    }
  }
  if (!page) throw new Error("等不到程式的畫面");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.addEventListener("open", r);
    ws.addEventListener("error", j);
  });
  let id = 0;
  const pending = new Map();
  /** 攔截的指令：名稱 → 要回傳的值 */
  const fakes = new Map();
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    } else if (m.method === "Fetch.requestPaused") void answerFake(m.params);
  });
  // Tauri 的指令是 fetch POST 到 http://ipc.localhost/<指令>（自訂標頭會先送 OPTIONS 預檢）
  const answerFake = async ({ requestId, request }) => {
    const cmd = decodeURIComponent(new URL(request.url).pathname.slice(1));
    if (!fakes.has(cmd)) return send("Fetch.continueRequest", { requestId });
    const cors = [
      { name: "Access-Control-Allow-Origin", value: request.headers.Origin ?? "*" },
      { name: "Access-Control-Allow-Headers", value: "*" },
      { name: "Access-Control-Allow-Methods", value: "POST, OPTIONS" },
      { name: "Access-Control-Expose-Headers", value: "Tauri-Response" },
    ];
    if (request.method === "OPTIONS") return send("Fetch.fulfillRequest", { requestId, responseCode: 204, responseHeaders: cors });
    const body = Buffer.from(JSON.stringify(fakes.get(cmd)), "utf8").toString("base64");
    return send("Fetch.fulfillRequest", {
      requestId,
      responseCode: 200,
      responseHeaders: [...cors, { name: "Content-Type", value: "application/json" }, { name: "Tauri-Response", value: "ok" }],
      body,
    });
  };
  ws.addEventListener("error", () => {});
  const send = (method, params) =>
    new Promise((r) => {
      pending.set(++id, r);
      ws.send(JSON.stringify({ id, method, params }));
    });

  const app = {
    dir,
    child,
    /** 直接送 DevTools 協定的指令 */
    cdp: send,
    /** 讓後端指令 cmd 直接回傳 value（攔截網路層；用在開檔對話框這類沒辦法自動操作的指令） */
    async fakeCommand(cmd, value) {
      fakes.set(cmd, value);
      await send("Fetch.enable", { patterns: [...fakes.keys()].map((c) => ({ urlPattern: `*ipc.localhost/${c}*` })) });
    },
    /** 在畫面裡執行 JS（可以 await），回傳結果 */
    async eval(expr) {
      const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.result?.exceptionDetails) throw new Error(`執行失敗：${r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text}\n${expr.slice(0, 200)}`);
      return r.result?.result?.value;
    },
    /** 呼叫後端指令 */
    async invoke(cmd, args = {}) {
      const r = await app.eval(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)}).then((ok) => ({ ok }), (err) => ({ err: String(err) }))`);
      if (r && "err" in r) throw new Error(`${cmd} 失敗：${r.err}`);
      return r?.ok;
    },
    /** 按鍵（送到 window 的 keydown，和使用者按鍵走同一個處理） */
    key(key, { ctrl = false, shift = false } = {}) {
      return app.eval(`window.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, ctrlKey: ${ctrl}, shiftKey: ${shift}, bubbles: true })), 0`);
    },
    /** 真實的滑鼠點擊（畫面座標） */
    async click(x, y, button = "left") {
      const ev = (type, buttons) => send("Input.dispatchMouseEvent", { type, x, y, button, buttons, clickCount: 1 });
      await ev("mouseMoved", 0);
      await ev("mousePressed", button === "left" ? 1 : 2);
      await ev("mouseReleased", 0);
    },
    /** 等到條件成立（JS 運算式回傳 truthy） */
    async until(expr, ms = 10000) {
      for (let t = 0; t < ms; t += 100) {
        if (await app.eval(expr).catch(() => false)) return;
        await sleep(100);
      }
      throw new Error(`等不到：${expr}`);
    },
    /** 像使用者按視窗的關閉鈕（送 WM_CLOSE），等程式自己結束 */
    async close(ms = 15000) {
      ws.close();
      execFileSync("taskkill", ["/PID", String(child.pid)], { stdio: "ignore" });
      for (let t = 0; t < ms && !exited; t += 100) await sleep(100);
      if (!exited) {
        app.kill();
        throw new Error("關閉後程式沒有結束");
      }
    },
    /** 強制結束（模擬當機、斷電），不給程式任何收尾的機會 */
    kill() {
      try {
        ws.close();
      } catch {
        // 已經關了
      }
      try {
        execFileSync("taskkill", ["/F", "/T", "/PID", String(child.pid)], { stdio: "ignore" });
      } catch {
        // 已經結束了
      }
      return waitExit();
    },
  };
  const waitExit = async () => {
    for (let t = 0; t < 10000 && !exited; t += 100) await sleep(100);
    // WebView2 的子程序放開資料夾需要一點時間
    await sleep(800);
  };
  launched.push(app);
  // 畫面的分頁列畫好才算載入完成
  await app.until(`!!document.querySelector("#tabs .tab")`, 20000);
  return app;
}

export function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

export function assertEq(actual, expected, msg) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg}\n  實際：${a}\n  預期：${e}`);
}

/** 目前分頁的 id（畫面上選中的分頁） */
export function activeTabId(app) {
  return app.eval(`document.querySelector("#tabs .tab.on")?.dataset.id ?? null`);
}

/** 檔案裡有沒有這段文字（UTF-8；資料庫、WAL 都要查） */
export function fileHas(file, text) {
  if (!fs.existsSync(file)) return false;
  return fs.readFileSync(file).includes(Buffer.from(text, "utf8"));
}

export function removeDir(dir) {
  for (let i = 0; i < 10; i++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      // WebView2 還沒放開檔案
      execFileSync("powershell", ["-NoProfile", "-Command", "Start-Sleep -Milliseconds 500"]);
    }
  }
}
