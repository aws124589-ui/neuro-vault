/**
 * 內文參照：內文中出現其他節點的標題時，找出位置（顯示時才計算，不儲存）。
 * 規則沿用舊版：標題至少 2 個字、不分英文大小寫、長的標題優先；同名的節點只取第一個。
 */
export interface MentionTarget {
  id: string;
  title: string;
}

export interface MentionHit {
  /** 在內文中的起點 */
  index: number;
  /** 內文中實際出現的文字 */
  text: string;
  id: string;
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 找參照用的正規表示式與「符合的文字 → 節點 id」；沒有可以參照的標題時回傳 null（Markdown 顯示也用它） */
export function mentionMatcher(targets: MentionTarget[], selfId: string | null): { re: RegExp; idOf: (text: string) => string } | null {
  const byTitle = new Map<string, string>();
  for (const t of targets) {
    if (t.id === selfId) continue;
    const title = t.title.trim();
    if (title.length < 2) continue;
    const key = title.toLowerCase();
    if (!byTitle.has(key)) byTitle.set(key, t.id);
  }
  if (!byTitle.size) return null;
  const titles = [...byTitle.keys()].sort((a, b) => b.length - a.length);
  return { re: new RegExp(titles.map(escRe).join("|"), "gi"), idOf: (s) => byTitle.get(s.toLowerCase())! };
}

/**
 * 反向參照：哪些節點的內文提到 self 的標題（筆記模式書頁下方的「誰提到這則」）。
 * 和 findMentions 同一套規則的簡化版：標題至少 2 個字、不分大小寫；skip 傳回 true 的節點（程式碼、文件、對話節點）不算。
 */
export function mentionedBy<T extends { id: string; body: string }>(self: MentionTarget, nodes: T[], skip: (n: T) => boolean = () => false): T[] {
  const title = self.title.trim().toLowerCase();
  if (title.length < 2) return [];
  return nodes.filter((n) => n.id !== self.id && !skip(n) && n.body.toLowerCase().includes(title));
}

export function findMentions(text: string, targets: MentionTarget[], selfId: string | null): MentionHit[] {
  if (!text) return [];
  const mm = mentionMatcher(targets, selfId);
  if (!mm) return [];
  const out: MentionHit[] = [];
  for (let m = mm.re.exec(text); m; m = mm.re.exec(text)) {
    out.push({ index: m.index, text: m[0], id: mm.idOf(m[0]) });
  }
  return out;
}
