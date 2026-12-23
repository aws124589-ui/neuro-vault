/**
 * 節點名稱的圖集（atlas）：縮放進行中，把名稱先畫成小圖放進一張共用的畫布，再依縮放比例貼上去。
 * 名稱直接用文字畫時，字每跳到新的像素大小，瀏覽器就要重新產生上千個中文字形（2,672 個節點時一格 100 ms 以上）；
 * 貼圖只需要 GPU 縮放，所以縮放時字的大小能連續跟上。停下來後改回直接畫文字（最清楚），見 draw-graph.ts。
 * 圖集裡的名稱用縮放前的字體大小畫，這些字形已經在快取裡，畫進圖集很快。
 */

/** 圖集的大小（裝置像素）；放滿時其餘名稱改回直接畫文字 */
const SIZE = 2048;
const GAP = 2;

export interface AtlasSlot {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 文字的錨點（水平置中、基線）在小圖裡的位置 */
  ax: number;
  ay: number;
}

let canvas: HTMLCanvasElement | null = null;
let c: CanvasRenderingContext2D | null = null;
const slots = new Map<string, AtlasSlot | null>();
let cx = 0;
let cy = 0;
let rowH = 0;
let full = false;

export function atlasCanvas(): HTMLCanvasElement | null {
  return canvas;
}

/** 已經在圖集裡的位置；undefined 表示還沒畫過，null 表示放不下 */
export function atlasPeek(key: string): AtlasSlot | null | undefined {
  return slots.get(key);
}

/** 清空（字體大小改變時；名稱的 key 已含字體，但舊的大小用不到了，留著只佔空間） */
export function atlasReset(): void {
  slots.clear();
  cx = cy = rowH = 0;
  full = false;
  c?.clearRect(0, 0, SIZE, SIZE);
}

/**
 * 取得名稱在圖集裡的位置，沒有就畫進去。w、h 是小圖大小，(ax, ay) 是錨點；render 在圖集的畫布上以錨點為原點畫出名稱。
 * 圖集放滿時回傳 null。
 */
export function atlasSlot(key: string, w: number, h: number, ax: number, ay: number, render: (c: CanvasRenderingContext2D, x: number, y: number) => void): AtlasSlot | null {
  const hit = slots.get(key);
  if (hit !== undefined) return hit;
  if (full) return null;
  if (!c) {
    canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    c = canvas.getContext("2d");
    if (!c) return null;
  }
  w = Math.ceil(w);
  h = Math.ceil(h);
  if (w > SIZE || h > SIZE) return null;
  if (cx + w > SIZE) {
    cx = 0;
    cy += rowH + GAP;
    rowH = 0;
  }
  if (cy + h > SIZE) {
    full = true;
    return null;
  }
  const slot = { x: cx, y: cy, w, h, ax, ay };
  render(c, cx + ax, cy + ay);
  cx += w + GAP;
  rowH = Math.max(rowH, h);
  slots.set(key, slot);
  return slot;
}
