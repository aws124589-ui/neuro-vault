/**
 * 多選的批量工具列：右鍵拖曳框選（或在總覽勾選）出節點後出現在畫面上方，提供上色、固定、解除固定、激活、取消激活、移到指定位置、刪除。
 * 動作本身都在 graph-editor（各算一個復原點），這裡只負責畫按鈕。
 */
import { NODE_COLORS, col } from "../canvas/colors";
import { onLangChange, t } from "../i18n";
import { editorState } from "../state/editor";
import { settings } from "../state/settings";
import { isLight } from "../theme/apply";
import { $ } from "./dom";

export interface PickBarActions {
  picked(): string[];
  clearPicked(): void;
  pickColor(color: string): void;
  pickPin(on: boolean): void;
  pickDelete(): Promise<void>;
  pickActivate(): void;
  pickDeactivate(): void;
  pickMove(): void;
}

/** bag：放進背包（keep：複製；否則移動） */
export function initPickBar(a: PickBarActions, bag: (keep: boolean) => void): void {
  const bar = $("pickBar");
  let shown = -1;
  let shownLight: boolean | null = null;

  function render() {
    const n = a.picked().length;
    const light = isLight();
    bar.classList.toggle("show", n > 0);
    if (n === shown && light === shownLight) return;
    shown = n;
    shownLight = light;
    if (!n) return;
    bar.innerHTML =
      `<span class="pk-n">${t("pick.count", { n })}</span>` +
      `<span class="pk-sws">${NODE_COLORS.map((c) => `<button type="button" class="pk-sw" data-c="${c}" style="--c:${col(c, light)}" title="${t("pick.color")}"></button>`).join("")}</span>` +
      `<button type="button" data-pk="pin" title="${t("pick.pin.title")}">${t("pick.pin")}</button>` +
      `<button type="button" data-pk="unpin">${t("pick.unpin")}</button>` +
      `<button type="button" data-pk="activate" title="${t("pick.activate.title")}">${t("pick.activate")}</button>` +
      `<button type="button" data-pk="deactivate">${t("pick.deactivate")}</button>` +
      `<button type="button" data-pk="move" title="${t("pick.move.title")}">${t("pick.move")}</button>` +
      `<button type="button" data-pk="bagCopy" title="${t("pick.bagCopy.title")}">${t("pick.bagCopy")}</button>` +
      `<button type="button" data-pk="bagMove" title="${t("pick.bagMove.title")}">${t("pick.bagMove")}</button>` +
      `<button type="button" data-pk="delete" class="pk-del" title="${t("pick.delete.title")}">${t("pick.delete")}</button>` +
      `<button type="button" data-pk="clear" class="pk-x">${t("pick.clear")}</button>`;
  }

  bar.addEventListener("click", (e) => {
    const el = (e.target as Element).closest<HTMLElement>("[data-c],[data-pk]");
    if (!el) return;
    if (el.dataset.c) return a.pickColor(el.dataset.c);
    switch (el.dataset.pk) {
      case "pin":
        return a.pickPin(true);
      case "unpin":
        return a.pickPin(false);
      case "activate":
        return a.pickActivate();
      case "deactivate":
        return a.pickDeactivate();
      case "move":
        return a.pickMove();
      case "bagCopy":
        return bag(true);
      case "bagMove":
        return bag(false);
      case "delete":
        return void a.pickDelete();
      case "clear":
        return a.clearPicked();
    }
  });
  editorState.subscribe(render);
  // 換主題（淺色的色塊要壓暗）時 render 自己會比對；換語言時強制重畫
  settings.subscribe(render);
  onLangChange(() => {
    shown = -1;
    render();
  });
  render();
}
