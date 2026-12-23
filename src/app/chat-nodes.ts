/**
 * 對話節點（type = chat，規格 §2.7）：每段對話一個節點，雙擊打開唯讀的原始對話。
 * 對話搬家完成時、或在「設定 → 對話紀錄」勾選後建立；已經有對話節點的對話略過（Rust chats::add_nodes）。
 */
import * as api from "../data/api";
import type { Point } from "../data/types";

/** 格子的間距（對話泡泡比圓形節點寬） */
const GAP_X = 170;
const GAP_Y = 150;
/** 一列最多幾個 */
const MAX_COLS = 8;

/** 新的對話節點放哪裡：分頁是空的時以重心為中心排成格子；否則排在現有節點的下方 */
export function chatNodeSpots(existing: Point[], n: number, anchor: Point): Point[] {
  const cols = Math.max(1, Math.min(MAX_COLS, Math.ceil(Math.sqrt(n * 1.6))));
  const rows = Math.ceil(n / cols);
  let x0: number;
  let y0: number;
  if (!existing.length) {
    x0 = anchor.x - ((cols - 1) * GAP_X) / 2;
    y0 = anchor.y - ((rows - 1) * GAP_Y) / 2;
  } else {
    x0 = Math.min(...existing.map((p) => p.x));
    y0 = Math.max(...existing.map((p) => p.y)) + GAP_Y * 1.6;
  }
  return Array.from({ length: n }, (_, i) => ({ x: Math.round(x0 + (i % cols) * GAP_X), y: Math.round(y0 + Math.floor(i / cols) * GAP_Y) }));
}

/** 替這些對話建立對話節點（都要在同一個分頁）；回傳建立了幾個 */
export async function addChatNodes(tabId: string, chatIds: string[], anchor: Point): Promise<number> {
  const have = new Set(await api.chats.withNodes(tabId));
  const ids = [...new Set(chatIds)].filter((id) => !have.has(id));
  if (!ids.length) return 0;
  const spots = chatNodeSpots(await api.nodes.list(tabId), ids.length, anchor);
  const made = await api.chats.addNodes(
    tabId,
    ids.map((id, i) => ({ chat_id: id, ...spots[i] })),
  );
  return made.length;
}
