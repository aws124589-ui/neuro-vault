/**
 * 排除規則小幫手：使用者描述要排除什麼，AI 寫出同步資料夾的排除規則（格式見 Rust kb_commands::excluded）。
 * 提示詞固定：用 defaultPrompt，不套用使用者在「AI 提示詞」的自訂（也沒有登記在 editable.ts）。
 * 不相關的問題由提示詞要求模型只回「很抱歉，我只能回答排除規則有關的問題。」
 */
import { lang } from "../i18n";
import { chatStream, type ChatMessage } from "./client";
import { defaultPrompt, type PromptKey } from "./prompts";

export interface RulesTurn {
  role: "user" | "assistant";
  content: string;
}

/** 送給模型的對話最多保留最近幾則（本機模型上下文有限） */
export const RULES_TURNS = 6;

const fixed = (key: PromptKey, params: Record<string, string> = {}) =>
  defaultPrompt(key, lang()).replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? params[k] : m));

export function buildRulesPrompt(turns: RulesTurn[], current: string[]): ChatMessage[] {
  const rules = current.filter((r) => r.trim());
  const system =
    fixed("rules.system", { refuse: fixed("rules.refuse") }) + (rules.length ? fixed("rules.current", { list: rules.join("\n") }) : fixed("rules.none"));
  return [{ role: "system", content: system }, ...turns.slice(-RULES_TURNS).map((t) => ({ role: t.role, content: t.content }))];
}

/** 去掉思考區塊（串流中還沒結束的也去掉） */
export const stripThink = (s: string) => s.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim();

/** 模型的回覆拆成說明文字與規則（第一個 ``` 區塊裡的每一行；沒有區塊時 rules 是 null） */
export function parseRulesReply(reply: string): { text: string; rules: string[] | null } {
  const s = stripThink(reply);
  const m = /```[^\n`]*\n?([\s\S]*?)(```|$)/.exec(s);
  if (!m) return { text: s, rules: null };
  const rules = m[1]
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const text = (s.slice(0, m.index) + s.slice(m.index + m[0].length)).trim();
  return { text, rules: rules.length ? rules : null };
}

export type RuleIssue = "neg" | "abs" | "regex";

/** 規則裡不支援的寫法（給使用者提醒；程式仍然照原本的規則比對） */
export function ruleIssue(rule: string): RuleIssue | null {
  const r = rule.trim();
  if (!r || r.startsWith("#")) return null;
  if (r.startsWith("!")) return "neg";
  if (/^[a-z]:[\\/]|^[\\/]{2}/i.test(r)) return "abs";
  // 正規表示式的寫法：^ 開頭或 $ 結尾（括號、+、.* 都可能是正常的檔名或萬用字元，不算；\ 會當成 /）
  if (/^\^|\$$/.test(r)) return "regex";
  return null;
}

/** 問小幫手（串流）：onText 收到目前為止的完整回覆 */
export function askRules(turns: RulesTurn[], current: string[], onText: (text: string) => void, requestId: string): Promise<string> {
  let acc = "";
  return chatStream(
    buildRulesPrompt(turns, current),
    (piece) => {
      acc += piece;
      onText(acc);
    },
    { temperature: 0.2, usage: "rules", requestId },
  );
}
