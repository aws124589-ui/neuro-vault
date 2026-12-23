/**
 * 圖編輯器各模組共用的核心：記憶體中的圖、目前分頁的資料、存檔與復原點。
 * graph-editor.ts 建立它，再交給 pick、layout、docs、chat、suggest、drafts、assist、nav 各模組使用；
 * 模組之間不直接碰彼此的狀態，只透過這裡與各自回傳的函式。
 */
import type { CanvasView } from "../../canvas/canvas-view";
import type { PathHighlight } from "../../canvas/draw-graph";
import { GRID } from "../../core/constants";
import type { Attachment, Citation, NodePatch, RelationOrigin, Source, Tab, Zone } from "../../data/types";
import type { Graph } from "../../graph/model";
import { editorState } from "../../state/editor";
import { panelOpen } from "../../ui/panel";
import type { History } from "../history";

/** 目前分頁的資料（切換分頁、復原時整批換掉，所以放在一個物件裡讓各模組讀到最新的） */
export interface EditorData {
  tab: Tab | null;
  zones: Zone[];
  sources: Source[];
  attachments: Attachment[];
  citations: Citation[];
  /** 問答結果或對話的路徑標示（不儲存） */
  highlight: PathHighlight | null;
  /** 使用者在圖上點了第 i 段路徑 */
  onStep: ((i: number) => void) | null;
  /** 正在亮出路徑的對話總覽節點 */
  chatPathOn: string | null;
  /** 點了對話來源（出處、附件、對話節點）：打開那段對話的原文 */
  openChat: ((chatId: string, seq: number | null) => void) | null;
}

export interface EditorCore {
  graph: Graph;
  canvas: HTMLCanvasElement;
  /** 畫布（核心建立完、各模組都建好之後才設定；模組只在函式裡使用） */
  view: CanvasView;
  st: EditorData;
  history: History;
  fail(e: unknown): void;
  /** 修改前呼叫，記下復原點（AI 自動處理的整批期間不另外記） */
  record(what: string): void;
  /** 先改記憶體中的節點，再延遲合併寫回。immediate：馬上存 */
  patchNode(id: string, patch: NodePatch, immediate?: boolean): void;
  flushEdits(): Promise<void>;
  savePositions(): Promise<void>;
  /** 一次改動很多節點時，直接把整個分頁內容寫回 */
  writeAll(): Promise<void>;
  /** 節點或連結的數量改變：重畫面板、更新計數 */
  graphChanged(): void;
  refreshPanel(): void;
  select(id: string | null, edit?: boolean): void;
  /** 選取但不把焦點搶到標題輸入框（鍵盤導覽） */
  selectQuiet(id: string): void;
  pinTo(id: string, wx: number, wy: number): void;
  /** 剛建立的節點：from 給了就連過去；分頁原本全部固定時也固定到附近的空格 */
  settleNew(id: string, from?: string | null, rel?: string, origin?: RelationOrigin): Promise<void>;
  togglePin(id: string): void;
  removeMany(ids: string[], asked?: boolean): Promise<void>;
  setZones(next: Zone[]): void;
  /** 「節點名稱」的引號版（復原紀錄用） */
  nameOf(id: string): string;
  linkedTo(id: string): Set<string>;
  /** 程式改了內文或標題：下一次使用者編輯要重新記復原點 */
  resetEditUndo(): void;
}

export const cellCenter = (v: number) => Math.floor(v / GRID) * GRID + GRID / 2;
/** 跳到某個節點時至少放大到這個比例（節點很多、縮得很小時，飛過去會看不出位置變了） */
export const FOCUS_ZOOM = 0.8;
/** 沒有選取節點、面板打開時，方向鍵操作索引游標 */
export const indexMode = () => !editorState.get().selectedId && panelOpen();
