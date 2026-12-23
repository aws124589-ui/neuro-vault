/**
 * 個人知識庫（RAG 檢索增強）的嵌入模型設定：用哪個服務（沿用「AI 模型」裡三個服務的位址與金鑰）、哪個嵌入模型。
 * 嵌入模型和對話模型分開選：嵌入模型只把文字轉成向量（例如 nomic-embed-text、bge-m3），不會回答問題。
 */
import { type AiConfig, type AiSettings, DEFAULT_AI, PROVIDERS, type ProviderId, toConfig } from "./config";
import { NOTE_FORMATS, type NoteFormat } from "./kb-note";

/** 會查個人知識庫的功能 */
export const KB_USES = ["qa", "chat", "assist", "tutor"] as const;
export type KbUse = (typeof KB_USES)[number];

export interface KbSettings {
  /** 總開關：要另外安裝嵌入模型，給進階使用者用，新安裝預設關閉 */
  enabled: boolean;
  provider: ProviderId;
  /** 嵌入模型；空字串表示還沒選 */
  model: string;
  /** 哪些功能回答前先查個人知識庫 */
  use: Record<KbUse, boolean>;
  /** 一次取幾段（本機模型上下文有限，預設 5 段，約 2,000 tokens） */
  k: number;
  /** 同步資料夾：裡面的檔案自動匯入、改了就更新、刪了就移除；也是「匯入檔案」對話框一開始的位置。空字串表示沒有設定 */
  folder: string;
  /** 有同步資料夾時，「寫入知識庫」把節點寫成哪種檔案 */
  writeFormat: NoteFormat;
  /** 同步資料夾的排除規則（一行一條，見 Rust kb_commands::excluded） */
  exclude: string[];
  /**
   * 線上服務：same = 沿用「AI 模型」線上服務的位址與金鑰；否則用這裡的位址，金鑰另外存（KB_ONLINE_KEY）。
   * 有些服務商只有 LLM、沒有 Embedding 模型（例如 DeepSeek），這時要另外選一家。
   */
  online: { same: boolean; url: string };
}

/** 個人知識庫另外用的線上服務金鑰，在 Windows 認證管理員裡的名稱 */
export const KB_ONLINE_KEY = "api-key:kb-online";

export const KB_K = { min: 1, max: 100, def: 5 };

export const DEFAULT_KB: KbSettings = { enabled: false, provider: "ollama", model: "", use: { qa: true, chat: true, assist: true, tutor: true }, k: KB_K.def, folder: "", writeFormat: "md", exclude: [], online: { same: true, url: DEFAULT_AI.online.url } };

/** 建議的嵌入模型（授權都可以商用：nomic-embed-text Apache-2.0、bge-m3 MIT） */
export const SUGGESTED_EMBED = ["nomic-embed-text", "bge-m3"];

/** 可以在設定頁一鍵下載的嵌入模型（和 Rust 的 kb_commands::PULLABLE 相同）與大約的大小 */
export const PULL_SIZE: Record<string, string> = { "bge-m3": "1.2 GB", "nomic-embed-text": "274 MB" };

/** 內容的語言：條目標題的字母有一成以上是中日韓文字就算中文；沒有內容時空字串 */
export function contentLang(titles: string[]): "zh" | "en" | "" {
  const s = titles.join("");
  const letters = s.match(/\p{L}/gu)?.length ?? 0;
  if (!letters) return "";
  const cjk = s.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g)?.length ?? 0;
  return cjk / letters >= 0.1 ? "zh" : "en";
}

/** 推薦的嵌入模型：依已經寫入的內容語言，還沒有內容時看介面語言。中文 bge-m3（多語言，中文準）、英文 nomic-embed-text（小、快） */
export const recommendedEmbed = (lang: string, titles: string[] = []) => ((contentLang(titles) || (lang === "en" ? "en" : "zh")) === "en" ? "nomic-embed-text" : "bge-m3");

/** 模型清單裡有沒有這個模型（Ollama 會加上 :latest 這種標籤） */
export const hasModel = (list: string[], name: string) => list.some((m) => m === name || m.startsWith(name + ":"));

/** 名稱看起來像嵌入模型（模型清單裡排在前面） */
export const looksLikeEmbed = (name: string) => /embed|bge|e5-|gte-|minilm|nomic/i.test(name);

/** 排除規則：去掉空行與重複，最多 100 條、每條 200 字 */
export function cleanExclude(list: unknown[]): string[] {
  const out = list.filter((x): x is string => typeof x === "string").map((x) => x.trim().slice(0, 200)).filter(Boolean);
  return [...new Set(out)].slice(0, 100);
}

function onlineOf(raw: unknown): KbSettings["online"] {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    same: typeof o.same === "boolean" ? o.same : DEFAULT_KB.online.same,
    url: typeof o.url === "string" && o.url.trim() ? o.url.trim() : DEFAULT_KB.online.url,
  };
}

export function sanitizeKb(raw: unknown): KbSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const use = (r.use && typeof r.use === "object" ? r.use : {}) as Record<string, unknown>;
  const k = Number(r.k);
  return {
    // 舊設定沒有這個欄位：已經選過嵌入模型的人視為開啟，免得升級後功能突然不見
    enabled: typeof r.enabled === "boolean" ? r.enabled : typeof r.model === "string" && !!r.model.trim(),
    provider: PROVIDERS.includes(r.provider as ProviderId) ? (r.provider as ProviderId) : DEFAULT_KB.provider,
    model: typeof r.model === "string" ? r.model.trim() : DEFAULT_KB.model,
    use: Object.fromEntries(KB_USES.map((u) => [u, typeof use[u] === "boolean" ? use[u] : DEFAULT_KB.use[u]])) as Record<KbUse, boolean>,
    k: Number.isInteger(k) && k >= KB_K.min && k <= KB_K.max ? k : KB_K.def,
    folder: typeof r.folder === "string" ? r.folder.trim() : "",
    writeFormat: NOTE_FORMATS.includes(r.writeFormat as NoteFormat) ? (r.writeFormat as NoteFormat) : "md",
    exclude: Array.isArray(r.exclude) ? cleanExclude(r.exclude) : [],
    online: onlineOf(r.online),
  };
}

/** 送給 Rust 的設定：服務的位址與金鑰照「AI 模型」的設定（線上服務可以另外設定），模型換成嵌入模型 */
export function kbToConfig(ai: AiSettings, kb: KbSettings): AiConfig {
  if (kb.provider === "online" && !kb.online.same) return { provider: "openai", base_url: kb.online.url, model: kb.model, ctx: null, key_name: KB_ONLINE_KEY };
  return { ...toConfig(ai, kb.provider), model: kb.model, ctx: null };
}
