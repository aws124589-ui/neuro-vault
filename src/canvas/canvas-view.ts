import type { Store } from "../core/store";
import type { Settings } from "../state/settings";
import { type Camera, type Point, centerOn, clampZoom, fitBox, toWorld, zoomAt } from "./camera";
import { drawGrid } from "./grid";
import { hexA } from "./colors";
import { palette } from "../theme/apply";

/**
 * 畫布只負責尺寸、視角、指標輸入與繪製流程；
 * 點到什麼、拖曳要做什麼、畫什麼，都由呼叫端透過這些函式決定。
 */
export interface CanvasViewDeps {
  settings: Store<Settings>;
  /** 可視區域的寬度（視窗寬度扣掉側面板） */
  viewWidth(): number;
  onZoomChange(z: number): void;
  /** 視角改變（平移、縮放、飛行結束）後呼叫，用來存檔 */
  onCameraChange(cam: Camera): void;
  /** 右鍵（按下後沒有拖動）：點到的節點（空白處為 null）與螢幕座標 */
  onContextMenu(id: string | null, x: number, y: number): void;
  /** 每一格先呼叫：推進物理 */
  tick(t: number): void;
  /** 在世界座標中畫出內容（格線之後） */
  drawWorld(ctx: CanvasRenderingContext2D, cam: Camera, t: number, pointer: Point, busy: boolean): void;
  /** 世界座標底下的節點 id */
  hitTest(w: Point): string | null;
  /** 按住節點時是否開始拖曳 */
  canDrag(id: string): boolean;
  onDrag(id: string, w: Point): void;
  onDragEnd(id: string, moved: boolean): void;
  /** 沒有移動的點擊。id 為 null 表示點在空白處；add：按著 Ctrl 或 Shift */
  onClick(id: string | null, w: Point, add: boolean): void;
  /** Shift+拖曳空白處框選（世界座標的兩個角） */
  onMarquee(a: Point, b: Point): void;
  /** 右鍵按住拖曳框選成多選（世界座標的兩個角）；add：按著 Ctrl 或 Shift，加進原本的多選 */
  onPickMarquee(a: Point, b: Point, add: boolean): void;
  onDoubleClick(id: string): void;
  onHover(id: string | null): void;
}

export interface CanvasView {
  camera(): Camera;
  /** 套用分頁存下的視角；沒有時縮放回 100% 並把 (0, 0) 放在中央 */
  setCamera(cam: Camera | null): void;
  /** 縮放回 100%，並把原點放回可視區域中央 */
  resetView(): void;
  /** 平滑移動視角，讓世界座標 (x, y) 落在可視區域中央；leftInset：左邊被面板擋住的寬度 */
  /** minZoom：目前縮得比它小時，順便放大到這個比例（跳到某個節點時用，縮太小會看不出飛到哪裡） */
  flyTo(x: number, y: number, leftInset?: number, minZoom?: number): void;
  /** 平滑移動並縮放，讓世界座標的範圍整個看得到（上方留給分頁列、下方留給工具列） */
  fitTo(box: { x0: number; y0: number; x1: number; y1: number }): void;
  /** 可視區域中央的世界座標 */
  viewCenter(): Point;
}

const CLICK_SLOP = 5;

export function createCanvasView(canvas: HTMLCanvasElement, deps: CanvasViewDeps): CanvasView {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("無法建立 2D 畫布");

  let w = 0;
  let h = 0;
  let dpr = 1;
  let cam: Camera = { x: 0, y: 0, z: 1 };
  let pointer: Point = { x: 0, y: 0 };
  /** 按下時的狀態。node：要拖曳的節點；clickOnly：點在不能拖曳的節點上（例如連結模式），不平移 */
  let down: { sx: number; sy: number; moved: boolean; node: string | null; clickOnly: boolean; cam: Camera } | null = null;
  let fly: { from: Camera; to: Camera; t0: number } | null = null;
  /** 滾輪縮放的目標：每轉一格只改目標，畫面在接下來幾格平滑靠過去（以滑鼠位置為中心） */
  let zoomTo: { z: number; sx: number; sy: number } | null = null;
  let lastT = 0;
  /** 框選中：起點與目前的螢幕座標。pick：右鍵拖曳的多選框（否則是 Shift＋拖曳的激活框） */
  let marquee: { sx: number; sy: number; x: number; y: number; pick: boolean; on: boolean } | null = null;
  let hover: string | null = null;

  function setCam(next: Camera, notify = true) {
    const zoomChanged = next.z !== cam.z;
    cam = next;
    if (zoomChanged) deps.onZoomChange(cam.z);
    if (notify) deps.onCameraChange(cam);
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
  }

  function resetView() {
    fly = null;
    zoomTo = null;
    setCam(centerOn({ ...cam, z: 1 }, 0, 0, deps.viewWidth(), h));
  }

  function stepFly(t: number) {
    if (!fly) return;
    const p = Math.min(1, (t - fly.t0) / 450);
    const e = 1 - Math.pow(1 - p, 3);
    const next = { x: fly.from.x + (fly.to.x - fly.from.x) * e, y: fly.from.y + (fly.to.y - fly.from.y) * e, z: fly.from.z + (fly.to.z - fly.from.z) * e };
    if (p >= 1) {
      fly = null;
      setCam(next);
    } else setCam(next, false);
  }

  /**
   * 背景（環境光與格線）只在視角、大小、主題、特效開關改變時重畫，平常每一格只把畫好的圖貼上去。
   * 每一格重畫格線時，WebView 的 GPU 程序光是格線就要用掉約半個 CPU 核心（每秒 60～120 格）。
   */
  const bg = document.createElement("canvas");
  const bgCtx = bg.getContext("2d");
  let bgKey = "";
  function drawBackground(c: CanvasRenderingContext2D, fx: boolean, th: ReturnType<typeof palette>) {
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    if (th.ambient && fx) {
      const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.6);
      g.addColorStop(0, th.ambient);
      g.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
    }
    c.setTransform(dpr * cam.z, 0, 0, dpr * cam.z, dpr * cam.x, dpr * cam.y);
    drawGrid(c, cam, w, h, { cell: th.gridCell, zone: th.gridZone });
  }

  function draw(t: number) {
    const { fx } = deps.settings.get();
    const th = palette();
    ctx!.setTransform(1, 0, 0, 1, 0, 0);
    ctx!.clearRect(0, 0, canvas.width, canvas.height);
    if (bgCtx) {
      const key = [canvas.width, canvas.height, dpr, cam.x, cam.y, cam.z, fx, th.ambient, th.gridCell, th.gridZone].join("|");
      if (key !== bgKey) {
        bgKey = key;
        if (bg.width !== canvas.width || bg.height !== canvas.height) {
          bg.width = canvas.width;
          bg.height = canvas.height;
        }
        drawBackground(bgCtx, fx, th);
      }
      ctx!.drawImage(bg, 0, 0);
    } else drawBackground(ctx!, fx, th);
    ctx!.setTransform(dpr * cam.z, 0, 0, dpr * cam.z, dpr * cam.x, dpr * cam.y);
    const wp = toWorld(cam, pointer.x, pointer.y);
    deps.drawWorld(ctx!, cam, t, wp, !!down);
    if (marquee?.on) {
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      const x = Math.min(marquee.sx, marquee.x);
      const y = Math.min(marquee.sy, marquee.y);
      const c = marquee.pick ? th.pick : th.ai;
      ctx!.fillStyle = hexA(c, 0.08);
      ctx!.strokeStyle = c;
      ctx!.lineWidth = 1;
      ctx!.setLineDash([6, 4]);
      ctx!.fillRect(x, y, Math.abs(marquee.x - marquee.sx), Math.abs(marquee.y - marquee.sy));
      ctx!.strokeRect(x + 0.5, y + 0.5, Math.abs(marquee.x - marquee.sx), Math.abs(marquee.y - marquee.sy));
      ctx!.setLineDash([]);
    }
  }

  /** 同樣的錯誤只記一次（每格畫面都會再發生） */
  /** 滾輪縮放的動畫：每格往目標靠一段（和畫面速率無關，約 0.1 秒到位） */
  function stepZoom(dt: number) {
    if (!zoomTo) return;
    const gap = Math.log(zoomTo.z / cam.z);
    if (Math.abs(gap) < 0.002) {
      setCam(zoomAt(cam, zoomTo.sx, zoomTo.sy, zoomTo.z));
      zoomTo = null;
      return;
    }
    const k = 1 - Math.exp(-Math.min(dt, 100) / 45);
    setCam(zoomAt(cam, zoomTo.sx, zoomTo.sy, cam.z * Math.exp(gap * k)));
  }

  let lastErr = "";
  function frame(t: number) {
    // 先排好下一格：這一格出錯時畫面才不會從此停住（介面還能點、畫布卻不動）
    requestAnimationFrame(frame);
    const dt = lastT ? t - lastT : 16;
    lastT = t;
    try {
      stepZoom(dt);
      stepFly(t);
      deps.tick(t);
      draw(t);
    } catch (e) {
      const msg = String((e as Error)?.stack ?? e);
      if (msg !== lastErr) console.error("[canvas]", e);
      lastErr = msg;
      // 畫到一半的狀態（陰影、虛線、透明度）不要帶到下一格
      ctx!.restore?.();
      ctx!.globalAlpha = 1;
      ctx!.shadowBlur = 0;
      ctx!.setLineDash([]);
    }
  }

  function updateHover() {
    const id = down?.moved ? hover : deps.hitTest(toWorld(cam, pointer.x, pointer.y));
    if (id !== hover) {
      hover = id;
      deps.onHover(id);
      canvas.classList.toggle("over-node", !!id);
    }
  }

  canvas.addEventListener("pointerdown", (e) => {
    // 右鍵：拖動超過一點距離就是多選框（點在節點上也可以開始），沒拖動在放開時當成右鍵選單
    if (e.button === 2 && !down && !marquee) {
      marquee = { sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, pick: true, on: false };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    fly = null;
    zoomTo = null;
    const hit = deps.hitTest(toWorld(cam, e.clientX, e.clientY));
    if (!hit && e.shiftKey) {
      marquee = { sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, pick: false, on: true };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    const node = hit && deps.canDrag(hit) ? hit : null;
    down = { sx: e.clientX, sy: e.clientY, moved: false, node, clickOnly: !!hit && !node, cam };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    pointer = { x: e.clientX, y: e.clientY };
    if (marquee) {
      marquee.x = e.clientX;
      marquee.y = e.clientY;
      if (Math.hypot(marquee.x - marquee.sx, marquee.y - marquee.sy) > CLICK_SLOP) marquee.on = true;
      return;
    }
    if (down) {
      if (Math.hypot(e.clientX - down.sx, e.clientY - down.sy) > CLICK_SLOP) down.moved = true;
      if (down.node) deps.onDrag(down.node, toWorld(cam, e.clientX, e.clientY));
      else if (!down.clickOnly) {
        canvas.classList.add("panning");
        setCam({ ...cam, x: down.cam.x + (e.clientX - down.sx), y: down.cam.y + (e.clientY - down.sy) }, false);
      }
    }
    updateHover();
  });
  const up = (e: PointerEvent, cancelled: boolean) => {
    if (marquee) {
      const m = marquee;
      // 右鍵框選只在右鍵放開時結束（拖動中按左鍵不算）
      if (m.pick && e.button !== 2 && !cancelled) return;
      marquee = null;
      if (cancelled) return;
      if (m.pick) {
        if (m.on) deps.onPickMarquee(toWorld(cam, m.sx, m.sy), toWorld(cam, m.x, m.y), e.shiftKey || e.ctrlKey || e.metaKey);
        else deps.onContextMenu(deps.hitTest(toWorld(cam, m.sx, m.sy)), m.sx, m.sy);
        return;
      }
      // 幾乎沒拖動時當成一般的 Shift+點擊
      if (Math.hypot(m.x - m.sx, m.y - m.sy) <= CLICK_SLOP) deps.onClick(null, toWorld(cam, m.x, m.y), true);
      else deps.onMarquee(toWorld(cam, m.sx, m.sy), toWorld(cam, m.x, m.y));
      return;
    }
    const d = down;
    down = null;
    canvas.classList.remove("panning");
    if (!d) return;
    if (d.node) deps.onDragEnd(d.node, d.moved);
    else if (d.moved) deps.onCameraChange(cam);
    if (!cancelled && !d.moved) deps.onClick(deps.hitTest(toWorld(cam, e.clientX, e.clientY)), toWorld(cam, e.clientX, e.clientY), e.shiftKey || e.ctrlKey || e.metaKey);
  };
  canvas.addEventListener("pointerup", (e) => up(e, false));
  canvas.addEventListener("pointercancel", (e) => up(e, true));
  canvas.addEventListener("dblclick", (e) => {
    const id = deps.hitTest(toWorld(cam, e.clientX, e.clientY));
    if (id) deps.onDoubleClick(id);
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      fly = null;
      // 連續轉滾輪時從上一個目標繼續累積；觸控板的小幅度捲動也一樣平滑
      const base = zoomTo?.z ?? cam.z;
      zoomTo = { z: clampZoom(base * Math.exp(-e.deltaY * 0.0015)), sx: e.clientX, sy: e.clientY };
    },
    { passive: false },
  );
  // 右鍵選單改在 pointerup 判斷（要先知道有沒有拖動），這裡只擋掉瀏覽器的選單
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  window.addEventListener("resize", resize);

  resize();
  deps.onZoomChange(cam.z);
  requestAnimationFrame(frame);

  return {
    camera: () => cam,
    setCamera(c) {
      fly = null;
      zoomTo = null;
      if (c) setCam(c, false);
      else setCam(centerOn({ ...cam, z: 1 }, 0, 0, deps.viewWidth(), h), false);
    },
    resetView,
    flyTo(x, y, leftInset = 0, minZoom = 0) {
      zoomTo = null;
      const to = centerOn({ ...cam, z: Math.max(cam.z, minZoom) }, x, y, deps.viewWidth(), h);
      // 左邊有面板時，改成對齊面板右側剩下空間的中央
      fly = { from: cam, to: { ...to, x: to.x + leftInset / 2 }, t0: performance.now() };
    },
    fitTo(box) {
      zoomTo = null;
      fly = { from: cam, to: fitBox(box, deps.viewWidth(), h, 50, 110, 60), t0: performance.now() };
    },
    viewCenter: () => toWorld(cam, deps.viewWidth() / 2, h / 2),
  };
}
