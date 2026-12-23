/**
 * 前端唯一的 AI 入口（開發原則 2）。建議連結、文件分析、問答都只透過這裡呼叫 AI；
 * 實際的 HTTP 請求在 Rust 的 ai 模組，前端看不到 API 金鑰。
 * 「關閉 AI」（settings.aiOff）在這裡擋：開著時除了停止請求、金鑰管理，所有指令都不送給後端，
 * 包括對話、嵌入向量（個人知識庫）、讀模型清單、下載模型；打開的那一刻停掉所有進行中的請求。
 */
import { Channel, invoke } from "@tauri-apps/api/core";
import { settings } from "../state/settings";
import { type AiConfig, ONLINE_KEY, providerName, toConfig } from "./config";
import { estimateTokens, RateLimiter } from "./rate-limit";
import { type FeatureId, featureOf, requestParams } from "./params";
import { dayKey } from "./usage-stats";
import { kbToConfig } from "./kb-config";
import type { KbHit } from "../data/types";
import { t as tr } from "../i18n";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
  /** base64 圖片（需要支援視覺的模型） */
  images?: string[];
}

/** 關閉 AI 時仍然可以用的指令：停止請求、金鑰管理（都不會連到 AI 服務） */
const WITHOUT_AI = new Set(["ai_cancel", "ai_key_set", "ai_key_delete", "ai_key_exists"]);

/** 使用者關閉了 AI */
export const aiOff = (): boolean => settings.get().aiOff;

/** 進行中的請求（關閉 AI 時全部停掉） */
const inFlight = new Set<string>();

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (aiOff() && !WITHOUT_AI.has(cmd)) throw new Error(tr("ai.off.blocked"));
  const rid = typeof args?.requestId === "string" ? args.requestId : null;
  if (rid) inFlight.add(rid);
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw new Error(typeof e === "string" ? e : String(e));
  } finally {
    if (rid) inFlight.delete(rid);
  }
}

// 打開「關閉 AI」的那一刻：停掉所有進行中的請求（還在節流等待的也不再送出）
{
  let off = settings.get().aiOff;
  settings.subscribe((s) => {
    if (s.aiOff === off) return;
    off = s.aiOff;
    if (off) for (const id of [...inFlight]) void cancel(id).catch(() => {});
  });
}

/** 沒有給 requestId 的請求補一個，關閉 AI 時才停得掉 */
const rid = (id?: string) => id ?? crypto.randomUUID();

/** 目前設定的服務；還沒選模型時丟出可以直接顯示的錯誤。 */
export function activeConfig(): AiConfig {
  const s = settings.get().ai;
  const cfg = toConfig(s);
  if (!cfg.model) throw new Error(tr("client.noModel", { p: providerName(s.active) }));
  return cfg;
}

/** AI 是否已經可以使用（沒有關閉 AI，而且有選好模型）。 */
export function aiReady(): boolean {
  if (aiOff()) return false;
  const s = settings.get().ai;
  return !!toConfig(s).model;
}

/** 顯示用：目前的服務與模型 */
export function activeLabel(): string {
  const s = settings.get().ai;
  return `${providerName(s.active)} · ${toConfig(s).model || tr("client.noModelLabel")}`;
}

export const listModels = (cfg: AiConfig) => call<string[]>("ai_models", { cfg });
export const hasVision = (cfg: AiConfig = activeConfig()) => call<boolean>("ai_has_vision", { cfg });

/** 服務那邊的狀態（只讀）：Ollama 的模型架構；LM Studio 目前載入的上下文與平行數。讀不到的欄位是 null */
export interface ServerInfo {
  arch: string | null;
  loaded: boolean | null;
  ctx: number | null;
  parallel: number | null;
  /** LM Studio 回報模型支不支援圖片；其他服務是 null */
  vision: boolean | null;
  /** Ollama：模型帶看圖的部分（載入時多佔約 1 GB 顯示卡記憶體） */
  projector: boolean | null;
}
export const serverInfo = (cfg: AiConfig) => call<ServerInfo>("ai_server_info", { cfg });
/** 用同一個模型檔建立不含看圖功能的版本（Ollama），回傳新模型的名稱 */
export const textVariant = (cfg: AiConfig) => call<string>("ai_text_variant", { cfg });

/** AI 安裝引導的偵測：顯示卡與 Ollama 有沒有裝 */
export interface SetupProbe {
  gpus: { name: string; vram: number }[];
  ollama_installed: boolean;
}
export const setupProbe = () => call<SetupProbe>("setup_probe");

export interface CallOptions {
  /** 程式預設的溫度（沒給時用功能的預設） */
  temperature?: number;
  requestId?: string;
  cfg?: AiConfig;
  /** 哪個功能：套用使用者在「AI 提示詞」頁籤為它設定的參數 */
  feature?: FeatureId;
  /** 用量統計記在哪一項（沒給時用 feature）：例如對話整理用 doc 的參數，但另外統計成 organize */
  usage?: string;
}

/** 送給後端的參數：程式預設，再蓋上使用者為這個功能開啟的參數（只含目前服務支援的） */
function options(opt: CallOptions, json: boolean, fallback: number) {
  const s = settings.get();
  const p = requestParams(opt.feature, s.ai.active, s.aiParams);
  const temperature = opt.temperature ?? (opt.feature ? featureOf(opt.feature).temperature : fallback);
  // feature、day：後端記用量統計用（日期用使用者這邊的日曆日）
  return { ...p, temperature: p.temperature ?? temperature, json, feature: opt.usage ?? opt.feature ?? "other", day: dayKey() };
}

// ---- 線上服務的 RPM／TPM 節流（設定在「AI 模型 → 線上服務」；本機服務不限） ----
const limiter = new RateLimiter();
/** 被停止的請求 id（還在節流等待時就停止的，不再送出） */
const stopped = new Set<string>();

/** 線上服務：等到 RPM／TPM 允許再送；回傳收到回覆後補記輸出 token 的函式 */
async function throttle(cfg: AiConfig, messages: ChatMessage[], requestId?: string): Promise<(reply: string) => void> {
  if (cfg.key_name !== ONLINE_KEY) return () => {};
  const more = await limiter.acquire(
    () => {
      const o = settings.get().ai.online;
      return { rpm: o.rpm, tpm: o.tpm };
    },
    estimateTokens(messages.map((m) => m.content).join("\n")),
    () => !!requestId && stopped.has(requestId),
    () => new Error("Aborted"),
  );
  return (reply) => more(estimateTokens(reply));
}

/** 要求模型輸出 JSON，回傳解析好的物件。requestId 用來中止。 */
export async function chatJson<T = unknown>(messages: ChatMessage[], o: CallOptions = {}): Promise<T> {
  const opt = { ...o, requestId: rid(o.requestId) };
  const cfg = opt.cfg ?? activeConfig();
  try {
    const done = await throttle(cfg, messages, opt.requestId);
    const out = await call<T>("ai_chat", {
      cfg,
      messages: messages.map((m) => ({ ...m, images: m.images ?? [] })),
      options: options(opt, true, 0.2),
      requestId: opt.requestId ?? null,
    });
    done(JSON.stringify(out ?? ""));
    return out;
  } finally {
    if (opt.requestId) stopped.delete(opt.requestId);
  }
}

/** 一個字（token）與它的前幾名候選（含自己）及機率的對數 */
export interface TokenAlts {
  token: string;
  alts: [string, number][];
}

/**
 * 送出對話並要求每個字的前 top 名候選與機率（演化資料的「猶豫處分岔」實驗）。
 * 服務不支援時 tokens 是 null（回覆照樣拿得到）。
 */
export async function chatLogprobs(messages: ChatMessage[], o: CallOptions & { top?: number } = {}): Promise<{ text: string; tokens: TokenAlts[] | null }> {
  const opt = { ...o, requestId: rid(o.requestId) };
  const cfg = opt.cfg ?? activeConfig();
  try {
    const done = await throttle(cfg, messages, opt.requestId);
    const out = await call<{ text: string; tokens: TokenAlts[] | null }>("ai_chat_logprobs", {
      cfg,
      messages: messages.map((m) => ({ ...m, images: m.images ?? [] })),
      options: { ...options(opt, false, 0.3), top_logprobs: opt.top ?? 5 },
      requestId: opt.requestId ?? null,
    });
    done(out.text);
    return out;
  } finally {
    if (opt.requestId) stopped.delete(opt.requestId);
  }
}

/** AI 請求被使用者中止（後端回傳「已中止」或 "Aborted"） */
export const isAborted = (e: unknown) => /^(已中止|Aborted)$/.test((e as Error)?.message ?? "");

/** 串流對話：每收到一段文字就呼叫 onPiece，結束時回傳完整的回覆。requestId 用來中止。 */
export async function chatStream(
  messages: ChatMessage[],
  onPiece: (piece: string) => void,
  o: CallOptions = {},
): Promise<string> {
  const opt = { ...o, requestId: rid(o.requestId) };
  const cfg = opt.cfg ?? activeConfig();
  try {
    const done = await throttle(cfg, messages, opt.requestId);
    const ch = new Channel<string>();
    ch.onmessage = onPiece;
    const out = await call<string>("ai_chat_stream", {
      cfg,
      messages: messages.map((m) => ({ ...m, images: m.images ?? [] })),
      options: options(opt, false, 0.3),
      requestId: opt.requestId ?? null,
      onPiece: ch,
    });
    done(out);
    return out;
  } finally {
    if (opt.requestId) stopped.delete(opt.requestId);
  }
}

export function cancel(requestId: string): Promise<boolean> {
  // 還在節流等待的請求：不再送出（已經送出的由後端中止）
  stopped.add(requestId);
  return call<boolean>("ai_cancel", { requestId });
}

// ---- 個人知識庫（RAG 檢索增強）：嵌入向量 ----

/** 個人知識庫用的嵌入模型；還沒選時丟出可以直接顯示的錯誤 */
export function kbConfig(): AiConfig {
  const s = settings.get();
  if (!s.kb.model) throw new Error(tr("kb.e.noModel"));
  return kbToConfig(s.ai, s.kb);
}

/** 嵌入模型已經選好（關閉 AI 時當作沒有） */
export const kbReady = () => !aiOff() && !!settings.get().kb.model;

export interface KbProgress {
  done: number;
  total: number;
}

/** 建立索引：把還沒有向量的段落送給嵌入模型；每批完成呼叫 onProgress。requestId 用來中止。 */
export function kbIndex(onProgress: (p: KbProgress) => void, requestId?: string): Promise<KbProgress> {
  const ch = new Channel<KbProgress>();
  ch.onmessage = onProgress;
  return call<KbProgress>("kb_index", { cfg: kbConfig(), requestId: rid(requestId), onProgress: ch });
}

/** 把多段文字轉成向量（用「個人知識庫」設定的嵌入模型；AI 排版的向量分群用）。requestId 用來中止。 */
export function embedTexts(texts: string[], requestId?: string): Promise<number[][]> {
  return call<number[][]>("ai_embed", { cfg: kbConfig(), texts, requestId: rid(requestId) });
}

/** 搜尋個人知識庫：最相關的 k 個條目 */
export function kbQuery(text: string, k = 5, perEntry = 1): Promise<KbHit[]> {
  return call<KbHit[]>("kb_query", { cfg: kbConfig(), text, k, perEntry });
}

export interface PullProgress {
  status: string;
  total: number;
  completed: number;
}

/** 用 Ollama 下載推薦的嵌入模型（使用者在設定頁按「下載」才呼叫；位址沿用 AI 設定裡的 Ollama）。requestId 用來中止 */
export function kbPull(model: string, onProgress: (p: PullProgress) => void, requestId: string): Promise<void> {
  const ch = new Channel<PullProgress>();
  ch.onmessage = onProgress;
  return call<void>("kb_pull_model", { cfg: { ...toConfig(settings.get().ai, "ollama"), model, ctx: null }, requestId, onProgress: ch });
}

export const keys = {
  set: (name: string, key: string) => call<void>("ai_key_set", { name, key }),
  remove: (name: string) => call<void>("ai_key_delete", { name }),
  exists: (name: string) => call<boolean>("ai_key_exists", { name }),
};
