import { createStore } from "../core/store";

/** 畫面上的選取與編輯狀態（不儲存）。 */
export interface EditorState {
  /** 目前選取的節點 */
  selectedId: string | null;
  /** 選取的節點是否處於可編輯狀態 */
  editing: boolean;
  /** 連結模式中已經點了的第一個節點 */
  linkFirstId: string | null;
  /** 滑鼠停在上面的節點（畫布） */
  hoverId: string | null;
  /** 沒有選取節點時，索引中的鍵盤游標 */
  cursorId: string | null;
  /** 滑鼠停在索引的哪一列 */
  indexHoverId: string | null;
  /** 激活的節點（問答時聚焦的範圍），依激活的順序；切換分頁時清空 */
  active: string[];
  /** 多選的節點（右鍵拖曳框選，批量操作的對象；和激活分開），依加入的順序；切換分頁時清空 */
  picked: string[];
}

export const editorState = createStore<EditorState>({
  selectedId: null,
  editing: false,
  linkFirstId: null,
  hoverId: null,
  cursorId: null,
  indexHoverId: null,
  active: [],
  picked: [],
});
