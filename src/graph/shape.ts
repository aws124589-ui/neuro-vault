/**
 * 節點的外形：文件節點是一張 A4 紙，程式碼節點是終端機小視窗，對話節點是對話泡泡，其他都是圓形。
 * 畫圖、點選、碰撞都用這裡的大小，外形變大時不會點不到或疊在一起。
 * 清單驅動：新增一種外形只要在 SHAPES 加一筆，並在 canvas/draw-shapes.ts 畫出來。
 */
export type NodeShape = "circle" | "paper" | "terminal" | "bubble";

const SHAPES: Readonly<Record<string, NodeShape>> = { file: "paper", code: "terminal", chat: "bubble" };

export const shapeOf = (type: string): NodeShape => SHAPES[type] ?? "circle";

/** A4 紙的長寬比 */
const A4 = Math.SQRT2;

/** 外形的半寬、半高（r 是同等級圓形節點的半徑） */
export function shapeBox(shape: NodeShape, r: number): { hw: number; hh: number } {
  if (shape === "paper") return { hw: (r * 1.9) / A4, hh: r * 1.9 };
  if (shape === "terminal") return { hw: r * 2.1, hh: r * 1.5 };
  // 泡泡本體（不含下方的尾巴）
  if (shape === "bubble") return { hw: r * 1.9, hh: r * 1.3 };
  return { hw: r, hh: r };
}

/** 外接半徑（點選、碰撞用） */
export function shapeReach(type: string, r: number): number {
  const b = shapeBox(shapeOf(type), r);
  return Math.max(b.hw, b.hh);
}
