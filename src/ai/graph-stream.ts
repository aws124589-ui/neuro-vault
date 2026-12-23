/**
 * 即時串流圖譜：邊回答邊把新結論整理成圖。
 * 模型在回答中穿插標記行（每寫完一個重點就輸出），這裡把串流切成「回答文字」與「草稿節點／連結」：
 *   @節點 標題｜一句話說明｜依據的筆記編號（逗號分隔）
 *   @連結 甲｜乙｜理由（甲、乙可以是筆記編號或 @節點 的標題）
 *   @路徑 N-01→N-03→N-10（最後一行：推論經過的筆記）
 *   @內文 N-05｜要補進這則筆記的內容（對話用：補齊既有節點的內文）
 *   @問題／@原因／@解法 標題｜說明｜上一層（編號或標題，問題解決用）：建立該類型的節點，用有方向的關係連到上一層
 *   @狀態 編號或標題｜狀態（未解、處理中、已解決、放棄、還沒試、採用、試過無效）
 * 英文提示詞用 @node／@link／@path／@body／@question／@cause／@solution／@status，兩種寫法都接受。
 * 產生的只是草稿（不存檔），使用者確認後才寫入知識庫。
 */
import { idsIn, labelIndex, toLabel } from "../core/node-label";
import { isPlaceholderTitle, normKey } from "../doc/pipeline";
import type { ChatMessage } from "./client";
import type { BuildLevel } from "./chat";
import { pt } from "./prompts";
import { t } from "../i18n";

/** 連結的一端：既有節點（id）或草稿節點（key） */
export type Ref = { kind: "node"; id: string } | { kind: "draft"; key: string };

export interface DraftNode {
  key: string;
  title: string;
  body: string;
  /** 依據的既有節點 id */
  basis: string[];
  /** 節點類型（問題解決的 question／cause／solution）；沒有是一般筆記 */
  type?: string;
  /** 有寫上一層（問題解決）；沒有上一層的問題是新的根 */
  hasParent?: boolean;
}

export interface DraftLink {
  /** 有方向的關係（rel）時 a 是起點（新節點）、b 是終點（上一層） */
  a: Ref;
  b: Ref;
  why: string;
  /** 關係類型（問題解決的 cause_of／solves／sub_of）；沒有是一般的相關 */
  rel?: string;
}

export type StreamEvent =
  | { type: "text"; text: string }
  | { type: "node"; node: DraftNode }
  | { type: "link"; link: DraftLink }
  /** 推論路徑（既有節點 id） */
  | { type: "path"; ids: string[] }
  /** 補進既有節點內文的內容 */
  | { type: "body"; id: string; text: string }
  /** 問題、解法的狀態（null 是預設狀態） */
  | { type: "status"; ref: Ref; status: string | null };

export interface ParseContext {
  /** 既有節點：類型與編號（seq）、標題 */
  nodes: { id: string; type: string; seq: number; title: string }[];
  /** 兩個既有節點之間是否已經有關係 */
  linked(a: string, b: string): boolean;
  /** 先前已經長出來、還沒加入的草稿（對話的下一輪可以連到它們，也不會重複長出來） */
  drafts?: DraftNode[];
}

const SEP = /[｜|]/;
/** 英文標記對應到中文標記 */
const TAG: Record<string, string> = { node: "節點", link: "連結", path: "路徑", body: "內文", question: "問題", cause: "原因", solution: "解法", status: "狀態" };
/** 問題解決的標記 → 節點類型與連到上一層的關係 */
const PROBLEM_TAGS: Record<string, { type: string; rel: string }> = {
  問題: { type: "question", rel: "sub_of" },
  原因: { type: "cause", rel: "cause_of" },
  解法: { type: "solution", rel: "solves" },
};
/** @狀態 的寫法 → 狀態（null 是預設）；中英文都接受 */
const STATUS_WORDS: Record<string, string | null> = {
  未解: null, open: null, 處理中: "doing", doing: "doing", 已解決: "solved", 解決: "solved", solved: "solved", 放棄: "dropped", dropped: "dropped",
  還沒試: null, untried: null, 採用: "adopted", adopted: "adopted", 試過無效: "failed", 無效: "failed", failed: "failed",
};
const refKey = (r: Ref) => (r.kind === "node" ? `n:${r.id}` : `d:${r.key}`);

export class GraphStreamParser {
  private line = "";
  /** 這一行已經決定是一般文字（已經送出的部分不再保留） */
  private plain = false;
  private inThink = false;
  /** 編號（N-05、C-01）→ 節點 id */
  private byLabel: Map<string, string>;
  private byTitle: Map<string, string>;
  private drafts = new Map<string, DraftNode>();
  private seenLinks = new Set<string>();
  /** 還沒出現的草稿標題：等節點出現後再建立的連結 */
  private waiting: { a: string; b: string; why: string; rel?: string }[] = [];
  /** 無法解析而略過的標記行數 */
  skipped = 0;

  constructor(private ctx: ParseContext) {
    this.byLabel = labelIndex(ctx.nodes);
    this.byTitle = new Map(ctx.nodes.map((n) => [normKey(n.title), n.id]));
    for (const d of ctx.drafts ?? []) this.drafts.set(d.key, d);
  }

  /** 餵入一段串流文字，回傳這段產生的事件。 */
  feed(piece: string): StreamEvent[] {
    const out: StreamEvent[] = [];
    for (const ch of piece) {
      if (ch === "\n") {
        this.endLine(out, true);
        continue;
      }
      this.line += ch;
      if (this.plain) {
        this.text(out, ch);
        continue;
      }
      const t = this.line.trimStart();
      // 行首還看不出來是不是標記或思考區塊時先留著
      if (!t || "@＠".includes(t[0]) || this.inThink || "<think>".startsWith(t.slice(0, 7))) {
        this.checkThink();
        continue;
      }
      this.plain = true;
      this.text(out, this.line);
    }
    return out;
  }

  /** 串流結束：處理最後一行。 */
  end(): StreamEvent[] {
    const out: StreamEvent[] = [];
    this.endLine(out, false);
    return out;
  }

  private checkThink() {
    const t = this.line.trimStart();
    if (!this.inThink && t.startsWith("<think>")) this.inThink = true;
    if (this.inThink && this.line.includes("</think>")) {
      this.inThink = false;
      this.line = this.line.slice(this.line.indexOf("</think>") + 8);
    }
  }

  private text(out: StreamEvent[], s: string) {
    const last = out[out.length - 1];
    if (last?.type === "text") last.text += s;
    else out.push({ type: "text", text: s });
  }

  private endLine(out: StreamEvent[], newline: boolean) {
    const raw = this.line;
    const wasPlain = this.plain;
    this.line = "";
    this.plain = false;
    if (this.inThink) {
      // 思考區塊跨行：這行整行略過，繼續等 </think>
      if (raw.includes("</think>")) this.inThink = false;
      return;
    }
    const t = raw.trim();
    if (!wasPlain && /^[@＠]/.test(t)) {
      this.tag(out, t.slice(1).trim());
      return;
    }
    if (!wasPlain && raw) this.text(out, raw);
    if (newline) this.text(out, "\n");
  }

  private resolve(s: string): Ref | null {
    const t = s.trim().replace(/^\[|\]$/g, "");
    const l = /^\d+$/.test(t) ? null : toLabel(t);
    if (l) {
      const id = this.byLabel.get(l);
      return id ? { kind: "node", id } : null;
    }
    const k = normKey(t);
    if (!k) return null;
    if (this.drafts.has(k)) return { kind: "draft", key: k };
    const id = this.byTitle.get(k);
    return id ? { kind: "node", id } : null;
  }

  private addLink(out: StreamEvent[], a: Ref, b: Ref, why: string, rel?: string): boolean {
    const [ka, kb] = [refKey(a), refKey(b)];
    if (ka === kb) return false;
    const pair = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    if (this.seenLinks.has(pair)) return false;
    // 既有節點之間已經有關係的不重複建議
    if (a.kind === "node" && b.kind === "node" && this.ctx.linked(a.id, b.id)) return false;
    this.seenLinks.add(pair);
    out.push({ type: "link", link: { a, b, why: why.trim().slice(0, 40), ...(rel ? { rel } : {}) } });
    return true;
  }

  private tag(out: StreamEvent[], body: string) {
    const m0 =
      /^(節點|連結|路徑|內文|問題|原因|解法|狀態|node|link|path|body|question|cause|solution|status)\b\s*[:：]?\s*(.*)$/i.exec(body) ??
      /^(節點|連結|路徑|內文|問題|原因|解法|狀態)\s*[:：]?\s*(.*)$/.exec(body);
    if (!m0) {
      this.skipped++;
      return;
    }
    const m = [m0[0], TAG[m0[1].toLowerCase()] ?? m0[1], m0[2]] as const;
    if (m[1] === "路徑") {
      const ids = idsIn(m[2], this.byLabel, false);
      if (ids.length) out.push({ type: "path", ids: ids.slice(0, 8) });
      return;
    }
    const f = m[2].split(SEP).map((x) => x.trim());
    if (m[1] === "內文") {
      const r = this.resolve(f[0] ?? "");
      const text = f.slice(1).join("｜").trim().slice(0, 600);
      if (r?.kind === "node" && text) out.push({ type: "body", id: r.id, text });
      else this.skipped++;
      return;
    }
    if (m[1] === "狀態") {
      const r = this.resolve(f[0] ?? "");
      const word = (f[1] ?? "").trim().toLowerCase();
      if (r && word in STATUS_WORDS) out.push({ type: "status", ref: r, status: STATUS_WORDS[word] });
      else this.skipped++;
      return;
    }
    const problem = PROBLEM_TAGS[m[1]];
    if (m[1] === "節點" || problem) {
      const title = f[0]?.slice(0, 40) ?? "";
      const key = normKey(title);
      // 照抄格式範例的名稱（「標題」）：略過
      if (key && isPlaceholderTitle(title)) {
        this.skipped++;
        return;
      }
      const parent = problem ? (f[2] ?? "").trim() : "";
      // 和既有節點同名：不新增草稿，之後的連結直接連到既有節點（問題解決的上一層照樣連）
      if (!key || this.drafts.has(key) || this.byTitle.has(key)) {
        if (!key) this.skipped++;
        else if (parent) this.linkUp(out, title, parent, problem.rel);
        return;
      }
      const basis = problem ? [] : idsIn(f[2] ?? "", this.byLabel, false);
      const node: DraftNode = { key, title, body: (f[1] ?? "").slice(0, 300), basis, ...(problem ? { type: problem.type, hasParent: !!parent } : {}) };
      this.drafts.set(key, node);
      out.push({ type: "node", node });
      for (const id of basis) this.addLink(out, { kind: "draft", key }, { kind: "node", id }, t("graph.basis"));
      if (parent) this.linkUp(out, title, parent, problem.rel);
      // 先前提到這個標題、當時還不存在的連結
      const still: typeof this.waiting = [];
      for (const w of this.waiting) {
        const a = this.resolve(w.a);
        const b = this.resolve(w.b);
        if (a && b) this.addLink(out, a, b, w.why, w.rel);
        else still.push(w);
      }
      this.waiting = still;
      return;
    }
    if (f.length < 2) {
      this.skipped++;
      return;
    }
    const a = this.resolve(f[0]);
    const b = this.resolve(f[1]);
    if (a && b) this.addLink(out, a, b, f[2] ?? "");
    else this.waiting.push({ a: f[0], b: f[1], why: f[2] ?? "" });
  }

  /** 問題解決：新節點（child）用 rel 連到上一層；上一層還沒出現時等它出現 */
  private linkUp(out: StreamEvent[], child: string, parent: string, rel: string) {
    const a = this.resolve(child);
    const b = this.resolve(parent);
    if (a && b) this.addLink(out, a, b, "", rel);
    else this.waiting.push({ a: child, b: parent, why: "", rel });
  }

  /** 結束時仍然對不上的連結數 */
  unresolved(): number {
    return this.waiting.length;
  }
}

/** 邊答邊建圖的提示詞：沿用問答的內容，最後加上標記規則與建圖強度（和對話共用同一個設定）。 */
export function withGraphRules(messages: ChatMessage[], level: BuildLevel = "lean"): ChatMessage[] {
  const rules = pt("graph.rules") + pt(`graph.level.${level}`);
  return messages.map((m, i) => {
    if (m.role === "system") return { ...m, content: m.content.replace("只輸出 JSON。", "").replace("Output JSON only.", "") };
    if (i === messages.length - 1) return { ...m, content: m.content.replace(/(請輸出 JSON：|Output JSON:)[\s\S]*$/, "").trimEnd() + rules };
    return m;
  });
}
