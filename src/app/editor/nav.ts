/**
 * 鍵盤導覽：方向鍵找最近的節點或移動索引游標、空白鍵隨機跳、Enter 編輯、Backspace 回到索引。
 */
import { type Direction, nearestTo, pickInDirection, pickRandom } from "../../graph/navigate";
import { t } from "../../i18n";
import { editorState } from "../../state/editor";
import { orderNodes, scrollCursorIntoView } from "../../ui/index-list";
import { openPanel, panelOpen } from "../../ui/panel";
import { sfx } from "../../ui/sound";
import { toast } from "../../ui/toast";
import { type EditorCore, FOCUS_ZOOM, indexMode } from "./core";

const DIRS: Record<string, Direction> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

/** 回傳 navKey：有處理這個按鍵時回傳 true */
export function createNav(core: EditorCore) {
  const { graph } = core;
  /** 最近去過的節點（空白鍵隨機跳時避開） */
  const recent: string[] = [];

  function navTo(id: string) {
    const n = graph.get(id);
    if (!n) return;
    core.selectQuiet(id);
    core.view.flyTo(n.x, n.y, 0, FOCUS_ZOOM);
    n.flash = performance.now();
    recent.push(id);
    if (recent.length > 8) recent.shift();
    sfx("nav");
  }

  return function navKey(key: string): boolean {
    const { selectedId, editing, cursorId } = editorState.get();
    // 側面板收著：先打開（有選取的節點就顯示它，沒有就顯示索引）
    if (key === "Backspace" && !panelOpen()) {
      openPanel();
      return true;
    }
    if (!graph.nodes.length) return false;
    if (key in DIRS) {
      if (indexMode()) {
        const order = orderNodes(graph.nodes);
        const i = order.findIndex((n) => n.data.id === cursorId);
        if (key === "ArrowUp" || key === "ArrowDown") {
          const j = i < 0 ? 0 : Math.max(0, Math.min(order.length - 1, i + (key === "ArrowDown" ? 1 : -1)));
          // 已經在清單的頭或尾：低音提示到底了
          if (j === i) {
            sfx("edge");
            return true;
          }
          editorState.set({ cursorId: order[j].data.id });
          scrollCursorIntoView();
          sfx("cursor");
        } else if (key === "ArrowLeft") navTo((order[i] ?? order[0]).data.id);
        return true;
      }
      const from = graph.get(selectedId);
      if (!from) {
        const c = nearestTo(graph.nodes, core.view.viewCenter());
        if (c) navTo(c.data.id);
        return true;
      }
      const pts = graph.nodes.map((n) => ({ id: n.data.id, x: n.x, y: n.y }));
      const next = pickInDirection(pts, { id: from.data.id, x: from.x, y: from.y }, DIRS[key]);
      if (next) navTo(next.id);
      else sfx("edge");
      return true;
    }
    if (key === " ") {
      const next = pickRandom(
        graph.nodes.map((n) => n.data),
        selectedId,
        recent,
      );
      if (next) navTo(next.id);
      else toast(t("msg.noOther"));
      return true;
    }
    if (key === "Enter") {
      if (indexMode() && cursorId && graph.get(cursorId)) navTo(cursorId);
      else if (selectedId && !editing) core.select(selectedId, true);
      else return false;
      return true;
    }
    if (key === "Backspace" && selectedId) {
      core.select(null);
      editorState.set({ cursorId: selectedId });
      scrollCursorIntoView();
      return true;
    }
    return false;
  };
}
