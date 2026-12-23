/**
 * 右側面板上方的預覽框（沒選取節點時預覽索引游標所指的節點）可以上下拖曳調整高度。
 * 高度記在設定（settings.pvH，0 = 預設 172 px），雙擊把手恢復預設；CSS 會夾在 100 px 與「至少留給索引的空間」之間。
 */
import { settings } from "../state/settings";
import { $ } from "./dom";

function setVar(px: number) {
  if (px > 0) document.documentElement.style.setProperty("--pv-h", `${px}px`);
  else document.documentElement.style.removeProperty("--pv-h");
}

export function initPreviewResize(): void {
  const grip = $("pvGrip");
  const box = $("noSel");
  grip.addEventListener("dblclick", () => {
    setVar(0);
    settings.set({ pvH: 0 });
  });
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const y0 = e.clientY;
    const h0 = box.getBoundingClientRect().height;
    document.body.classList.add("pv-resizing");
    const move = (ev: PointerEvent) => setVar(Math.round(h0 + ev.clientY - y0));
    const up = () => {
      grip.removeEventListener("pointermove", move);
      document.body.classList.remove("pv-resizing");
      // 存下實際的高度（被最小／最大值夾住後的）
      const real = Math.round(box.getBoundingClientRect().height);
      setVar(real);
      settings.set({ pvH: real });
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up, { once: true });
    grip.addEventListener("pointercancel", up, { once: true });
  });
  setVar(settings.get().pvH);
}
