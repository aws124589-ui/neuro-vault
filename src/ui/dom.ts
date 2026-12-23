/** 依 id 取得元素，找不到時直接拋錯（外殼的結構是固定的，找不到代表程式寫錯）。 */
export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`找不到元素 #${id}`);
  return el as T;
}

/** 使用者是否正在輸入框裡打字（這時不處理快捷鍵）。 */
export function isTyping(): boolean {
  const el = document.activeElement;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly;
  if (el instanceof HTMLInputElement) return TEXT_INPUTS.has(el.type) && !el.readOnly;
  return false;
}

/** 會接收文字輸入的 input 類型；checkbox、color 等不算打字。 */
const TEXT_INPUTS = new Set(["text", "search", "url", "email", "password", "number", "tel"]);
