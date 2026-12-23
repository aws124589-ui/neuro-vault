import "@fontsource/orbitron/500.css";
import "@fontsource/orbitron/700.css";
import "@fontsource/orbitron/900.css";
import "@fontsource/share-tech-mono/400.css";
import "./styles/base.css";
import "./styles/glyphs.css";
import "./styles/hud.css";
import "./styles/toolbar.css";
import "./styles/tabs.css";
import "./styles/panel.css";
import "./styles/node-panel.css";
import "./styles/menu.css";
import "./styles/markdown.css";
import "./styles/dialog.css";
import "./styles/overview.css";
import "./styles/note-mode.css";
import "./styles/settings.css";
import "./styles/assistant.css";
import "./styles/code-hl.css";
import "./styles/theme-light.css";

import { createGraphEditor } from "./app/graph-editor";
import { QUESTION } from "./core/problem";
import { editorState } from "./state/editor";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { flushSettings, initSettingsPersistence } from "./state/persist-settings";
import { ask, dialogOpen, initDialog } from "./ui/dialog";
import { closeZoneMenu, initZoneMenu, zoneMenuOpen } from "./ui/zone-menu";
import { $, isTyping } from "./ui/dom";
import { initHud, setStats } from "./ui/hud";
import { initIndexList } from "./ui/index-list";
import { initPreviewResize } from "./ui/preview-resize";
import { initModes, setMode } from "./ui/modes";
import { initNodePanel } from "./ui/node-panel";
import { initAiZone } from "./ui/ai-zone";
import { initPanel } from "./ui/panel";
import { closeSettings, initSettingsPage, openSettings, registerSection, settingsOpen } from "./ui/settings-page";
import { initAiReady, needAiHint } from "./ui/ai-ready";
import { applyI18n, LANGS, lang, onLangChange, setLang, t as tr } from "./i18n";
import { initCoords } from "./ui/coords";
import { renderShell } from "./ui/shell";
import { activeTab, closeTabMenu, initTabs, refreshTabs, reloadActive, switchTo, tabMenuOpen } from "./ui/tabs";
import { exportJson, importJson, type TransferHooks } from "./io/transfer-ui";
import { initLockFlow, lockAllTabs, lockStatus, refreshLockStatus, unlockTab } from "./app/lock-flow";
import { initLockManager, showLockManager } from "./ui/lock-manager";
import { initPasswordPrompt } from "./ui/password-prompt";
import { initAiSettings, showAiSettings } from "./ui/ai-settings";
import { closeDocImport, docImportOpen, initDocImport, openDocImport, startDocImport } from "./ui/doc-import";
import { closePdfViewer, initPdfViewer, pdfViewerOpen } from "./ui/pdf-viewer";
import { closeQa, initQa, openQa, qaOpen, requestCloseQa, resetQa } from "./ui/qa-panel";
import { closePopMenu, initPopMenu, openPopMenu, openPopMenuAt, popMenuOpen } from "./ui/pop-menu";
import { initDrafts, removePickedDraft } from "./ui/draft-list";
import { attachToChat, chatOpen, closeChat, initChat, openChat, openChatAt, refreshChat, resetChat } from "./ui/chat-panel";
import { chatImportOpen, closeChatImport, initChatImport, loadChatExport, openChatImport } from "./ui/chat-import";
import { isChatExportName } from "./io/chat-import";
import { initChatOrganize, organizeChats } from "./ui/chat-organize";
import { closeOverview, fillShort, initOverview, openOverview, overviewOpen, refreshOverview } from "./ui/overview";
import { closeNote, initNoteMode, noteKey, noteOpen, openNote, refreshNote } from "./ui/note-mode";
import { orderNodes } from "./ui/index-list";
import { initTutor, resetTutor } from "./ui/tutor";
import { initPickBar } from "./ui/pick-bar";
import { addPicked, backpackCloseOk, initBackpack } from "./ui/backpack";
import { closeFilter, filterOpen, initFilter, refreshFilter } from "./ui/filter-box";
import { closeCluster, clusterOpen, initCluster, openCluster } from "./ui/cluster";
import { closeVecLink, initVecLink, openVecLink, vecLinkOpen } from "./ui/vec-link";
import { aiSetupOpen, closeAiSetup, initAiSetup, maybeOpenAiSetup, openAiSetup } from "./ui/ai-setup";
import { closeKbSetup, initKbSetup, kbSetupOpen } from "./ui/kb-setup";
import { autoFilesOpen, closeAutoFiles, initAutoFiles, openAutoFiles } from "./ui/auto-files";
import { closeTabManager, initTabManager, openTabManager, tabManagerOpen } from "./ui/tab-manager";
import { closeTabMerge, initTabMerge, tabMergeOpen } from "./ui/tab-merge";
import { closeKbManager, initKbManager, kbManagerOpen, openKbManager } from "./ui/kb-manager";
import { closeLibrary, initLibrary, libraryOpen, openLibrary } from "./ui/library";
import { closeRulesAi, initRulesAi, rulesAiOpen } from "./ui/rules-ai";
import { autoOpen, autoRunning, closeAuto, initAuto, openAuto } from "./ui/auto-run";
import { forgetTab, isAuthorized } from "./auto/authorize";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { allTabs, deleteTabs, duplicateTab, moveTabTo, renameTab } from "./ui/tabs";
import * as api from "./data/api";
import { settings } from "./state/settings";
import { closeSearch, initSearch, openSearch, searchOpen } from "./ui/search";
import { initQuickBar, type QuickAction, showQuickSettings } from "./ui/quick-bar";
import type { ActionId } from "./app/registry-ids";
import { addTab } from "./ui/tabs";
import { initTheme, toggleLightDark } from "./theme/apply";
import { initThemeSettings } from "./ui/theme-settings";
import { initPromptSettings } from "./ui/prompt-settings";
import { initAiFeatures } from "./ui/ai-features";
import { initChatSettings } from "./ui/chat-settings";
import { chatViewerOpen, closeChatViewer, initChatViewer, openChatViewer } from "./ui/chat-viewer";
import { addChatNodes } from "./app/chat-nodes";
import { initKbSettings } from "./ui/kb-settings";
import { kbStateOf, kbWriteNode, onKbChange, refreshKb } from "./ui/kb";
import { initKbCite, passageNode } from "./ui/kb-cite";
import { kbSync } from "./ui/kb-import";
import { isSealedNode } from "./data/types";
import { initHelpSettings } from "./ui/help-settings";
import { initTour, startTour } from "./ui/tour";
import { assistOpen, closeAssist, initAssistant, toggleAssist } from "./ui/assistant";
import { colorName } from "./ui/assist-ops";
import { activeLabel, aiOff, aiReady, kbReady } from "./ai/client";
import { embedNodes } from "./ui/node-vectors";
import { modeState } from "./state/mode";
import { makeCornerResizable, makeResizable } from "./ui/dlg-resize";
import { sfx } from "./ui/sound";
import { startGlyphs } from "./ui/glyphs";
import { toast } from "./ui/toast";


await initSettingsPersistence();
setLang(settings.get().lang);
renderShell($("app"));
initTheme();
applyI18n();
// 介面上的 emoji 換成自己畫的線條圖示（跟著主題變色）
startGlyphs();
settings.subscribe((s) => setLang(s.lang));
// ---- 工具列收合（AI 助手右邊的 ‹ ›） ----
function applyFold(fold: boolean) {
  document.body.classList.toggle("tb-folded", fold);
  const b = $("btnFold");
  b.textContent = fold ? "›" : "‹";
  b.title = tr(fold ? "tb.unfold.title" : "tb.fold.title");
}
settings.subscribe((s) => applyFold(s.tbFold));
onLangChange(() => applyFold(settings.get().tbFold));
applyFold(settings.get().tbFold);
$("btnFold").addEventListener("click", () => settings.set({ tbFold: !settings.get().tbFold }));
// ---- 右下角快捷鍵說明的收合 ----
function applyHintFold(fold: boolean) {
  document.body.classList.toggle("hint-folded", fold);
  const b = $("btnHint");
  b.textContent = fold ? "⌃" : "⌄";
  b.title = tr(fold ? "hint.unfold.title" : "hint.fold.title");
}
settings.subscribe((s) => applyHintFold(s.hintFold));
onLangChange(() => applyHintFold(settings.get().hintFold));
applyHintFold(settings.get().hintFold);
$("btnHint").addEventListener("click", () => settings.set({ hintFold: !settings.get().hintFold }));
// 工具列長到右下角（按鈕多、視窗窄、換行）時，快捷鍵說明整個往上移到工具列上方，不重疊
{
  const tb = document.querySelector<HTMLElement>(".toolbar")!;
  const hint = document.querySelector<HTMLElement>(".hint")!;
  const lift = () => {
    const r = tb.getBoundingClientRect();
    const reach = r.width > 0 && r.right > window.innerWidth - 26 - hint.offsetWidth - 12;
    document.documentElement.style.setProperty("--hint-lift", reach ? `${Math.round(r.height) + 10}px` : "0px");
  };
  new ResizeObserver(lift).observe(tb);
  new ResizeObserver(lift).observe(hint);
  window.addEventListener("resize", lift);
}
initPreviewResize();
// 後端的錯誤訊息也跟著語言
void api.setBackendLang(settings.get().lang).catch(() => {});
onLangChange((l) => void api.setBackendLang(l).catch(() => {}));
initHud();
initPanel();
initSettingsPage();
initThemeSettings();
initPromptSettings();
initAiFeatures();
initChatSettings({
  async open(tabId, chatId) {
    closeSettings();
    await switchTo(tabId);
    await openChatAt(chatId);
  },
  read: (chatId) => void openChatViewer(chatId),
  makeNodes: (tabId, chatIds) => ensureChatNodes(tabId, chatIds),
});
// 原始對話（唯讀）：要接著聊時切到那個分頁、打開對話頁
initChatViewer({
  async continueChat(tabId, chatId, seq) {
    if (settingsOpen()) closeSettings();
    if (activeTab()?.id !== tabId) await switchTo(tabId);
    if (qaOpen()) closeQa();
    await openChatAt(chatId, seq);
  },
});

/** 替這些對話補建對話節點（已經有的略過）；是目前的分頁時重新載入畫面。回傳建立了幾個 */
async function ensureChatNodes(tabId: string, chatIds: string[]): Promise<number> {
  const tab = allTabs().find((t) => t.id === tabId);
  if (!tab || !chatIds.length) return 0;
  const here = activeTab()?.id === tabId;
  if (here) await editor.flush();
  const n = await addChatNodes(tabId, chatIds, tab.anchor);
  if (n && here) {
    editor.release();
    await reloadActive();
  }
  return n;
}
initKbSettings({
  async goto(tabId, nodeId) {
    closeSettings();
    await switchTo(tabId);
    editor.pick(nodeId);
  },
  tabName: (id) => allTabs().find((t) => t.id === id)?.name ?? null,
});
// 個人知識庫：讀清單，再同步資料夾（沒有變動就不提示；沒有開啟時不同步）
void refreshKb()
  .catch(() => {})
  .then(() => (settings.get().kb.enabled ? kbSync(true) : null));
// 問答、對話、AI 助手回答下面的個人知識庫出處：拉進分頁、跳回原本的節點
initKbCite({
  async pull(p) {
    if (document.body.classList.contains("tab-locked")) {
      toast(tr("kb.src.locked"));
      return null;
    }
    return editor.addKbNode(passageNode(p));
  },
  async goto(tabId, nodeId) {
    if (!allTabs().some((t) => t.id === tabId)) throw new Error(tr("kb.set.srcGone"));
    await switchTo(tabId);
    editor.pick(nodeId);
  },
});
initHelpSettings(() => {
  closeSettings();
  startTour();
});
initTour((id) => openSettings("help", id));
initAiSetup(() => openSettings("ai"));
initKbSetup();
makeResizable(document.querySelector<HTMLElement>("#chatDlg .ch-box")!, "chat");
makeResizable(document.querySelector<HTMLElement>("#ovDlg .ov-box")!, "overview");
makeResizable(document.querySelector<HTMLElement>("#setDlg .st-box")!, "settings");
makeResizable($("panel"), "panel", ["l"]);
// 工具列在畫面窄（或右側面板拉寬）時會換行：問答、AI 助手跟著工具列的高度往上移，不會蓋住它
{
  const tb = document.querySelector<HTMLElement>(".toolbar")!;
  const fit = () => document.documentElement.style.setProperty("--tb-space", `${tb.offsetHeight + 26 + 12}px`);
  new ResizeObserver(fit).observe(tb);
  fit();
}
makeCornerResizable($("qaBox"), "qa");
makeCornerResizable($("asBox"), "assist");
initModes();
initDialog();
initZoneMenu();
initPasswordPrompt();
initAiSettings();
initPdfViewer();

const editor = createGraphEditor($<HTMLCanvasElement>("net"), () => {
  setStats(editor.graph.nodes.length, editor.graph.links.length);
  refreshOverview();
  refreshNote();
  refreshFilter();
  refreshTabs().catch((e: Error) => toast(e.message));
});

initPickBar(editor, addPicked);
initFilter({
  rows: () => editor.overviewRows(),
  picked: () => editor.picked(),
  setPicked: (ids) => editor.setPicked(ids),
  focus: (ids) => editor.focusNodes(ids),
});
initBackpack({
  picked: () => editor.picked(),
  nodeInfo: (id) => editor.nodeInfo(id),
  activeTab: () => activeTab(),
  allTabs: () => allTabs(),
  flush: () => editor.flush(),
  placeFor: (hint, cb) => editor.placeFor(hint, cb),
  recordUndo: (what) => editor.recordUndo(what),
  pushHistory: (tabId, what, snap) => editor.pushHistory(tabId, what, snap),
  reload: () => reloadActive(),
  setPicked: (ids) => editor.setPicked(ids),
});
// 關閉程式：背包裡有東西先確認，再把還沒寫回的修改（打字後 0.4 秒、位置 2 秒、視角 0.6 秒、設定 0.3 秒內的）存完才關。
// 只能有這一個關閉的監聽：Tauri 的每個監聽處理完都會自己關掉視窗
void getCurrentWindow().onCloseRequested(async (e) => {
  if (!(await backpackCloseOk())) return e.preventDefault();
  await Promise.all([editor.flush().catch(() => {}), flushSettings()]);
});

initNodePanel({
  ...editor,
  back: () => editor.select(null),
  // 個人知識庫：受密碼保護的分頁不能寫入；文件節點之後用匯入檔案
  kbState(id) {
    const n = editor.graph.get(id);
    if (!n) return "none";
    if (!settings.get().kb.enabled) return "off";
    if (isSealedNode(n.data)) return "file";
    if (activeTab()?.locked) return "blocked";
    return kbStateOf(id, n.data.title, n.data.body);
  },
  async kbWrite(id) {
    const tab = activeTab();
    const label = editor.nodeInfo(id)?.label ?? "";
    if (!tab) return;
    try {
      await editor.flush();
      await kbWriteNode(tab.id, id, label);
    } catch (e) {
      toast((e as Error).message);
    }
  },
});
onKbChange(() => editor.refreshPanel());
initCoords({
  camera: () => editor.view.camera(),
  selected() {
    const id = editorState.get().selectedId;
    const n = id ? editor.graph.get(id) : undefined;
    return n ? { label: editor.nodeInfo(n.data.id)?.label ?? "", x: n.x, y: n.y } : null;
  },
});
initAiZone({
  context: (id) => editor.aiBodyContext(id),
  apply: (id, text, how) => editor.applyAiBody(id, text, how),
  linkView: (id) => editor.aiBox(id),
  fileText: (id) => editor.aiFileText(id),
});
initIndexList(
  (id) => editor.pick(id),
  () => editor.refreshPanel(),
  (id) => editor.indexHover(id),
);

$("btnZoom").addEventListener("click", () => editor.view.resetView());
$("btnUndo").addEventListener("click", () => void editor.undo());
$("btnRedo").addEventListener("click", () => void editor.redo());
// 「＋ 新增」：選要建立一般筆記、程式碼節點，或選一個檔案建立文件節點
async function addFileNodeFromPick(from: string | null = null) {
  try {
    const p = await api.docs.pick();
    const id = p ? await editor.addFileNode({ name: p.name, path: p.path, size: p.size }, from) : null;
    if (id) editor.pick(id);
  } catch (e) {
    toast((e as Error).message);
  }
}
$("btnAdd").addEventListener("click", () => {
  const locked = document.body.classList.contains("tab-locked");
  openPopMenu(
    $("btnAdd"),
    [
      { icon: "📝", label: tr("add.note"), hint: tr("add.note.hint"), disabled: locked, run: () => void editor.addNote() },
      { icon: "⌨", label: tr("add.code"), hint: tr("add.code.hint"), disabled: locked, run: () => void editor.addCodeNode({ title: tr("add.code.title"), body: "", links: [] }, true) },
      { icon: "📄", label: tr("add.file"), hint: tr("add.file.hint"), disabled: locked, run: () => void addFileNodeFromPick() },
    ],
    "up",
  );
});

// ---- 密碼鎖 ----
initLockFlow({
  flush: () => editor.flush(),
  forgetPlaintext(ids) {
    for (const id of ids) editor.forget(id);
    editor.release();
  },
  async reload() {
    await reloadActive();
    // 分頁加密時，從它寫入個人知識庫的條目會被移除
    void refreshKb().catch(() => {});
  },
  tabName: (id) => allTabs().find((t) => t.id === id)?.name ?? "",
  kbCount: (id) => api.kb.countTab(id),
  async hasExternalFiles(id) {
    const d = await api.attachments.list(id);
    return d.sources.some((s) => s.storage === "external");
  },
});
initLockManager(allTabs, () => reloadActive());
// 設定頁的分類（外觀、語言、環境由設定頁自己登記）
registerSection({ id: "ai", order: 50, icon: "🤖", label: "set.sec.ai", desc: "set.sec.ai.desc", body: $("aiBody"), onShow: showAiSettings });
registerSection({ id: "lock", order: 70, icon: "🔒", label: "set.sec.lock", desc: "set.sec.lock.desc", body: $("lmBody"), onShow: showLockManager });
registerSection({ id: "quick", order: 80, icon: "⭐", label: "set.sec.quick", desc: "set.sec.quick.desc", body: $("qbBody"), onShow: (slot) => showQuickSettings(slot as number | undefined) });
const unlockActive = () => {
  const t = activeTab();
  if (t) unlockTab(t.id).catch((e: Error) => toast(e.message));
};
$("btnUnlock").addEventListener("click", unlockActive);
// 鎖定中的分頁：在畫布上按右鍵可以解鎖
editor.onBlankMenu((x, y) => {
  if (!document.body.classList.contains("tab-locked")) return false;
  openPopMenuAt(x, y, [{ icon: "🔓", label: tr("tab.unlock"), run: unlockActive }]);
  return true;
});

/** 目前分頁鎖定中（未解鎖）時：顯示鎖定畫面，隱藏操作 */
function applyLockScreen() {
  const t = activeTab();
  const locked = !!t && t.locked && !lockStatus().unlocked.includes(t.id);
  document.body.classList.toggle("tab-locked", locked);
  if (locked) $("lockName").textContent = tr("lockscreen.named", { name: t!.name });
}

// 切換語言時重畫動態產生的畫面
onLangChange(() => {
  editor.refreshPanel();
  applyLockScreen();
});

// 閒置自動鎖定
let lastActivity = Date.now();
for (const ev of ["pointerdown", "keydown", "wheel", "pointermove"]) {
  window.addEventListener(ev, () => (lastActivity = Date.now()), { passive: true, capture: true });
}
setInterval(() => {
  const mins = settings.get().autoLock;
  if (!mins || !lockStatus().unlocked.length) return;
  if (Date.now() - lastActivity >= mins * 60000) {
    lastActivity = Date.now();
    lockAllTabs(tr("lock.idle", { n: mins })).catch((e: Error) => toast(e.message));
  }
}, 5000);

// ---- 問答 ----
initQa({
  context: () => editor.qaContext(),
  highlight: (h, onStep) => editor.setHighlight(h, onStep),
  focusStep: (i, inset) => editor.focusStep(i, inset),
  focus: (ids, inset) => editor.focusNodes(ids, inset),
  pick: (id) => editor.goto(id),
  citesOf: (id) => editor.citesOf(id),
  openCite: (id) => editor.openCite(id),
  nodeInfo: (id) => editor.nodeInfo(id),
  clearActive: () => editor.clearActive(),
  draftAdd: (ev) => editor.draftAdd(ev),
  drafts: () => editor.draftView().nodes.map((n) => ({ key: n.key, title: n.title, body: n.body, basis: n.basis })),
  onDraftClick: (cb) => editor.onDraftClick(cb),
  setScope: (s) => editor.setScope(s),
});
/** 問答面板擋住的寬度（飛到節點時避開）；對話是整頁，先關掉再飛過去 */
const leftInset = () => {
  if (chatOpen()) closeChat();
  return qaOpen() ? $("qaBox").getBoundingClientRect().right : 0;
};
initDrafts(
  {
    view: () => editor.draftView(),
    accept: (keys, edges, bodies) => editor.draftAccept(keys, edges, bodies).then(refreshChat),
    discard: (keys, edges, bodies) => editor.draftDiscard(keys, edges, bodies),
    forget: () => editor.draftForget(),
    pick: (key) => editor.draftPick(key, leftInset()),
    goto: (id) => {
      const n = editor.graph.get(id);
      editor.select(id);
      if (n) editor.focusNodes([id], leftInset());
    },
    nodeLabel: (id) => editor.nodeInfo(id)?.title ?? "",
  },
  ["qaDrafts", "chatDrafts"],
);
initChat({
  context: () => editor.qaContext(),
  tabId: () => activeTab()?.id ?? "",
  tabName: () => activeTab()?.name ?? "",
  highlight: (h) => editor.setHighlight(h),
  pick: (id) => editor.goto(id),
  nodeInfo: (id) => editor.nodeInfo(id),
  draftAdd: (ev) => editor.draftAdd(ev),
  liveStart: (what) => editor.liveStart(what),
  addFileNode: (file) => editor.addFileNode(file),
  addCodeNode: (code) => editor.addCodeNode(code),
  clearActive: () => editor.clearActive(),
  drafts: () => editor.draftView().nodes.map((n) => ({ key: n.key, title: n.title, body: n.body, basis: n.basis })),
  organize(id) {
    closeChat();
    void organizeChats([id], { ask: true });
  },
});
// 對話搬家第 2 批：把對話整理成節點；點了對話的出處就打開那段對話並捲到該則
initChatOrganize({
  tabId: () => activeTab()?.id ?? "",
  addContent: (c, what) => editor.addContent(c, what),
  freeCenter: (r) => editor.freeCenter(r),
  chatOrganized: (id) => editor.chatOrganized(id),
  done(id) {
    editor.goto(id);
    editor.toggleChatPath(id);
  },
});
// 對話節點、對話的出處與附件：打開原始對話（唯讀）；要接著聊在視窗裡按「在對話頁打開」
editor.onOpenChat((id, seq) => void openChatViewer(id, seq));
// 問答與對話共用草稿，一次只開一個；切換時草稿跟著過去
const toggleQa = () => {
  if (qaOpen()) return void requestCloseQa();
  if (assistOpen()) closeAssist();
  if (chatOpen()) closeChat();
  openQa();
};
const toggleChat = () => {
  if (chatOpen()) return closeChat();
  if (qaOpen()) closeQa();
  openChat();
};
// 面板打開時，工具列上對應的按鈕亮起來
for (const [panel, btn] of [["searchBox", "btnSearch"], ["qaBox", "btnQa"], ["chatDlg", "btnChat"], ["ovDlg", "btnOverview"], ["asBox", "btnAssist"]]) {
  const sync = () => $(btn).classList.toggle("open", $(panel).classList.contains("show"));
  new MutationObserver(sync).observe($(panel), { attributes: true, attributeFilter: ["class"] });
}
$("btnQa").addEventListener("click", toggleQa);
$("btnChat").addEventListener("click", toggleChat);

// ---- 總覽 ----
initOverview({
  rows: () => editor.overviewRows(),
  tabName: () => activeTab()?.name ?? "",
  setTitle: (id, v) => editor.setTitle(id, v),
  setBody: (id, v) => editor.setBody(id, v),
  removeMany: (ids) => editor.removeMany(ids),
  setActive: (ids, on) => editor.setActive(ids, on),
  goto: (id) => editor.pick(id),
  aiContext: (id) => editor.aiBodyContext(id),
  applyAiBody: (id, text, how) => editor.applyAiBody(id, text, how),
  applyAiBodies: (bodies) => editor.applyAiBodies(bodies),
  cluster: () => void openCluster(),
  showPicked: (ids) => editor.focusNodes(ids),
  closed() {
    void editor.flush();
    editor.refreshPanel();
  },
});
$("btnOverview").addEventListener("click", () => (overviewOpen() ? closeOverview() : openOverview()));

// ---- 筆記模式：一則筆記一張書頁 ----
initNoteMode({
  nodes: () => editor.graph.nodes,
  node: (id) => editor.graph.get(id),
  linked: (id) => editor.graph.links.flatMap((l) => (l.data.from_id === id ? [l.data.to_id] : l.data.to_id === id ? [l.data.from_id] : [])),
  relations: () => editor.graph.links.map((l) => ({ a: l.data.from_id, b: l.data.to_id, rel: l.data.type })),
  tabName: () => activeTab()?.name ?? "",
  select: (id) => editor.select(id),
  setTitle: (id, v) => editor.setTitle(id, v),
  setBody: (id, v) => editor.setBody(id, v),
  rewriteBody: (id, v, what) => editor.rewriteBody(id, v, what),
  setColor: (id, v) => editor.setColor(id, v),
  remove: (id) => editor.remove(id),
  docsOf: (id) => editor.docsOf(id),
  openDoc: (id) => editor.openDoc(id),
  citesOf: (id) => editor.citesOf(id),
  openCite: (id) => editor.openCite(id),
  chatOf: (id) => editor.chatOf(id),
  openChatNode: (id) => editor.openChatNode(id),
  linkFrom: (id) => editor.linkFrom(id),
  showOnGraph: (id) => editor.pick(id),
  flush: () => editor.flush(),
});
// 筆記模式右邊的書僮：針對目前這則筆記問答，對話存在節點底下
initTutor({
  tabId: () => activeTab()?.id ?? "",
  context: (id) => editor.aiBodyContext(id),
  fileText: (id) => editor.aiFileText(id),
});
/** 打開筆記模式：選取的節點，沒有時用索引游標所在的，再沒有就是目錄的第一則 */
function openNoteMode() {
  const { selectedId, cursorId } = editorState.get();
  const id = [selectedId, cursorId].find((x) => x && editor.graph.get(x)) ?? orderNodes(editor.graph.nodes)[0]?.data.id;
  if (!id) return toast(tr("note.empty"));
  // 編輯模式下選取會把焦點搶到側面板：筆記模式自己處理編輯，先回到瀏覽模式
  if (modeState.get().mode !== "view") setMode("view");
  if (overviewOpen()) closeOverview();
  openNote(id);
}

// ---- 分頁管理視窗 ----
initTabManager();
initTabMerge({
  before: () => editor.flush(),
  async open(tabId) {
    // 合併時後端已經把目前分頁設成新分頁：重新讀清單後 switchTo 會以為已經在新分頁而跳過載入，所以這裡自己重新載入
    editor.release();
    await refreshTabs();
    if (activeTab()?.id === tabId) await reloadActive();
    else await switchTo(tabId);
  },
  arrange: (a) => editor.arrangeNodes(a),
  done: () => closeTabManager(),
});
initRulesAi();
initKbManager({
  async goto(tabId, nodeId) {
    closeSettings();
    await switchTo(tabId);
    editor.pick(nodeId);
  },
  tabName: (id) => allTabs().find((t) => t.id === id)?.name ?? null,
});
makeResizable(document.querySelector<HTMLElement>("#kbmDlg .kbm-box")!, "kbm");
makeResizable(document.querySelector<HTMLElement>("#cimDlg .cim-box")!, "cim");

// ---- 檔案管理器：跨分頁列出所有資料，也是分頁管理、知識庫、匯入匯出的總入口 ----
initLibrary({
  async gotoNode(tabId, nodeId) {
    await switchTo(tabId);
    editor.pick(nodeId);
  },
  openChat: (chatId) => void openChatViewer(chatId),
  tabManager: () => openTabManager(),
  kbManager: () => openKbManager(),
  exportTabs: (ids) => void exportJson(transferHooks, ids).catch((e: Error) => toast(e.message)),
  importJson: () => void runImport(),
  before: () => editor.flush(),
  async changed(tabIds) {
    for (const id of tabIds) editor.forget(id);
    if (tabIds.includes(activeTab()?.id ?? "")) {
      editor.release();
      await reloadActive();
    }
  },
});

// ---- AI 排版 ----
initCluster({
  nodes: () => editor.clusterNodes(),
  locked: () => document.body.classList.contains("tab-locked"),
  apply: (groups, opts) => editor.applyClusters(groups, opts),
  arrange: (a) => editor.arrangeNodes(a),
  before: () => closeOverview(),
});
initVecLink({
  nodes: () => editor.clusterNodes(),
  locked: () => document.body.classList.contains("tab-locked"),
  isLinked: (a, b) => editor.isLinked(a, b),
  linkMany: (items, origin) => editor.linkMany(items, origin),
  before: () => closeOverview(),
});

// ---- AI 自動處理（授權的分頁才能執行，整次一個復原點） ----
initAuto({
  rows: () => editor.overviewRows(),
  aiContext: (id) => editor.aiBodyContext(id),
  applyBodies: (bodies) => editor.applyAiBodies(bodies),
  linked: (a, b) => !!editor.graph.linkBetween(a, b),
  links: () => editor.graph.links.map((l) => [l.data.from_id, l.data.to_id] as [string, string]),
  addNode: (title, body, near, confidence) => editor.autoAdd(title, body, near, confidence),
  highlight: (ids, why) => editor.setHighlight({ nodes: new Set(ids), path: ids, why, focus: null }),
  addLink: (a, b, why) => editor.autoLink(a, b, why),
  canEmbed: () => kbReady(),
  embed: (items) => embedNodes(items, { onProgress: () => {}, stopped: () => false, live: new Set() }),
  tabId: () => editor.tabId(),
  tabName: () => activeTab()?.name ?? "",
  tabProtected: () => !!activeTab()?.locked,
  tabLocked: () => document.body.classList.contains("tab-locked"),
  beginBatch: (what) => editor.beginBatch(what),
  undoIfLatest: (what) => editor.undoIfLatest(what),
  duplicate: () => duplicateTab(editor.tabId() ?? ""),
  nodeInfo: (id) => editor.nodeInfo(id),
  goto: (id) => editor.pick(id),
});

// ---- 自動整理檔案（建立的都是新分頁；寫入後切回原本的分頁） ----
initAutoFiles({
  before: () => editor.flush(),
  after: () => refreshTabs(),
  currentTab: () => editor.tabId(),
  goto: (id) => switchTo(id),
  tabLocked: () => document.body.classList.contains("tab-locked"),
  tabName: () => activeTab()?.name ?? "",
  addContent: (c, what) => editor.addContent(c, what),
  freeCenter: (r) => editor.freeCenter(r),
});

// ---- 文件分析 ----
initChatImport({
  before: () => editor.flush(),
  async after(tabId, first, organize, chatNodes) {
    // 搬進目前的分頁時，切換分頁不會重新載入，要自己重新載入才看得到新的對話節點
    if (activeTab()?.id === tabId) {
      editor.release();
      await reloadActive();
    } else await switchTo(tabId);
    // 整理失敗或停止的對話，整理結束後補建對話節點（排成格子）
    if (organize) void organizeChats(organize, { chatNodes }).then(async () => {
      if (chatNodes) await ensureChatNodes(tabId, organize).catch((e: Error) => toast(e.message));
    });
    else if (!chatNodes && first) void openChatAt(first);
  },
  locked: () => document.body.classList.contains("tab-locked"),
});
initDocImport({
  before: () => editor.flush(),
  async after() {
    editor.release();
    await reloadActive();
  },
  locked: () => document.body.classList.contains("tab-locked"),
});
// 把檔案拖進視窗：對話頁開著時附到對話，否則直接開始分析（Rust 會確認路徑真的是使用者拖進來的）
void getCurrentWebview().onDragDropEvent(async (e) => {
  if (e.payload.type !== "drop" || !e.payload.paths.length) return;
  // 其他 AI 的對話匯出檔（zip、conversations.json）：文件分析不支援，直接交給對話搬家
  if (chatImportOpen() || isChatExportName(e.payload.paths[0])) {
    if (!chatImportOpen()) openChatImport();
    if (!chatImportOpen()) return;
    await api.docs.fromDrop(e.payload.paths[0]).then(loadChatExport).catch((err: Error) => toast(err.message));
    return;
  }
  if (chatOpen()) {
    for (const p of e.payload.paths) await api.docs.fromDrop(p).then(attachToChat).catch((err: Error) => toast(err.message));
    return;
  }
  openDocImport();
  api.docs
    .fromDrop(e.payload.paths[0])
    .then(startDocImport)
    .catch((err: Error) => toast(err.message));
});

const transferHooks: TransferHooks = {
  flush: () => editor.flush(),
  async reloadAfterImport() {
    editor.detach();
    // 取代匯入可能把密碼還原成備份當時的
    await refreshLockStatus().catch(() => {});
    await reloadActive();
  },
  passwordLevel: () => {
    const st = lockStatus();
    return st.has_password ? (st.level === "strong" ? "strong" : "basic") : null;
  },
  protectedTabs: () => allTabs().filter((t) => t.locked).map((t) => t.name),
};
const runExport = () => exportJson(transferHooks).catch((e: Error) => toast(e.message));
const runImport = () => importJson(transferHooks).catch((e: Error) => toast(e.message));

const isLocked = () => document.body.classList.contains("tab-locked");
async function askClearPage() {
  const n = editor.graph.nodes.length;
  if (!n) return toast(tr("cp.none"));
  const ok = await ask({ title: tr("cp.title"), msg: tr("cp.msg", { n }), ok: tr("cp.ok"), danger: true });
  if (ok) void editor.clearPage();
}

/** 移除全部連結：先確認（可以復原） */
async function askUnlinkAll() {
  const n = editor.graph.links.length;
  if (!n) return toast(tr("ul.none"));
  const ok = await ask({ title: tr("act.unlinkAll"), msg: tr("ul.msg", { n }), ok: tr("ul.ok"), danger: true });
  if (ok) void editor.removeAllLinks();
}

// ---- 工具列的「更多」：不常用的功能 ----
initPopMenu();
// 「還沒設定 AI」提示裡的「前往 AI 設定」按鈕
initAiReady(() => {
  // 對話頁蓋在設定頁上面，Esc 也關不掉它：先關
  if (chatOpen()) closeChat();
  openSettings("ai");
});
$("btnMore").addEventListener("click", () => {
  const locked = isLocked();
  const n = editor.graph.nodes.length;
  const pinned = n > 0 && editor.allPinned();
  const ai = !aiOff();
  // 主打的 AI 自動處理放最上面；還沒授權的分頁在提示裡說明，點了會在對話框裡引導授權
  // 還沒設定 AI 時先講這個（授權是之後的事）
  const authHint = (k: Parameters<typeof tr>[0]) => needAiHint(tr(k) + (!aiReady() || isAuthorized(editor.tabId()) ? "" : tr("more.needAuth")));
  openPopMenu(
    $("btnMore"),
    [
      // 關閉 AI 時，用到 AI 的項目都不列出（registry-ids 的 AI_ACTIONS）
      ...(ai
        ? [
            { sep: tr("more.sep.auto") },
            { icon: "🌱", label: tr("act.evolve"), hint: authHint("more.evolve.hint"), disabled: locked, run: () => openAuto("evolve") },
            { icon: "🔍", label: tr("act.clue"), hint: authHint("more.clue.hint"), disabled: locked, run: () => openAuto("clue") },
            { icon: "✨", label: tr("act.autoFill"), hint: authHint("more.autoFill.hint"), disabled: locked, run: () => openAuto("fill") },
          ]
        : []),
      { sep: tr("more.sep.tools") },
      ...(ai
        ? [
            { icon: "📄", label: tr("act.doc"), hint: needAiHint(tr("more.doc.hint")), disabled: locked, run: () => openDocImport() },
            { icon: "🗃", label: tr("act.autoFiles"), hint: needAiHint(tr("more.autoFiles.hint")), run: () => openAutoFiles() },
          ]
        : []),
      { icon: "💬", label: tr("act.chatImport"), hint: tr("more.chatImport.hint"), run: () => openChatImport() },
      { icon: "🎨", label: tr("act.cluster"), hint: tr("more.cluster.hint"), disabled: locked || n < 3, run: () => void openCluster() },
      ...(ai ? [{ icon: "🧭", label: tr("act.vecLink"), hint: tr("more.vecLink.hint"), disabled: locked || n < 2, run: () => openVecLink() }] : []),
      { sep: tr("more.sep.backup") },
      { icon: "🗂", label: tr("act.library"), hint: tr("tab.menu.libraryHint"), run: () => openLibrary() },
      { icon: "⇧", label: tr("act.export"), hint: tr("more.export.hint"), run: runExport },
      { icon: "⇩", label: tr("act.import"), hint: tr("more.import.hint"), run: runImport },
      { sep: tr("more.sep.tab") },
      pinned
        ? { icon: "🔓", label: tr("more.unpinAll"), hint: tr("more.unpinAll.hint"), disabled: locked, run: () => void editor.pinAll() }
        : { icon: "📌", label: tr("more.pinAll"), hint: tr("more.pinAll.hint"), disabled: locked || !n, run: () => void editor.pinAll() },
      { icon: "⌁", label: tr("act.unlinkAll"), hint: tr("more.unlinkAll.hint"), disabled: locked || !editor.graph.links.length, run: () => void askUnlinkAll() },
      { icon: "▦", label: tr("act.clearZones"), hint: tr("more.clearZones.hint"), disabled: locked || !editor.zoneCount(), run: () => void editor.clearZones() },
      {
        icon: "✕",
        label: tr("cp.title"),
        hint: tr("more.clear.hint"),
        danger: true,
        disabled: locked || !n,
        run: () => void askClearPage(),
      },
    ],
    "up",
  );
});

// ---- 自訂按鈕：可以指定的功能 ----
const unlocked = () => !isLocked();
const fail = (e: Error) => toast(e.message);
// 用 Record 登記：和 registry-ids 的 ACTION_IDS 少一個或多一個都無法編譯
/** 隱藏／顯示連結線（H 鍵、自訂按鈕）：隱藏時選取或滑鼠所指的節點仍會顯示它的連結 */
function toggleSound() {
  const on = !settings.get().sound;
  settings.set({ sound: on });
  toast(tr(on ? "msg.sound.on" : "msg.sound.off"));
  if (on) sfx("select");
}

function toggleLinks() {
  const show = !settings.get().showLinks;
  settings.set({ showLinks: show });
  toast(tr(show ? "msg.links.shown" : "msg.links.hidden"));
}

/** 關閉／打開 AI（自訂按鈕、設定頁、HUD 的標示）：關閉時問答、對話先收起來（進行中的請求由 ai/client.ts 停掉） */
function toggleAiOff() {
  const off = !settings.get().aiOff;
  settings.set({ aiOff: off });
  toast(tr(off ? "ai.off.now" : "ai.off.back"));
}
// 關閉 AI：畫面加上 ai-off（CSS 藏起問答、對話、節點的 AI 區等入口），開著的問答、對話收起來
{
  let off = settings.get().aiOff;
  const apply = () => document.body.classList.toggle("ai-off", off);
  apply();
  settings.subscribe((s) => {
    if (s.aiOff === off) return;
    off = s.aiOff;
    apply();
    if (off) {
      if (qaOpen()) closeQa();
      if (chatOpen()) closeChat();
    }
    editor.refreshPanel();
  });
  $("hudAiOff").addEventListener("click", () => openSettings("ai"));
}

const ACTIONS: Record<ActionId, Omit<QuickAction, "id">> = {
  overview: { group: "act.group.tab", icon: "📋", label: "act.overview", enabled: unlocked, run: () => openOverview() },
  note: { group: "act.group.tab", icon: "📖", label: "act.note", enabled: unlocked, run: openNoteMode },
  qa: { group: "act.group.tab", icon: "💬", label: "act.qa", enabled: unlocked, run: toggleQa },
  chat: { group: "act.group.tab", icon: "🗨", label: "act.chat", enabled: unlocked, run: toggleChat },
  add: { group: "act.group.tab", icon: "＋", label: "act.add", enabled: unlocked, run: () => void editor.addNote() },
  pinAll: { group: "act.group.tab", icon: "📌", label: "act.pinAll", enabled: unlocked, run: () => void editor.pinAll() },
  clearActive: { group: "act.group.tab", icon: "⚡", label: "act.clearActive", enabled: unlocked, run: () => editor.clearActive() },
  clearPage: { group: "act.group.tab", icon: "✕", label: "act.clearPage", enabled: unlocked, run: () => void askClearPage() },
  resetView: { group: "act.group.view", icon: "⌖", label: "act.resetView", run: () => editor.view.resetView() },
  undo: { group: "act.group.view", icon: "↶", label: "act.undo", enabled: unlocked, run: () => void editor.undo() },
  redo: { group: "act.group.view", icon: "↷", label: "act.redo", enabled: unlocked, run: () => void editor.redo() },
  search: { group: "act.group.view", icon: "🔍", label: "act.search", run: () => void openSearch() },
  light: { group: "act.group.view", icon: "☀", label: "act.light", run: toggleLightDark },
  fx: { group: "act.group.view", icon: "✦", label: "act.fx", run: () => settings.set({ fx: !settings.get().fx }) },
  sound: { group: "act.group.view", icon: "♪", label: "act.sound", run: toggleSound },
  links: { group: "act.group.view", icon: "⟋", label: "act.links", run: () => toggleLinks() },
  newTab: { group: "act.group.data", icon: "◻", label: "act.newTab", run: () => void addTab().catch(fail) },
  doc: { group: "act.group.data", icon: "📄", label: "act.doc", enabled: unlocked, run: () => openDocImport() },
  autoFiles: { group: "act.group.data", icon: "🗃", label: "act.autoFiles", run: () => openAutoFiles() },
  chatImport: { group: "act.group.data", icon: "💬", label: "act.chatImport", run: () => openChatImport() },
  export: { group: "act.group.data", icon: "⇧", label: "act.export", run: runExport },
  import: { group: "act.group.data", icon: "⇩", label: "act.import", run: runImport },
  lockAll: { group: "act.group.data", icon: "🔐", label: "act.lockAll", run: () => (lockStatus().unlocked.length ? void lockAllTabs().catch(fail) : toast(tr("act.noUnlocked"))) },
  settings: { group: "act.group.settings", icon: "⚙", label: "act.settings", run: () => openSettings() },
  aiSettings: { group: "act.group.settings", icon: "🤖", label: "act.ai", run: () => openSettings("ai") },
  lockMgr: { group: "act.group.settings", icon: "🔒", label: "act.lockMgr", run: () => openSettings("lock") },
  assist: { group: "act.group.settings", icon: "✦", label: "act.assist", run: () => void toggleAssist() },
  cluster: { group: "act.group.tab", icon: "🎨", label: "act.cluster", enabled: unlocked, run: () => void openCluster() },
  vecLink: { group: "act.group.tab", icon: "🧭", label: "act.vecLink", enabled: unlocked, run: () => openVecLink() },
  autoFill: { group: "act.group.tab", icon: "✨", label: "act.autoFill", enabled: unlocked, run: () => openAuto("fill") },
  unlinkAll: { group: "act.group.tab", icon: "⌁", label: "act.unlinkAll", enabled: unlocked, run: () => void askUnlinkAll() },
  clearZones: { group: "act.group.tab", icon: "▦", label: "act.clearZones", enabled: unlocked, run: () => void editor.clearZones() },
  evolve: { group: "act.group.tab", icon: "🌱", label: "act.evolve", enabled: unlocked, run: () => openAuto("evolve") },
  clue: { group: "act.group.tab", icon: "🔍", label: "act.clue", enabled: unlocked, run: () => openAuto("clue") },
  dupTab: { group: "act.group.tab", icon: "⧉", label: "act.dupTab", run: () => void duplicateTab(activeTab()?.id ?? "").catch(fail) },
  tabManager: { group: "act.group.data", icon: "▤", label: "act.tabManager", run: () => openTabManager() },
  library: { group: "act.group.data", icon: "🗂", label: "act.library", run: () => openLibrary() },
  tour: { group: "act.group.settings", icon: "🧭", label: "act.tour", run: () => startTour() },
  aiSetup: { group: "act.group.settings", icon: "🤖", label: "act.aiSetup", run: () => openAiSetup() },
  aiOff: { group: "act.group.settings", icon: "🚫", label: "act.aiOff", run: () => toggleAiOff() },
  fillShort: {
    group: "act.group.tab",
    icon: "✨",
    label: "act.fillShort",
    enabled: unlocked,
    // 總覽的子功能，自訂按鈕用「補齊簡短內文」（autoFill）就好
    menu: false,
    // 一鍵補齊在總覽裡做（看得到哪些節點、進度與停止）
    run: () => {
      if (!overviewOpen()) openOverview();
      void fillShort();
    },
  },
};

// ---- AI 助手：介面狀態、節點的編號標題座標；內文只給使用者指名的節點 ----
initAssistant({
  state() {
    const tab = activeTab();
    const st = lockStatus();
    return {
      lang: LANGS.find((l) => l.id === lang())?.name ?? lang(),
      tab: tab?.name ?? "",
      locked: isLocked(),
      tabs: allTabs().length,
      nodes: isLocked() ? 0 : editor.graph.nodes.length,
      password: !st.has_password ? "none" : st.level === "strong" ? "strong" : "basic",
      ai: activeLabel(),
      aiReady: aiReady(),
      mode: tr(`mode.${modeState.get().mode}`),
      authorized: isAuthorized(editor.tabId()),
      // 編號、標題、格子座標與上色的區塊，沒有內文；鎖定的分頁不給
      titles: isLocked() ? [] : editor.assistNodes(),
      zones: isLocked() ? [] : editor.assistZones().map((z) => ({ ...z, color: colorName(z.color) })),
    };
  },
  bodies(labels) {
    if (isLocked()) return [];
    return labels.flatMap((l) => {
      const id = editor.findNode(l);
      const b = id ? editor.assistBody(id) : null;
      return b ? [b] : [];
    });
  },
  ops: {
    peek: (p) => editor.peek(p),
    findNode: (ref) => editor.findNode(ref),
    nodeInfo: (id) => editor.nodeInfo(id),
    linked: (a, b) => !!editor.graph.linkBetween(a, b),
    add: (title, body) => editor.opAdd(title, body),
    code: (title, body) => editor.addCodeNode({ title, body, links: [] }),
    grow: (from, type, rel, title, body) => editor.opGrow(from, type, rel, title, body),
    status: (id, v) => editor.setStatus(id, v),
    retype: (a, b, kind) => editor.opRetype(a, b, kind),
    arrange: (id, kind) => editor.arrangeProblem(id, kind),
    link: (a, b, on) => editor.opLink(a, b, on),
    rename: (id, title) => editor.opRename(id, title),
    body: (id, text, how) => editor.opBody(id, text, how),
    note: (a, b, text) => editor.opNote(a, b, text),
    color: (id, hex) => editor.setColor(id, hex),
    pin: (id, on) => editor.opPin(id, on),
    activate: (ids, on) => editor.setActive(ids, on),
    move: (ids, to) => editor.opMove(ids, to),
    zone: (blocks, color) => editor.opZone(blocks, color),
    goto: (id) => editor.goto(id),
    remove: (ids) => editor.removeMany(ids, true),
    search: (q) => void openSearch(q),
    findTab(name) {
      const n = name.trim().toLowerCase();
      const tab = allTabs().find((x) => x.name.trim().toLowerCase() === n);
      return tab ? { id: tab.id, name: tab.name, protected: tab.locked } : null;
    },
    tabCount: () => allTabs().length,
    switchTab: (id) => switchTo(id),
    newTab: (name) => addTab(false, name),
    renameTab: (id, name) => renameTab(id, name),
    dupTab: async (id) => void (await duplicateTab(id)),
    async deleteTab(id) {
      const r = await deleteTabs([id]);
      if (r.failed.length) throw new Error(r.failed.join("; "));
    },
    moveTab: (id, index) => moveTabTo(id, index),
    batch: (what) => editor.beginBatch(what),
    authorized: () => !isLocked() && isAuthorized(editor.tabId()),
    locked: isLocked,
  },
  async beforeOpen() {
    // 問答面板在同一個位置：先關掉（有草稿時會先確認）
    if (qaOpen()) await requestCloseQa();
    return !qaOpen();
  },
});
initQuickBar(
  Object.entries(ACTIONS).map(([id, a]) => ({ id: id as ActionId, ...a })),
  (slot) => openSettings("quick", slot),
);

// 還沒實作的按鈕：先提示，功能完成後移除 data-todo
document.querySelectorAll<HTMLElement>("[data-todo]").forEach((b) =>
  b.addEventListener("click", () => toast(tr("misc.todo", { what: b.dataset.todo ?? "" }))),
);

initSearch({
  flush: () => editor.flush(),
  activeTabId: () => activeTab()?.id ?? "",
  async go(tabId, nodeId) {
    // 筆記模式中搜尋：換到那一則（換分頁時筆記模式會先關掉，再重新打開）
    const note = noteOpen();
    await switchTo(tabId);
    if (note && editor.graph.get(nodeId)) openNote(nodeId);
    else editor.pick(nodeId);
  },
});

window.addEventListener("keydown", (e) => {
  // AI 自動處理執行中：不接受快捷鍵（例如 Ctrl+Z 會和正在寫入的內容打架），只能在對話框裡按停止
  if (autoRunning()) {
    if (!(e.target as Element).closest?.("#autoDlg")) e.preventDefault();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
    e.preventDefault();
    void openSearch();
    return;
  }
  if (e.key === "Escape" && searchOpen()) {
    closeSearch();
    return;
  }
  if (e.key === "Escape") {
    if (popMenuOpen()) closePopMenu();
    else if (filterOpen()) closeFilter();
    else if (chatViewerOpen()) closeChatViewer();
    else if (isTyping()) (document.activeElement as HTMLElement).blur();
    else if (kbSetupOpen()) closeKbSetup();
    else if (settingsOpen()) closeSettings();
    else if (assistOpen()) closeAssist();
    else if (tabMenuOpen()) closeTabMenu();
    else if (zoneMenuOpen()) closeZoneMenu();
    else if (clusterOpen()) closeCluster();
    else if (aiSetupOpen()) closeAiSetup();
    else if (vecLinkOpen()) closeVecLink();
    else if (autoFilesOpen()) closeAutoFiles();
    else if (rulesAiOpen()) closeRulesAi();
    else if (tabMergeOpen()) closeTabMerge();
    else if (kbManagerOpen()) closeKbManager();
    else if (tabManagerOpen()) closeTabManager();
    else if (libraryOpen()) closeLibrary();
    else if (autoOpen()) closeAuto();
    else if (docImportOpen()) closeDocImport();
    else if (chatImportOpen()) closeChatImport();
    else if (pdfViewerOpen()) void closePdfViewer();
    else if (overviewOpen()) closeOverview();
    else if (noteOpen()) closeNote();
    else if (qaOpen()) void requestCloseQa();
    else if (chatOpen()) closeChat();
    else editor.escape();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && !isTyping()) {
    const z = e.key.toLowerCase();
    if (z === "z" && !e.shiftKey) {
      e.preventDefault();
      void editor.undo();
    } else if (z === "y" || (z === "z" && e.shiftKey)) {
      e.preventDefault();
      void editor.redo();
    }
    return;
  }
  if (isTyping() || e.ctrlKey || e.metaKey || e.altKey) return;
  // 筆記模式：只接受它自己的按鍵（← → 換頁、Enter 編輯、Backspace 返回），圖上的快捷鍵不作用
  if (noteOpen()) {
    if (!searchOpen() && !dialogOpen() && noteKey(e.key)) e.preventDefault();
    return;
  }
  if (tabMenuOpen() || searchOpen() || overviewOpen() || tabManagerOpen() || kbManagerOpen() || libraryOpen() || chatViewerOpen() || chatOpen() || settingsOpen()) return;
  if (editor.navKey(e.key)) {
    e.preventDefault();
    // 焦點留在按鈕上時，空白鍵與 Enter 會觸發按鈕，所以先移開
    (document.activeElement as HTMLElement | null)?.blur?.();
    return;
  }
  const k = e.key.toLowerCase();
  if (k === "v") setMode("view");
  else if (k === "e") setMode("edit");
  else if (k === "l") setMode("link");
  else if (k === "a") setMode("activate");
  else if (k === "h") toggleLinks();
  else if ((k === "n" || k === "c" || k === "d" || k === "q") && !dialogOpen() && !document.body.classList.contains("tab-locked")) {
    // 和「＋ 新增」的三種一樣，Q 是問題；有選取節點時新節點放在旁邊並連過去
    const from = editorState.get().selectedId;
    if (k === "n") void editor.addNote(from);
    else if (k === "q") {
      // 從問題按 Q：子問題（is…的子問題）；其他節點：一般的相關
      const parent = from ? editor.graph.get(from)?.data.type : undefined;
      void editor.addNote(from, { type: QUESTION, rel: parent === QUESTION ? "sub_of" : "related" });
    }
    else if (k === "c") void editor.addCodeNode({ title: tr("add.code.title"), body: "", links: from ? [from] : [] }, true);
    else void addFileNodeFromPick(from);
  } else if (k === "p") {
    const { selectedId } = editorState.get();
    if (selectedId) editor.togglePin(selectedId);
  } else if (k === "delete" && !dialogOpen() && !document.body.classList.contains("tab-locked")) {
    // 選了 AI 草稿：直接刪掉這個草稿（還沒進知識庫）
    const draft = editor.draftPicked();
    if (draft) return removePickedDraft(draft);
    // 和面板的「刪除」一樣：有內文時先確認，可以復原
    const { selectedId } = editorState.get();
    if (selectedId) void editor.remove(selectedId);
  }
});

initTabs({
  fromDoc: () => openDocImport(),
  fromChats: () => openChatImport(),
  importJson: () => void runImport(),
  before: () => editor.flush(),
  change: (tab) =>
    editor
      .loadTab(tab)
      .then(resetQa)
      .then(resetChat)
      .then(() => closeOverview(true))
      .then(() => closeNote(true))
      .then(resetTutor)
      .then(applyLockScreen)
      .catch((e: Error) => toast(e.message)),
  deleted: (id) => {
    editor.forget(id);
    forgetTab(id);
  },
  manager: () => openTabManager(),
  library: () => openLibrary(),
})
  // 第一次使用、還沒設定 AI：打開 AI 安裝引導（之後從「設定 → 環境」打開）
  .then(() => maybeOpenAiSetup(aiReady() || aiOff()))
  .catch((e: Error) => toast(tr("misc.vaultFail", { err: e.message })));
