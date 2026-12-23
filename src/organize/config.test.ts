import { describe, expect, it } from "vitest";
import { DONE_MAX, type OrgJob, isDue, markDone, nextRun, sanitizeOrganize, stampOf } from "./config";

const job = (when: OrgJob["when"], lastRun = 0): OrgJob => ({ id: "j", scope: { kind: "folder", folder: "C:/x", exclude: [] }, when, lastRun, mode: "concepts", strength: "normal", output: "one", onlyNew: true });
const at = (h: number, m = 0) => {
  const d = new Date(2026, 9, 6, h, m);
  return d;
};

describe("自動整理檔案的排程", () => {
  it("只跑一次：時間到了而且還沒跑過", () => {
    const j = job({ kind: "once", at: at(23).getTime() });
    expect(isDue(j, at(22))).toBe(false);
    expect(isDue(j, at(23, 1))).toBe(true);
    expect(isDue({ ...j, lastRun: 1 }, at(23, 1))).toBe(false);
    expect(nextRun({ ...j, lastRun: 1 }, at(1))).toBeNull();
  });
  it("每天：今天的時間到了、今天還沒跑過", () => {
    const j = job({ kind: "daily", time: "23:00" });
    expect(isDue(j, at(22))).toBe(false);
    expect(isDue(j, at(23, 5))).toBe(true);
    expect(isDue({ ...j, lastRun: at(23, 1).getTime() }, at(23, 30))).toBe(false);
    // 昨天跑過，今天時間到了照樣跑
    expect(isDue({ ...j, lastRun: at(23).getTime() - 86_400_000 }, at(23, 2))).toBe(true);
    expect(nextRun({ ...j, lastRun: at(23, 1).getTime() }, at(23, 30))).toBe(at(23).getTime() + 86_400_000);
  });
  it("整理過的紀錄：改過就不同、超過上限丟掉最早的", () => {
    expect(stampOf({ size: 1, modified: 2 })).not.toBe(stampOf({ size: 1, modified: 3 }));
    let d = markDone({}, [{ path: "a", size: 1, modified: 1 }]);
    d = markDone(d, [{ path: "b", size: 1, modified: 1 }, { path: "a", size: 2, modified: 1 }]);
    expect(Object.keys(d)).toEqual(["b", "a"]);
    const many = Array.from({ length: DONE_MAX + 3 }, (_, i) => ({ path: `p${i}`, size: 1, modified: 1 }));
    const m = markDone({}, many);
    expect(Object.keys(m).length).toBe(DONE_MAX);
    expect(m.p0).toBeUndefined();
  });
  it("設定檔讀進來時檢查格式", () => {
    const s = sanitizeOrganize({ prefs: { mode: "qa", strength: "x", output: "each" }, jobs: [job({ kind: "daily", time: "25:00" }), job({ kind: "daily", time: "07:30" }), { id: "k" }], done: { a: "1:2", b: 3 } });
    expect(s.prefs).toEqual({ mode: "qa", strength: "normal", output: "each", onlyNew: true });
    expect(s.jobs.map((j) => j.when)).toEqual([{ kind: "daily", time: "07:30" }]);
    expect(s.done).toEqual({ a: "1:2" });
  });
});
