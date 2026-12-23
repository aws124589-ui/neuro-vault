/**
 * AI 排版的分群：請 AI 依標題與內文把目前分頁的節點分成幾群並命名。
 * 節點多時分兩步（見 ui/cluster.ts）：先挑一批代表性的節點（pickSample）請 AI 定出群與群名，
 * 其餘的依上下文長度切批（assignBatches），每批請 AI 把節點歸進已經定好的群（buildAssignPrompt）。
 * 結果只是預覽，使用者確認後才上色、排列（ui/cluster.ts → graph-editor.applyClusters）。
 */
import { toLabel } from "../core/node-label";
import type { ChatMessage } from "./client";
import { pt } from "./prompts";

export interface ClusterNode {
  id: string;
  /** 編號，例如 N-03 */
  label: string;
  title: string;
  body: string;
}

export interface ClusterGroup {
  name: string;
  ids: string[];
}

/** 最多分幾群（分群的配色有 12 種，見 ui/cluster.ts；「其他」不上色） */
export const MAX_GROUPS = 12;
/** 定群那一步每個節點附的內文字數；歸群那一步只附更短的開頭 */
const BODY_DEFINE = 80;
const BODY_ASSIGN = 40;

/** 一次送給 AI 的節點清單字數：上下文的一半（其餘留給說明與輸出），最少 1,500、最多 20,000 */
export function listBudget(ctx: number): number {
  return Math.max(1500, Math.min(20000, Math.floor(ctx * 0.5)));
}

function nodeLine(n: ClusterNode, body: number): string {
  return `${n.label}｜${n.title.trim() || pt("p.untitled")}｜${n.body.replace(/\s+/g, " ").trim().slice(0, body) || pt("p.noBody")}`;
}

/**
 * 定群用的樣本：清單字數放得下就全部；放不下時平均間隔地挑（節點依建立順序排，平均挑才不會只看到同一段時間的內容）。
 */
export function pickSample(nodes: ClusterNode[], budget: number): ClusterNode[] {
  const total = nodes.reduce((a, n) => a + nodeLine(n, BODY_DEFINE).length + 1, 0);
  if (total <= budget) return nodes;
  const avg = total / nodes.length;
  const k = Math.max(MAX_GROUPS * 2, Math.min(nodes.length, Math.floor(budget / avg)));
  const out: ClusterNode[] = [];
  for (let i = 0; i < k; i++) out.push(nodes[Math.floor((i * nodes.length) / k)]);
  return out;
}

/** 歸群用的分批：每批的清單字數不超過 budget（每批至少 1 個節點） */
export function assignBatches(nodes: ClusterNode[], budget: number): ClusterNode[][] {
  const out: ClusterNode[][] = [];
  let cur: ClusterNode[] = [];
  let len = 0;
  for (const n of nodes) {
    const l = nodeLine(n, BODY_ASSIGN).length + 1;
    if (cur.length && len + l > budget) {
      out.push(cur);
      cur = [];
      len = 0;
    }
    cur.push(n);
    len += l;
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * AI 回的編號 → 節點 id。模型常照提示詞的範例寫成 N-77，但對話節點其實是 T-77：
 * 前綴對不上時，如果這個號碼在清單裡只有一個節點，就認它（2026-10-05 實測：2,672 個對話節點的分頁整批對不上）。
 */
export function labelResolver(nodes: ClusterNode[]): (raw: unknown) => string | undefined {
  const byLabel = new Map(nodes.map((n) => [n.label, n.id]));
  const byNum = new Map<string, string | null>();
  for (const n of nodes) {
    const num = n.label.replace(/^\D+-?0*/, "");
    byNum.set(num, byNum.has(num) ? null : n.id);
  }
  return (raw) => {
    const label = toLabel(raw);
    if (!label) return undefined;
    return byLabel.get(label) ?? byNum.get(label.replace(/^\D+-?0*/, "")) ?? undefined;
  };
}

export const groupRange = (n: number) => ({ min: Math.min(2, n), max: Math.max(2, Math.min(MAX_GROUPS, Math.ceil(n / 2))) });

/** 二層分群：節點少於這個數的群不再細分 */
export const SUB_MIN = 8;
/** 二層分群：每群最多分成幾個子群 */
export const SUB_MAX = 6;
/** 二層分群：一群 n 個節點要分成幾個子群（2～6，大約每個子群至少 4 個節點） */
export const subRange = (n: number) => ({ min: 2, max: Math.max(2, Math.min(SUB_MAX, Math.floor(n / 4))) });
/** 這群夠大、值得再細分 */
export const canSplit = (n: number) => n >= SUB_MIN;

/**
 * count：指定分幾群（0 表示交給 AI 在範圍內決定）。
 * sub：二層分群時這群的名稱與範圍（請 AI 在這個主題底下再細分）。
 */
export function buildClusterPrompt(nodes: ClusterNode[], count = 0, sub?: { name: string; min: number; max: number }): ChatMessage[] {
  const n = count > 0 ? Math.min(count, nodes.length) : 0;
  const { min, max } = n ? { min: n, max: n } : (sub ?? groupRange(nodes.length));
  const list = nodes.map((n) => nodeLine(n, BODY_DEFINE)).join("\n");
  return [
    { role: "system", content: pt("cluster.system", { min, max }) + (n ? "\n" + pt("cluster.exact", { n }) : "") + (sub ? "\n" + pt("cluster.sub", { name: sub.name }) : "") + "\n" + pt("cluster.fmt") },
    { role: "user", content: pt("cluster.list", { list }) },
  ];
}

/**
 * 解析 AI 的分群：編號轉回節點 id；不認得的編號、重複出現的節點（只算第一次）、空的群都丟掉；
 * 超過上限的群併進最後一群。沒被分到的節點不在結果裡（由畫面放進「其他」）。
 */
export function parseClusters(raw: unknown, nodes: ClusterNode[], maxGroups = MAX_GROUPS): ClusterGroup[] {
  const resolve = labelResolver(nodes);
  const groups = (raw as { groups?: unknown })?.groups;
  if (!Array.isArray(groups)) return [];
  const used = new Set<string>();
  const out: ClusterGroup[] = [];
  for (const g of groups) {
    const ids: string[] = [];
    for (const x of Array.isArray(g?.ids) ? g.ids : []) {
      const id = resolve(x);
      if (id && !used.has(id)) {
        used.add(id);
        ids.push(id);
      }
    }
    if (!ids.length) continue;
    const name = String(g?.name ?? "").trim().slice(0, 24) || `#${out.length + 1}`;
    if (out.length < maxGroups) out.push({ name, ids });
    else out[out.length - 1].ids.push(...ids);
  }
  return out;
}

/** 歸群：已經定好的群（依序編號 1、2、3…），請 AI 把這批節點各自歸到一群（0 表示都不像） */
export function buildAssignPrompt(groups: { name: string }[], nodes: ClusterNode[]): ChatMessage[] {
  const gl = groups.map((g, i) => `${i + 1}. ${g.name}`).join("\n");
  const list = nodes.map((n) => nodeLine(n, BODY_ASSIGN)).join("\n");
  return [
    { role: "system", content: pt("cluster.assign.system") + "\n" + pt("cluster.assign.fmt") },
    { role: "user", content: pt("cluster.assign.list", { groups: gl, list }) },
  ];
}

/**
 * 解析歸群結果：{"a":{"T-01":2,…}}（也接受直接是 {"T-01":2}）。回傳 節點 id → 群的索引（從 0 開始）；
 * 不認得的編號、超出範圍或 0 的不放進結果。
 */
export function parseAssign(raw: unknown, nodes: ClusterNode[], groupCount: number): Map<string, number> {
  const resolve = labelResolver(nodes);
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const a = obj.a && typeof obj.a === "object" ? (obj.a as Record<string, unknown>) : obj;
  const out = new Map<string, number>();
  for (const [k, v] of Object.entries(a)) {
    const id = resolve(k);
    const g = Number(v);
    if (id && Number.isInteger(g) && g >= 1 && g <= groupCount) out.set(id, g - 1);
  }
  return out;
}

/** 向量分群後取群名：每群給幾個最靠近中心的標題，請 AI 依序取名。parent：二層分群時的大群名稱 */
export function buildNamePrompt(groups: string[][], parent?: string): ChatMessage[] {
  const list = groups.map((titles, i) => `${i + 1}. ${titles.map((t) => t.trim() || pt("p.untitled")).join("；")}`).join("\n");
  return [
    { role: "system", content: pt("cluster.name.system") + (parent ? "\n" + pt("cluster.sub", { name: parent }) : "") + "\n" + pt("cluster.name.fmt") },
    { role: "user", content: pt("cluster.name.list", { list }) },
  ];
}

/** 解析群名：{"names":["…",…]}；少給或空白的用「#編號」 */
export function parseNames(raw: unknown, count: number): string[] {
  const names = (raw as { names?: unknown })?.names;
  const arr = Array.isArray(names) ? names : [];
  return Array.from({ length: count }, (_, i) => String(arr[i] ?? "").trim().slice(0, 24) || `#${i + 1}`);
}
