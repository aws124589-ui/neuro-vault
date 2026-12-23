import { describe, expect, it } from "vitest";
import { exportSettings, importSettings } from "./settings-file";
import { settings } from "./settings";

describe("設定檔匯出匯入", () => {
  const cur = { ...settings.get(), autoLock: 15, aiAuthorized: ["tab-1"], kb: { ...settings.get().kb, folder: "D:\\我的資料" } };

  it("匯出不帶自動鎖定、AI 授權的分頁、同步資料夾", () => {
    const f = JSON.parse(exportSettings(cur, "0.5.0", new Date("2026-10-04T00:00:00Z")));
    expect(f).toMatchObject({ format: "neurovault-settings", version: 1, app: "0.5.0", exported_at: "2026-10-04T00:00:00.000Z" });
    expect("autoLock" in f.settings || "aiAuthorized" in f.settings).toBe(false);
    expect(f.settings.kb.folder).toBe("");
    expect(f.settings.tiers).toEqual([5, 15, 25]);
  });

  it("匯入逐欄驗證；排除的欄位就算檔案裡有也保留目前的值", () => {
    const text = JSON.stringify({
      format: "neurovault-settings",
      version: 1,
      settings: { fx: false, tiers: [3, 10], autoLock: 1, aiAuthorized: ["x"], kb: { folder: "C:\\別人的", model: "bge-m3" }, sortKey: "亂寫" },
    });
    const out = importSettings(text, cur)!;
    expect(out.fx).toBe(false);
    expect(out.tiers).toEqual([3, 10]);
    expect(out.kb!.model).toBe("bge-m3");
    expect(out.kb!.folder).toBe("D:\\我的資料");
    expect("autoLock" in out || "aiAuthorized" in out || "sortKey" in out).toBe(false);
  });

  it("不是設定檔時回傳 null", () => {
    expect(importSettings("not json", cur)).toBeNull();
    expect(importSettings(JSON.stringify({ format: "neurovault", version: 4 }), cur)).toBeNull();
  });
});
