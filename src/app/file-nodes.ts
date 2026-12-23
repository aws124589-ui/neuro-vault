/**
 * 文件節點（type = file）與對話節點（type = chat，規格 §2.7）：內容不寫在內文裡，不能編輯。
 * 問答、對話用到它們時，讀第一個附件指向的來源，把文字當成內文給 AI 參考（不存檔）：
 * - 文件節點：讀檔案（抽出的文字有快取）
 * - 對話節點：讀那段對話紀錄的訊息（每次重讀，對話可能接著聊過）
 */
import * as api from "../data/api";
import { type Attachment, isChatNode, isFileNode, isSealedNode, type Node, type Source } from "../data/types";
import { loadFile, peekFile } from "../doc/file-text";
import { pt } from "../ai/prompts";

/** 文件／對話節點對應的來源：位置最前面的附件 */
export function fileSourceOf(nodeId: string, attachments: Attachment[], sources: Source[]): Source | undefined {
  let first: Attachment | undefined;
  for (const a of attachments) if (a.node_id === nodeId && (!first || a.position < first.position)) first = a;
  return first && sources.find((s) => s.id === first.source_id);
}

/** 一次查很多個節點時用：先建好「節點 → 第一個附件的來源」的對照表（逐一呼叫 fileSourceOf 是節點數平方） */
export function fileSourceIndex(attachments: Attachment[], sources: Source[]): (nodeId: string) => Source | undefined {
  const first = new Map<string, Attachment>();
  for (const a of attachments) {
    const f = first.get(a.node_id);
    if (!f || a.position < f.position) first.set(a.node_id, a);
  }
  const byId = new Map(sources.map((s) => [s.id, s]));
  return (id) => {
    const a = first.get(id);
    return a && byId.get(a.source_id);
  };
}

const keyOf = (s: Source) => `src:${s.id}:${s.uri ?? ""}`;
/** 抽文字時要用副檔名判斷格式，所以用路徑裡的檔名（標題可能被改過） */
const nameOf = (s: Source) => (s.uri ?? s.title).split(/[\\/]/).pop() || s.title;

/** 對話節點的文字：對話 id → 「使用者：…／AI：…」 */
const chatTexts = new Map<string, string>();
/** 讀那段對話時的「最後修改時間:訊息數」：沒變就不用重讀（上千段對話的分頁每次打開對話頁都全部重讀會很慢） */
const chatStamps = new Map<string, string>();

/** 這些分頁裡每段對話目前的「最後修改時間:訊息數」（一個分頁一次查詢） */
async function stampsOf(tabIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  await Promise.all(
    tabIds.map(async (tab) => {
      for (const c of await api.chats.list(tab).catch(() => [])) out.set(c.id, `${c.updated_at}:${c.count}`);
    }),
  );
  return out;
}

/** 一段對話 → 給 AI 看的文字，前面標出是誰說的 */
export async function chatText(chatId: string): Promise<string> {
  const msgs = await api.chats.messages(chatId);
  return msgs
    .filter((m) => m.content.trim())
    .map((m) => `${pt(m.role === "user" ? "doc.chat.user" : "doc.chat.ai")}：${m.content.trim()}`)
    .join("\n\n");
}

/** 讀取這些文件／對話節點的內容（文件已經讀過的用快取）。回傳讀不到的節點標題。 */
export async function loadFileNodes(nodes: Node[], sourceOf: (id: string) => Source | undefined): Promise<string[]> {
  const failed: string[] = [];
  const sealed = nodes.filter(isSealedNode);
  const chatNodes = sealed.filter(isChatNode);
  const stamps = chatNodes.length ? await stampsOf([...new Set(chatNodes.map((n) => n.tab_id))]) : new Map<string, string>();
  await Promise.all(
    sealed.map(async (n) => {
      const s = sourceOf(n.id);
      if (!s) return void failed.push(n.title);
      const chatId = isChatNode(n) ? s.uri : null;
      try {
        if (chatId) {
          const stamp = stamps.get(chatId);
          if (stamp && chatStamps.get(chatId) === stamp && chatTexts.has(chatId)) return;
          const text = await chatText(chatId);
          if (!text) throw new Error("empty");
          chatTexts.set(chatId, text);
          if (stamp) chatStamps.set(chatId, stamp);
        } else if (isChatNode(n)) throw new Error("no chat");
        else await loadFile(keyOf(s), nameOf(s), () => api.sources.read(s.id));
      } catch {
        if (chatId) {
          chatTexts.delete(chatId);
          chatStamps.delete(chatId);
        }
        failed.push(n.title);
      }
    }),
  );
  return failed;
}

/** 給 AI 看的節點：文件／對話節點的內文換成來源的文字（還沒讀過就是空的） */
export function withFileBody(n: Node, sourceOf: (id: string) => Source | undefined): Node {
  if (!isSealedNode(n)) return n;
  const s = sourceOf(n.id);
  if (isFileNode(n)) return { ...n, body: (s && peekFile(keyOf(s))?.text) || "" };
  return { ...n, body: (s?.uri && chatTexts.get(s.uri)) || "" };
}
