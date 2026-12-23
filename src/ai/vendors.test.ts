import { describe, expect, it } from "vitest";
import { vendorOf } from "./vendors";

describe("服務商名稱", () => {
  it("認得的主機用服務商名稱，其他用網域", () => {
    expect(vendorOf("api.deepseek.com")).toBe("DeepSeek");
    expect(vendorOf("api.openai.com")).toBe("OpenAI");
    expect(vendorOf("generativelanguage.googleapis.com")).toBe("Google Gemini");
    expect(vendorOf("dashscope.aliyuncs.com")).toBe("阿里雲百鍊（Qwen）");
    expect(vendorOf("api.example.com:8443")).toBe("example.com");
    expect(vendorOf("myproxy")).toBe("myproxy");
  });
});
