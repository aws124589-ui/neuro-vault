/**
 * 程式碼節點的內文（規格 §2.7）：第一行 ```語言、最後一行 ``` 包住程式碼；沒有標示時整段都是程式碼。
 * 用一般文字存放，匯出後用其他工具也看得懂。
 */

export interface CodeBody {
  /** 語言（小寫，例如 python）；沒有標示時是空字串 */
  lang: string;
  code: string;
}

export function parseCode(body: string): CodeBody {
  const m = /^\s*```([\w+#.-]*)[^\n]*\n([\s\S]*?)\n?```\s*$/.exec(body);
  if (m) return { lang: m[1].toLowerCase(), code: m[2] };
  return { lang: "", code: body };
}

export function codeBody(lang: string, code: string): string {
  return "```" + lang.trim().toLowerCase() + "\n" + code.replace(/\n+$/, "") + "\n```";
}

/**
 * 程式碼的行數與字元數（不含開頭的 ```語言 與結尾的 ```）：
 * 結尾的空行不算；字元數不算換行，中文、emoji 一個字算 1
 */
export function codeStats(code: string): { lines: number; chars: number } {
  const c = code.replace(/\r\n/g, "\n").replace(/\n+$/, "");
  if (!c) return { lines: 0, chars: 0 };
  return { lines: c.split("\n").length, chars: [...c.replace(/\n/g, "")].length };
}

/** 回答裡的程式碼區塊（```），以及每個區塊前面的說明文字（用來取標題） */
export function codeBlocks(text: string): { before: string; lang: string; code: string }[] {
  const out: { before: string; lang: string; code: string }[] = [];
  let before = "";
  for (const p of text.split(/(```[\w+#.-]*\n?[\s\S]*?(?:```|$))/)) {
    const m = p.startsWith("```") ? /^```([\w+#.-]*)\n?([\s\S]*?)(?:```)?$/.exec(p) : null;
    if (!m) {
      before = p;
      continue;
    }
    out.push({ before, lang: m[1].toLowerCase(), code: m[2].replace(/\n$/, "") });
    before = "";
  }
  return out;
}

/**
 * 程式碼節點的預設標題：先用區塊前面那句說明（「以下是計算毛利率的函式：」→「計算毛利率的函式」），
 * 太長或沒有時用函式名稱、第一行註解。都沒有時回傳空字串（由呼叫的地方給預設名稱）。
 */
export function suggestCodeTitle(before: string, code: string): string {
  const line = before.split("\n").map((s) => s.trim()).filter(Boolean).pop() ?? "";
  const prose = line
    .replace(/\[[A-Z]-?\d+\]/gi, "")
    .replace(/[*`]/g, "")
    .replace(/^[#>\-\d.、\s]+/, "")
    .replace(/^(以下是|下面是|這是|這裡是|範例|示範|here is|here's|below is)\s*[:：]?\s*/i, "")
    .split(/[，,；;]/)[0]
    .replace(/[：:。.\s]+$/, "")
    .trim();
  const fn = /(?:def|function|class|fn|func|sub)\s+([A-Za-z_]\w*)/.exec(code)?.[1];
  // 「完整的 Python 函式」這種沒有說出用途的說明，不如函式名稱
  const generic = /^(完整的?|一個|簡單的?|基本的?|對應的?|the|a|an)?\s*[\w+#.]*\s*(的)?\s*(函式|函數|程式碼|程式|範例|腳本|code|function|script|example)$/i.test(prose);
  if (prose.length >= 2 && prose.length <= 30 && !(generic && fn)) return prose;
  if (fn) return fn;
  const comment = /^\s*(?:#|\/\/|--)\s*(\S.{1,29})$/m.exec(code)?.[1]?.trim();
  if (comment) return comment;
  return prose.slice(0, 30);
}

/** 比對用：同一段程式碼不管結尾空白、換行符號（\r\n）都視為相同 */
export const codeKey = (code: string) => code.replace(/\r\n/g, "\n").replace(/\s+$/, "");
