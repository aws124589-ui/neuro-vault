/**
 * 音效：操作時的提示音（沿用舊版的音色）。用 Web Audio 即時合成，不帶任何音訊檔。
 * 音色用清單登記（一種事件一筆）；設定「音效」關閉或音量 0 時完全不出聲。
 * 只在使用者自己的操作時呼叫，AI 代操作、批次流程不出聲（避免一長串嗶聲）。
 */
import { settings } from "../state/settings";

interface Tone {
  /** 頻率（Hz） */
  f: number;
  /** 長度（秒） */
  d: number;
  w: OscillatorType;
}

/** 事件 → 音色。高音、三角波是「完成、建立」；低音、鋸齒波是「刪除、錯誤」 */
export const SOUNDS = {
  select: { f: 660, d: 0.05, w: "sine" },
  focus: { f: 880, d: 0.08, w: "sine" },
  nav: { f: 760, d: 0.04, w: "sine" },
  cursor: { f: 640, d: 0.03, w: "sine" },
  edge: { f: 170, d: 0.05, w: "square" },
  add: { f: 880, d: 0.12, w: "sine" },
  remove: { f: 220, d: 0.2, w: "sawtooth" },
  clear: { f: 330, d: 0.25, w: "square" },
  linkFirst: { f: 740, d: 0.06, w: "sine" },
  link: { f: 1320, d: 0.18, w: "triangle" },
  unlink: { f: 300, d: 0.14, w: "sawtooth" },
  pin: { f: 1040, d: 0.08, w: "square" },
  unpin: { f: 420, d: 0.08, w: "sine" },
  color: { f: 820, d: 0.04, w: "sine" },
  zone: { f: 880, d: 0.07, w: "sine" },
  zoneClear: { f: 380, d: 0.07, w: "sine" },
  undo: { f: 500, d: 0.07, w: "sine" },
  redo: { f: 700, d: 0.07, w: "sine" },
  tab: { f: 560, d: 0.06, w: "sine" },
  copy: { f: 990, d: 0.06, w: "sine" },
  exported: { f: 990, d: 0.1, w: "sine" },
  imported: { f: 1180, d: 0.16, w: "triangle" },
  lock: { f: 520, d: 0.1, w: "square" },
  unlock: { f: 1180, d: 0.12, w: "triangle" },
  wrong: { f: 200, d: 0.15, w: "sawtooth" },
} satisfies Record<string, Tone>;
export type SoundId = keyof typeof SOUNDS;

/** 音量 0～100 → 最大增益（50 和舊版一樣是 0.1）；0 表示不出聲 */
export function peakGain(vol: number): number {
  const v = Math.max(0, Math.min(100, vol));
  return v * 0.002;
}

let ctx: AudioContext | null = null;

export function sfx(id: SoundId): void {
  const { sound, soundVol } = settings.get();
  const peak = peakGain(soundVol);
  if (!sound || peak <= 0) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    const { f, d, w } = SOUNDS[id];
    const now = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = w;
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(peak, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + d);
    o.connect(g);
    g.connect(ctx.destination);
    o.start(now);
    o.stop(now + d + 0.05);
  } catch {
    // 沒有音訊裝置時安靜略過
  }
}
