/**
 * AI 建議連結：編輯完節點後自動（或手動）請 AI 從還沒連結的節點中挑幾個，使用者再逐一加入。
 * 建議只在記憶體中，不儲存。
 */
import { activeConfig, aiReady, chatJson } from "../../ai/client";
import { type Suggestion, buildPrompt, candidatesFor, parseSuggestions } from "../../ai/suggest";
import { nodeColor } from "../../canvas/colors";
import * as api from "../../data/api";
import { isSealedNode } from "../../data/types";
import { t } from "../../i18n";
import { settings } from "../../state/settings";
import { toast } from "../../ui/toast";
import type { GraphEditor } from "../graph-editor";
import type { EditorCore } from "./core";

type SuggestApi = Pick<GraphEditor, "aiBox" | "aiSuggest" | "aiFileText" | "aiAccept" | "aiDismiss">;

export function createSuggest(core: EditorCore, fileTextOf: (id: string) => Promise<string | null>) {
  const { graph } = core;
  const suggestions = new Map<string, { busy: boolean; items: Suggestion[] | null }>();
  /** 內容改過、編輯結束時要自動請 AI 建議的節點 */
  let dirty: string | null = null;

  async function run(id: string, manual: boolean) {
    const n = graph.get(id);
    if (!n || suggestions.get(id)?.busy) return;
    if (!n.data.title.trim() && !n.data.body.trim()) return manual ? void toast(t("msg.suggest.empty")) : undefined;
    const cands = candidatesFor(
      n.data,
      graph.nodes.map((g) => g.data),
      core.linkedTo(id),
    );
    if (!cands.length) return manual ? void toast(t("msg.suggest.noCands")) : undefined;
    suggestions.set(id, { busy: true, items: suggestions.get(id)?.items ?? null });
    core.refreshPanel();
    try {
      // 文件／對話節點：用檔案或對話的文字代替內文（buildPrompt 只取開頭一段）
      const data = isSealedNode(n.data) ? { ...n.data, body: (await fileTextOf(id)) ?? "" } : n.data;
      const out = await chatJson(buildPrompt(data, cands), { feature: "suggest" });
      // 分析期間可能已經有人手動連了其中幾個
      const items = parseSuggestions(out, cands).filter((s) => !core.linkedTo(id).has(s.id) && graph.get(s.id));
      suggestions.set(id, { busy: false, items });
      if (items.length) toast(t("msg.suggest.found", { name: core.nameOf(id), n: items.length }));
      else if (manual) toast(t("msg.suggest.none"));
    } catch (e) {
      suggestions.set(id, { busy: false, items: suggestions.get(id)?.items ?? null });
      toast(t("msg.suggest.fail", { err: (e as Error).message }));
    }
    core.refreshPanel();
  }

  async function accept(id: string, targets: string[]) {
    const cur = suggestions.get(id);
    const picked = (cur?.items ?? []).filter((s) => targets.includes(s.id) && graph.get(s.id) && !core.linkedTo(id).has(s.id));
    if (!picked.length) return;
    core.record(t("hist.aiLink"));
    const model = activeConfig().model;
    for (const s of picked) {
      const r = await api.relations.create(id, s.id, "related", { created_by: "ai", ai_model: model, note: s.reason, confidence: s.confidence });
      graph.addLink(r);
    }
    suggestions.set(id, { busy: false, items: (cur?.items ?? []).filter((s) => !targets.includes(s.id)) });
    core.graphChanged();
    toast(t("msg.linksAdded", { n: picked.length }));
  }

  const out: SuggestApi = {
    aiBox(nodeId) {
      if (!aiReady()) return null;
      const s = suggestions.get(nodeId);
      return {
        busy: !!s?.busy,
        items:
          s?.items?.map((it) => {
            const n = graph.get(it.id);
            return { id: it.id, title: n?.data.title ?? "", color: n ? nodeColor(n.data) : "#888888", reason: it.reason, confidence: it.confidence };
          }) ?? null,
      };
    },
    aiSuggest: (id) => void run(id, true),
    aiFileText: fileTextOf,
    aiAccept: (id, targets) => void accept(id, targets).catch(core.fail),
    aiDismiss(id, target) {
      const s = suggestions.get(id);
      if (s?.items) s.items = s.items.filter((x) => x.id !== target);
      core.refreshPanel();
    },
  };

  return {
    api: out,
    /** 圖上的黃點：分析中或有建議 */
    mark(id: string): "busy" | "has" | null {
      const s = suggestions.get(id);
      return s?.busy ? "busy" : s?.items?.length ? "has" : null;
    },
    /** 使用者改了這個節點的標題或內文 */
    touched(id: string) {
      dirty = id;
    },
    /** 選取或編輯狀態改變：編輯結束（換選取或離開編輯）時，內容改過就自動請 AI 建議 */
    editChanged(selectedId: string | null, editing: boolean) {
      if (!dirty || (selectedId === dirty && editing)) return;
      const id = dirty;
      dirty = null;
      if (settings.get().ai.autoSuggest && aiReady()) void run(id, false);
    },
    clear() {
      suggestions.clear();
      dirty = null;
    },
  };
}
