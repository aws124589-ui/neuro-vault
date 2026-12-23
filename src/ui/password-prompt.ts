/**
 * 輸入密碼的對話框。
 * 簡易加密（basic）：畫面上的數字鍵盤，4～8 位數字（沿用舊版）。
 * 真正加密（strong）：一般文字框，至少 8 個字元。
 */
import { $ } from "./dom";
import { sfx } from "./sound";
import { t } from "../i18n";

export type Level = "basic" | "strong";

export interface PromptOptions {
  title: string;
  sub?: string;
  level: Level;
  /** 送出前的檢查；回傳錯誤訊息時留在對話框並顯示，回傳 null 表示通過 */
  validate?: (password: string) => Promise<string | null> | string | null;
}

let state: { resolve: (v: string | null) => void; opt: PromptOptions; busy: boolean } | null = null;
let digits = "";

export function passwordPromptOpen(): boolean {
  return $("pwDlg").classList.contains("show");
}

export function levelRule(level: Level): string {
  return t(level === "basic" ? "pw.rule.basic" : "pw.rule.strong");
}

/** 格式是否符合等級規則（和 Rust 端 lock::validate 相同）。 */
export function formatOk(level: Level, pw: string): boolean {
  // 真正加密：8～128 個字元（後端 lock::validate 也檢查）
  return level === "basic" ? /^\d{4,8}$/.test(pw) : [...pw].length >= 8 && [...pw].length <= 128;
}

function render() {
  if (!state) return;
  const basic = state.opt.level === "basic";
  $("pwDlg").classList.toggle("basic", basic);
  if (basic) {
    let s = "";
    for (let i = 0; i < 8; i++) s += `<i class="${i < digits.length ? "on" : i < 4 ? "need" : ""}">${i < digits.length ? "*" : ""}</i>`;
    $("pwDisp").innerHTML = s;
  }
  $<HTMLButtonElement>("pwOk").disabled = !formatOk(state.opt.level, current());
}

function current(): string {
  return state?.opt.level === "basic" ? digits : $<HTMLInputElement>("pwText").value;
}

function close(v: string | null) {
  $("pwDlg").classList.remove("show");
  const s = state;
  state = null;
  digits = "";
  $<HTMLInputElement>("pwText").value = "";
  s?.resolve(v);
}

async function submit() {
  if (!state || state.busy) return;
  const pw = current();
  if (!formatOk(state.opt.level, pw)) return;
  if (!state.opt.validate) return close(pw);
  state.busy = true;
  $("pwErr").textContent = t("pw.checking");
  const err = await state.opt.validate(pw);
  if (!state) return;
  state.busy = false;
  if (!err) return close(pw);
  $("pwErr").textContent = err;
  digits = "";
  $<HTMLInputElement>("pwText").value = "";
  const box = $("pwDlg").querySelector(".pin-box")!;
  box.classList.remove("shake");
  void (box as HTMLElement).offsetWidth;
  box.classList.add("shake");
  sfx("wrong");
  render();
}

function key(k: string) {
  if (!state || state.busy) return;
  if (k === "back") digits = digits.slice(0, -1);
  else if (k === "clear") digits = "";
  else if (/^\d$/.test(k) && digits.length < 8) digits += k;
  $("pwErr").textContent = "";
  render();
}

/** 顯示對話框。回傳輸入的密碼；取消時回傳 null。 */
export function promptPassword(opt: PromptOptions): Promise<string | null> {
  if (state) close(null);
  return new Promise((resolve) => {
    state = { resolve, opt, busy: false };
    digits = "";
    $("pwTitle").textContent = opt.title;
    $("pwSub").textContent = opt.sub ?? levelRule(opt.level);
    $("pwErr").textContent = "";
    $<HTMLInputElement>("pwText").value = "";
    $("pwDlg").classList.add("show");
    render();
    if (opt.level === "strong") setTimeout(() => $("pwText").focus(), 30);
  });
}

export function initPasswordPrompt(): void {
  $("pwDlg").addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-k]");
    if (b) return key(b.dataset.k!);
    if ((e.target as Element).closest("#pwOk")) void submit();
    else if ((e.target as Element).closest("#pwCancel")) close(null);
  });
  $("pwText").addEventListener("input", () => {
    $("pwErr").textContent = "";
    render();
  });
  // 對話框開著時攔下按鍵：數字鍵、Backspace、Enter、Esc
  window.addEventListener(
    "keydown",
    (e) => {
      if (!passwordPromptOpen() || !state) return;
      e.stopImmediatePropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        return close(null);
      }
      if (e.key === "Enter") {
        e.preventDefault();
        return void submit();
      }
      if (state.opt.level !== "basic") return; // 文字框自己處理其他按鍵
      e.preventDefault();
      if (/^\d$/.test(e.key)) key(e.key);
      else if (e.key === "Backspace") key("back");
      else if (e.key === "Delete") key("clear");
    },
    true,
  );
}
