import { $ } from "./dom";

let timer: number | undefined;

/** 在畫面下方短暫顯示一行訊息。 */
export function toast(msg: string): void {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(timer);
  timer = window.setTimeout(() => el.classList.remove("show"), 2100);
}
