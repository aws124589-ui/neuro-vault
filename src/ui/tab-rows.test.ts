import { describe, expect, it } from "vitest";
import type { Tab, TabStats } from "../data/types";
import { buildRows, filterTabRows, formatBytes, sortTabRows, totals } from "./tab-rows";

const tab = (id: string, name: string, created: number, locked = false): Tab => ({
  id, name, position: 0, locked, file_storage: "link", anchor: { x: 0, y: 0 }, camera: null, zones: [], created_at: created, updated_at: created,
});
const st = (id: string, nodes: number, bytes: number, edited: number): TabStats => ({ id, nodes, links: nodes - 1, chars: bytes, bytes, chats: 0, edited_at: edited });

describe("分頁管理的清單", () => {
  const tabs = [tab("a", "甲", 100), tab("b", "Beta", 300), tab("c", "鎖", 200, true), tab("d", "空", 400)];
  const stats = [st("a", 10, 5000, 900), st("b", 3, 200, 950), st("c", 99, 99999, 999), st("d", 0, 0, 400)];
  const rows = buildRows(tabs, stats, new Set(["c"]));

  it("鎖定中的分頁沒有統計（即使後端給了也不用）", () => {
    expect(rows.find((r) => r.id === "c")!.stats).toBeNull();
    expect(totals(rows)).toEqual({ nodes: 13, links: 10, chars: 5200, bytes: 5200 });
  });

  it("數量類預設由多到少、鎖定的排最後；再點一次反過來；順序與名稱由小到大", () => {
    expect(sortTabRows(rows, "nodes", 1).map((r) => r.id)).toEqual(["a", "b", "d", "c"]);
    expect(sortTabRows(rows, "nodes", -1).map((r) => r.id)).toEqual(["d", "b", "a", "c"]);
    expect(sortTabRows(rows, "pos", 1).map((r) => r.id)).toEqual(["a", "b", "c", "d"]);
    expect(sortTabRows(rows, "created", 1).map((r) => r.id)).toEqual(["d", "b", "c", "a"]);
    expect(sortTabRows(rows, "edited", 1).map((r) => r.id)).toEqual(["b", "a", "d", "c"]);
    expect(sortTabRows(rows, "name", 1)[0].id).toBe("b");
  });

  it("篩選名稱、大小的寫法", () => {
    expect(filterTabRows(rows, "be").map((r) => r.id)).toEqual(["b"]);
    expect(filterTabRows(rows, "  ").length).toBe(4);
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(200 * 1024)).toBe("200 KB");
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.0 MB");
  });
});
