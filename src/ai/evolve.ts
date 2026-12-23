/**
 * 演化資料（AI 自動處理的流程，見 src/auto/flows.ts）：請 AI 從一則筆記展開出新的子概念。
 * 輸出沿用邊答邊建圖的標記（@節點／@連結），由 GraphStreamParser 解析並略過已有的標題。
 */
import type { ChatMessage } from "./client";
import { pt } from "./prompts";

/** 給模型看的既有筆記標題最多幾則（太多時取前面的，避免超過上下文） */
export const MAX_TITLES = 300;
/** 要展開的筆記內文最多給幾個字 */
const BODY_CHARS = 1200;

/** 每一輪換的角度（提示詞 evolve.angles，用頓號或逗號分隔，可以在設定裡改） */
export function evolveAngles(): string[] {
  return pt("evolve.angles")
    .split(/[、,，;；\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 聯想實驗給展開時的提示：遠親筆記、發散出的點子、分岔的開頭字 */
export interface EvolveHints {
  far?: { label: string; title: string }[];
  ideas?: string[];
  branch?: string[];
}

export function buildEvolvePrompt(
  node: { label: string; title: string; body: string },
  existing: { label: string; title: string }[],
  max: number,
  angle?: string,
  hints: EvolveHints = {},
): ChatMessage[] {
  const body = node.body.length > BODY_CHARS ? node.body.slice(0, BODY_CHARS) + "…" : node.body;
  const titles = existing
    .slice(0, MAX_TITLES)
    .map((n) => `${n.label}｜${n.title}`)
    .join("\n");
  return [
    { role: "system", content: pt("evolve.system", { max }) + "\n\n" + pt("evolve.fmt", { label: node.label }) + (angle ? pt("evolve.angle", { angle }) : "") },
    {
      role: "user",
      content:
        pt("evolve.user", { label: node.label, title: node.title, body, titles }) +
        (hints.far?.length ? pt("evolve.far", { list: hints.far.map((n) => `${n.label}｜${n.title}`).join("\n") }) : "") +
        (hints.ideas?.length ? pt("evolve.ideas", { list: hints.ideas.join(pt("p.listSep")) }) : "") +
        (hints.branch?.length ? pt("evolve.branch", { list: hints.branch.map((s) => `「${s}」`).join(pt("p.listSep")) }) : ""),
    },
  ];
}

// ---- 聯想實驗（演化資料的設定頁勾選） ----

/** 發散：請 AI 天馬行空列出 n 個點子 */
export function buildIdeasPrompt(node: { title: string; body: string }, n: number): ChatMessage[] {
  const body = node.body.length > BODY_CHARS ? node.body.slice(0, BODY_CHARS) + "…" : node.body;
  return [
    { role: "system", content: pt("evolve.ideas.system", { n }) + "\n" + pt("evolve.ideas.fmt") },
    { role: "user", content: pt("evolve.ideas.user", { title: node.title, body }) },
  ];
}

/** 解析點子：{"ideas":[…]}；去掉空白、太長、重複的，最多 n 個 */
export function parseIdeas(raw: unknown, n: number): string[] {
  const arr = (raw as { ideas?: unknown })?.ideas;
  const out: string[] = [];
  for (const x of Array.isArray(arr) ? arr : []) {
    const s = String(x ?? "").trim();
    if (s && s.length <= 24 && !out.includes(s)) out.push(s);
    if (out.length >= n) break;
  }
  return out;
}

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};
const norm = (s: string) => s.toLowerCase().replace(/[\s\p{P}]/gu, "");

/**
 * 遠親：和 self 「有點像但不太像」的節點。依相似度排序後取排在前 lo～hi 比例之間的（至少跳過最像的一個；太像的是同一件事、太遠的是無關），
 * 已經連著的不算。向量要先正規化。節點太少（< 4）時不挑。
 */
export function pickFar<T extends { id: string; vec: ArrayLike<number> }>(self: ArrayLike<number>, others: T[], linked: (id: string) => boolean, k = 2, lo = 0.1, hi = 0.35): T[] {
  const list = others.filter((o) => !linked(o.id)).map((o) => ({ o, s: dot(self, o.vec) }));
  if (list.length < 4) return [];
  list.sort((a, b) => b.s - a.s);
  const start = Math.max(1, Math.floor(list.length * lo));
  const end = Math.max(start + k, Math.ceil(list.length * hi));
  return list.slice(start, end).slice(0, k).map((x) => x.o);
}

/**
 * 收斂：從發散的點子裡挑 k 個。有向量時去掉和既有筆記太像的（相似度 ≥ maxSim），再一個一個挑「和已挑的最不像」的；
 * 沒有向量時去掉和既有標題重複（含互相包含）的，照順序取。
 */
export function pickIdeas(ideas: string[], k: number, existingTitles: string[], vecs?: { ideas: ArrayLike<number>[]; existing: ArrayLike<number>[] }, maxSim = 0.85): string[] {
  if (!vecs) {
    const ex = existingTitles.map(norm).filter(Boolean);
    return ideas.filter((s) => !ex.some((e) => e.includes(norm(s)) || norm(s).includes(e))).slice(0, k);
  }
  const near = ideas.map((_, i) => Math.max(-1, ...vecs.existing.map((e) => dot(vecs.ideas[i], e))));
  const pool = ideas.map((_, i) => i).filter((i) => near[i] < maxSim);
  const picked: number[] = [];
  while (picked.length < k && pool.length) {
    // 第一個挑離既有筆記最遠的；之後挑和已挑的最不像的
    let best = 0;
    let bestScore = Infinity;
    pool.forEach((i, j) => {
      const score = picked.length ? Math.max(...picked.map((p) => dot(vecs.ideas[i], vecs.ideas[p]))) : near[i];
      if (score < bestScore) {
        bestScore = score;
        best = j;
      }
    });
    picked.push(pool.splice(best, 1)[0]);
  }
  return picked.map((i) => ideas[i]);
}

/** 標題用到了哪個點子（互相包含就算） */
export const usesIdea = (title: string, ideas: string[]) => ideas.some((s) => norm(title).includes(norm(s)) || norm(s).includes(norm(title)));

/** 候選機率至少多少才算「差點寫出來」（5%） */
const BRANCH_MIN = Math.log(0.05);

/**
 * 猶豫處分岔：在每個新概念標題的第一個字（@節點／@node 後面第一個不是空白的字），
 * 找出模型差點寫出來的其他字（機率 ≥ 5%、不是標點或空白），回傳最多 max 個不重複的開頭字。
 */
export function branchStarts(tokens: { token: string; alts: [string, number][] }[], max = 3): string[] {
  const chosen = new Set<string>();
  const cands: { s: string; lp: number }[] = [];
  let text = "";
  let waiting = false;
  for (const tk of tokens) {
    if (waiting && tk.token.trim()) {
      waiting = false;
      const me = tk.token.trim();
      chosen.add(me);
      for (const [alt, lp] of tk.alts) {
        const s = alt.trim();
        if (!s || s === me || lp < BRANCH_MIN || /^[\p{P}\p{S}@｜|]/u.test(s)) continue;
        cands.push({ s, lp });
      }
    }
    text += tk.token;
    if (/@(節點|node)[ \t]*$/i.test(text)) waiting = true;
  }
  const out: string[] = [];
  for (const c of cands.sort((a, b) => b.lp - a.lp)) if (!chosen.has(c.s) && !out.includes(c.s) && out.length < max) out.push(c.s);
  return out;
}
