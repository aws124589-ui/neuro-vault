// 端對端測試的劇本：每一個都在自己的空資料夾裡啟動真正的程式，走完一條最重要的資料路徑。
import fs from "node:fs";
import path from "node:path";
import { TEST_PW, activeTabId, assert, assertEq, fileHas, launch, openDb, tempDir, vaultFile } from "./lib.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 用畫面的「＋ 新增 → 筆記」新增一個節點，打標題與內文（和使用者打字一樣觸發 input 事件） */
async function addNoteByUi(app, title, body) {
  await app.eval(`document.getElementById("btnAdd").click(), 0`);
  await app.until(`document.getElementById("popMenu").classList.contains("show")`);
  const before = await app.eval(`document.getElementById("panelId").textContent`);
  await app.eval(`document.querySelector('#popMenu [data-i="0"]').click(), 0`);
  await app.until(`document.getElementById("panelId").textContent !== ${JSON.stringify(before)} && document.activeElement?.id === "noteTitle"`);
  await app.eval(`(() => {
    const t = document.getElementById("noteTitle");
    t.value = ${JSON.stringify(title)};
    t.dispatchEvent(new Event("input", { bubbles: true }));
    const b = document.getElementById("noteBody");
    b.value = ${JSON.stringify(body)};
    b.dispatchEvent(new Event("input", { bubbles: true }));
    return 0;
  })()`);
}

async function nodesOf(app, tabId) {
  const ns = await app.invoke("nodes_list", { tabId });
  return ns.map((n) => ({ title: n.title, body: n.body })).sort((a, b) => a.title.localeCompare(b.title));
}

export const scenarios = [
  {
    name: "存檔：打完字馬上關掉程式，重開後內容都在",
    async run() {
      const dir = tempDir("save");
      let app = await launch(dir);
      const tab = await activeTabId(app);
      assert(tab, "沒有預設分頁");
      await addNoteByUi(app, "第一個節點", "第一段內文");
      await addNoteByUi(app, "第二個節點", "打完字立刻關閉");
      // 不等 0.4 秒的延遲存檔，直接按關閉
      await app.close();
      app = await launch(dir);
      assertEq(await nodesOf(app, tab), [
        { title: "第一個節點", body: "第一段內文" },
        { title: "第二個節點", body: "打完字立刻關閉" },
      ], "重開後的節點不對");
      await app.close();
      return dir;
    },
  },
  {
    name: "強制結束：寫入中直接結束程式，資料庫沒有壞、重開正常",
    async run() {
      const dir = tempDir("crash");
      let app = await launch(dir);
      const tab = await activeTabId(app);
      // 在畫面裡連續新增節點、改內文（不等它做完），中途強制結束
      await app.eval(`(async () => {
        const I = window.__TAURI_INTERNALS__.invoke;
        window.__e2eDone = 0;
        for (let i = 0; i < 400; i++) {
          const n = await I("node_create", { node: { tab_id: ${JSON.stringify(tab)}, x: i * 3, y: 0, title: "強制結束 " + i, body: "x".repeat(2000) } });
          await I("node_update", { id: n.id, patch: { body: "改過 " + i } });
          window.__e2eDone = i + 1;
        }
      })(), 0`);
      await app.until(`window.__e2eDone >= 40`);
      await app.kill();
      const db = openDb(dir);
      assertEq(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok", "資料庫檢查沒有通過");
      const count = db.prepare("SELECT COUNT(*) AS n FROM nodes WHERE tab_id = ?").get(tab).n;
      // 每個節點都是完整的一筆：建立後的內容要嘛是原本的、要嘛是改過的，不會是一半
      const bad = db.prepare("SELECT COUNT(*) AS n FROM nodes WHERE tab_id = ? AND body <> ? AND body NOT LIKE '改過 %'").get(tab, "x".repeat(2000)).n;
      db.close();
      assert(count >= 40, `強制結束前至少寫了 40 個，資料庫只有 ${count} 個`);
      assertEq(bad, 0, "有寫了一半的節點");
      app = await launch(dir);
      assertEq((await app.invoke("nodes_list", { tabId: tab })).length, count, "重開後畫面讀到的節點數和資料庫不同");
      // 重開後還能正常寫入
      await addNoteByUi(app, "重開後新增", "正常");
      await app.close();
      app = await launch(dir);
      assert((await nodesOf(app, tab)).some((n) => n.title === "重開後新增"), "重開後新增的節點沒有存到");
      await app.close();
      return dir;
    },
  },
  {
    name: "加密：上鎖後資料庫檔裡沒有明文，重開後用密碼解鎖內容完整",
    async run() {
      const dir = tempDir("lock");
      let app = await launch(dir);
      const SECRET = "E2E機密內文甲乙丙";
      const CHAT = "E2E機密對話丁戊己";
      const t = await app.invoke("tab_create", { name: "機密分頁" });
      const a = await app.invoke("node_create", { node: { tab_id: t.id, x: 0, y: 0, title: "機密節點", body: SECRET } });
      const b = await app.invoke("node_create", { node: { tab_id: t.id, x: 100, y: 0, title: "另一個", body: "" } });
      await app.invoke("relation_create", { fromId: a.id, toId: b.id, kind: "related", origin: null });
      const ch = await app.invoke("chat_create", { tabId: t.id, title: "機密的對話" });
      await app.invoke("chat_append", { chatId: ch.id, role: "user", content: CHAT, aiModel: null, files: [] });
      await app.invoke("password_set", { level: "strong", password: TEST_PW });
      await app.invoke("tab_protect", { id: t.id, password: TEST_PW });
      await app.close();

      // 程式關掉後，資料夾裡所有檔案（資料庫、WAL、備份）都找不到明文
      const leaks = [];
      const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) {
            if (e.name !== "webview") walk(p);
          } else if (fileHas(p, SECRET) || fileHas(p, CHAT)) leaks.push(p);
        }
      };
      walk(dir);
      assertEq(leaks, [], "上鎖後還找得到明文");
      assert(fs.existsSync(vaultFile(dir)), "找不到資料庫檔");

      app = await launch(dir);
      const tab = (await app.invoke("tabs_list")).find((x) => x.id === t.id);
      assert(tab?.locked, "重開後分頁不是鎖定狀態");
      assertEq((await app.invoke("nodes_list", { tabId: t.id })).length, 0, "鎖定中卻讀得到節點");
      // 切到這個分頁：顯示鎖定畫面
      await app.eval(`document.querySelector('#tabs .tab[data-id="${t.id}"]').click(), 0`);
      await app.until(`document.body.classList.contains("tab-locked")`);
      // 密碼錯誤不能解鎖
      const wrong = await app.invoke("tab_unlock", { id: t.id, password: "wrong-password-1" }).then(() => "解開了", (e) => String(e));
      assert(wrong !== "解開了", "錯的密碼也解得開");
      await app.invoke("tab_unlock", { id: t.id, password: TEST_PW });
      const ns = await app.invoke("nodes_list", { tabId: t.id });
      assertEq(ns.map((n) => n.body).sort(), ["", SECRET], "解鎖後的內容不對");
      assertEq((await app.invoke("relations_list", { tabId: t.id })).length, 1, "解鎖後的連結不對");
      await app.close();
      return dir;
    },
  },
  {
    name: "加密：已經有分頁解鎖時，永久解除保護、刪除加密分頁仍要密碼",
    async run() {
      const dir = tempDir("stepup");
      const app = await launch(dir);
      const a = await app.invoke("tab_create", { name: "機密甲" });
      const b = await app.invoke("tab_create", { name: "機密乙" });
      await app.invoke("password_set", { level: "strong", password: TEST_PW });
      await app.invoke("tab_protect", { id: a.id, password: TEST_PW });
      await app.invoke("tab_protect", { id: b.id, password: TEST_PW });
      await app.invoke("tab_unlock", { id: a.id, password: TEST_PW });
      const fails = (cmd, args) => app.invoke(cmd, args).then(() => false, () => true);
      // 甲解鎖中，金鑰在記憶體裡：解鎖乙不用密碼（整段期間通用），但高風險操作要
      assert(await fails("tab_unprotect", { id: b.id, password: "" }), "沒有密碼也能解除保護");
      assert(await fails("tab_unprotect", { id: b.id, password: "wrong-password-1" }), "錯的密碼也能解除保護");
      assert(await fails("tab_delete", { id: b.id, password: null }), "沒有密碼也能刪除加密分頁");
      assert(await fails("tab_delete", { id: a.id, password: "wrong-password-1" }), "錯的密碼也能刪除解鎖中的加密分頁");
      assert((await app.invoke("tabs_list")).some((t) => t.id === b.id), "加密分頁被刪掉了");
      // 密碼正確：沒有解鎖的乙也能直接刪除；甲可以解除保護
      await app.invoke("tab_delete", { id: b.id, password: TEST_PW });
      assert(!(await app.invoke("tabs_list")).some((t) => t.id === b.id), "密碼正確卻沒有刪除");
      await app.invoke("tab_unprotect", { id: a.id, password: TEST_PW });
      assert(!(await app.invoke("tabs_list")).find((t) => t.id === a.id)?.locked, "密碼正確卻沒有解除保護");
      await app.close();
      return dir;
    },
  },
  {
    name: "匯出匯入：完整匯出 → 在另一個空的知識庫取代匯入 → 內容一致，加密分頁用備份的密碼還原",
    async run() {
      const dirA = tempDir("export");
      let app = await launch(dirA);
      const tab = await activeTabId(app);
      const n1 = await app.invoke("node_create", { node: { tab_id: tab, x: 0, y: 0, title: "蛋糕", body: "低筋麵粉", color: "#ffc14d" } });
      const n2 = await app.invoke("node_create", { node: { tab_id: tab, x: 150, y: 0, title: "烤箱", body: "180 度" } });
      await app.invoke("relation_create", { fromId: n1.id, toId: n2.id, kind: "related", origin: { created_by: "ai", ai_model: "m", note: "理由", confidence: 0.8 } });
      await app.invoke("tab_set_zone", { id: tab, bx: 1, by: 2, color: "#00e5ff" });
      await app.invoke("attachment_add", {
        attachment: { node_id: n1.id, label: "食譜", kind: "file", uri: "C:\\e2e\\食譜.pdf", title: "食譜.pdf", loc_kind: "page", loc_start: 3, loc_end: 5, loc_anchor: null },
      });
      const ch = await app.invoke("chat_create", { tabId: tab, title: "烘焙討論" });
      await app.invoke("chat_append", { chatId: ch.id, role: "user", content: "要烤多久？", aiModel: null, files: [] });
      await app.invoke("chat_append", { chatId: ch.id, role: "assistant", content: "30 分鐘", aiModel: "m", files: [] });
      const sec = await app.invoke("tab_create", { name: "機密" });
      await app.invoke("node_create", { node: { tab_id: sec.id, x: 0, y: 0, title: "機密", body: "E2E匯出機密" } });
      await app.invoke("password_set", { level: "strong", password: TEST_PW });
      await app.invoke("tab_protect", { id: sec.id, password: TEST_PW });
      const file = await app.invoke("e2e_export");
      assert(!JSON.stringify(file).includes("E2E匯出機密"), "匯出檔裡有加密分頁的明文");
      await app.close();

      const dirB = tempDir("import");
      app = await launch(dirB);
      const before = await app.invoke("e2e_export");
      // 取代匯入有加密分頁的備份：沒有密碼或密碼錯誤就整個不做（§5.7）
      const noPw = await app.invoke("import_apply", { file, mode: "replace" }).then(() => "做了", (e) => String(e));
      assert(noPw.includes("需要備份當時的密碼"), `沒有密碼卻沒有擋下：${noPw}`);
      const wrong = await app.invoke("import_apply", { file, mode: "replace", backupPassword: "wrong-password-1" }).then(() => "做了", (e) => String(e));
      assert(wrong.includes("密碼錯誤"), `密碼錯誤卻沒有擋下：${wrong}`);
      assertEq((await app.invoke("e2e_export")).tabs, before.tabs, "被擋下的匯入改到了資料");
      const rep = await app.invoke("import_apply", { file, mode: "replace", backupPassword: TEST_PW });
      assertEq([rep.skipped ?? [], rep.encrypted], [[], 1], "匯入報告不對");
      const pick = (f) => ({ tabs: f.tabs.map((t) => ({ ...t, updated_at: 0 })), nodes: f.nodes, relations: f.relations, sources: f.sources, attachments: f.attachments, citations: f.citations, chats: f.chats, chat_messages: f.chat_messages, tab_secrets: f.tab_secrets, crypto: f.crypto });
      const after = await app.invoke("e2e_export");
      assertEq(pick(after), pick(file), "匯入後的內容和匯出的不同");
      await app.close();

      // 重開 B：內容有存下來；加密分頁仍要密碼，而且是備份當時的密碼
      app = await launch(dirB);
      assertEq(pick(await app.invoke("e2e_export")), pick(file), "重開後的內容和匯出的不同");
      assert((await app.invoke("tabs_list")).find((t) => t.id === sec.id)?.locked, "還原後的加密分頁不是鎖定狀態");
      await app.invoke("tab_unlock", { id: sec.id, password: TEST_PW });
      assertEq((await app.invoke("nodes_list", { tabId: sec.id })).map((n) => n.body), ["E2E匯出機密"], "還原後解鎖的內容不對");
      await app.close();
      return [dirA, dirB];
    },
  },
  {
    name: "加入加密分頁：目前的知識庫有自己的密碼 → 輸入兩組密碼 → 改用目前的密碼重新加密，資料夾裡沒有明文",
    async run() {
      const CUR = "e2e-current-pass-1357";
      const SECRET = "E2E加入的機密庚辛壬";
      const dirA = tempDir("enc-src");
      let app = await launch(dirA);
      const sec = await app.invoke("tab_create", { name: "備份裡的機密" });
      const a = await app.invoke("node_create", { node: { tab_id: sec.id, x: 0, y: 0, title: "甲", body: SECRET } });
      const b = await app.invoke("node_create", { node: { tab_id: sec.id, x: 100, y: 0, title: "乙", body: "" } });
      await app.invoke("relation_create", { fromId: a.id, toId: b.id, kind: "related", origin: null });
      await app.invoke("password_set", { level: "strong", password: TEST_PW });
      await app.invoke("tab_protect", { id: sec.id, password: TEST_PW });
      const file = await app.invoke("e2e_export");
      await app.close();

      const dir = tempDir("enc-add");
      app = await launch(dir);
      const mine = await app.invoke("tab_create", { name: "原本的機密" });
      await app.invoke("node_create", { node: { tab_id: mine.id, x: 0, y: 0, title: "原本的", body: "原本的內文" } });
      await app.invoke("password_set", { level: "strong", password: CUR });
      await app.invoke("tab_protect", { id: mine.id, password: CUR });
      // 目前有密碼：少了目前的密碼、目前的密碼錯誤都不做
      const noCur = await app.invoke("import_apply", { file, mode: "append", backupPassword: TEST_PW }).then(() => "做了", (e) => String(e));
      assert(noCur.includes("需要目前知識庫的密碼"), `少了目前的密碼卻沒有擋下：${noCur}`);
      const badCur = await app.invoke("import_apply", { file, mode: "append", backupPassword: TEST_PW, currentPassword: "wrong-password-2" }).then(() => "做了", (e) => String(e));
      assert(badCur.includes("密碼錯誤"), `目前的密碼錯誤卻沒有擋下：${badCur}`);
      const rep = await app.invoke("import_apply", { file, mode: "append", backupPassword: TEST_PW, currentPassword: CUR });
      assertEq([rep.encrypted, rep.skipped ?? []], [1, []], "匯入報告不對");
      await app.close();

      // 關掉後資料夾裡找不到加入的明文
      const leaks = [];
      const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) {
            if (e.name !== "webview") walk(p);
          } else if (fileHas(p, SECRET)) leaks.push(p);
        }
      };
      walk(dir);
      assertEq(leaks, [], "加入的加密分頁有明文留在資料夾裡");

      app = await launch(dir);
      const added = (await app.invoke("tabs_list")).find((t) => t.name === "備份裡的機密");
      assert(added?.locked, "加入的加密分頁不是鎖定狀態");
      assert(added.id !== sec.id, "加入的分頁應該換新的 id");
      // 備份的密碼解不開（已經改用目前的密碼），目前的密碼解得開
      const old = await app.invoke("tab_unlock", { id: added.id, password: TEST_PW }).then(() => "解開了", (e) => String(e));
      assert(old !== "解開了", "用備份的密碼也解得開");
      await app.invoke("tab_unlock", { id: added.id, password: CUR });
      assertEq((await app.invoke("nodes_list", { tabId: added.id })).map((n) => n.title + ":" + n.body).sort(), ["乙:", "甲:" + SECRET], "加入的內容不對");
      assertEq((await app.invoke("relations_list", { tabId: added.id })).length, 1, "加入的連結不對");
      await app.invoke("tab_unlock", { id: mine.id, password: null });
      assertEq((await app.invoke("nodes_list", { tabId: mine.id })).map((n) => n.body), ["原本的內文"], "原本的加密分頁壞了");
      await app.close();
      return [dirA, dir];
    },
  },
  {
    name: "匯入加密備份（畫面）：取代時警告目前的加密分頁、密碼錯誤顯示錯誤、取消不動資料；增量匯入輸入兩組密碼",
    async run() {
      const CUR = "e2e-current-pass-2468";
      const dirA = tempDir("ui-src");
      let app = await launch(dirA);
      const sec = await app.invoke("tab_create", { name: "備份裡的機密" });
      await app.invoke("node_create", { node: { tab_id: sec.id, x: 0, y: 0, title: "甲", body: "備份的內文" } });
      await app.invoke("password_set", { level: "strong", password: TEST_PW });
      await app.invoke("tab_protect", { id: sec.id, password: TEST_PW });
      const text = JSON.stringify(await app.invoke("e2e_export"));
      await app.close();

      const dir = tempDir("ui-import");
      app = await launch(dir);
      const mine = await app.invoke("tab_create", { name: "原本的機密" });
      await app.invoke("node_create", { node: { tab_id: mine.id, x: 0, y: 0, title: "原本的", body: "" } });
      await app.invoke("password_set", { level: "strong", password: CUR });
      await app.invoke("tab_protect", { id: mine.id, password: CUR });
      await app.eval(`location.reload(), 0`);
      await sleep(1500);
      await app.until(`!!document.querySelector("#tabs .tab")`);
      // 開檔對話框沒辦法自動操作：讓「讀取匯入檔」直接回傳備份的內容，其他指令照常
      await app.fakeCommand("import_read", ["backup.json", text]);
      const startImport = async () => {
        await app.eval(`document.getElementById("btnMore").click(), 0`);
        await app.until(`document.getElementById("popMenu").classList.contains("show")`);
        await app.eval(`[...document.querySelectorAll("#popMenu [data-i]")].find((e) => e.textContent.trim().startsWith("⇩")).click(), 0`);
        await app.until(`document.getElementById("dlg").classList.contains("show")`);
      };
      const typePw = (pw) => app.eval(`(() => { const t = document.getElementById("pwText"); t.value = ${JSON.stringify(pw)}; t.dispatchEvent(new Event("input", { bubbles: true })); document.getElementById("pwOk").click(); return 0; })()`);
      const tabsNow = async () => (await app.invoke("tabs_list")).map((t) => t.name).sort();
      const before = await tabsNow();

      // 1. 取代：確認框警告目前的加密分頁 → 備份密碼錯誤顯示錯誤 → 取消，資料不動
      await startImport();
      const msg = await app.eval(`document.getElementById("dlgMsg").textContent`);
      assert(msg.includes("1 個加密分頁（原本的機密）"), `取代的確認框沒有警告目前的加密分頁：${msg}`);
      await app.eval(`document.getElementById("dlgOk").click(), 0`);
      await app.until(`document.getElementById("pwDlg").classList.contains("show")`);
      assert((await app.eval(`document.getElementById("pwSub").textContent`)).includes("還原成備份當時的密碼"), "取代時沒有說明密碼會還原");
      await typePw("wrong-password-3");
      await app.until(`document.getElementById("pwErr").textContent.includes("密碼錯誤")`);
      await app.eval(`document.getElementById("pwCancel").click(), 0`);
      await app.until(`!document.getElementById("pwDlg").classList.contains("show")`);
      await sleep(500);
      assertEq(await tabsNow(), before, "取消後資料被改了");

      // 2. 增量匯入：備份的密碼 → 目前的密碼 → 報告
      await startImport();
      await app.eval(`document.getElementById("dlgAlt").click(), 0`);
      await app.until(`document.getElementById("pwDlg").classList.contains("show") && document.getElementById("pwTitle").textContent.includes("備份")`);
      await typePw(TEST_PW);
      await app.until(`document.getElementById("pwTitle").textContent.includes("目前")`);
      await typePw(CUR);
      await app.until(`document.getElementById("dlg").classList.contains("show") && document.getElementById("dlgTitle").textContent.includes("匯入完成")`, 20000);
      const report = await app.eval(`document.getElementById("dlgMsg").textContent`);
      assert(report.includes("1 個是加密分頁，維持鎖定"), `報告沒有寫加密分頁：${report}`);
      await app.eval(`document.getElementById("dlgOk").click(), 0`);
      const added = (await app.invoke("tabs_list")).find((t) => t.name === "備份裡的機密");
      assert(added?.locked, "匯入的加密分頁不是鎖定狀態");
      await app.invoke("tab_unlock", { id: added.id, password: CUR });
      assertEq((await app.invoke("nodes_list", { tabId: added.id })).map((n) => n.body), ["備份的內文"], "匯入的內容不對");
      await app.close();
      return [dirA, dir];
    },
  },
  {
    name: "背包移動：右鍵框選 → 放進背包（移動）→ 換分頁放下 → 重開後原分頁沒有、新分頁有",
    async run() {
      const dir = tempDir("backpack");
      let app = await launch(dir);
      const from = await activeTabId(app);
      const to = (await app.invoke("tab_create", { name: "目的地" })).id;
      const ids = [];
      for (const [i, title] of ["一", "二", "三"].entries()) ids.push((await app.invoke("node_create", { node: { tab_id: from, x: i * 88, y: 0, title, body: "內文" + title } })).id);
      await app.invoke("relation_create", { fromId: ids[0], toId: ids[1], kind: "related", origin: null });
      await app.invoke("relation_create", { fromId: ids[1], toId: ids[2], kind: "related", origin: null });
      // 重新載入讓畫面讀到新節點
      await app.eval(`location.reload(), 0`);
      await sleep(1500);
      await app.until(`!!document.querySelector("#tabs .tab")`);
      await app.until(`document.querySelector("#tabs .tab.on")?.dataset.id === ${JSON.stringify(from)}`);
      await sleep(800);
      // 右鍵拖曳框住整個畫布
      const [w, h] = await app.eval(`[innerWidth, innerHeight]`);
      await rdrag(app, 20, 200, w - 120, h - 200);
      await app.until(`document.querySelector("#pickBar .pk-n")?.textContent.includes("3")`);
      await app.eval(`document.querySelector('#pickBar [data-pk="bagMove"]').click(), 0`);
      await app.until(`!!document.getElementById("bpBtn") && getComputedStyle(document.getElementById("bpBtn")).display !== "none"`);
      // 換到目的地分頁，打開背包、放下
      await app.eval(`document.querySelector('#tabs .tab[data-id="${to}"]').click(), 0`);
      await app.until(`document.querySelector("#tabs .tab.on")?.dataset.id === ${JSON.stringify(to)}`);
      await app.eval(`document.getElementById("bpBtn").click(), 0`);
      await app.until(`!!document.querySelector('#bpBox [data-bp="drop"]')`);
      await app.eval(`document.querySelector('#bpBox [data-bp="drop"]').click(), 0`);
      await app.until(`document.getElementById("net").classList.contains("placing")`);
      await app.click(Math.round(w / 2), Math.round(h / 2));
      await app.until(`!document.getElementById("net").classList.contains("placing")`);
      await sleep(1500);
      await app.close();

      app = await launch(dir);
      assertEq((await app.invoke("nodes_list", { tabId: from })).length, 0, "原分頁還有節點");
      const moved = await app.invoke("nodes_list", { tabId: to });
      assertEq(moved.map((n) => n.title + ":" + n.body).sort(), ["一:內文一", "三:內文三", "二:內文二"], "目的地分頁的節點不對");
      assertEq((await app.invoke("relations_list", { tabId: to })).length, 2, "連結沒有跟著搬");
      await app.close();
      return dir;
    },
  },
];

/** 真實的右鍵拖曳（多選的框） */
async function rdrag(app, x1, y1, x2, y2) {
  const send = app.cdp;
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x1, y: y1, button: "right", buttons: 0 });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: x1, y: y1, button: "right", buttons: 2, clickCount: 1 });
  for (let i = 1; i <= 8; i++) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x1 + ((x2 - x1) * i) / 8, y: y1 + ((y2 - y1) * i) / 8, button: "right", buttons: 2 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x2, y: y2, button: "right", buttons: 0, clickCount: 1 });
}
