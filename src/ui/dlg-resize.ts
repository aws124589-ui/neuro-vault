/**
 * 大視窗（對話、總覽、設定）拖曳左右邊緣調整寬度。
 * 最小寬度是各視窗原本的寬度（CSS 的 min(…px, 94vw)）；最大到視窗寬度的 98%，寬螢幕可以多利用空間。
 * 寬度記在設定（settings.dlgPx，0 = 預設），雙擊邊緣恢復預設。
 * CSS 用 max(預設寬度, min(var(--dlg-<id>), 98vw))，所以視窗縮小時不會比預設窄、也不會超出畫面。
 */
import { t } from "../i18n";
import { type BoxId, type DlgId, settings } from "../state/settings";

/** 沒拖過時的寬度（CSS 的寬度不是「最少等於預設」的視窗：筆記模式的左右面板可以拖得比預設窄） */
const DEFAULT_PX: Partial<Record<DlgId, number>> = { nmleft: 240, nmside: 340 };

function setVar(id: DlgId, px: number) {
  document.documentElement.style.setProperty(`--dlg-${id}`, `${px || DEFAULT_PX[id] || 0}px`);
}

/**
 * 讓 box 可以拖曳邊緣調整寬度。預設兩邊都有把手（視窗置中，所以兩邊一起變寬）；
 * sides 只給 ["l"] 時是貼在右邊的面板，只拖左邊緣、寬度照拖的距離變。
 */
export function makeResizable(box: HTMLElement, id: DlgId, sides: ("l" | "r")[] = ["l", "r"]): void {
  const centered = sides.length === 2;
  for (const side of sides) {
    const h = document.createElement("div");
    h.className = `dlg-grip ${side}`;
    h.title = t("dlg.resize");
    h.dataset.i18nTitle = "dlg.resize";
    box.appendChild(h);
    h.addEventListener("dblclick", () => {
      setVar(id, 0);
      settings.set({ dlgPx: { ...settings.get().dlgPx, [id]: 0 } });
    });
    h.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      h.setPointerCapture(e.pointerId);
      const x0 = e.clientX;
      const w0 = box.getBoundingClientRect().width;
      const dir = side === "r" ? 1 : -1;
      document.body.classList.add("dlg-resizing");
      let w = w0;
      const move = (ev: PointerEvent) => {
        w = Math.round(w0 + (ev.clientX - x0) * dir * (centered ? 2 : 1));
        setVar(id, w);
      };
      const up = () => {
        h.removeEventListener("pointermove", move);
        document.body.classList.remove("dlg-resizing");
        // 存下實際的寬度（被最小／最大值夾住後的）
        const real = Math.round(box.getBoundingClientRect().width);
        setVar(id, real);
        settings.set({ dlgPx: { ...settings.get().dlgPx, [id]: real } });
      };
      h.addEventListener("pointermove", move);
      h.addEventListener("pointerup", up, { once: true });
      h.addEventListener("pointercancel", up, { once: true });
    });
  }
  setVar(id, settings.get().dlgPx[id]);
}

/** 浮動面板的大小：0 表示用預設（寬度照 CSS 的預設值、高度跟著內容） */
function setBox(id: BoxId, w: number, h: number) {
  const s = document.documentElement.style;
  s.setProperty(`--box-${id}-w`, `${w}px`);
  s.setProperty(`--box-${id}-h`, h ? `${h}px` : "auto");
}

/**
 * 左下角的浮動面板（問答、AI 助手、對話的參考清單）：拖曳右上角同時調整寬度與高度（面板貼著左下角，所以往右上長大）。
 * edges：另外可以拖右邊緣（只調寬度）、上邊緣（只調高度）；左邊、下邊不給拖，面板才不會離開錨定的位置。
 * 大小記在設定（settings.boxPx），雙擊把手恢復預設。
 */
export function makeCornerResizable(box: HTMLElement, id: BoxId, edges = false): void {
  const h = document.createElement("div");
  h.className = "box-grip";
  h.title = t("dlg.resizeBox");
  h.dataset.i18nTitle = "dlg.resizeBox";
  box.prepend(h);
  dragSize(box, id, h, true, true);
  if (edges) {
    for (const side of ["r", "t"] as const) {
      const g = document.createElement("div");
      g.className = `box-edge ${side}`;
      g.title = t("dlg.resizeBox");
      g.dataset.i18nTitle = "dlg.resizeBox";
      box.appendChild(g);
      dragSize(box, id, g, side === "r", side === "t");
    }
  }
  const b = settings.get().boxPx[id];
  setBox(id, b.w, b.h);
}

/** 拖 h 調整 box 的大小：dx 調寬度（往右變寬）、dy 調高度（往上變高） */
function dragSize(box: HTMLElement, id: BoxId, h: HTMLElement, dx: boolean, dy: boolean): void {
  h.addEventListener("dblclick", () => {
    setBox(id, 0, 0);
    settings.set({ boxPx: { ...settings.get().boxPx, [id]: { w: 0, h: 0 } } });
  });
  h.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    h.setPointerCapture(e.pointerId);
    const r = box.getBoundingClientRect();
    const [x0, y0, w0, h0] = [e.clientX, e.clientY, r.width, r.height];
    document.body.classList.add("box-resizing");
    const move = (ev: PointerEvent) => setBox(id, Math.round(w0 + (dx ? ev.clientX - x0 : 0)), Math.round(h0 - (dy ? ev.clientY - y0 : 0)));
    const up = () => {
      h.removeEventListener("pointermove", move);
      document.body.classList.remove("box-resizing");
      // 存下實際的大小（被最小／最大值夾住後的）
      const real = box.getBoundingClientRect();
      setBox(id, Math.round(real.width), Math.round(real.height));
      settings.set({ boxPx: { ...settings.get().boxPx, [id]: { w: Math.round(real.width), h: Math.round(real.height) } } });
    };
    h.addEventListener("pointermove", move);
    h.addEventListener("pointerup", up, { once: true });
    h.addEventListener("pointercancel", up, { once: true });
  });
}
