import { describe, expect, it } from "vitest";
import { fmtCount } from "./hud";

describe("HUD 的數量", () => {
  it("100 以下直接顯示，以上只留最高位加 +", () => {
    expect(fmtCount(0)).toBe("00");
    expect(fmtCount(8)).toBe("08");
    expect(fmtCount(99)).toBe("99");
    expect(fmtCount(100)).toBe("100+");
    expect(fmtCount(199)).toBe("100+");
    expect(fmtCount(863)).toBe("800+");
    expect(fmtCount(1563)).toBe("1000+");
    expect(fmtCount(2672)).toBe("2000+");
    expect(fmtCount(12345)).toBe("10000+");
  });
});
