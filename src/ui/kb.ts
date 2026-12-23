/**
 * 個人知識庫（技術：RAG 檢索增強）的前端狀態：寫入過哪些節點、內容有沒有變；寫入節點；在背景建立索引。
 * 資料與規則在 Rust（store/kb.rs、kb_commands.rs）；嵌入向量的請求走 ai/client.ts。
 */
import * as api from "../data/api";
import { type KbProgress, cancel, isAborted, kbIndex, kbReady } from "../ai/client";
import type { KbRow } from "../data/types";
import { t } from "../i18n";
import { settings } from "../state/settings";
import { toast } from "./toast";
import { noteTextFor } from "../ai/kb-note";

let rows: KbRow[] = [];
const listeners = new Set<() => void>();
let indexing: { id: string; p: KbProgress } | null = null;

export const kbRows = (): readonly KbRow[] => rows;
export const kbIndexing = (): KbProgress | null => indexing?.p ?? null;

/** 清單或索引進度改變時通知（設定頁、節點面板重畫） */
export function onKbChange(fn: () => void): void {
  listeners.add(fn);
}
const emit = () => listeners.forEach((f) => f());
/** 其他模組（匯入檔案）的狀態改變時通知 */
export const kbNotify = emit;

/** 重新讀取清單（每筆有幾段、幾段已經用目前的嵌入模型建好索引） */
export async function refreshKb(): Promise<readonly KbRow[]> {
  rows = await api.kb.rows(settings.get().kb.model);
  emit();
  return rows;
}

/** 節點在個人知識庫的狀態：沒有寫入、已寫入、寫入後內容又改過 */
export type KbNodeState = "none" | "saved" | "stale";

export function kbStateOf(nodeId: string, title: string, body: string): KbNodeState {
  const r = rows.find((x) => x.source_node_id === nodeId);
  if (!r) return "none";
  // 寫成檔案的：比對寫出去的內容（使用者在外面改了檔案也算不同）
  if (r.source_kind === "file") return r.body === noteTextFor(r.source_uri ?? "", title, body) ? "saved" : "stale";
  return r.title === title && r.body === body ? "saved" : "stale";
}

/** 寫入（或重新寫入）一個節點；嵌入模型選好時接著在背景建立索引 */
export async function kbWriteNode(tabId: string, nodeId: string, label: string): Promise<void> {
  // 設定了同步資料夾：寫成檔案放進去（nodes 子資料夾）；沒有時存在資料庫
  const { folder, writeFormat } = settings.get().kb;
  if (folder) {
    const e = await api.kb.writeNodeFile(tabId, nodeId, label, folder, writeFormat);
    toast(t("kb.saved.file", { label, name: (e.source_uri ?? "").split(/[\\/]/).pop() ?? "" }));
  } else {
    await api.kb.addNode(tabId, nodeId, label);
    toast(t(kbReady() ? "kb.saved" : "kb.saved.noModel", { label }));
  }
  await refreshKb();
  if (kbReady()) void kbIndexAll(true);
}

/** 刪除條目 */
export async function kbRemove(ids: string[]): Promise<number> {
  const n = await api.kb.remove(ids);
  await refreshKb();
  return n;
}

/** 建立索引：把還沒有向量的段落送給嵌入模型（同時只跑一個）。rebuild：先清掉全部向量；quiet：成功時不提示 */
export async function kbIndexAll(quiet = false, rebuild = false): Promise<void> {
  if (indexing) return;
  const id = `kb-${Date.now()}`;
  indexing = { id, p: { done: 0, total: 0 } };
  emit();
  try {
    if (rebuild) await api.kb.clearVectors();
    const p = await kbIndex((p) => {
      if (indexing) indexing.p = p;
      emit();
    }, id);
    if (!quiet) toast(t("kb.indexed", { n: p.done }));
  } catch (e) {
    if (!isAborted(e)) toast(t("kb.e.index", { err: (e as Error).message }));
  } finally {
    indexing = null;
    await refreshKb().catch(() => emit());
  }
}

export function kbStopIndex(): void {
  if (indexing) void cancel(indexing.id);
}
