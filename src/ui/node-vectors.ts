/**
 * 節點的嵌入向量（AI 排版的向量分群、向量連結共用）：用「個人知識庫」設定的嵌入模型，分批轉換，
 * 結果記在記憶體（同一個模型、同樣的文字不再送一次；關掉程式就清掉，不寫進資料庫）。
 */
import { embedTexts, isAborted } from "../ai/client";
import { parallelLimit } from "../ai/config";
import { pool } from "../core/pool";
import { type Vec, normalize } from "../graph/kmeans";
import { settings } from "../state/settings";

/** 每次送給嵌入模型幾個節點 */
const BATCH = 64;
/** 失敗時最多重試幾次（每次多等 1.5 秒） */
const RETRY = 2;
/** 記住的向量最多幾筆（超過就整個清掉，避免無限長大） */
const CACHE_MAX = 50000;

const cache = new Map<string, Vec>();

export interface VecNode {
  id: string;
  label: string;
  title: string;
  body: string;
}

/** 送給嵌入模型的文字：標題＋內文開頭 */
const textOf = (n: VecNode) => `${n.title.trim()}\n${n.body.replace(/\s+/g, " ").trim().slice(0, 300)}`.trim() || n.label;

export interface EmbedRun {
  /** 已完成幾個（含記住的） */
  onProgress(done: number, total: number): void;
  /** 為 true 時不再送新的批次 */
  stopped(): boolean;
  /** 進行中的請求 id（按停止時由呼叫的一方取消） */
  live: Set<string>;
}

/**
 * 把節點轉成正規化的向量（順序和 nodes 相同）。中途停止回傳 null；失敗（重試後仍失敗）丟出錯誤。
 * 第一批單獨送：LM Studio 等服務在嵌入模型還沒載入時，第一次請求才開始載入，載好之前同時進來的請求回 HTTP 500
 * （不等的話第一次按一定失敗、再按就好）。
 */
export async function embedNodes(nodes: VecNode[], run: EmbedRun): Promise<Vec[] | null> {
  const model = settings.get().kb.model;
  if (cache.size > CACHE_MAX) cache.clear();
  const texts = nodes.map(textOf);
  const out: Vec[] = new Array(nodes.length);
  const todo: number[] = [];
  texts.forEach((t, i) => {
    const hit = cache.get(`${model}|${t}`);
    if (hit) out[i] = hit;
    else todo.push(i);
  });
  let done = nodes.length - todo.length;
  run.onProgress(done, nodes.length);
  const batches: number[][] = [];
  for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
  const errs: Error[] = [];
  let quit = false;
  const stop = () => quit || run.stopped();
  const work = async (b: number[]) => {
    for (let attempt = 0; ; attempt++) {
      const rid = crypto.randomUUID();
      run.live.add(rid);
      try {
        const vecs = await embedTexts(b.map((i) => texts[i]), rid);
        b.forEach((i, j) => {
          out[i] = normalize(vecs[j] ?? []);
          cache.set(`${model}|${texts[i]}`, out[i]);
        });
        done += b.length;
        run.onProgress(done, nodes.length);
        return;
      } catch (e) {
        if (isAborted(e) || stop()) return;
        if (attempt >= RETRY) {
          errs.push(e as Error);
          quit = true;
          return;
        }
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      } finally {
        run.live.delete(rid);
      }
    }
  };
  if (batches.length) await work(batches[0]);
  await pool(batches.slice(1), parallelLimit(settings.get().ai), work, stop);
  if (errs.length) throw errs[0];
  return done < nodes.length ? null : out;
}
