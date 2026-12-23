/**
 * AI 助手的代操作：[[do:操作|參數…]] 的清單（清單驅動，加一種操作只要加一筆，並補上提示詞 assist.ops 與說明 Q&A）。
 * 每一步在回答下方變成一顆按鈕，使用者按了才執行，各自一個復原點（一步動好幾個節點也只算一個）；會刪資料的先確認。
 * 參數裡的節點可以是編號（N-03）或完整標題，好幾個用「,」「、」隔開；按下時才重新對照，對不到就提示。
 * 鎖定、解鎖、密碼、保護分頁這類安全操作永遠不放進來，只能由使用者自己手動做。
 */
import { NODE_COLORS } from "../canvas/colors";
import { codeBody, parseCode } from "../core/code-body";
import { GRID, ZONE } from "../core/constants";
import { CAUSE, QUESTION, RELATION_KINDS, SOLUTION, STATUSES, relKey, statusKey } from "../core/problem";
import { type Key, t } from "../i18n";

/** 滑鼠停在步驟按鈕上時，要在圖上標出的對象 */
export interface AssistPeek {
  nodes?: string[];
  links?: { a: string; b: string; cut: boolean }[];
  /** 區塊座標 */
  blocks?: [number, number][];
  /** 格子座標 */
  cells?: [number, number][];
}

export interface OpHooks {
  findNode(ref: string): string | null;
  /** cx、cy：節點所在的格子；file：文件節點（內文不能改）；ai：AI 建立的節點；type：節點類型（問題、原因、解法…） */
  nodeInfo(id: string): { label: string; title: string; cx?: number; cy?: number; file?: boolean; ai?: boolean; type?: string } | null;
  /** 兩個節點之間有沒有連結 */
  linked(a: string, b: string): boolean;
  add(title: string, body: string): Promise<string | null>;
  /** 新增程式碼節點（body 是 ```語言 包住的程式碼） */
  code(title: string, body: string): Promise<string | null>;
  /** 問題解決：新增 type 的節點；from 有值時放在它旁邊，用 rel 從新節點連過去 */
  grow(from: string | null, type: string, rel: string, title: string, body: string): Promise<string | null>;
  /** 問題、解法的狀態（null 是預設） */
  status(id: string, value: string | null): void;
  /** 把 a、b 之間的連結改成 kind（有方向的類型依兩端的類型決定起點，判斷不出來時 a 是起點） */
  retype(a: string, b: string, kind: string): Promise<boolean>;
  /** 以問題節點為魚頭（樹根）排成魚骨圖或樹狀圖 */
  arrange(id: string, kind: "fishbone" | "tree"): Promise<void>;
  link(a: string, b: string, on: boolean): Promise<boolean>;
  rename(id: string, title: string): void;
  body(id: string, text: string, how: "replace" | "append"): boolean;
  note(a: string, b: string, text: string): Promise<boolean>;
  color(id: string, hex: string): void;
  pin(id: string, on: boolean): void;
  activate(ids: string[], on: boolean): void;
  move(ids: string[], to: { cx: number; cy: number } | { near: string }): Promise<number>;
  zone(blocks: [number, number][], color: string | null): Promise<number>;
  goto(id: string): void;
  remove(ids: string[]): Promise<void>;
  search(q: string): void;
  /** protected：受密碼保護的分頁（複製、刪除只能手動做） */
  findTab(name: string): { id: string; name: string; protected: boolean } | null;
  tabCount(): number;
  switchTab(id: string): Promise<void>;
  newTab(name: string): Promise<void>;
  renameTab(id: string, name: string): Promise<void>;
  dupTab(id: string): Promise<void>;
  deleteTab(id: string): Promise<void>;
  /** index 從 0 開始 */
  moveTab(id: string, index: number): Promise<void>;
  /** 目前分頁授權給 AI：新增與補充的步驟不用按，直接執行 */
  authorized(): boolean;
  /** 一步動好幾個節點：先記一個復原點（what），回傳結束的函式 */
  batch(what: string): () => void;
  /** 目前分頁鎖定中（改圖的操作不能用） */
  locked(): boolean;
  /** 滑鼠停在按鈕上時，在圖上標出這一步的對象（null 表示離開） */
  peek?(p: AssistPeek | null): void;
}

/**
 * 參數的種類：node 一個節點、nodes 一個或好幾個節點、text 短文字、long 內文（按鈕下方顯示全文）、
 * code 程式碼（和 long 一樣顯示全文，但「\n」照原樣留著）、
 * color 顏色、blocks 區塊（座標、範圍或節點所在的區塊）、cell 格子座標、tab 分頁、pos 第幾個（從 1 開始）
 */
type Arg = "node" | "nodes" | "text" | "long" | "code" | "color" | "blocks" | "cell" | "tab" | "pos";

interface OpDef {
  id: string;
  icon: string;
  /** 說明這一步的文字（參數依序代入 {a}、{b}） */
  label: Key;
  args: Arg[];
  /** 最後一個參數可以省略 */
  optLast?: boolean;
  /** 第幾個參數是新的名稱（新增的節點標題、分頁名稱）：同一次回答後面的步驟可以用它 */
  names?: number;
  /** 會刪資料：按下去先確認 */
  danger?: boolean;
  /** 確認的訊息（預設 as.op.confirm） */
  confirm?: Key;
  /** 只改目前分頁（鎖定時不能用） */
  edit?: boolean;
  /** 一步動好幾個節點時，由這裡記一個復原點（操作本身是一個一個做的） */
  batch?: boolean;
  /**
   * 授權給 AI 的分頁可以自動執行：true 一律可以；"ai" 只有對象是 AI 建立的節點時可以
   * （授權的範圍是「新增與補充」：不刪除、不移除、不改使用者寫的內容、不動分頁）
   */
  auto?: true | "ai";
  /** 受密碼保護的分頁不能做（安全相關，只能手動） */
  noProtected?: boolean;
  /** 額外的檢查：回傳錯誤訊息 */
  check?(h: OpHooks, v: string[]): string | undefined;
  run(h: OpHooks, v: string[]): Promise<boolean | void> | boolean | void;
}

/** 顏色名稱（中英文都認），對應節點的 8 種顏色 */
const COLOR_NAMES: [string, string[]][] = [
  [NODE_COLORS[0], ["青", "青色", "水藍", "藍綠", "cyan", "teal", "aqua"]],
  [NODE_COLORS[1], ["綠", "綠色", "green"]],
  [NODE_COLORS[2], ["粉", "粉紅", "粉紅色", "桃紅", "pink", "magenta"]],
  [NODE_COLORS[3], ["黃", "黃色", "金色", "琥珀", "yellow", "amber", "gold"]],
  [NODE_COLORS[4], ["藍", "藍色", "blue"]],
  [NODE_COLORS[5], ["紫", "紫色", "purple", "violet"]],
  [NODE_COLORS[6], ["橘", "橘色", "橙", "紅", "紅色", "orange", "red"]],
  [NODE_COLORS[7], ["白", "白色", "white"]],
];
const COLOR_KEYS: Key[] = ["color.cyan", "color.green", "color.pink", "color.yellow", "color.blue", "color.purple", "color.orange", "color.white"];

export function colorOf(name: string): string | null {
  const s = name.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  return COLOR_NAMES.find(([, names]) => names.includes(s))?.[0] ?? null;
}
export const colorName = (hex: string) => {
  const i = NODE_COLORS.indexOf(hex.toLowerCase());
  return i >= 0 ? t(COLOR_KEYS[i]) : hex;
};

/** 一個區塊有幾格寬 */
const CELLS_PER_BLOCK = ZONE / GRID;
/** 一步最多動幾個區塊 */
export const MAX_BLOCKS = 200;

/** 「3,-2」「BLOCK 3,-2；4,-2」「0,0~2,1」（範圍）→ 區塊座標；看不懂時回傳 null */
export function parseBlocks(raw: string): [number, number][] | null {
  const out: [number, number][] = [];
  const add = (bx: number, by: number) => {
    if (!out.some(([x, y]) => x === bx && y === by)) out.push([bx, by]);
  };
  const P = String.raw`(-?\d+)\s*[,，]\s*(-?\d+)`;
  let rest = raw;
  for (const m of raw.matchAll(new RegExp(`${P}\\s*(?:~|～|到|至|to)\\s*${P}`, "gi"))) {
    const [x0, y0, x1, y1] = m.slice(1, 5).map(Number);
    if ((Math.abs(x1 - x0) + 1) * (Math.abs(y1 - y0) + 1) > MAX_BLOCKS) return null;
    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) add(x, y);
    rest = rest.replace(m[0], " ");
  }
  for (const m of rest.matchAll(new RegExp(P, "g"))) add(Number(m[1]), Number(m[2]));
  return out.length ? out : null;
}

/** 「X 3 · Y -4」「3,-4」「(3, -4)」→ 格子座標 */
export function parseCell(raw: string): [number, number] | null {
  const n = [...raw.matchAll(/-?\d+/g)].map((m) => Number(m[0]));
  return n.length >= 2 ? [n[0], n[1]] : null;
}

const ids = (v: string) => v.split(",").filter(Boolean);
/** 一個節點 → 每一個節點都做 */
const each = (v: string, fn: (id: string) => unknown) => ids(v).forEach(fn);
async function linkAll(h: OpHooks, a: string, bs: string, on: boolean) {
  let any = false;
  for (const b of ids(bs)) if (await h.link(a, b, on)) any = true;
  return any;
}

/** 狀態的名稱（中英文都認）→ 值；null 是預設狀態 */
const STATUS_NAMES: Record<string, Record<string, string[]>> = {
  [QUESTION]: {
    null: ["未解", "未解決", "還沒解決", "open", "unsolved"],
    doing: ["處理中", "進行中", "doing", "in progress"],
    solved: ["已解決", "解決了", "solved", "done"],
    dropped: ["放棄", "dropped", "abandoned"],
  },
  [SOLUTION]: {
    null: ["還沒試", "未試", "untried", "not tried"],
    adopted: ["採用", "已採用", "adopted"],
    failed: ["試過無效", "無效", "失敗", "沒用", "failed", "didn't work"],
  },
};
/** type 的狀態名稱 → 值；undefined 表示不認得 */
export function statusValue(type: string, name: string): string | null | undefined {
  const s = name.trim().toLowerCase();
  for (const v of STATUSES[type] ?? []) {
    const k = String(v);
    if (k === s || t(statusKey(type, v)).toLowerCase() === s || STATUS_NAMES[type]?.[k]?.includes(s)) return v;
  }
  return undefined;
}

/** 關係類型的名稱（中英文都認）→ 類型 */
const REL_NAMES: Record<string, string[]> = {
  related: ["相關", "一般", "related"],
  cause_of: ["原因", "是原因", "cause", "cause of"],
  solves: ["解決", "解法", "solution", "solves"],
  sub_of: ["子問題", "sub-question", "subquestion", "sub of"],
};
export function relValue(name: string): string | null {
  const s = name.trim().toLowerCase();
  return RELATION_KINDS.find((k) => k === s || t(relKey(k)).toLowerCase() === s || REL_NAMES[k]?.includes(s)) ?? null;
}

/** 從某個節點長出去：對象的類型要在 from 裡（對象是同一次要新增的節點時先不檢查） */
const growCheck = (from: string[], e: Key) => (h: OpHooks, [id]: string[]) => (id && !from.includes(h.nodeInfo(id)?.type ?? "") ? t(e) : undefined);
const grow = (type: string, rel: string) => async (h: OpHooks, [from, title, body]: string[]) => !!(await h.grow(from, type, rel, title, body ?? ""));

/** 模型給的程式碼 → 程式碼節點的內文：沒有 ``` 時整段當成程式碼 */
export function normalizeCode(raw: string): string {
  const c = parseCode(raw.trim());
  return codeBody(c.lang, c.code);
}

export const OPS: OpDef[] = [
  { id: "add", icon: "＋", label: "op.add", args: ["text", "long"], optLast: true, names: 0, edit: true, auto: true, run: async (h, [title, body]) => !!(await h.add(title, body ?? "")) },
  { id: "code", icon: "⌨", label: "op.code", args: ["text", "code"], names: 0, edit: true, auto: true, run: async (h, [title, code]) => !!(await h.code(title, normalizeCode(code))) },
  { id: "link", icon: "⌁", label: "op.link", args: ["node", "nodes"], edit: true, batch: true, auto: true, run: (h, [a, bs]) => linkAll(h, a, bs, true) },
  { id: "unlink", icon: "✂", label: "op.unlink", args: ["node", "nodes"], edit: true, batch: true, run: (h, [a, bs]) => linkAll(h, a, bs, false) },
  {
    id: "reason",
    icon: "💬",
    label: "op.reason",
    args: ["node", "node", "text"],
    edit: true,
    auto: true,
    check: (h, [a, b]) => (a && b && !h.linked(a, b) ? t("op.e.nolink") : undefined),
    run: (h, [a, b, text]) => h.note(a, b, text),
  },
  { id: "rename", icon: "✎", label: "op.rename", args: ["node", "text"], edit: true, auto: "ai", run: (h, [id, title]) => h.rename(id, title) },
  { id: "body", icon: "📝", label: "op.body", args: ["node", "long"], edit: true, auto: "ai", check: (h, [id]) => fileCheck(h, id), run: (h, [id, text]) => h.body(id, text, "replace") },
  { id: "append", icon: "📝", label: "op.append", args: ["node", "long"], edit: true, auto: "ai", check: (h, [id]) => fileCheck(h, id), run: (h, [id, text]) => h.body(id, text, "append") },
  { id: "color", icon: "🎨", label: "op.color", args: ["nodes", "color"], edit: true, batch: true, auto: true, run: (h, [v, hex]) => each(v, (id) => h.color(id, hex)) },
  { id: "pin", icon: "📌", label: "op.pin", args: ["nodes"], edit: true, batch: true, auto: true, run: (h, [v]) => each(v, (id) => h.pin(id, true)) },
  { id: "unpin", icon: "📌", label: "op.unpin", args: ["nodes"], edit: true, batch: true, auto: true, run: (h, [v]) => each(v, (id) => h.pin(id, false)) },
  { id: "move", icon: "⤢", label: "op.move", args: ["nodes", "cell"], edit: true, auto: true, run: async (h, [v, c]) => !!(await h.move(ids(v), cellArg(c))) },
  { id: "near", icon: "⤢", label: "op.near", args: ["nodes", "node"], edit: true, auto: true, run: async (h, [v, b]) => !!(await h.move(ids(v).filter((x) => x !== b), { near: b })) },
  { id: "activate", icon: "⚡", label: "op.activate", args: ["nodes"], edit: true, auto: true, run: (h, [v]) => h.activate(ids(v), true) },
  { id: "deactivate", icon: "⚡", label: "op.deactivate", args: ["nodes"], edit: true, auto: true, run: (h, [v]) => h.activate(ids(v), false) },
  { id: "zone", icon: "▦", label: "op.zone", args: ["blocks", "color"], edit: true, auto: true, run: async (h, [v, hex]) => !!(await h.zone(blockArg(v), hex)) },
  { id: "unzone", icon: "▦", label: "op.unzone", args: ["blocks"], edit: true, run: async (h, [v]) => !!(await h.zone(blockArg(v), null)) },
  { id: "goto", icon: "◎", label: "op.goto", args: ["node"], edit: true, auto: true, run: (h, [id]) => h.goto(id) },
  { id: "delete", icon: "✕", label: "op.delete", args: ["nodes"], edit: true, danger: true, run: (h, [v]) => h.remove(ids(v)) },
  // 問題解決：問題、原因、解法節點，狀態，有方向的關係，魚骨圖／樹狀圖
  {
    id: "question",
    icon: "?",
    label: "op.question",
    args: ["text", "long"],
    optLast: true,
    names: 0,
    edit: true,
    auto: true,
    run: async (h, [title, body]) => !!(await h.grow(null, QUESTION, "related", title, body ?? "")),
  },
  { id: "sub", icon: "?", label: "op.sub", args: ["node", "text", "long"], optLast: true, names: 1, edit: true, auto: true, check: growCheck([QUESTION], "op.e.notQuestion"), run: grow(QUESTION, "sub_of") },
  { id: "cause", icon: "!", label: "op.cause", args: ["node", "text", "long"], optLast: true, names: 1, edit: true, auto: true, check: growCheck([QUESTION, CAUSE], "op.e.growFrom"), run: grow(CAUSE, "cause_of") },
  { id: "solution", icon: "➜", label: "op.solution", args: ["node", "text", "long"], optLast: true, names: 1, edit: true, auto: true, check: growCheck([QUESTION, CAUSE], "op.e.growFrom"), run: grow(SOLUTION, "solves") },
  {
    id: "status",
    icon: "●",
    label: "op.status",
    args: ["nodes", "text"],
    edit: true,
    batch: true,
    auto: "ai",
    check(h, [v, name]) {
      for (const id of ids(v)) {
        const n = h.nodeInfo(id);
        if (!n?.type || !STATUSES[n.type]) return t("op.e.noStatus", { name: n?.label ?? id });
        if (statusValue(n.type, name) === undefined) return t("op.e.status", { name });
      }
    },
    run: (h, [v, name]) => each(v, (id) => h.status(id, statusValue(h.nodeInfo(id)?.type ?? "", name) ?? null)),
  },
  {
    id: "reltype",
    icon: "→",
    label: "op.reltype",
    args: ["node", "node", "text"],
    edit: true,
    check: (h, [a, b, kind]) => (!relValue(kind) ? t("op.e.rel", { name: kind }) : a && b && !h.linked(a, b) ? t("op.e.nolink") : undefined),
    run: (h, [a, b, kind]) => h.retype(a, b, relValue(kind)!),
  },
  { id: "fishbone", icon: "⫘", label: "op.fishbone", args: ["node"], edit: true, auto: true, check: growCheck([QUESTION], "op.e.notQuestion"), run: (h, [id]) => h.arrange(id, "fishbone") },
  { id: "tree", icon: "⊤", label: "op.tree", args: ["node"], edit: true, auto: true, check: growCheck([QUESTION], "op.e.notQuestion"), run: (h, [id]) => h.arrange(id, "tree") },
  { id: "search", icon: "🔍", label: "op.search", args: ["text"], run: (h, [q]) => h.search(q) },
  { id: "tab", icon: "◻", label: "op.tab", args: ["tab"], run: (h, [id]) => h.switchTab(id) },
  { id: "newtab", icon: "＋", label: "op.newtab", args: ["text"], names: 0, run: (h, [name]) => h.newTab(name) },
  { id: "renametab", icon: "✎", label: "op.renametab", args: ["tab", "text"], names: 1, run: (h, [id, name]) => h.renameTab(id, name) },
  { id: "movetab", icon: "⇄", label: "op.movetab", args: ["tab", "pos"], run: (h, [id, pos]) => h.moveTab(id, Number(pos) - 1) },
  { id: "duptab", icon: "⧉", label: "op.duptab", args: ["tab"], noProtected: true, run: (h, [id]) => h.dupTab(id) },
  {
    id: "deltab",
    icon: "✕",
    label: "op.deltab",
    args: ["tab"],
    danger: true,
    confirm: "as.op.confirmTab",
    noProtected: true,
    check: (h) => (h.tabCount() <= 1 ? t("op.e.lastTab") : undefined),
    run: (h, [id]) => h.deleteTab(id),
  },
];
export const OP_IDS: ReadonlySet<string> = new Set(OPS.map((o) => o.id));
export const opDef = (id: string) => OPS.find((o) => o.id === id);

/** 授權給 AI 的分頁裡，這一步能不能不經使用者按下直接執行 */
export function autoAllowed(h: OpHooks, r: ResolvedOp): boolean {
  if (r.error || r.def.danger || !r.def.auto) return false;
  if (r.def.auto === "ai") return !!r.values[0] && !!h.nodeInfo(r.values[0])?.ai;
  return true;
}

const cellArg = (v: string) => {
  const [cx, cy] = v.split(",").map(Number);
  return { cx, cy };
};
const blockArg = (v: string) => v.split(";").map((p) => p.split(",").map(Number) as [number, number]);
const fileCheck = (h: OpHooks, id: string) => (id && h.nodeInfo(id)?.file ? t("op.e.file") : undefined);

export interface ResolvedOp {
  def: OpDef;
  /** 執行用的值（節點 id——好幾個用「,」連起來、顏色、分頁 id…） */
  values: string[];
  /** 按鈕上的文字 */
  text: string;
  /** 按鈕下方的全文（重寫、補充內文的新內容） */
  detail?: string;
  /** 不能執行的原因（對不到節點、少參數…） */
  error?: string;
  /** 滑鼠停在按鈕上時要標出的對象 */
  peek?: AssistPeek;
  /** 這一步動到幾個節點或區塊 */
  count: number;
}

const q = (s: string) => t("common.quote", { s });
/** 一步最多列出幾個節點的名稱，其餘只算數量 */
const SHOW_NAMES = 4;

/**
 * 把 AI 給的參數對照成節點、顏色、分頁；按鈕顯示與執行都用它。
 * pending：同一次回答裡會新增的節點標題、新增或改名的分頁名稱（還不存在，顯示時先不當成錯誤；按下時再對照）
 */
export function resolveOp(h: OpHooks, op: string, rawArgs: string[], pending: ReadonlySet<string> = new Set()): ResolvedOp | null {
  const def = opDef(op);
  if (!def) return null;
  // 最後一個參數是文字時，多出來的「|」算在文字裡
  const last = def.args[def.args.length - 1];
  const args = rawArgs.length > def.args.length && (last === "text" || last === "long" || last === "code") ? [...rawArgs.slice(0, def.args.length - 1), rawArgs.slice(def.args.length - 1).join("|")] : rawArgs;
  const need = def.optLast ? def.args.length - 1 : def.args.length;
  const shown: string[] = [];
  const values: string[] = [];
  const peek: Required<AssistPeek> = { nodes: [], links: [], blocks: [], cells: [] };
  let detail: string | undefined;
  let error: string | undefined;
  let count = 1;
  const fail = (e: string) => (error ??= e);
  const nodeText = (id: string) => {
    const n = h.nodeInfo(id)!;
    return `${n.label} ${q(n.title || t("common.untitled"))}`;
  };
  /** 一個名稱 → 節點 id；對不到時記下錯誤（同一次要新增的節點不算） */
  const one = (raw: string) => {
    const id = h.findNode(raw);
    if (id && h.nodeInfo(id)) return id;
    if (!pending.has(raw.trim().toLowerCase())) fail(t("op.e.node", { name: raw.trim() }));
    return null;
  };
  def.args.forEach((kind, i) => {
    const raw = (args[i] ?? "").trim();
    if (!raw) {
      if (i < need) fail(t("op.e.missing"));
      shown.push("");
      values.push("");
      return;
    }
    if (kind === "node" || kind === "nodes") {
      // 整段先當成一個標題（標題裡可能有逗號），對不到才拆開
      const whole = h.findNode(raw);
      const parts = whole || kind === "node" ? [raw] : raw.split(/\s*[,，、;；]\s*/).filter(Boolean);
      const found = [...new Set(parts.map(one).filter((x): x is string => !!x))];
      if (kind === "nodes") count = found.length || 1;
      peek.nodes.push(...found);
      values.push(found.join(","));
      if (!found.length) shown.push(q(raw));
      else if (found.length === 1) shown.push(nodeText(found[0]));
      else {
        const names = found.slice(0, SHOW_NAMES).map((id) => h.nodeInfo(id)!.label);
        shown.push(t("op.many", { list: names.join(t("common.listSep")) + (found.length > SHOW_NAMES ? "…" : ""), n: found.length }));
      }
    } else if (kind === "color") {
      const hex = colorOf(raw);
      if (!hex) fail(t("op.e.color", { name: raw }));
      shown.push(hex ? colorName(hex) : raw);
      values.push(hex ?? "");
    } else if (kind === "tab") {
      const tab = h.findTab(raw);
      if (!tab && !pending.has(raw.toLowerCase())) fail(t("op.e.tab", { name: raw }));
      else if (tab?.protected && def.noProtected) fail(t("op.e.protected"));
      shown.push(q(tab?.name ?? raw));
      values.push(tab?.id ?? "");
    } else if (kind === "blocks") {
      let blocks = parseBlocks(raw);
      // 不是座標時當成節點：那些節點所在的區塊
      if (!blocks) {
        const nodes = raw.split(/\s*[,，、;；]\s*/).map((r) => h.findNode(r));
        const at = nodes.map((id) => (id ? h.nodeInfo(id) : null)).filter((n) => n?.cx != null && n.cy != null);
        if (at.length && at.length === nodes.length)
          blocks = [...new Map(at.map((n) => [Math.floor(n!.cx! / CELLS_PER_BLOCK), Math.floor(n!.cy! / CELLS_PER_BLOCK)] as [number, number]).map((b) => [b.join(","), b])).values()];
      }
      if (!blocks) fail(t("op.e.block", { name: raw }));
      else if (blocks.length > MAX_BLOCKS) fail(t("op.e.tooMany", { n: MAX_BLOCKS }));
      const bs = blocks ?? [];
      count = bs.length || 1;
      peek.blocks.push(...bs);
      shown.push(bs.length === 1 ? `BLOCK ${bs[0].join(",")}` : bs.length ? t("op.blocks", { a: bs[0].join(","), n: bs.length }) : q(raw));
      values.push(bs.map((b) => b.join(",")).join(";"));
    } else if (kind === "cell") {
      const c = parseCell(raw);
      if (!c) fail(t("op.e.cell", { name: raw }));
      else peek.cells.push(c);
      shown.push(c ? `X ${c[0]} · Y ${c[1]}` : q(raw));
      values.push(c ? c.join(",") : "");
    } else if (kind === "pos") {
      const n = parseInt(raw, 10);
      if (!(n >= 1)) fail(t("op.e.pos", { name: raw }));
      shown.push(String(n >= 1 ? n : raw));
      values.push(n >= 1 ? String(n) : "");
    } else if (kind === "long" || kind === "code") {
      // 模型有時把換行寫成 \n（程式碼裡的 \n 是字串的一部分，不換）
      const text = kind === "long" ? raw.replace(/\\n/g, "\n") : raw;
      detail = text;
      shown.push(q([...text].length > 24 ? [...text].slice(0, 24).join("") + "…" : text));
      values.push(text);
    } else {
      shown.push(q(raw.length > 40 ? raw.slice(0, 40) + "…" : raw));
      values.push(raw);
    }
  });
  if (!error && def.check) {
    const e = def.check(h, values);
    if (e) fail(e);
  }
  if (!error && def.edit && h.locked()) error = t("op.e.locked");
  // 連結的步驟：第一個節點和後面每一個節點之間的連結
  if (def.id === "link" || def.id === "unlink" || def.id === "reason" || def.id === "reltype") {
    const [a, bs] = values;
    if (a) peek.links = ids(bs ?? "").map((b) => ({ a, b, cut: def.id === "unlink" }));
    peek.nodes = peek.links.length ? [] : peek.nodes;
  }
  const text = `${def.icon} ${t(def.label, { a: shown[0] ?? "", b: shown[1] ?? "", c: shown[2] ?? "" })}`;
  const has = peek.nodes.length || peek.links.length || peek.blocks.length || peek.cells.length;
  return { def, values, text, detail, error, peek: has ? peek : undefined, count };
}
