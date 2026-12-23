/**
 * 復原／重做：每個分頁各自保存修改前的快照（只在記憶體中，關閉程式就清空）。
 */
import type { TabContent } from "../data/types";

export interface HistoryEntry {
  label: string;
  snap: TabContent;
}

export const HISTORY_LIMIT = 60;

export class History {
  private undos = new Map<string, HistoryEntry[]>();
  private redos = new Map<string, HistoryEntry[]>();

  private stacks(tabId: string) {
    if (!this.undos.has(tabId)) {
      this.undos.set(tabId, []);
      this.redos.set(tabId, []);
    }
    return { u: this.undos.get(tabId)!, r: this.redos.get(tabId)! };
  }

  /** 修改前呼叫：記下目前的內容。新的修改會清掉可以重做的紀錄。 */
  record(tabId: string, label: string, snap: TabContent): void {
    const { u, r } = this.stacks(tabId);
    u.push({ label, snap });
    if (u.length > HISTORY_LIMIT) u.shift();
    r.length = 0;
  }

  /** 最近一個復原點（不取出） */
  peek(tabId: string): HistoryEntry | undefined {
    const u = this.undos.get(tabId);
    return u?.[u.length - 1];
  }

  /** 取出上一步要還原的快照，並把目前內容放進重做紀錄。沒有可復原的時候回傳 undefined。 */
  undo(tabId: string, current: TabContent): HistoryEntry | undefined {
    const { u, r } = this.stacks(tabId);
    const e = u.pop();
    if (e) r.push({ label: e.label, snap: current });
    return e;
  }

  redo(tabId: string, current: TabContent): HistoryEntry | undefined {
    const { u, r } = this.stacks(tabId);
    const e = r.pop();
    if (e) u.push({ label: e.label, snap: current });
    return e;
  }

  /** 清掉所有分頁的紀錄（匯入取代整個知識庫之後）。 */
  clearAll(): void {
    this.undos.clear();
    this.redos.clear();
  }

  /** 分頁被刪除時清掉它的紀錄。 */
  clear(tabId: string): void {
    this.undos.delete(tabId);
    this.redos.delete(tabId);
  }
}
