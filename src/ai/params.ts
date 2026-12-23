/**
 * AI 參數（Temperature、Top P…），依功能分開設定，在設定頁「AI 提示詞」各功能的頁籤裡調整。
 * 清單驅動：PARAMS 是可調的參數、FEATURES 是有自己參數的功能，要加一項只要加一筆。
 * 每個參數有「使用」開關：沒開就不送，照程式預設（例如每個功能自己的溫度、Ollama 預設關閉思考）。
 * 只送目前服務支援的參數：線上 OpenAI 相容服務沒有 top_k、repeat_penalty，也沒有思考開關（只有 reasoning_effort）。
 * 本機的 Ollama、LM Studio 預設關閉思考（快很多）；LM Studio 關閉時後端送 reasoning_effort: "none"。
 */
import type { Key } from "../i18n";
import type { ProviderId } from "./config";

export type FeatureId = "body" | "ask" | "suggest" | "qa" | "chat" | "doc" | "assist" | "cluster" | "evolve" | "clue" | "tutor";
export type ParamKey = "temperature" | "top_p" | "top_k" | "repeat_penalty" | "think" | "think_level";
export type ParamValue = number | boolean | string;

export const LEVELS = ["low", "medium", "high"] as const;

export interface ParamDef {
  key: ParamKey;
  label: Key;
  desc: Key;
  kind: "number" | "bool" | "level";
  min?: number;
  max?: number;
  step?: number;
  /** 勾選「使用」時的起始值（temperature 另外用功能自己的預設） */
  def: ParamValue;
  /** 支援的服務 */
  support: ProviderId[];
}

const ALL: ProviderId[] = ["ollama", "lmstudio", "online"];

export const PARAMS: ParamDef[] = [
  { key: "temperature", label: "ap.temperature", desc: "ap.temperature.desc", kind: "number", min: 0, max: 2, step: 0.05, def: 0.5, support: ALL },
  { key: "top_p", label: "ap.top_p", desc: "ap.top_p.desc", kind: "number", min: 0, max: 1, step: 0.05, def: 0.9, support: ALL },
  { key: "top_k", label: "ap.top_k", desc: "ap.top_k.desc", kind: "number", min: 1, max: 200, step: 1, def: 40, support: ["ollama", "lmstudio"] },
  { key: "repeat_penalty", label: "ap.repeat_penalty", desc: "ap.repeat_penalty.desc", kind: "number", min: 0.8, max: 2, step: 0.05, def: 1.1, support: ["ollama", "lmstudio"] },
  { key: "think", label: "ap.think", desc: "ap.think.desc", kind: "bool", def: true, support: ["ollama", "lmstudio"] },
  { key: "think_level", label: "ap.think_level", desc: "ap.think_level.desc", kind: "level", def: "medium", support: ALL },
];

export interface FeatureDef {
  id: FeatureId;
  /** 程式預設的溫度（沒勾選 Temperature 時使用） */
  temperature: number;
  /** 需要 AI 照固定格式（JSON、標記）回答：調參數比較容易失敗 */
  format: boolean;
}

export const FEATURES: FeatureDef[] = [
  { id: "body", temperature: 0.5, format: false },
  { id: "ask", temperature: 0.5, format: false },
  { id: "suggest", temperature: 0.2, format: true },
  { id: "qa", temperature: 0.3, format: true },
  { id: "chat", temperature: 0.6, format: false },
  { id: "doc", temperature: 0.2, format: true },
  { id: "assist", temperature: 0.3, format: true },
  { id: "cluster", temperature: 0.2, format: true },
  { id: "evolve", temperature: 0.5, format: true },
  { id: "clue", temperature: 0.2, format: true },
  { id: "tutor", temperature: 0.5, format: false },
];

export const featureOf = (id: FeatureId) => FEATURES.find((f) => f.id === id)!;

export interface ParamSetting {
  on: boolean;
  v: ParamValue;
}
export type FeatureParams = Partial<Record<ParamKey, ParamSetting>>;
export type AiParams = Partial<Record<FeatureId, FeatureParams>>;

/** 送給後端的參數（只含有開啟、而且服務支援的） */
export interface RequestParams {
  temperature?: number;
  top_p?: number;
  top_k?: number;
  repeat_penalty?: number;
  think?: boolean;
  think_level?: string;
}

/** 勾選時的起始值 */
export function startValue(f: FeatureId, p: ParamDef): ParamValue {
  return p.key === "temperature" ? featureOf(f).temperature : p.def;
}

function validValue(p: ParamDef, v: unknown): ParamValue | null {
  if (p.kind === "bool") return typeof v === "boolean" ? v : null;
  if (p.kind === "level") return LEVELS.includes(v as (typeof LEVELS)[number]) ? (v as string) : null;
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  return Math.min(p.max!, Math.max(p.min!, p.key === "top_k" ? Math.round(v) : v));
}

/** 驗證設定裡的參數 */
export function sanitizeParams(raw: unknown): AiParams {
  const out: AiParams = {};
  if (!raw || typeof raw !== "object") return out;
  for (const f of FEATURES) {
    const r = (raw as Record<string, unknown>)[f.id];
    if (!r || typeof r !== "object") continue;
    const fp: FeatureParams = {};
    for (const p of PARAMS) {
      const s = (r as Record<string, unknown>)[p.key] as Record<string, unknown> | undefined;
      if (!s || typeof s !== "object") continue;
      const v = validValue(p, s.v);
      if (v != null) fp[p.key] = { on: s.on === true, v };
    }
    if (Object.keys(fp).length) out[f.id] = fp;
  }
  return out;
}

/** 這個功能、這個服務實際要送出的參數（沒指定功能時只套程式預設） */
export function requestParams(f: FeatureId | undefined, provider: ProviderId, all: AiParams): RequestParams {
  const fp = (f && all[f]) || {};
  const out: RequestParams = {};
  for (const p of PARAMS) {
    const s = fp[p.key];
    if (!s?.on || !p.support.includes(provider)) continue;
    const v = validValue(p, s.v);
    if (v != null) (out as Record<string, ParamValue>)[p.key] = v;
  }
  // 本機服務：思考預設關閉，深度只在思考開啟時有意義。
  // LM Studio 沒收到關閉的指示會照模型預設先思考，所以明確送出 false（Ollama 由後端預設關閉）
  if ((provider === "ollama" || provider === "lmstudio") && out.think !== true) {
    delete out.think_level;
    if (provider === "lmstudio") out.think = false;
  }
  return out;
}
