import { $ } from "./dom";
import { t } from "../i18n";

export interface AskOptions {
  title?: string;
  msg: string;
  ok?: string;
  /** 確定按鈕用警示色（刪除之類無法復原的操作） */
  danger?: boolean;
  /** false 時不顯示取消按鈕（只是告知） */
  cancel?: boolean;
  /** 取消按鈕的文字（預設「取消」） */
  cancelText?: string;
  /** 第三個選擇（放在取消與確定之間）；只有 choose() 會用到 */
  alt?: string;
  /** 訊息底下多一個數字欄（例如增強補齊的強度）；用 chooseNum() 取得輸入的值 */
  num?: { label: string; value: number; min: number; max: number };
}

type Answer = "ok" | "alt" | null;
let resolver: ((a: Answer) => void) | null = null;

export function dialogOpen(): boolean {
  return $("dlg").classList.contains("show");
}

function close(a: Answer) {
  $("dlg").classList.remove("show");
  const r = resolver;
  resolver = null;
  r?.(a);
}

/** 確認視窗。Enter 確定、Esc 或點外面取消。 */
export async function ask(opt: AskOptions): Promise<boolean> {
  return (await choose({ ...opt, alt: undefined })) === "ok";
}

/** 有三個選擇的確認視窗：確定回傳 "ok"、第三個按鈕（opt.alt）回傳 "alt"、取消回傳 null。 */
export function choose(opt: AskOptions): Promise<Answer> {
  return new Promise((resolve) => {
    if (resolver) close(null);
    resolver = resolve;
    $("dlgAlt").style.display = opt.alt ? "" : "none";
    $("dlgAlt").textContent = opt.alt ?? "";
    $("dlgInput").style.display = "none";
    $("dlgNum").style.display = opt.num ? "" : "none";
    if (opt.num) {
      $("dlgNumLabel").textContent = opt.num.label;
      const inp = $<HTMLInputElement>("dlgNumInput");
      inp.min = String(opt.num.min);
      inp.max = String(opt.num.max);
      inp.value = String(opt.num.value);
    }
    $("dlgTitle").textContent = opt.title ?? t("common.confirm");
    $("dlgMsg").textContent = opt.msg;
    const ok = $("dlgOk");
    ok.textContent = opt.ok ?? t("common.ok");
    ok.classList.toggle("danger", !!opt.danger);
    $("dlgCancel").style.display = opt.cancel === false ? "none" : "";
    $("dlgCancel").textContent = opt.cancelText ?? t("common.cancel");
    $("dlg").classList.add("show");
    setTimeout(() => ok.focus(), 30);
  });
}

/** choose() 加上數字欄：回傳選擇與輸入的數字（限制在 min～max；看不懂時是原本的值） */
export async function chooseNum(opt: AskOptions & { num: NonNullable<AskOptions["num"]> }): Promise<{ a: Answer; n: number }> {
  const a = await choose(opt);
  const v = Math.round(Number($<HTMLInputElement>("dlgNumInput").value));
  return { a, n: Number.isFinite(v) ? Math.min(opt.num.max, Math.max(opt.num.min, v)) : opt.num.value };
}

/** 請使用者輸入一行文字（例如名稱）。按確定回傳輸入的文字（去掉前後空白），取消回傳 null。 */
export async function askText(opt: AskOptions & { value: string; max?: number }): Promise<string | null> {
  const inp = $<HTMLInputElement>("dlgInput");
  const answer = ask(opt);
  inp.value = opt.value;
  inp.maxLength = opt.max ?? 200;
  inp.style.display = "";
  setTimeout(() => {
    inp.focus();
    inp.select();
  }, 40);
  const ok = await answer;
  inp.style.display = "none";
  return ok ? inp.value.trim() : null;
}

export function initDialog(): void {
  $("dlgOk").addEventListener("click", () => close("ok"));
  $("dlgAlt").addEventListener("click", () => close("alt"));
  $("dlgCancel").addEventListener("click", () => close(null));
  $("dlg").addEventListener("pointerdown", (e) => {
    if (e.target === $("dlg")) close(null);
  });
  // 對話框開著時攔下所有按鍵，避免觸發畫布的快捷鍵
  window.addEventListener(
    "keydown",
    (e) => {
      if (!dialogOpen()) return;
      e.stopImmediatePropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        close(null);
      } else if (e.key === "Enter") {
        e.preventDefault();
        close("ok");
      }
    },
    true,
  );
}
