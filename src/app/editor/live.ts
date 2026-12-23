/**
 * 對話的「直接寫入」：邊聊邊建圖不經草稿，串流解析出的節點、連結、內文補充與狀態，一出現就寫進知識庫。
 * 一輪回答一個復原點（第一個改動時才記，沒有改動就不記）；AI 只能新增與補充，不會刪除。
 * 問題解決：沒有上一層的問題釘在畫面中央附近當根，之後長出來的原因、解法、子問題放進它旁邊的空位並固定（版面即時更新、舊的不動）。
 */
import type { Ref, StreamEvent } from "../../ai/graph-stream";
import { activeConfig } from "../../ai/client";
import { GRID } from "../../core/constants";
import { QUESTION, STATUSES, statusOf } from "../../core/problem";
import * as api from "../../data/api";
import { isSealedNode } from "../../data/types";
import { CHILD_RELS, growSpot } from "../../graph/problem-layout";
import type { EditorCore } from "./core";

export interface LiveCount {
  nodes: number;
  links: number;
  bodies: number;
  status: number;
}

export interface LiveSession {
  /** 餵入一個串流事件（依序寫入；文字與路徑略過） */
  apply(ev: StreamEvent): void;
  /** 等全部寫完，回傳寫了多少 */
  finish(): Promise<LiveCount>;
}

const cell = (v: number) => Math.floor(v / GRID);
const center = (c: number) => c * GRID + GRID / 2;

/** created：每建立一個節點就通知（草稿清單的索引會列出這次對話寫入的節點） */
export function createLive(core: EditorCore, created: (id: string) => void = () => {}) {
  const { graph } = core;

  const onCreated = created;

  function start(what: string): LiveSession {
    const tabId = core.st.tab?.id ?? null;
    const model = activeConfig().model;
    const origin = (note = "") => ({ created_by: "ai" as const, ai_model: model, note });
    const count: LiveCount = { nodes: 0, links: 0, bodies: 0, status: 0 };
    /** 草稿 key → 這一輪建立的節點 id */
    const ids = new Map<string, string>();
    /** 這一輪建立、還沒放到上一層旁邊的節點 */
    const fresh = new Set<string>();
    let recorded = false;
    let chain = Promise.resolve();

    const touch = () => {
      if (recorded) return;
      core.record(what);
      recorded = true;
    };
    const idOf = (r: Ref) => (r.kind === "node" ? (graph.get(r.id) ? r.id : null) : (ids.get(r.key) ?? null));

    /** 新的根問題：釘在畫面中央附近的空位，視角移過去 */
    function placeRoot(id: string) {
      const c = core.view.viewCenter();
      const occupied = graph.nodes.filter((o) => o.data.id !== id && o.data.pinned).map((o): [number, number] => [cell(o.data.x), cell(o.data.y)]);
      const [x, y] = growSpot([cell(c.x), cell(c.y)], occupied, null);
      core.pinTo(id, center(x), center(y));
      core.view.flyTo(center(x), center(y));
    }

    async function run(ev: StreamEvent) {
      const tab = core.st.tab;
      // 換了分頁就停止寫入
      if (!tab || tab.id !== tabId) return;
      if (ev.type === "node") {
        const n = ev.node;
        const near = n.basis.map((id) => graph.get(id)).find((g) => g) ?? core.view.viewCenter();
        touch();
        const created = await api.nodes.create({
          tab_id: tab.id,
          type: n.type,
          x: near.x + Math.random() * 120 - 60,
          y: near.y + Math.random() * 120 - 60,
          title: n.title,
          body: n.body,
          ai_model: model,
        });
        graph.addNode(created);
        onCreated(created.id);
        ids.set(n.key, created.id);
        count.nodes++;
        if (n.type === QUESTION && !n.hasParent) placeRoot(created.id);
        else if (n.hasParent) fresh.add(created.id);
        else await core.settleNew(created.id);
      } else if (ev.type === "link") {
        const a = idOf(ev.link.a);
        const b = idOf(ev.link.b);
        if (!a || !b || a === b || graph.linkBetween(a, b)) return;
        touch();
        const rel = ev.link.rel ?? "related";
        if (fresh.has(a) && CHILD_RELS.has(rel)) {
          // 剛長出來的節點：先移到上一層旁邊，再連過去（上一層固定時會放進空位並固定）
          fresh.delete(a);
          const g = graph.get(a);
          const p = graph.get(b);
          if (g && p) {
            g.x = p.x + Math.random() * 80 - 40;
            g.y = p.y + Math.random() * 80 - 40;
          }
          await core.settleNew(a, b, rel, origin(ev.link.why));
        } else graph.addLink(await api.relations.create(a, b, rel, origin(ev.link.why)));
        count.links++;
      } else if (ev.type === "body") {
        const n = graph.get(ev.id);
        if (!n || isSealedNode(n.data)) return;
        touch();
        const cur = n.data.body.trimEnd();
        core.patchNode(ev.id, { body: cur ? `${cur}\n\n${ev.text}` : ev.text }, true);
        count.bodies++;
      } else if (ev.type === "status") {
        const id = idOf(ev.ref);
        const n = id ? graph.get(id) : undefined;
        if (!n || !STATUSES[n.data.type]?.includes(ev.status) || statusOf(n.data) === ev.status) return;
        touch();
        core.patchNode(n.data.id, { status: ev.status }, true);
        count.status++;
      } else return;
      core.graphChanged();
    }

    return {
      apply(ev) {
        if (ev.type === "text" || ev.type === "path") return;
        chain = chain.then(() => run(ev)).catch(core.fail);
      },
      async finish() {
        await chain;
        // 上一層一直沒對上的新節點：照一般的規則（全部固定時也固定）
        for (const id of fresh) await core.settleNew(id).catch(core.fail);
        fresh.clear();
        core.refreshPanel();
        return { ...count };
      },
    };
  }

  return { start };
}
