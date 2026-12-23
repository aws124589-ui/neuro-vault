import { describe, expect, it } from "vitest";
import type { Tab } from "../data/types";
import { MAX_VISIBLE, visibleTabs } from "./tabs";

const tab = (id: string) => ({ id }) as Tab;
const ids = (ts: Tab[]) => ts.map((t) => t.id);

describe("visibleTabs", () => {
  const all = ["a", "b", "c", "d", "e", "f", "g"].map(tab);

  it("不超過上限時全部顯示", () => {
    expect(ids(visibleTabs(all.slice(0, 3), "a"))).toEqual(["a", "b", "c"]);
  });

  it("超過上限時只顯示前幾個", () => {
    expect(visibleTabs(all, "b")).toHaveLength(MAX_VISIBLE);
    expect(ids(visibleTabs(all, "b"))).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("目前分頁在後面時，換掉最後一個讓它顯示出來", () => {
    expect(ids(visibleTabs(all, "g"))).toEqual(["a", "b", "c", "d", "g"]);
  });
});
