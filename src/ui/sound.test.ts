import { describe, expect, it } from "vitest";
import { SOUNDS, peakGain } from "./sound";
import { sanitize } from "../state/persist-settings";

describe("音效", () => {
  it("音量 50 和舊版一樣是 0.1，0 不出聲，超出範圍夾住", () => {
    expect(peakGain(50)).toBeCloseTo(0.1);
    expect(peakGain(0)).toBe(0);
    expect(peakGain(100)).toBeCloseTo(0.2);
    expect(peakGain(500)).toBeCloseTo(0.2);
    expect(peakGain(-3)).toBe(0);
  });

  it("每個音色都是聽得到的頻率與短音", () => {
    for (const { f, d } of Object.values(SOUNDS)) {
      expect(f).toBeGreaterThanOrEqual(100);
      expect(f).toBeLessThanOrEqual(2000);
      expect(d).toBeGreaterThan(0.01);
      expect(d).toBeLessThanOrEqual(0.3);
    }
  });

  it("設定檔讀入時驗證開關與音量", () => {
    expect(sanitize({ sound: false, soundVol: 30 })).toEqual({ sound: false, soundVol: 30 });
    expect(sanitize({ sound: "no", soundVol: 101 })).toEqual({});
    expect(sanitize({ soundVol: 12.5 })).toEqual({});
  });
});
