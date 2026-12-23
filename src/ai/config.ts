import { t as tr } from "../i18n";
/**
 * AI 設定：三種服務（Ollama、LM Studio、線上 OpenAI 相容服務）各自的位址與模型，以及目前使用哪一個。
 * 存在 settings.json；API 金鑰不在這裡，而是在 Windows 認證管理員。
 */

export type ProviderId = "ollama" | "lmstudio" | "online";

export interface ProviderSettings {
  url: string;
  model: string;
}

export interface AiSettings {
  active: ProviderId;
  ollama: ProviderSettings & Parallel & { ctx: number };
  /** LM Studio 的上下文：設定頁從 LM Studio 讀到的載入設定（app 改不了，使用者也不能在這裡改），app 用它決定一次送多少內容 */
  lmstudio: ProviderSettings & Parallel & { ctx: number };
  online: ProviderSettings & Parallel & RateLimits;
  /** 編輯完節點後自動請 AI 建議連結 */
  autoSuggest: boolean;
  /** 文件轉知識網最多產生幾個概念節點 */
  maxNodes: number;
  /** 掃描版 PDF 最多轉幾頁給視覺模型看（0 是全部；不設硬上限，頁數多時只提醒會很慢） */
  scanPages: number;
}

/**
 * 併發：演化資料、線索推理、一鍵補齊內文、文件分析、對話整理一次同時送出幾個請求（PARALLEL_FEATURES）。
 * 每個服務各自設定：線上服務預設開（5 個），本機的 Ollama、LM Studio 預設關（要先在服務那邊開平行處理才有用）。
 * 數量不設上限，超過 PARALLEL_WARN 時設定頁提醒。
 */
export interface Parallel {
  parallel: boolean;
  parallelN: number;
}
/** 線上服務的流量限制：所有線上請求送出前先節流（ai/rate-limit.ts），0 是不限制 */
export interface RateLimits {
  rpm: number;
  tpm: number;
}
export const PARALLEL_N = { min: 1, def: 5, defLocal: 2 };
/** 併發數超過這個值時提醒：線上服務有每分鐘請求數限制；本機每多一個要多一份上下文的記憶體 */
export const PARALLEL_WARN: Record<ProviderId, number> = { online: 20, ollama: 4, lmstudio: 4 };
export const RPM_DEF = 500;
export const TPM_DEF = 1_000_000;

export const DEFAULT_AI: AiSettings = {
  active: "ollama",
  ollama: { url: "http://localhost:11434", model: "", ctx: 8192, parallel: false, parallelN: PARALLEL_N.defLocal },
  lmstudio: { url: "http://localhost:1234/v1", model: "", ctx: 8192, parallel: false, parallelN: PARALLEL_N.defLocal },
  online: { url: "https://api.openai.com/v1", model: "", parallel: true, parallelN: PARALLEL_N.def, rpm: RPM_DEF, tpm: TPM_DEF },
  autoSuggest: false,
  maxNodes: 24,
  scanPages: 0,
};

export const PROVIDERS: ProviderId[] = ["ollama", "lmstudio", "online"];
/** 顯示用的服務名稱（跟著介面語言） */
export const providerName = (id: ProviderId) => tr(`provider.${id}` as const);

/** 線上服務的金鑰在認證管理員裡的名稱 */
export const ONLINE_KEY = "api-key:online";

export const CTX_CHOICES = [4096, 8192, 16384, 32768, 65536];
export const MAX_NODE_CHOICES = [12, 18, 24, 30, 42, 48, 60, 80, 100];
/** 掃描版 PDF 的頁數選項（0 是全部） */
export const SCAN_PAGE_CHOICES = [0, 8, 20, 50, 100];

/** 送給 Rust ai 模組的設定（對應 src-tauri/src/ai/mod.rs 的 AiConfig） */
export interface AiConfig {
  provider: "ollama" | "openai";
  base_url: string;
  model: string;
  ctx: number | null;
  key_name: string | null;
}

export function toConfig(s: AiSettings, id: ProviderId = s.active): AiConfig {
  if (id === "ollama") return { provider: "ollama", base_url: s.ollama.url, model: s.ollama.model, ctx: s.ollama.ctx, key_name: null };
  if (id === "lmstudio") return { provider: "openai", base_url: s.lmstudio.url, model: s.lmstudio.model, ctx: s.lmstudio.ctx, key_name: null };
  return { provider: "openai", base_url: s.online.url, model: s.online.model, ctx: null, key_name: ONLINE_KEY };
}

const isStr = (v: unknown): v is string => typeof v === "string";

function provider(raw: unknown, def: ProviderSettings): ProviderSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { url: isStr(r.url) && r.url.trim() ? r.url.trim() : def.url, model: isStr(r.model) ? r.model : def.model };
}

const obj = (raw: unknown) => (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;

function parallelOf(raw: unknown, def: Parallel): Parallel {
  const r = obj(raw);
  const n = r.parallelN;
  return {
    parallel: typeof r.parallel === "boolean" ? r.parallel : def.parallel,
    parallelN: Number.isSafeInteger(n) && (n as number) >= PARALLEL_N.min ? (n as number) : def.parallelN,
  };
}

function limitsOf(raw: unknown): RateLimits {
  const r = obj(raw);
  const count = (v: unknown, def: number) => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : def);
  return { rpm: count(r.rpm, RPM_DEF), tpm: count(r.tpm, TPM_DEF) };
}

const ctxOf = (raw: unknown, def: number) => {
  const c = obj(raw).ctx;
  return CTX_CHOICES.includes(c as number) ? (c as number) : def;
};
/** 從服務讀到的上下文：任何合理的整數都可以（LM Studio 載入時可以填任意長度） */
const loadedCtxOf = (raw: unknown, def: number) => {
  const c = obj(raw).ctx;
  return Number.isSafeInteger(c) && (c as number) >= 256 && (c as number) <= 4_194_304 ? (c as number) : def;
};

/**
 * Ollama 只能一次處理一個請求的模型架構（Ollama 記錄：model architecture does not currently support parallel requests）。
 * 只列實際確認過的；設定頁在開了併發時提醒。
 */
export const OLLAMA_SERIAL_ARCHS = ["qwen35"];

/** 目前同時可以送出幾個 AI 請求：目前的服務開了併發時是設定的數量，否則 1 */
export function parallelLimit(s: AiSettings): number {
  const p = s[s.active];
  return p.parallel ? p.parallelN : 1;
}

/** 讀入的 AI 設定逐欄驗證，不合法的用預設值。 */
export function sanitizeAi(raw: unknown): AiSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    active: r.active === "ollama" || r.active === "lmstudio" || r.active === "online" ? r.active : DEFAULT_AI.active,
    ollama: {
      ...provider(r.ollama, DEFAULT_AI.ollama),
      ...parallelOf(r.ollama, DEFAULT_AI.ollama),
      ctx: ctxOf(r.ollama, DEFAULT_AI.ollama.ctx),
    },
    lmstudio: { ...provider(r.lmstudio, DEFAULT_AI.lmstudio), ...parallelOf(r.lmstudio, DEFAULT_AI.lmstudio), ctx: loadedCtxOf(r.lmstudio, DEFAULT_AI.lmstudio.ctx) },
    online: { ...provider(r.online, DEFAULT_AI.online), ...parallelOf(r.online, DEFAULT_AI.online), ...limitsOf(r.online) },
    autoSuggest: typeof r.autoSuggest === "boolean" ? r.autoSuggest : DEFAULT_AI.autoSuggest,
    maxNodes: MAX_NODE_CHOICES.includes(r.maxNodes as number) ? (r.maxNodes as number) : DEFAULT_AI.maxNodes,
    scanPages: SCAN_PAGE_CHOICES.includes(r.scanPages as number) ? (r.scanPages as number) : DEFAULT_AI.scanPages,
  };
}
