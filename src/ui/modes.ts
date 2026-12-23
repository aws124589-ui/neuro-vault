import { type Mode, modeState } from "../state/mode";
import { $ } from "./dom";
import { onLangChange, t } from "../i18n";

const MODE_TEXT: Record<Mode, () => string> = {
  view: () => "",
  edit: () => t("modebar.edit"),
  link: () => t("modebar.link"),
  activate: () => t("modebar.activate"),
};

export function setMode(mode: Mode): void {
  modeState.set({ mode });
}

/** 模式切換按鈕與上方的模式提示列。 */
export function initModes(): void {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(".tbtn.mode"));
  const bar = $("modeBar");

  buttons.forEach((b) =>
    b.addEventListener("click", () => {
      const m = b.dataset.mode as Mode;
      // 再按一次目前的模式就回到瀏覽
      setMode(modeState.get().mode === m && m !== "view" ? "view" : m);
    }),
  );

  modeState.subscribe(({ mode }) => {
    buttons.forEach((b) => b.classList.toggle("on", b.dataset.mode === mode));
    document.body.classList.toggle("linking", mode === "link");
    document.body.classList.toggle("mode-edit", mode === "edit");
    document.body.classList.toggle("activating", mode === "activate");
    bar.textContent = MODE_TEXT[mode]();
    bar.className = mode === "view" ? "" : `show ${mode}`;
  });
  onLangChange(() => (bar.textContent = MODE_TEXT[modeState.get().mode]()));
}
