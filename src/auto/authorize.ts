/**
 * 「授權這個分頁給 AI 自動操作」：授權的分頁才能執行 AI 自動處理（flows.ts），執行時不再逐步確認。
 * 授權記在設定（settings.aiAuthorized），不屬於知識，不會跟著備份帶走；分頁刪掉時一起清掉。
 */
import { settings } from "../state/settings";

export const isAuthorized = (tabId: string | null | undefined) => !!tabId && settings.get().aiAuthorized.includes(tabId);

export function setAuthorized(tabId: string, on: boolean): void {
  const cur = settings.get().aiAuthorized.filter((id) => id !== tabId);
  settings.set({ aiAuthorized: on ? [...cur, tabId] : cur });
}

/** 分頁刪掉後清掉它的授權 */
export function forgetTab(tabId: string): void {
  if (isAuthorized(tabId)) setAuthorized(tabId, false);
}
