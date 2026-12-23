import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import { buildBodyPrompt } from "../body";
import { buildChatPrompt } from "../chat";
import { GraphStreamParser, withGraphRules } from "../graph-stream";
import { buildQaPrompt } from "../qa";
import { en } from "./en";
import { pt } from "./index";
import { zhTW } from "./zh-TW";

afterEach(() => setLang("zh-TW"));

describe("提示詞", () => {
  it("英文提示詞的 key 與參數和中文一致", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zhTW).sort());
    for (const k of Object.keys(zhTW) as (keyof typeof zhTW)[]) {
      expect(en[k].match(/\{\w+\}/g)?.sort() ?? [], k).toEqual(zhTW[k].match(/\{\w+\}/g)?.sort() ?? []);
    }
  });

  it("參數只代入一次：內容裡剛好有 {xxx} 不會被再取代", () => {
    expect(pt("doc.extract.content", { text: "看 {text} 與 {k}" })).toContain("看 {text} 與 {k}");
  });

  it("切成英文時，提示詞與回答語言都是英文", () => {
    setLang("en");
    const body = buildBodyPrompt("Margin", "", [], "none");
    expect(body[0].content).toContain("Write in English");
    expect(body[1].content).toContain("Note title: Margin");
    const qa = withGraphRules(buildQaPrompt("Why?", [], []));
    expect(qa[0].content).not.toContain("Output JSON only");
    expect(qa[1].content).toContain("@node");
    expect(qa[1].content).not.toContain("Output JSON:");
    const chat = buildChatPrompt({ history: [], message: "hi", notes: [], relations: [], build: true });
    expect(chat[0].content).toContain("@body");
    expect(chat[1].content).toContain("User: hi");
  });

  it("英文標記 @node／@link／@path／@body 也能解析", () => {
    const p = new GraphStreamParser({ nodes: [{ id: "a", type: "note", seq: 1, title: "Cost" }, { id: "b", type: "note", seq: 2, title: "Margin" }], linked: () => false });
    const ev = [...p.feed("Text\n@node Cost advantage｜cheaper chips｜N-01\n@link N-01｜N-02｜drives\n@body N-02｜rises 1.5 pts\n@path N-01→N-02\n"), ...p.end()];
    expect(ev.filter((e) => e.type === "node").map((e) => e.type === "node" && e.node.title)).toEqual(["Cost advantage"]);
    expect(ev.some((e) => e.type === "link" && e.link.why === "drives")).toBe(true);
    expect(ev.find((e) => e.type === "body")).toEqual({ type: "body", id: "b", text: "rises 1.5 pts" });
    expect(ev.find((e) => e.type === "path")).toEqual({ type: "path", ids: ["a", "b"] });
  });
});
