/**
 * 線上服務的服務商名稱（用量統計顯示用）：用 API 位址的主機判斷。清單驅動，新增一家只要加一筆；
 * 不在清單裡的用網域名稱（例如 api.example.com → example.com）。
 */

const VENDORS: { host: RegExp; name: string }[] = [
  { host: /(^|\.)openai\.com$/, name: "OpenAI" },
  { host: /(^|\.)deepseek\.com$/, name: "DeepSeek" },
  { host: /(^|\.)anthropic\.com$/, name: "Anthropic" },
  { host: /(^|\.)googleapis\.com$/, name: "Google Gemini" },
  { host: /(^|\.)x\.ai$/, name: "xAI" },
  { host: /(^|\.)mistral\.ai$/, name: "Mistral" },
  { host: /(^|\.)groq\.com$/, name: "Groq" },
  { host: /(^|\.)openrouter\.ai$/, name: "OpenRouter" },
  { host: /(^|\.)together\.(xyz|ai)$/, name: "Together AI" },
  { host: /(^|\.)fireworks\.ai$/, name: "Fireworks" },
  { host: /(^|\.)perplexity\.ai$/, name: "Perplexity" },
  { host: /(^|\.)cohere\.(com|ai)$/, name: "Cohere" },
  { host: /(^|\.)azure\.com$/, name: "Azure OpenAI" },
  { host: /(^|\.)(aliyuncs\.com|alibabacloud\.com)$/, name: "阿里雲百鍊（Qwen）" },
  { host: /(^|\.)moonshot\.(cn|ai)$/, name: "Moonshot（Kimi）" },
  { host: /(^|\.)bigmodel\.cn$/, name: "智譜（GLM）" },
  { host: /(^|\.)siliconflow\.(cn|com)$/, name: "SiliconFlow" },
  { host: /(^|\.)volces\.com$/, name: "火山方舟（豆包）" },
  { host: /(^|\.)minimax(i)?\.(chat|io)$/, name: "MiniMax" },
];

/** 主機 → 服務商名稱 */
export function vendorOf(host: string): string {
  const h = host.toLowerCase().replace(/:\d+$/, "");
  const v = VENDORS.find((x) => x.host.test(h));
  if (v) return v.name;
  const parts = h.split(".").filter(Boolean);
  return parts.length > 2 ? parts.slice(-2).join(".") : h || "?";
}
