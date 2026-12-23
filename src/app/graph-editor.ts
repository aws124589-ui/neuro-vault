/**
 * 圖的編輯器：把畫布、記憶體中的圖、資料存取與側面板串起來。
 * 使用者的操作先改記憶體中的圖（畫面立即反應），再寫回知識庫：
 * 文字編輯延遲 0.4 秒合併存檔；位置每 2 秒整批存檔；視角停止移動 0.6 秒後存檔。
 *
 * 這裡只放核心（載入分頁、存檔、選取、編輯、連結、刪除、復原、畫布事件）；
 * 其他功能各自一個模組（src/app/editor/），透過 EditorCore 共用狀態，最後合成 GraphEditor。
 */
import { type CanvasView, createCanvasView } from "../canvas/canvas-view";
import { type Camera, type Point, toWorld } from "../canvas/camera";
import { PALETTE, col, nodeColor } from "../canvas/colors";
import { type PathHighlight, drawGraph } from "../canvas/draw-graph";
import { pathSegmentAt, segDist } from "../canvas/path-hit";
import type { StreamEvent } from "../ai/graph-stream";
import type { BodyRef, RefSource } from "../ai/body";
import type { AssistNode } from "../ai/assist";
import { activeConfig } from "../ai/client";
import { GRID, ZONE } from "../core/constants";
import { nodeLabel as label } from "../core/node-label";
import { DIRECTED, GROWS, type Grow, QUESTION, RELATION_KINDS, STATUSES, relKey, retypeFrom, statusKey, statusOf } from "../core/problem";
import * as api from "../data/api";
import { type ChatFile, CODE_NODE, isSealedNode, type NodePatch, type RelationOrigin, type Source, type Tab, type TabContent } from "../data/types";
import type { Node, Relation } from "../data/types";
import type { NewContent } from "../doc/chat-graph";
import { type GNode, Graph } from "../graph/model";
import { step } from "../graph/physics";
import { layoutPins } from "../graph/pin-all";
import { CHILD_RELS, type ProblemLayout, growSpot } from "../graph/problem-layout";
import { setTierCuts } from "../graph/tiers";
import { isCenterCell, zonesToMap } from "../graph/zones";
import type { Arrange, Inner } from "../graph/cluster-layout";
import { type Key, t } from "../i18n";
import { editorState } from "../state/editor";
import { modeState } from "../state/mode";
import { settings } from "../state/settings";
import { isLight, palette } from "../theme/apply";
import type { AssistPeek } from "../ui/assist-ops";
import { ask } from "../ui/dialog";
import { $ } from "../ui/dom";
import { renderIndex } from "../ui/index-list";
import { sfx } from "../ui/sound";
import { setMode } from "../ui/modes";
import { type AiBoxView, type CiteView, type DocView, focusTitle, renderNodePanel, renderPreview } from "../ui/node-panel";
import type { OverviewRow } from "../ui/overview-rows";
import { closePanel, openPanel, panelOpen, panelWidth } from "../ui/panel";
import { openPopMenuAt } from "../ui/pop-menu";
import { toast } from "../ui/toast";
import { History } from "./history";
import { createAssist } from "./editor/assist";
import { createChat } from "./editor/chat";
import { type EditorCore, type EditorData, FOCUS_ZOOM, cellCenter, indexMode } from "./editor/core";
import { createDocs } from "./editor/docs";
import { createDrafts } from "./editor/draft-edit";
import { createLayout } from "./editor/layout";
import { type LiveSession, createLive } from "./editor/live";
import { createNav } from "./editor/nav";
import { createPick } from "./editor/pick";
import { createSuggest } from "./editor/suggest";

export interface GraphEditor {
  graph: Graph;
  view: CanvasView;
  loadTab(tab: Tab): Promise<void>;
  /** 把還沒寫回的修改全部存檔（切換分頁、關閉前呼叫） */
  flush(): Promise<void>;
  /** 新增一般筆記；from：從這個節點新增（放在旁邊並連過去）；grow：改成這種類型、用這種關係連過去（問題解決） */
  addNote(from?: string | null, grow?: Pick<Grow, "type" | "rel"> | null): Promise<void>;
  /** 把檔案建立成文件節點（節點本身就是這份檔案，只記錄路徑；可以復原）。回傳節點 id；from 同 addNote */
  addFileNode(file: ChatFile, from?: string | null): Promise<string | null>;
  /** 把個人知識庫的段落加進目前的分頁成為筆記；file 給了就掛上那個檔案與頁碼當出處。回傳新節點的 id */
  addKbNode(p: { title: string; body: string; file?: { path: string; name: string; loc_kind: "page" | "slide" | "sheet" | "none"; n: number | null; end: number | null } }): Promise<string | null>;
  /**
   * 把程式碼建立成程式碼節點，並連到 links 這些節點（可以復原）。回傳新節點的編號。
   * manual：使用者從「＋ 新增」手動建立（不記 AI 模型，建立後選取並進入編輯）
   */
  addCodeNode(code: { title: string; body: string; links: string[] }, manual?: boolean): Promise<string | null>;
  select(id: string | null, edit?: boolean): void;
  /** 在索引中點選：選取並把視角移過去 */
  pick(id: string): void;
  toggleEdit(id: string): void;
  togglePin(id: string): void;
  linkFrom(id: string): void;
  remove(id: string): Promise<void>;
  /** 一次刪除多個節點（確認一次、復原一步）；asked：呼叫端已經確認過 */
  removeMany(ids: string[], asked?: boolean): Promise<void>;
  /** 總覽：目前分頁每個節點的資料 */
  overviewRows(): OverviewRow[];
  /** 設定多個節點的激活狀態 */
  setActive(ids: string[], on: boolean): void;
  setTitle(id: string, v: string): void;
  setBody(id: string, v: string): void;
  /** 整段換掉內文，自己算一個復原點（螢光筆標記）；文件、對話節點或內容沒變時不動 */
  rewriteBody(id: string, v: string, what: string): void;
  setColor(id: string, v: string): void;
  /** 問題、解法的狀態；null 是預設狀態 */
  setStatus(id: string, v: string | null): void;
  /** 固定全部；全部都已固定時改成解鎖全部 */
  pinAll(): Promise<void>;
  /** 是否全部節點都已固定（決定按鈕要顯示「固定全部」還是「解鎖全部」） */
  allPinned(): boolean;
  /** 刪除本頁全部節點（區塊顏色保留） */
  clearPage(): Promise<void>;
  /** 移除這個分頁的全部連結（一個復原點）；回傳移除幾條 */
  removeAllLinks(): Promise<number>;
  /** 移除頁面背景：清掉全部區塊顏色（一個復原點）；回傳清掉幾個區塊 */
  clearZones(): Promise<number>;
  /** 上色的區塊數 */
  zoneCount(): number;
  undo(): Promise<void>;
  addDoc(nodeId: string, raw: string): void;
  removeDoc(attachmentId: string): void;
  openDoc(attachmentId: string): void;
  docsOf(nodeId: string): DocView[];
  mentionTargets(): { id: string; title: string; color: string }[];
  /** 點了內文參照：飛到那個節點 */
  goto(id: string): void;
  citesOf(nodeId: string): CiteView[];
  openCite(citeId: string): void;
  /** 問答用：目前分頁的內容 */
  qaContext(): QaContext;
  /** 亮出問答路徑；onStep：使用者在圖上點了第 i 段路徑 */
  setHighlight(h: PathHighlight | null, onStep?: (i: number) => void): void;
  /** 點開第 i 段路徑的理由並把視角移過去；null 表示收起 */
  focusStep(i: number | null, leftInset?: number): void;
  /** AI 內文：節點的標題、內文與參考節點（激活的節點；沒有時用相連的節點） */
  aiBodyContext(id: string): { title: string; body: string; refs: BodyRef[]; source: RefSource; type: string } | null;
  /** 用 AI 的結果覆蓋內文，或加在內文最後（可以復原） */
  applyAiBody(id: string, text: string, how: "replace" | "append"): void;
  /** 一次覆蓋很多節點的內文（總覽的一鍵補齊）：整批一個復原點；回傳寫入幾個 */
  applyAiBodies(bodies: Map<string, string>): Promise<number>;
  /** AI 助手：目前分頁的節點編號、標題、格子座標與是否固定（不含內文） */
  assistNodes(): AssistNode[];
  /** AI 助手：上色的區塊 */
  assistZones(): { bx: number; by: number; color: string }[];
  /** AI 助手：使用者指名的節點內文（文件節點不給） */
  assistBody(id: string): { label: string; title: string; body: string; links: string[] } | null;
  /** 目前分頁的 id */
  tabId(): string | null;
  /**
   * AI 自動處理：先記一個復原點（what），之後的修改都算在裡面，直到呼叫回傳的函式結束。
   * 整次執行按一次 Ctrl+Z 就全部還原。
   */
  beginBatch(what: string): () => void;
  /** AI 自動處理：新增 AI 節點，放在 near 節點旁邊（不選取、不提示）；回傳 id */
  autoAdd(title: string, body: string, near: string | string[] | null, confidence?: number | null): Promise<string | null>;
  /** AI 自動處理：建立 AI 連結（已經連著時回傳 false；不提示） */
  autoLink(a: string, b: string, why: string): Promise<boolean>;
  /** 整批建立 AI 的連結（向量連結）：整批一個復原點；已經有的略過。回傳實際建立幾條 */
  linkMany(items: { a: string; b: string; s: number }[], origin: (s: number) => { ai_model: string | null; note: string }): Promise<number>;
  /** 兩個節點之間已經有連結 */
  isLinked(a: string, b: string): boolean;
  /** 最近一個復原點是 what 時復原它（自動處理報告的「復原這次的變更」）；不是時回傳 false */
  undoIfLatest(what: string): Promise<boolean>;
  /** AI 助手：用編號（N-03）或完整標題找節點 */
  findNode(ref: string): string | null;
  /** AI 助手代操作，每一步各自一個復原點 */
  opAdd(title: string, body: string): Promise<string | null>;
  /** 助手：新增問題、原因、解法節點；from 有值時放在旁邊並用 rel 連過去 */
  opGrow(from: string | null, type: string, rel: string, title: string, body: string): Promise<string | null>;
  /** 助手：把 a、b 之間的連結改成 kind；有方向的類型依兩端的類型決定起點，判斷不出來時 a 是起點 */
  opRetype(a: string, b: string, kind: string): Promise<boolean>;
  /** on：建立或移除連結；已經是那個狀態時回傳 false */
  opLink(a: string, b: string, on: boolean): Promise<boolean>;
  opRename(id: string, title: string): void;
  opPin(id: string, on: boolean): void;
  /** 改內文：replace 整段換掉、append 加在最後；文件節點或內容沒變時回傳 false */
  opBody(id: string, text: string, how: "replace" | "append"): boolean;
  /** 區塊上色，color 為 null 時清除；整步一個復原點；回傳改了幾個區塊 */
  opZone(blocks: [number, number][], color: string | null): Promise<number>;
  /** 把節點固定到格子：to 是格子座標，或某個節點（放在它旁邊的空格）；整步一個復原點；回傳移了幾個 */
  opMove(ids: string[], to: { cx: number; cy: number } | { near: string }): Promise<number>;
  /** 寫連結的理由；兩個節點之間沒有連結時回傳 false */
  opNote(a: string, b: string, note: string): Promise<boolean>;
  /** AI 排版要用的節點資料（目前分頁） */
  clusterNodes(): { id: string; label: string; title: string; body: string }[];
  /**
   * 套用 AI 分群：nodeColor 時每群的節點改成該群的顏色；arrange 不是 keep 時把同一群固定排在相鄰的格子，
   * bg 時再替區塊上該群的顏色（排列範圍內原本的區塊顏色被取代）。color 是 null 的群（沒分到群的）不改顏色也不上區塊色。
   * 整批一個復原點；回傳分到群的節點數。
   */
  applyClusters(groups: { ids: string[]; color: string | null; subs?: string[][] }[], opts: { nodeColor: boolean; bg: boolean; arrange: Arrange | "keep"; inner: Inner }): Promise<number>;
  /**
   * 不分群，只排列節點（不改顏色、不動區塊顏色）：方格依連結數排、中心展開把連結最多的放中間、
   * 螺旋依連結數從中心往外繞、樹狀展開由上往下長成樹、直欄依關係分層（見 cluster-layout.layers）。
   * 整批一個復原點；回傳排了幾個節點。
   */
  arrangeNodes(arrange: Arrange | "tree"): Promise<number>;
  /** 對話的「直接寫入」：這一輪回答的事件一出現就寫進知識庫（一個復原點）；what 是復原紀錄的名稱 */
  liveStart(what: string): LiveSession;
  /** 問題解決：以這個問題為魚頭（樹根）排成魚骨圖或樹狀圖，排好的都固定（一個復原點） */
  arrangeProblem(rootId: string, kind: ProblemLayout): Promise<void>;
  /** 整批加入內容（對話整理）：依編號前綴分配 seq，整批算一個復原點 */
  addContent(c: NewContent, what: string): Promise<void>;
  /** 新的一群節點要放在哪裡：目前所有節點的右邊，太寬時換到下一列（r 是這群的半徑） */
  freeCenter(r: number): { x: number; y: number };
  /** 這段對話在分頁裡的來源，以及已經整理出的總覽節點編號 */
  chatOrganized(chatId: string): { source: Source | null; overviews: string[]; chatNode: string | null };
  /** 對話節點對應的對話 id；不是對話節點或找不到時回傳 null */
  chatOf(nodeId: string): string | null;
  /** 打開對話節點的原始對話（唯讀） */
  openChatNode(nodeId: string): void;
  /** 對話總覽節點的路徑：有幾步、目前是否亮著；不是對話總覽時回傳 null */
  chatPath(nodeId: string): { steps: number; on: boolean } | null;
  toggleChatPath(nodeId: string): void;
  /** 點了對話來源（出處、附件、對話節點）：打開那段對話的原文，seq 是第幾則訊息 */
  onOpenChat(cb: ((chatId: string, seq: number | null) => void) | null): void;
  /** 在空白處按右鍵：回傳 true 表示已經處理（例如鎖定中的分頁打開解鎖選單） */
  onBlankMenu(cb: ((x: number, y: number) => boolean) | null): void;
  /** 切換節點的激活狀態 */
  toggleActive(id: string): void;
  isActive(id: string): boolean;
  clearActive(): void;
  /** 多選（右鍵拖曳框選）的節點，依加入的順序 */
  picked(): string[];
  clearPicked(): void;
  /** 批量操作：對多選的節點上色、固定或解除固定、刪除（先確認）、加進激活。各算一個復原點 */
  pickColor(color: string): void;
  pickPin(on: boolean): void;
  pickDelete(): Promise<void>;
  pickActivate(): void;
  pickDeactivate(): void;
  /** 等使用者點畫布上的位置，把多選的節點排成方陣移過去並固定（點在上色的區塊裡就放在區塊中央） */
  pickMove(): void;
  /** 等使用者點畫布上的位置（右鍵或 Esc 取消），點了就用那個世界座標呼叫 cb（背包放下用） */
  placeFor(hint: string, cb: (w: { x: number; y: number }) => void): void;
  /** 替目前分頁記一個復原點（先把還沒存的寫完） */
  recordUndo(what: string): Promise<void>;
  /** 替其他分頁記一個復原點（背包移走節點的原分頁；snap 是移走之前的內容） */
  pushHistory(tabId: string, what: string, snap: TabContent): void;
  /** 設定多選（背包放下後選取放好的節點） */
  setPicked(ids: string[]): void;
  /** 問答聚焦範圍的預覽（範圍外的節點變暗）；null 表示不顯示 */
  setScope(scope: Map<string, number> | null): void;
  /** 邊答邊建圖：加入串流解析出的草稿節點或連結 */
  draftAdd(ev: StreamEvent): void;
  draftView(): DraftView;
  /** 把勾選的草稿寫入知識庫：nodeKeys 是草稿節點，edges 是既有節點之間的新關聯（索引），bodies 是內文補充（索引） */
  draftAccept(nodeKeys: string[], edges: number[], bodies?: number[]): Promise<void>;
  /** 捨棄草稿；什麼都不給時全部捨棄（也忘掉這次對話直接寫入的節點）；edges／bodies 是既有節點之間的新關聯、內文補充的索引 */
  draftDiscard(keys?: string[], edges?: number[], bodies?: number[]): void;
  /** 開新對話：忘掉上一段對話直接寫入的節點（索引不再列出它們） */
  draftForget(): void;
  /** 在圖上標出並飛到這個草稿；null 表示取消 */
  draftPick(key: string | null, leftInset?: number): void;
  /** 使用者在圖上點了草稿 */
  onDraftClick(cb: ((key: string | null) => void) | null): void;
  /** 在圖上選取的草稿（沒有時是 null） */
  draftPicked(): string | null;
  /** 把視角移到這些節點的中心；leftInset：左邊被面板擋住的寬度 */
  focusNodes(ids: string[], leftInset?: number): void;
  /** cx、cy：節點所在的格子 */
  nodeInfo(id: string): { label: string; title: string; color: string; file: boolean; cx: number; cy: number; ai: boolean; type: string } | null;
  aiBox(nodeId: string): AiBoxView | null;
  aiSuggest(nodeId: string): void;
  /** 文件節點的檔案文字（讀過的用快取）；讀不到時是 null */
  aiFileText(nodeId: string): Promise<string | null>;
  aiAccept(nodeId: string, targetIds: string[]): void;
  aiDismiss(nodeId: string, targetId: string): void;
  /** 匯入後：丟掉目前分頁的暫存狀態（不存檔）與所有復原紀錄 */
  detach(): void;
  /** 放開目前分頁：丟掉暫存狀態（呼叫前要先 flush）；接著會重新載入 */
  release(): void;
  /** 分頁被刪除後，清掉它的復原紀錄 */
  forget(tabId: string): void;
  redo(): Promise<void>;
  /** 鍵盤導覽：方向鍵、空白鍵、Enter、Backspace。有處理時回傳 true */
  navKey(key: string): boolean;
  /** 滑鼠停在索引的哪一列 */
  indexHover(id: string | null): void;
  /** AI 助手的步驟按鈕所指的對象：節點（虛線圈）、連結（實線，cut 時中間加紅色 ✕）、格子或區塊（虛線框）；不給表示取消 */
  peek(p: AssistPeek | null): void;
  /** Esc：離開非瀏覽模式，或收起側面板（同時取消選取）。有處理時回傳 true */
  escape(): boolean;
  refreshPanel(): void;
}

export interface DraftView {
  nodes: { key: string; title: string; body: string; basis: string[] }[];
  /** 既有節點之間的新關聯（索引對應 draftAccept 的 edges） */
  links: { index: number; a: string; b: string; why: string }[];
  /** 要補進既有節點內文的內容（索引對應 draftAccept 的 bodies） */
  bodies: { index: number; id: string; title: string; text: string }[];
  picked: string | null;
  /** 資料夾式索引：草稿、這次對話直接寫入的節點，和它們相連的既有節點（整個相連範圍） */
  tree: DraftTreeItem[];
}

export interface DraftTreeItem {
  /** draft：草稿（可以加入或不要）；recent：這次對話直接寫入的；node：既有節點 */
  state: "draft" | "recent" | "node";
  /** 草稿的 key（state = draft） */
  key?: string;
  /** 節點 id（state = recent／node） */
  id?: string;
  depth: number;
  last: boolean;
  guides: boolean[];
  title: string;
  type: string;
  status: string | null;
  /** 編號（草稿是空字串） */
  label: string;
}

export interface QaContext {
  nodes: Node[];
  relations: Relation[];
  /** 節點的出處文字（給模型看），例如「年報.pdf p.3「摘錄」」 */
  citeText(nodeId: string): string[];
  /** 檢查引用用：節點的標題、內文與出處摘錄 */
  textOf(nodeId: string): string;
  /** 兩個節點之間是否已經有關係 */
  linked(a: string, b: string): boolean;
  /** 先讀好文件節點的檔案（之後再取一次 context，文件節點的內文就是檔案文字）。回傳讀不到的節點標題 */
  loadFiles(): Promise<string[]>;
  /** 文件節點的檔案路徑（不是文件節點時是 null） */
  filePath(nodeId: string): string | null;
}

/** changed：節點或連結的數量改變時呼叫（更新 HUD 與分頁列的計數）。 */
export function createGraphEditor(canvas: HTMLCanvasElement, changed: () => void): GraphEditor {
  const graph = new Graph();
  const st: EditorData = { tab: null, zones: [], sources: [], attachments: [], citations: [], highlight: null, onStep: null, chatPathOn: null, openChat: null };
  const pending = new Map<string, NodePatch>();
  let editTimer: number | undefined;
  let camTimer: number | undefined;
  let camDirty: Camera | null = null;
  const fail = (e: unknown) => toast(e instanceof Error ? e.message : String(e));
  const history = new History();
  let blankMenuCb: ((x: number, y: number) => boolean) | null = null;
  /** 問答聚焦範圍的預覽 */
  let scope: Map<string, number> | null = null;
  /** 正在編輯文字的節點：同一段編輯只記一次復原點 */
  let editUndoFor: string | null = null;
  /** AI 自動處理中：整次只記一個復原點，期間的修改不再各自記錄 */
  let batching = false;
  /** 畫布：各模組建好之後才建立（它的事件會用到各模組） */
  let view!: CanvasView;

  function snapshot(): TabContent {
    return {
      nodes: graph.nodes.map((n) => ({ ...n.data })),
      relations: graph.links.map((l) => l.data),
      zones: st.zones.map((z) => ({ ...z })),
      sources: st.sources.map((s) => ({ ...s })),
      // 只留下還存在的節點的附件（例如清除本頁之後）
      attachments: st.attachments.filter((a) => graph.get(a.node_id)).map((a) => ({ ...a })),
      citations: st.citations.map((c) => ({ ...c })),
    };
  }
  /** 修改前呼叫，記下復原點。 */
  function record(what: string) {
    if (st.tab && !batching) history.record(st.tab.id, what, snapshot());
  }
  const nameOf = (id: string) => {
    const n = graph.get(id);
    return n ? t("common.quote", { s: n.data.title || label(n.data) }) : "";
  };
  function linkedTo(id: string): Set<string> {
    const s = new Set<string>();
    for (const l of graph.links) {
      if (l.data.from_id === id) s.add(l.data.to_id);
      if (l.data.to_id === id) s.add(l.data.from_id);
    }
    return s;
  }
  function setZones(next: typeof st.zones) {
    st.zones = next;
    graph.zones = zonesToMap(st.zones);
    graph.heat(0.3);
  }

  // ---- 存檔 ----
  async function flushEdits() {
    clearTimeout(editTimer);
    const items = [...pending];
    pending.clear();
    for (const [id, patch] of items) await api.nodes.update(id, patch).catch(fail);
  }

  async function savePositions() {
    if (!st.tab) return;
    const items = graph.takeMovedPositions();
    if (items.length) await api.nodes.setPositions(items).catch(fail);
  }

  async function saveCamera() {
    clearTimeout(camTimer);
    if (!st.tab || !camDirty) return;
    const cam = camDirty;
    camDirty = null;
    await api.tabs.setCamera(st.tab.id, cam).catch(fail);
  }

  // 鎖定分頁（解鎖中）存檔要整頁重新加密：節點自己飄動的位置不定時存，只在拖曳後、換分頁、上鎖等時候存
  setInterval(() => {
    if (!st.tab?.locked) void savePositions();
  }, 2000);

  /** 先改記憶體中的節點，再延遲合併寫回。immediate：馬上存（例如固定位置）。 */
  function patchNode(id: string, patch: NodePatch, immediate = false) {
    const n = graph.get(id);
    if (!n) return;
    n.data = { ...n.data, ...patch };
    // 固定、移動、換外形會改變排列
    if ("pinned" in patch || "x" in patch || "y" in patch || "type" in patch) graph.heat(0.3);
    pending.set(id, { ...pending.get(id), ...patch });
    clearTimeout(editTimer);
    editTimer = window.setTimeout(() => void flushEdits(), immediate ? 0 : 400);
  }

  /** 一次改動很多節點時，直接把整個分頁內容寫回（和復原用的是同一個方法）。 */
  async function writeAll() {
    if (!st.tab) return;
    pending.clear();
    await api.tabs.replaceContent(st.tab.id, snapshot());
  }

  // ---- 面板與索引 ----
  /** AI 助手的步驟按鈕所指的對象（只畫在畫布上，不存檔） */
  let peekState: { ids: Set<string>; links: NonNullable<AssistPeek["links"]>; rects: { x0: number; y0: number; x1: number; y1: number }[] } = { ids: new Set(), links: [], rects: [] };
  let lastSel: string | null = null;
  let lastEditing = false;
  /** 要預覽的節點：索引上的滑鼠優先，其次是索引游標 */
  function peekId(): string | null {
    const { indexHoverId, cursorId } = editorState.get();
    return indexHoverId ?? (indexMode() ? cursorId : null);
  }
  /** 畫布上要加標記的節點 */
  function markId(): string | null {
    const { selectedId, indexHoverId } = editorState.get();
    if (!selectedId) return peekId();
    return indexHoverId && indexHoverId !== selectedId ? indexHoverId : null;
  }

  function refreshPanel() {
    const { selectedId, editing, cursorId } = editorState.get();
    if (cursorId && !graph.get(cursorId)) editorState.set({ cursorId: null });
    renderNodePanel(graph.get(selectedId), editing);
    if (!selectedId) renderPreview(graph.get(peekId()));
    renderIndex(graph.nodes, selectedId, editorState.get().cursorId);
  }

  function graphChanged() {
    refreshPanel();
    changed();
  }

  // ---- 操作 ----
  /** 鍵盤導覽選取時不要把焦點搶到標題輸入框 */
  let quietSelect = false;

  function select(id: string | null, edit = false) {
    if (editorState.get().editing && id !== editorState.get().selectedId) void flushEdits();
    // 對話路徑跟著選取：取消選取時一起關掉
    if (!id && st.chatPathOn) {
      st.chatPathOn = null;
      st.highlight = null;
    }
    editorState.set({ selectedId: id, editing: !!id && (edit || modeState.get().mode === "edit") });
  }

  function pinTo(id: string, wx: number, wy: number) {
    const n = graph.get(id);
    if (!n) return;
    n.vx = n.vy = 0;
    patchNode(id, { x: cellCenter(wx), y: cellCenter(wy), pinned: true }, true);
    refreshPanel();
  }

  /**
   * 剛建立的節點（復原點由呼叫端記好）：from 給了就用 rel 連過去（有方向時新節點是起點）；
   * 分頁原本的節點全部固定時，新節點也釘到附近的空格，不到處飄。
   */
  async function settleNew(id: string, from: string | null = null, rel = "related", origin?: RelationOrigin) {
    const n = graph.get(id);
    if (!n) return;
    if (from && from !== id && graph.get(from) && !graph.linkBetween(from, id)) graph.addLink(await api.relations.create(id, from, rel, origin));
    // 問題解決：父節點已經固定（排好版）時，新的子節點放進附近的空位並固定，舊的都不動
    const p = from ? graph.get(from) : undefined;
    if (p?.data.pinned && CHILD_RELS.has(rel)) {
      const cell = (v: number) => Math.floor(v / GRID);
      const at = (o: GNode): [number, number] => [cell(o.data.x), cell(o.data.y)];
      const [px, py] = at(p);
      // 偏好的方向：兄弟節點的平均方向；沒有兄弟時沿著上一層 → 父節點的方向
      const sibs = graph.links
        .filter((l) => l.data.to_id === p.data.id && l.data.from_id !== id && CHILD_RELS.has(l.data.type))
        .map((l) => graph.get(l.data.from_id))
        .filter((o): o is GNode => !!o?.data.pinned);
      const up = graph.links.find((l) => l.data.from_id === p.data.id && CHILD_RELS.has(l.data.type));
      const gp = up && graph.get(up.data.to_id);
      const dir: [number, number] | null = sibs.length
        ? [sibs.reduce((s, o) => s + at(o)[0] - px, 0), sibs.reduce((s, o) => s + at(o)[1] - py, 0)]
        : gp
          ? [px - at(gp)[0], py - at(gp)[1]]
          : null;
      const occupied = graph.nodes.filter((o) => o !== n && o.data.pinned).map(at);
      const [x, y] = growSpot([px, py], occupied, dir);
      pinTo(id, x * GRID + GRID / 2, y * GRID + GRID / 2);
      return;
    }
    const others = graph.nodes.filter((o) => o !== n);
    if (!others.length || !others.every((o) => o.data.pinned)) return;
    const spot = layoutPins(graph.nodes.map((o) => ({ id: o.data.id, x: o.x, y: o.y, deg: o.deg, pinned: o !== n }))).get(id);
    if (spot) pinTo(id, spot.x, spot.y);
  }

  function togglePin(id: string) {
    const n = graph.get(id);
    if (!n) return;
    if (n.data.pinned) {
      record(t("hist.unpin"));
      patchNode(id, { pinned: false }, true);
      toast(t("msg.unpinned", { label: label(n.data) }));
      sfx("unpin");
    } else {
      record(t("hist.pin"));
      pinTo(id, n.x, n.y);
      toast(t("msg.pinned", { label: label(n.data) }));
      sfx("pin");
    }
    refreshPanel();
  }

  async function linkClick(id: string) {
    const first = editorState.get().linkFirstId;
    const n = graph.get(id)!;
    if (!first) {
      editorState.set({ linkFirstId: id });
      toast(t("msg.linkFirst", { label: label(n.data) }));
      sfx("linkFirst");
      return;
    }
    if (first === id) {
      editorState.set({ linkFirstId: null });
      toast(t("msg.released"));
      return;
    }
    const a = graph.get(first)!;
    const existing = graph.linkBetween(first, id);
    if (existing) {
      record(t("hist.unlink"));
      await api.relations.remove(existing.data.id);
      graph.removeLink(existing.data.id);
      toast(t("msg.unlinked", { a: label(a.data), b: label(n.data) }));
      sfx("unlink");
    } else {
      record(t("hist.link"));
      graph.addLink(await api.relations.create(first, id));
      // 兩端輕輕互拉一下，讓新連結看得出來
      const dx = n.x - a.x;
      const dy = n.y - a.y;
      const d = Math.hypot(dx, dy) || 1;
      a.vx += (dx / d) * 1.6;
      a.vy += (dy / d) * 1.6;
      n.vx -= (dx / d) * 1.6;
      n.vy -= (dy / d) * 1.6;
      toast(t("msg.linked", { a: label(a.data), b: label(n.data) }));
      sfx("link");
    }
    graphChanged();
  }

  async function removeMany(ids: string[], asked = false) {
    const ns = ids.map((id) => graph.get(id)).filter((n): n is NonNullable<typeof n> => !!n);
    if (!ns.length) return;
    const one = ns.length === 1 ? ns[0] : null;
    // 單一節點沒有內文時直接刪（可以復原）；多個節點一律先確認
    if (!asked && (!one || one.data.body.trim())) {
      const msg = one ? t("msg.deleteOne", { name: one.data.title || label(one.data) }) : t("msg.deleteMany", { n: ns.length });
      if (!(await ask({ title: t("msg.deleteTitle"), msg, ok: t("menu.delete"), danger: true }))) return;
    }
    record(one ? t("hist.delete", { name: nameOf(one.data.id) }) : t("hist.deleteN", { n: ns.length }));
    for (const n of ns) {
      const id = n.data.id;
      pending.delete(id);
      await api.nodes.remove(id);
      st.attachments = st.attachments.filter((a) => a.node_id !== id);
      st.citations = st.citations.filter((c) => c.target_id !== id);
      graph.removeNode(id);
    }
    const gone = new Set(ns.map((n) => n.data.id));
    const s = editorState.get();
    if (s.selectedId && gone.has(s.selectedId)) select(null);
    if (s.linkFirstId && gone.has(s.linkFirstId)) editorState.set({ linkFirstId: null });
    if (s.active.some((x) => gone.has(x))) editorState.set({ active: s.active.filter((x) => !gone.has(x)) });
    if (s.picked.some((x) => gone.has(x))) editorState.set({ picked: s.picked.filter((x) => !gone.has(x)) });
    graphChanged();
    toast(one ? t("msg.deleted", { label: label(one.data) }) : t("msg.deletedN", { n: ns.length }));
    sfx("remove");
  }

  // ---- 各功能模組 ----
  const core: EditorCore = {
    graph,
    canvas,
    get view() {
      return view;
    },
    st,
    history,
    fail,
    record,
    patchNode,
    flushEdits,
    savePositions,
    writeAll,
    graphChanged,
    refreshPanel,
    select,
    selectQuiet(id) {
      quietSelect = true;
      select(id);
      quietSelect = false;
    },
    pinTo,
    settleNew,
    togglePin,
    removeMany,
    setZones,
    nameOf,
    linkedTo,
    resetEditUndo() {
      editUndoFor = null;
    },
  };
  const pick = createPick(core);
  const layout = createLayout(core);
  const docs = createDocs(core);
  const chat = createChat(core, docs.sourceOfNode);
  const suggest = createSuggest(core, docs.fileTextOf);
  const drafts = createDrafts(core);
  const assist = createAssist(core);
  const navKey = createNav(core);
  const live = createLive(core, (id) => drafts.recent(id));

  /** 節點的右鍵選單（和側面板下方的按鈕相同） */
  function nodeMenu(id: string, x: number, y: number) {
    const n = graph.get(id);
    if (!n) return;
    const on = editorState.get().active.includes(id);
    openPopMenuAt(x, y, [
      { sep: `${label(n.data)}　${n.data.title.slice(0, 16)}` },
      { icon: "✎", label: t("menu.edit"), hint: "Enter", run: () => select(id, true) },
      { icon: "＋", label: t("menu.addFrom"), hint: "N", run: () => void addNote(id).catch(fail) },
      // 問題、原因：長出子問題、原因、解法（關係類型跟著選好）
      ...(GROWS[n.data.type] ?? []).map((g) => ({ icon: "＋", label: t(g.label), run: () => void addNote(id, g).catch(fail) })),
      // 問題：以它為魚頭／樹根排版
      ...(n.data.type === QUESTION
        ? [
            { icon: "⫘", label: t("menu.fishbone"), hint: t("menu.fishbone.hint"), run: () => void layout.api.arrangeProblem(id, "fishbone") },
            { icon: "⊤", label: t("menu.problemTree"), hint: t("menu.problemTree.hint"), run: () => void layout.api.arrangeProblem(id, "tree") },
          ]
        : []),
      { icon: "📌", label: t(n.data.pinned ? "menu.unpin" : "menu.pin"), hint: "P", run: () => togglePin(id) },
      { icon: "⚡", label: t(on ? "menu.deactivate" : "menu.activate"), hint: t("menu.activate.hint"), run: () => pick.toggleActive(id) },
      {
        icon: "⌁",
        label: t("menu.linkFrom"),
        run: () => {
          setMode("link");
          editorState.set({ linkFirstId: id });
          toast(t("msg.linkFrom", { label: label(n.data) }));
        },
      },
      { icon: "✕", label: t("menu.delete"), danger: true, run: () => void removeMany([id]).catch(fail) },
      // 問題、解法：切換狀態（放最後，小標題才不會蓋到其他項目）
      ...(STATUSES[n.data.type]
        ? [
            { sep: t("panel.status") },
            ...STATUSES[n.data.type].map((s) => ({
              icon: statusOf(n.data) === s ? "●" : "○",
              label: t(statusKey(n.data.type, s)),
              run: () => setStatus(id, s),
            })),
          ]
        : []),
    ]);
  }

  /** 問題、解法的狀態（一個復原點）；null 是預設狀態 */
  function setStatus(id: string, v: string | null) {
    const n = graph.get(id);
    if (!n || !STATUSES[n.data.type] || statusOf(n.data) === v) return;
    record(t("hist.status"));
    patchNode(id, { status: v }, true);
    toast(t("msg.status", { label: label(n.data), s: t(statusKey(n.data.type, v)) }));
    refreshPanel();
  }

  /** 滑鼠所在的連線（世界座標；隱藏連結時只算看得到的） */
  function linkAt(w: Point) {
    const tol = 8 / view.camera().z;
    const { selectedId, hoverId } = editorState.get();
    const shown = settings.get().showLinks;
    let best: (typeof graph.links)[number] | undefined;
    let bestD = tol;
    for (const l of graph.links) {
      if (!shown && ![selectedId, hoverId].some((x) => x && (x === l.data.from_id || x === l.data.to_id))) continue;
      const a = graph.get(l.data.from_id);
      const b = graph.get(l.data.to_id);
      if (!a || !b) continue;
      const d = segDist(w, a, b);
      if (d <= bestD) {
        bestD = d;
        best = l;
      }
    }
    return best;
  }

  /** 改關係類型（from 是起點），一個復原點 */
  async function retypeLink(relId: string, kind: string, from: string) {
    record(t("hist.retype"));
    const r = await api.relations.retype(relId, kind, from);
    graph.removeLink(relId);
    graph.addLink(r);
    graphChanged();
    toast(t("msg.retyped", { a: label(graph.get(r.from_id)!.data), b: label(graph.get(r.to_id)!.data), kind: t(relKey(kind)) }));
  }

  async function opRetype(a: string, b: string, kind: string) {
    const l = graph.linkBetween(a, b);
    const na = graph.get(a);
    const nb = graph.get(b);
    if (!l || !na || !nb) return false;
    const from = retypeFrom(kind, { id: a, type: na.data.type }, { id: b, type: nb.data.type });
    if (l.data.type === kind && l.data.from_id === from) return false;
    await retypeLink(l.data.id, kind, from);
    return true;
  }

  /** 連線的右鍵選單：改關係類型（有方向的類型依兩端的類型決定起點）、反轉方向、移除 */
  function linkMenu(relId: string, x: number, y: number) {
    const l = graph.links.find((k) => k.data.id === relId);
    const a = l && graph.get(l.data.from_id);
    const b = l && graph.get(l.data.to_id);
    if (!l || !a || !b) return;
    const cur = l.data.type;
    const retype = (kind: string, from: string) => retypeLink(relId, kind, from);
    openPopMenuAt(x, y, [
      { sep: `${label(a.data)} ${DIRECTED.has(cur) ? "→" : "—"} ${label(b.data)}` },
      ...RELATION_KINDS.map((k) => ({
        icon: k === cur ? "●" : "○",
        label: t(relKey(k)),
        hint: DIRECTED.has(k) ? t("rel.hint.directed") : "",
        disabled: k === cur,
        run: () => void retype(k, retypeFrom(k, { id: a.data.id, type: a.data.type }, { id: b.data.id, type: b.data.type })).catch(fail),
      })),
      ...(DIRECTED.has(cur) ? [{ icon: "⇄", label: t("rel.flip"), run: () => void retype(cur, b.data.id).catch(fail) }] : []),
      {
        icon: "✕",
        label: t("rel.remove"),
        danger: true,
        run: async () => {
          record(t("hist.unlink"));
          await api.relations.remove(relId).catch(fail);
          graph.removeLink(relId);
          graphChanged();
          toast(t("msg.unlinked", { a: label(a.data), b: label(b.data) }));
          sfx("unlink");
        },
      },
    ]);
  }

  view = createCanvasView(canvas, {
    settings,
    viewWidth: () => window.innerWidth - panelWidth(),
    onZoomChange: (z) => ($("btnZoom").textContent = `${Math.round(z * 100)}%`),
    onCameraChange: (cam) => {
      if (!st.tab) return;
      camDirty = { x: Math.round(cam.x), y: Math.round(cam.y), z: Math.round(cam.z * 1000) / 1000 };
      clearTimeout(camTimer);
      camTimer = window.setTimeout(saveCamera, 600);
    },
    onContextMenu: (id, x, y) => {
      // 「移到…」等待中：右鍵取消
      if (pick.cancelPlace()) return;
      const mode = modeState.get().mode;
      // 激活模式：右鍵點節點也是切換激活
      if (mode === "activate" && id) return pick.toggleActive(id);
      // 瀏覽模式：節點的右鍵選單
      if (mode === "view" && id) {
        select(id);
        return nodeMenu(id, x, y);
      }
      // 瀏覽模式：連線的右鍵選單（改關係類型）
      if (mode === "view" && !id && !st.tab?.locked) {
        const l = linkAt(toWorld(view.camera(), x, y));
        if (l) return linkMenu(l.data.id, x, y);
      }
      if (!id && blankMenuCb?.(x, y)) return;
      setMode("view");
    },
    tick: (t) => step(graph, t),
    drawWorld: (ctx, cam, t, pointer, busy) =>
      drawGraph(ctx, graph, cam, t, {
        ...editorState.get(),
        ...settings.get(),
        mode: modeState.get().mode,
        markId: markId(),
        peekLinks: peekState.links,
        peekIds: peekState.ids,
        peekRects: peekState.rects,
        highlight: st.highlight,
        active: new Set(editorState.get().active),
        picked: new Set(editorState.get().picked),
        drafts: drafts.draw(),
        scope,
        aiMark: suggest.mark,
        pointer,
        busy,
        light: isLight(),
        th: palette(),
      }),
    hitTest: (w) => graph.hitTest(w.x, w.y)?.data.id ?? null,
    canDrag: () => modeState.get().mode !== "link",
    onDrag: (id, w) => {
      const n = graph.get(id);
      if (!n) return;
      n.drag = w;
      pick.drag(n, w);
    },
    onDragEnd: (id, moved) => {
      const n = graph.get(id);
      const group = pick.dragEnd(id);
      if (!n) return;
      const all = [n, ...group];
      for (const m of all) m.drag = null;
      if (moved && st.tab?.locked) void savePositions();
      // 固定的節點被拖到別處：改固定在新的格子（整組時只記一個復原點）
      const pinned = moved ? all.filter((m) => m.data.pinned) : [];
      if (pinned.length) {
        record(t("hist.movePinned"));
        for (const m of pinned) pinTo(m.data.id, m.x, m.y);
      }
    },
    onClick: (id, w, add) => {
      const place = pick.takePlace();
      if (place) return place(w);
      const mode = modeState.get().mode;
      // 激活模式：點節點切換激活，不改變選取
      if (mode === "activate" && id) return pick.toggleActive(id);
      // Ctrl／Shift+點擊：切換激活，不改變選取
      if (add && mode !== "link") {
        if (id) pick.toggleActive(id);
        return;
      }
      // 點了 AI 草稿：切換選取（再點一次取消）；點到其他地方取消草稿的選取
      if (drafts.click(id, w)) return;
      // 問答路徑亮著時，點線段看這一步的理由
      if (!id && st.highlight && mode !== "link") {
        const hl = st.highlight;
        const i = pathSegmentAt(
          w,
          hl.path.map((p) => graph.get(p) ?? null),
          12 / view.camera().z,
        );
        if (i >= 0) {
          hl.focus = hl.focus === i ? null : i;
          st.onStep?.(hl.focus ?? -1);
          return;
        }
      }
      const { selectedId, linkFirstId } = editorState.get();
      if (mode === "link") {
        if (id) linkClick(id).catch(fail);
        else if (linkFirstId) {
          editorState.set({ linkFirstId: null });
          toast(t("msg.released"));
        }
      } else if (id) {
        select(id);
        sfx("select");
      } else if (mode === "edit" && !selectedId && isCenterCell(w.x, w.y)) void layout.editZone(w.x, w.y).catch(fail);
      else if (mode === "edit" && selectedId) {
        record(t("hist.pin"));
        pinTo(selectedId, w.x, w.y);
        toast(t("msg.pinnedHere", { label: label(graph.get(selectedId)!.data) }));
        sfx("pin");
      } else select(null);
    },
    onMarquee: (a, b) => {
      if (modeState.get().mode === "link") return;
      pick.marquee(a, b);
    },
    onPickMarquee: (a, b, add) => pick.pickMarquee(a, b, add),
    onDoubleClick: (id) => {
      if (modeState.get().mode !== "view") return;
      const chatId = chat.chatOf(id);
      if (chatId) {
        select(id);
        return void st.openChat?.(chatId, null);
      }
      select(id, true);
    },
    onHover: (id) => editorState.set({ hoverId: id }),
  });

  let lastPeek: string | null = null;
  let lastCursor: string | null = null;
  editorState.subscribe(({ selectedId, editing, cursorId }) => {
    const peek = peekId();
    if (!selectedId && (peek !== lastPeek || cursorId !== lastCursor)) {
      renderPreview(graph.get(peek));
      renderIndex(graph.nodes, selectedId, cursorId);
    }
    lastPeek = peek;
    lastCursor = cursorId;
    // 滑鼠移動只改 hoverId，不需要重畫面板
    if (selectedId === lastSel && editing === lastEditing) return;
    editUndoFor = null;
    // 編輯結束（換選取或離開編輯）：內容改過就自動請 AI 建議
    suggest.editChanged(selectedId, editing);
    const newlyEditing = !!selectedId && editing && (selectedId !== lastSel || !lastEditing);
    lastSel = selectedId;
    lastEditing = editing;
    refreshPanel();
    if (newlyEditing && !quietSelect) {
      openPanel();
      focusTitle();
    }
  });
  // 節點等級的名次改了：重算等級（索引與圖上的 TOP 標示跟著換）
  let tierCuts = settings.get().tiers;
  setTierCuts(tierCuts);
  settings.subscribe((s) => {
    if (s.tiers !== tierCuts) {
      tierCuts = s.tiers;
      setTierCuts(tierCuts);
      graph.recompute();
    }
    refreshPanel();
  });

  async function addNote(from: string | null = null, grow: Pick<Grow, "type" | "rel"> | null = null) {
    if (!st.tab) return;
    const base = graph.get(from ?? editorState.get().selectedId) ?? view.viewCenter();
    record(t("hist.add"));
    const n = await api.nodes.create({
      tab_id: st.tab.id,
      type: grow?.type,
      x: base.x + Math.random() * 90 - 45,
      y: base.y + Math.random() * 90 - 45,
      title: t(grow && grow.type !== "note" ? (`node.new.${grow.type}` as Key) : "node.newTitle"),
      color: PALETTE[graph.nodes.length % PALETTE.length],
    });
    graph.addNode(n);
    await settleNew(n.id, from, grow?.rel);
    select(n.id, true);
    graphChanged();
    toast(t("msg.added", { label: label(n) }));
    sfx("add");
  }

  async function addCodeNode(code: { title: string; body: string; links: string[] }, manual = false): Promise<string | null> {
    if (!st.tab) return null;
    const near = code.links.map((id) => graph.get(id)).find((n) => n);
    const base = near ?? graph.get(editorState.get().selectedId) ?? view.viewCenter();
    const model = manual ? null : activeConfig().model;
    record(t("hist.addCode"));
    const n = await api.nodes.create({
      tab_id: st.tab.id,
      type: CODE_NODE,
      x: base.x + Math.random() * 120 - 60,
      y: base.y + Math.random() * 120 - 60,
      title: code.title,
      body: code.body,
      ai_model: model,
      color: PALETTE[graph.nodes.length % PALETTE.length],
    });
    graph.addNode(n);
    let links = 0;
    for (const id of code.links) {
      if (!graph.get(id) || graph.linkBetween(n.id, id)) continue;
      // 手動建立的連結是使用者的；AI 回答裡的程式碼才記 AI 與依據
      const origin = manual ? undefined : { created_by: "ai" as const, ai_model: model, note: t("graph.basis") };
      graph.addLink(await api.relations.create(n.id, id, "related", origin));
      links++;
    }
    await settleNew(n.id);
    graphChanged();
    if (manual) {
      select(n.id, true);
      toast(t("msg.added", { label: label(n) }));
    } else toast(t("msg.codeNodeAdded", { label: label(n), links }));
    return label(n);
  }

  /** 復原或重做：先把還沒存的寫完，再把分頁換成快照。 */
  async function travel(dir: "undo" | "redo") {
    if (!st.tab) return;
    await flushEdits();
    await savePositions();
    const e = dir === "undo" ? history.undo(st.tab.id, snapshot()) : history.redo(st.tab.id, snapshot());
    if (!e) return toast(t(dir === "undo" ? "msg.noUndo" : "msg.noRedo"));
    await api.tabs.replaceContent(st.tab.id, e.snap);
    graph.restore(e.snap.nodes, e.snap.relations);
    setZones(e.snap.zones);
    st.sources = e.snap.sources;
    st.attachments = e.snap.attachments;
    st.citations = e.snap.citations;
    editUndoFor = null;
    const s = editorState.get();
    if (s.selectedId && !graph.get(s.selectedId)) select(null);
    if (s.linkFirstId && !graph.get(s.linkFirstId)) editorState.set({ linkFirstId: null });
    if (s.picked.some((x) => !graph.get(x))) editorState.set({ picked: s.picked.filter((x) => graph.get(x)) });
    graphChanged();
    toast(t(dir === "undo" ? "msg.undone" : "msg.redone", { what: e.label }));
    sfx(dir);
  }

  // 模式切換：清掉連結模式的鎖定；進入編輯模式時，選取中的節點直接可以編輯
  modeState.subscribe(({ mode }) => {
    const s = editorState.get();
    if (s.linkFirstId) editorState.set({ linkFirstId: null });
    if (mode === "edit" && s.selectedId && !s.editing) editorState.set({ editing: true });
    else if (mode !== "edit" && s.editing) {
      editorState.set({ editing: false });
      void flushEdits();
    }
  });

  /** 放開目前分頁：丟掉暫存狀態（不存檔） */
  function drop() {
    clearTimeout(editTimer);
    clearTimeout(camTimer);
    pending.clear();
    camDirty = null;
    st.tab = null;
  }

  return {
    graph,
    view,
    ...pick.api,
    ...layout.api,
    liveStart: (what) => live.start(what),
    ...docs.api,
    ...chat.api,
    ...suggest.api,
    ...drafts.api,
    ...assist,
    async loadTab(tab) {
      await this.flush();
      const [ns, rs, d, cites] = await Promise.all([api.nodes.list(tab.id), api.relations.list(tab.id), api.attachments.list(tab.id), api.citations.list(tab.id)]);
      st.sources = d.sources;
      st.attachments = d.attachments;
      st.citations = cites;
      st.tab = tab;
      graph.load(ns, rs, tab.anchor);
      st.highlight = null;
      st.chatPathOn = null;
      scope = null;
      drafts.clear();
      editorState.set({ active: [], picked: [] });
      pick.reset();
      suggest.clear();
      setZones(tab.zones.map((z) => ({ ...z })));
      view.setCamera(tab.camera);
      editorState.set({ selectedId: null, editing: false, linkFirstId: null, hoverId: null, cursorId: null, indexHoverId: null });
      setMode("view");
      graphChanged();
    },
    async flush() {
      await flushEdits();
      await savePositions();
      await saveCamera();
    },
    addNote: (from, grow) => addNote(from, grow).catch(fail),
    addCodeNode: (code, manual) =>
      addCodeNode(code, manual).catch((e) => {
        fail(e);
        return null;
      }),
    select,
    pick(id) {
      const n = graph.get(id);
      if (!n) return;
      if (modeState.get().mode === "link") return void linkClick(id).catch(fail);
      select(id);
      view.flyTo(n.x, n.y, 0, FOCUS_ZOOM);
      n.flash = performance.now();
      sfx("focus");
    },
    toggleEdit(id) {
      if (editorState.get().editing) {
        editorState.set({ editing: false });
        void flushEdits();
        toast(t("msg.saved", { label: label(graph.get(id)!.data) }));
      } else select(id, true);
    },
    togglePin,
    linkFrom(id) {
      setMode("link");
      editorState.set({ linkFirstId: id });
      toast(t("msg.linkFrom", { label: label(graph.get(id)!.data) }));
    },
    remove: (id) => removeMany([id]).catch(fail),
    removeMany: (ids, asked) => removeMany(ids, asked).catch(fail),
    overviewRows() {
      const light = isLight();
      const active = new Set(editorState.get().active);
      const near = new Map<string, string[]>();
      for (const l of graph.links) {
        near.set(l.data.from_id, [...(near.get(l.data.from_id) ?? []), l.data.to_id]);
        near.set(l.data.to_id, [...(near.get(l.data.to_id) ?? []), l.data.from_id]);
      }
      return graph.nodes.map((n) => ({
        id: n.data.id,
        seq: n.data.seq,
        label: label(n.data),
        title: n.data.title,
        body: n.data.body,
        color: col(nodeColor(n.data), light),
        hue: nodeColor(n.data),
        deg: n.deg,
        pinned: n.data.pinned,
        active: active.has(n.data.id),
        byAi: n.data.created_by === "ai",
        type: n.data.type,
        createdAt: n.data.created_at,
        updatedAt: n.data.updated_at,
        links: (near.get(n.data.id) ?? []).flatMap((x) => {
          const m = graph.get(x);
          return m ? [{ id: x, label: label(m.data), title: m.data.title }] : [];
        }),
        cites: st.citations.filter((c) => c.target_id === n.data.id).length,
      }));
    },
    setTitle(id, v) {
      if (editUndoFor !== id) {
        record(t("hist.edit", { name: nameOf(id) }));
        editUndoFor = id;
      }
      patchNode(id, { title: v });
      suggest.touched(id);
      renderIndex(graph.nodes, editorState.get().selectedId, editorState.get().cursorId);
    },
    setBody(id, v) {
      const n = graph.get(id);
      if (!n || isSealedNode(n.data)) return;
      if (editUndoFor !== id) {
        record(t("hist.edit", { name: nameOf(id) }));
        editUndoFor = id;
      }
      patchNode(id, { body: v });
      suggest.touched(id);
    },
    rewriteBody(id, v, what) {
      const n = graph.get(id);
      if (!n || isSealedNode(n.data) || n.data.body === v) return;
      record(what);
      editUndoFor = null;
      patchNode(id, { body: v }, true);
      refreshPanel();
    },
    setColor(id, v) {
      if (graph.get(id)?.data.color === v.toLowerCase()) return;
      record(t("hist.color"));
      patchNode(id, { color: v.toLowerCase() });
      refreshPanel();
    },
    setStatus,
    opRetype,
    undo: () => travel("undo").catch(fail),
    redo: () => travel("redo").catch(fail),
    mentionTargets: () => graph.nodes.map((n) => ({ id: n.data.id, title: n.data.title, color: nodeColor(n.data) })),
    onBlankMenu(cb) {
      blankMenuCb = cb;
    },
    setHighlight(h, cb) {
      st.chatPathOn = null;
      st.highlight = h;
      st.onStep = h ? (cb ?? null) : null;
    },
    focusStep(i, leftInset = 0) {
      const hl = st.highlight;
      if (!hl) return;
      hl.focus = i;
      if (i == null) return;
      const a = graph.get(hl.path[i]);
      const b = graph.get(hl.path[i + 1]);
      if (a && b) view.flyTo((a.x + b.x) / 2, (a.y + b.y) / 2, leftInset);
    },
    tabId: () => st.tab?.id ?? null,
    beginBatch(what) {
      record(what);
      batching = true;
      return () => {
        batching = false;
      };
    },
    async undoIfLatest(what) {
      if (!st.tab || history.peek(st.tab.id)?.label !== what) return false;
      await travel("undo");
      return true;
    },
    async recordUndo(what) {
      await flushEdits();
      await savePositions();
      record(what);
    },
    pushHistory(tabId, what, snap) {
      history.record(tabId, what, snap);
    },
    setScope(s) {
      scope = s;
    },
    focusNodes(ids, leftInset = 0) {
      const ns = ids.map((id) => graph.get(id)).filter((n): n is NonNullable<typeof n> => !!n);
      if (!ns.length) return;
      view.flyTo(ns.reduce((a, n) => a + n.x, 0) / ns.length, ns.reduce((a, n) => a + n.y, 0) / ns.length, leftInset);
    },
    nodeInfo(id) {
      const n = graph.get(id);
      if (!n) return null;
      return { label: label(n.data), title: n.data.title, color: col(nodeColor(n.data), isLight()), file: isSealedNode(n.data), cx: Math.floor(n.x / GRID), cy: Math.floor(n.y / GRID), ai: n.data.created_by === "ai", type: n.data.type };
    },
    goto(id) {
      const n = graph.get(id);
      if (!n) return;
      select(id, modeState.get().mode === "edit");
      view.flyTo(n.x, n.y, 0, FOCUS_ZOOM);
      n.flash = performance.now();
    },
    forget: (tabId) => history.clear(tabId),
    release: drop,
    detach() {
      drop();
      history.clearAll();
    },
    navKey,
    indexHover: (id) => editorState.set({ indexHoverId: id }),
    peek(p) {
      // 只有一個節點時和索引一樣（也會預覽內容）；好幾個時各畫一個虛線圈
      const ids = (p?.nodes ?? []).filter((id) => graph.get(id));
      editorState.set({ indexHoverId: ids.length === 1 ? ids[0] : null });
      peekState = {
        ids: new Set(ids.length > 1 ? ids : []),
        links: (p?.links ?? []).filter((l) => graph.get(l.a) && graph.get(l.b)),
        rects: [
          ...(p?.blocks ?? []).map(([bx, by]) => ({ x0: bx * ZONE, y0: by * ZONE, x1: (bx + 1) * ZONE, y1: (by + 1) * ZONE })),
          ...(p?.cells ?? []).map(([cx, cy]) => ({ x0: cx * GRID, y0: cy * GRID, x1: (cx + 1) * GRID, y1: (cy + 1) * GRID })),
        ],
      };
    },
    escape() {
      if (modeState.get().mode !== "view") {
        setMode("view");
        return true;
      }
      if (drafts.unpick()) return true;
      if (pick.cancelPlace()) return true;
      // 有多選：先取消多選
      if (editorState.get().picked.length) {
        editorState.set({ picked: [] });
        return true;
      }
      // 側面板開著：收起（和收合按鈕一樣，選取的節點一起取消；按展開或編輯節點時再打開）
      if (panelOpen()) {
        if (editorState.get().selectedId) select(null);
        closePanel();
        return true;
      }
      if (editorState.get().selectedId) {
        select(null);
        return true;
      }
      // 問答、對話亮著的節點（其他變暗）：最後一層，Esc 一定能關掉
      if (st.highlight) {
        st.highlight = null;
        st.chatPathOn = null;
        st.onStep = null;
        return true;
      }
      return false;
    },
    refreshPanel,
  };
}
