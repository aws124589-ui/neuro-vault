/**
 * 說明 Q&A：所有功能的操作方式與設計理由，寫成一份 Markdown 文本（每個語言一份），打包進程式。
 * 設定頁的「說明」用它來瀏覽與搜尋；之後的 AI 助手也從這裡找相關的條目再回答。
 *
 * 文本格式（qa.zh-TW.md）：
 *   ## 分類標題 {#分類id}
 *   ### 問題 {#條目id}
 *   關鍵字：a、b、c          （選填；英文版寫 Keywords: a, b, c）
 *   功能：action:doc set:ai   （選填；英文版寫 Actions:；action: 是 registry-ids 的功能，set: 是設定頁分類）
 *   回答（Markdown：段落、- 條列、1. 編號、**粗體**、`代碼`）
 * 兩個語言的分類與條目 id、順序必須一致；改功能時一併改這兩份（help.test.ts 會檢查）。
 */
import zhText from "./qa.zh-TW.md?raw";
import enText from "./qa.en.md?raw";
import { isActionId, isSectionId, type ActionId, type SectionId } from "../app/registry-ids";
import { lang, type Lang } from "../i18n";

export type HelpRef = { kind: "action"; id: ActionId } | { kind: "set"; id: SectionId };

export interface HelpItem {
  id: string;
  cat: string;
  q: string;
  keys: string[];
  refs: HelpRef[];
  /** 回答的 Markdown 原文 */
  a: string;
}

export interface HelpCat {
  id: string;
  title: string;
  items: HelpItem[];
}

const HEAD = /^(#{2,3})\s+(.+?)\s*\{#([\w.-]+)\}\s*$/;
const KEYS = /^(?:關鍵字|Keywords)\s*[：:]\s*(.*)$/;
const REFS = /^(?:功能|Actions)\s*[：:]\s*(.*)$/;

/** 解析 Q&A 文本；格式錯誤（重複 id、不認得的功能）丟出錯誤，由測試抓出來 */
export function parseHelp(md: string): HelpCat[] {
  const cats: HelpCat[] = [];
  const seen = new Set<string>();
  let item: HelpItem | null = null;
  let body: string[] = [];
  const close = () => {
    if (item) item.a = body.join("\n").trim();
    item = null;
    body = [];
  };
  for (const raw of md.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const h = HEAD.exec(line);
    if (h) {
      close();
      const [, marks, title, id] = h;
      if (seen.has(id)) throw new Error(`重複的 id：${id}`);
      seen.add(id);
      if (marks === "##") cats.push({ id, title, items: [] });
      else {
        const cat = cats[cats.length - 1];
        if (!cat) throw new Error(`條目 ${id} 不在任何分類裡`);
        item = { id, cat: cat.id, q: title, keys: [], refs: [], a: "" };
        cat.items.push(item);
      }
      continue;
    }
    if (!item) continue; // 分類標題前後的說明文字不算條目
    const cur: HelpItem = item;
    const k = !body.length && KEYS.exec(line);
    if (k) {
      cur.keys = k[1].split(/[、,，]/).map((s) => s.trim()).filter(Boolean);
      continue;
    }
    const r = !body.length && REFS.exec(line);
    if (r) {
      cur.refs = r[1].split(/\s+/).filter(Boolean).map((s) => parseRef(s, cur.id));
      continue;
    }
    if (body.length || line) body.push(line);
  }
  close();
  return cats;
}

function parseRef(s: string, at: string): HelpRef {
  const [kind, id] = s.split(":");
  if (kind === "action" && id && isActionId(id)) return { kind, id };
  if (kind === "set" && id && isSectionId(id)) return { kind, id };
  throw new Error(`條目 ${at}：不認得的功能「${s}」`);
}

const TEXTS: Record<Lang, string> = { "zh-TW": zhText, en: enText };
const cache = new Map<Lang, HelpCat[]>();

/** 某個語言的 Q&A（預設目前的介面語言） */
export function helpDoc(l: Lang = lang()): HelpCat[] {
  let d = cache.get(l);
  if (!d) cache.set(l, (d = parseHelp(TEXTS[l])));
  return d;
}

export const helpItems = (l: Lang = lang()): HelpItem[] => helpDoc(l).flatMap((c) => c.items);

// ---- 搜尋 ----

/** 問句裡常見、但對找條目沒有幫助的字詞 */
const STOP_ZH = ["為什麼", "怎麼", "如何", "什麼", "可以", "怎樣", "請問", "我要", "我想", "想要", "一下", "是否", "能不能", "嗎", "呢", "的", "了", "要"];
const STOP_EN = new Set(["how", "do", "does", "the", "an", "to", "can", "what", "why", "is", "are", "my", "in", "of", "it", "and", "or", "for", "with", "on", "where", "should"]);
const CJK_RUN = /[㐀-鿿豈-﫿]+|[a-z0-9][a-z0-9+#.-]*/g;
const STOP_RE = new RegExp(STOP_ZH.join("|"), "g");

/** 把查詢切成比對單位：英數字以字為單位，中文先拿掉問句用語，再切成兩字一組 */
export function queryTerms(q: string): string[] {
  const out = new Set<string>();
  for (const run of q.toLowerCase().match(CJK_RUN) ?? []) {
    if (/^[a-z0-9]/.test(run)) {
      if (run.length >= 2 && !STOP_EN.has(run)) out.add(run);
      continue;
    }
    for (const seg of run.split(STOP_RE)) {
      if (seg.length === 1) out.add(seg);
      for (let i = 0; i + 2 <= seg.length; i++) out.add(seg.slice(i, i + 2));
    }
  }
  return [...out];
}

/**
 * 找出和查詢最相關的條目（依分數排序）。問題命中最重、關鍵字次之、回答再次之；
 * 每個詞再乘上稀有程度（很多條都有的詞，例如「節點」，分數較低）；整句出現在問題或關鍵字裡另外加分。
 */
export function searchHelp(query: string, opts: { lang?: Lang; limit?: number } = {}): HelpItem[] {
  const terms = queryTerms(query);
  const whole = query.trim().toLowerCase();
  if (!terms.length) return [];
  const docs = helpItems(opts.lang).map((it) => ({ it, q: it.q.toLowerCase(), k: it.keys.join(" ").toLowerCase(), a: it.a.toLowerCase() }));
  const weight = new Map(
    terms.map((t) => {
      const df = docs.filter((d) => d.q.includes(t) || d.k.includes(t) || d.a.includes(t)).length;
      return [t, df ? Math.log(1 + docs.length / df) : 0];
    }),
  );
  const scored: { it: HelpItem; s: number }[] = [];
  for (const d of docs) {
    let s = 0;
    for (const t of terms) s += weight.get(t)! * ((d.q.includes(t) ? 4 : 0) + (d.k.includes(t) ? 3 : 0) + (d.a.includes(t) ? 1 : 0));
    if (whole.length >= 2 && (d.q.includes(whole) || d.k.includes(whole))) s += 20;
    if (s) scored.push({ it: d.it, s });
  }
  scored.sort((x, y) => y.s - x.s);
  // 分數不到第一名四分之一的多半只是碰巧有同一個常見詞，不列出
  const floor = (scored[0]?.s ?? 0) / 4;
  return scored
    .filter((x) => x.s >= floor)
    .slice(0, opts.limit ?? 20)
    .map((x) => x.it);
}

// ---- 顯示 ----

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const inline = (s: string) =>
  esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");

/** 把回答的 Markdown 轉成 HTML（只支援 Q&A 用到的：段落、- 條列、1. 編號、粗體、代碼） */
export function helpHtml(md: string): string {
  let h = "";
  let list: "ul" | "ol" | null = null;
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) h += `<p>${para.map(inline).join("<br>")}</p>`;
    para = [];
  };
  const closeList = () => {
    if (list) h += `</${list}>`;
    list = null;
  };
  for (const line of md.split("\n")) {
    const ul = /^\s*[-*]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+\.\s+(.*)$/.exec(line);
    const want = ul ? "ul" : ol ? "ol" : null;
    if (want) {
      flushPara();
      if (list !== want) {
        closeList();
        h += `<${want}>`;
        list = want;
      }
      h += `<li>${inline((ul ?? ol)![1])}</li>`;
    } else if (!line.trim()) {
      flushPara();
      closeList();
    } else {
      closeList();
      para.push(line.trim());
    }
  }
  flushPara();
  closeList();
  return h;
}
