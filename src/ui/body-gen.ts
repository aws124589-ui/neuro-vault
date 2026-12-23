/**
 * 節點的 AI 串流（AI 內文、節點問答；節點面板與總覽共用）：串流產生、停止、捨棄，一次處理一個節點。
 * 只負責狀態；畫面由呼叫端在 onChange 時重畫。
 */
import { type BodyRef, type RefSource, cleanBody } from "../ai/body";
import { type ChatMessage, cancel, chatStream, isAborted } from "../ai/client";
import type { FeatureId } from "../ai/params";

export interface BodyContext {
  title: string;
  body: string;
  refs: BodyRef[];
  source: RefSource;
  /** 節點類型（程式碼節點不提供補齊內文） */
  type: string;
}

export interface BodyGenState {
  nodeId: string;
  text: string;
  busy: boolean;
  req: string | null;
  error?: string;
}

export class BodyGenerator {
  state: BodyGenState | null = null;

  constructor(private onChange: () => void) {}

  /** 這個節點的產生狀態（沒有時回傳 null） */
  of(nodeId: string): BodyGenState | null {
    return this.state?.nodeId === nodeId ? this.state : null;
  }

  /** feature：內文補齊（body）或內文問答（ask），決定套用哪一組 AI 參數 */
  async run(nodeId: string, messages: ChatMessage[], feature: FeatureId): Promise<void> {
    this.stop();
    const req = crypto.randomUUID();
    const st: BodyGenState = { nodeId, text: "", busy: true, req };
    this.state = st;
    this.onChange();
    let frame = 0;
    try {
      await chatStream(
        messages,
        (p) => {
          if (this.state !== st) return;
          st.text += p;
          if (!frame)
            frame = requestAnimationFrame(() => {
              frame = 0;
              this.onChange();
            });
        },
        { requestId: req, feature },
      );
    } catch (e) {
      if (this.state === st && !isAborted(e)) st.error = (e as Error).message;
    }
    if (this.state !== st) return;
    st.busy = false;
    st.req = null;
    this.onChange();
  }

  stop(): void {
    if (this.state?.busy && this.state.req) void cancel(this.state.req);
  }

  drop(): void {
    this.stop();
    this.state = null;
    this.onChange();
  }

  /** 整理好的結果；還在產生或沒有結果時回傳空字串 */
  result(nodeId: string): string {
    const s = this.of(nodeId);
    return s && !s.busy ? cleanBody(s.text) : "";
  }
}
