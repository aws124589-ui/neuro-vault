/**
 * AI 自動處理流程的參數欄位（數字、勾選、選項）：自動處理的對話框與「設定 → AI 功能管理」共用。
 * 參數的定義在 auto/flows.ts；值依 clampParams 夾在範圍內，記在 settings.autoParams（流程 id → 參數）。
 */
import { type Flow, type FlowParam, clampParams } from "../auto/flows";
import { settings } from "../state/settings";
import { t } from "../i18n";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** 參數的輸入欄位（data-param 是參數 id） */
export function paramInputs(list: FlowParam[], values: Record<string, number>): string {
  return list
    .map((p) => {
      const v = values[p.id] ?? p.def;
      const hint = p.hint ? `<small>${esc(t(p.hint))}</small>` : "";
      if (p.kind === "choice")
        return (
          `<label class="auto-param"><span>${esc(t(p.label))}</span>` +
          `<select data-param="${p.id}">${(p.options ?? []).map((o, i) => `<option value="${i}"${v === i ? " selected" : ""}>${esc(t(o))}</option>`).join("")}</select>${hint}</label>`
        );
      if (p.kind === "bool") return `<label class="auto-param auto-bool"><input type="checkbox" data-param="${p.id}"${v ? " checked" : ""}><span>${esc(t(p.label))}</span>${hint}</label>`;
      return `<label class="auto-param"><span>${esc(t(p.label))}</span><input type="number" data-param="${p.id}" min="${p.min}" max="${p.max}" value="${v}">${hint}</label>`;
    })
    .join("");
}

/** 讀出 root 裡的參數欄位 */
export function readInputs(root: ParentNode): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const el of root.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-param]"))
    out[el.dataset.param!] = el instanceof HTMLInputElement && el.type === "checkbox" ? el.checked : el.value;
  return out;
}

/** 這個流程記住的參數（沒記過的用預設）；和設定共用的值（增強補齊的強度）用設定裡最新的 */
export function savedParams(f: Flow): Record<string, number> {
  const raw: Record<string, unknown> = { ...(settings.get().autoParams[f.id] ?? {}) };
  for (const p of f.params) if (p.shared === "boost") raw[p.id] = settings.get().boost;
  return clampParams(f, raw);
}

/** 記住這個流程的參數（下次打開自動處理、設定頁都用這組） */
export function saveParams(f: Flow, values: Record<string, number>): void {
  const clean = clampParams(f, values);
  const patch: Partial<ReturnType<typeof settings.get>> = { autoParams: { ...settings.get().autoParams, [f.id]: clean } };
  for (const p of f.params) if (p.shared === "boost") patch.boost = clean[p.id];
  settings.set(patch);
}
