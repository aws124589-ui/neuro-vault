/**
 * 自動整理檔案的設定（存在 settings.json 的 organize，不進知識庫、不進備份）：
 * 上次選的拆解方式等偏好、排好的工作、整理過的檔案（路徑 → 修改時間:大小，下次只整理新增或改過的）。
 */
import { MODE_IDS, type ModeId, STRENGTHS, type Strength } from "../doc/modes";

export type OrgScope = { kind: "folder"; folder: string; exclude: string[] } | { kind: "files"; paths: string[] };
/** one＝全部進同一個新分頁；each＝每個檔案一個新分頁；current＝加到目前分頁（只有馬上開始能選） */
export type OrgOutput = "one" | "each" | "current";

export interface OrgPrefs {
  mode: ModeId;
  strength: Strength;
  output: OrgOutput;
  /** 只整理新增或改過的檔案（整理過、沒改的略過） */
  onlyNew: boolean;
}

export type OrgWhen = { kind: "once"; at: number } | { kind: "daily"; time: string };

/** 排好的工作：時間到了、程式開著就開始 */
export interface OrgJob extends OrgPrefs {
  id: string;
  scope: OrgScope;
  when: OrgWhen;
  /** 上次開始的時間（Unix 毫秒；0 表示還沒跑過） */
  lastRun: number;
}

export interface OrganizeSettings {
  prefs: OrgPrefs;
  jobs: OrgJob[];
  /** 整理過的檔案：路徑 → stampOf（修改時間:大小） */
  done: Record<string, string>;
}

export const DEFAULT_ORG_PREFS: OrgPrefs = { mode: "concepts", strength: "normal", output: "one", onlyNew: true };
export const DEFAULT_ORGANIZE: OrganizeSettings = { prefs: DEFAULT_ORG_PREFS, jobs: [], done: {} };
/** 記住幾個整理過的檔案（超過時丟掉最早的） */
export const DONE_MAX = 5000;

/** 檔案的狀態：修改時間或大小變了就算改過 */
export const stampOf = (f: { size: number; modified: number }) => `${f.modified}:${f.size}`;

/** 記下整理過的檔案（新的放最後；超過上限丟掉最早的） */
export function markDone(done: Record<string, string>, files: { path: string; size: number; modified: number }[]): Record<string, string> {
  const out = { ...done };
  for (const f of files) {
    delete out[f.path];
    out[f.path] = stampOf(f);
  }
  const keys = Object.keys(out);
  for (const k of keys.slice(0, Math.max(0, keys.length - DONE_MAX))) delete out[k];
  return out;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 每天的工作：今天的那個時間（Unix 毫秒） */
function todayAt(time: string, now: Date): number {
  const [h, m] = time.split(":").map(Number);
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  return d.getTime();
}

/** 時間到了、該開始的工作 */
export function isDue(job: OrgJob, now: Date): boolean {
  if (job.when.kind === "once") return !job.lastRun && job.when.at <= now.getTime();
  const at = todayAt(job.when.time, now);
  return at <= now.getTime() && job.lastRun < at;
}

/** 下次開始的時間（Unix 毫秒）；只跑一次、已經跑過的回傳 null */
export function nextRun(job: OrgJob, now: Date): number | null {
  if (job.when.kind === "once") return job.lastRun ? null : job.when.at;
  const at = todayAt(job.when.time, now);
  return job.lastRun < at && at > now.getTime() - 60_000 ? at : at + 86_400_000;
}

function sanitizePrefs(r: unknown): OrgPrefs {
  const o = r && typeof r === "object" ? (r as Record<string, unknown>) : {};
  return {
    mode: (MODE_IDS as readonly string[]).includes(String(o.mode)) ? (o.mode as ModeId) : DEFAULT_ORG_PREFS.mode,
    strength: String(o.strength) in STRENGTHS ? (o.strength as Strength) : DEFAULT_ORG_PREFS.strength,
    output: o.output === "each" || o.output === "current" ? o.output : "one",
    onlyNew: typeof o.onlyNew === "boolean" ? o.onlyNew : DEFAULT_ORG_PREFS.onlyNew,
  };
}

const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()) : []);

function sanitizeJob(r: unknown): OrgJob | null {
  if (!r || typeof r !== "object") return null;
  const o = r as Record<string, unknown>;
  const sc = (o.scope ?? {}) as Record<string, unknown>;
  const scope: OrgScope | null =
    sc.kind === "folder" && typeof sc.folder === "string" && sc.folder.trim()
      ? { kind: "folder", folder: sc.folder, exclude: strs(sc.exclude) }
      : sc.kind === "files" && strs(sc.paths).length
        ? { kind: "files", paths: strs(sc.paths) }
        : null;
  const w = (o.when ?? {}) as Record<string, unknown>;
  const when: OrgWhen | null =
    w.kind === "once" && Number.isFinite(Number(w.at)) && Number(w.at) > 0 ? { kind: "once", at: Number(w.at) } : w.kind === "daily" && HHMM.test(String(w.time)) ? { kind: "daily", time: String(w.time) } : null;
  if (!scope || !when || typeof o.id !== "string") return null;
  const p = sanitizePrefs(o);
  // 排程的工作不能加到「目前分頁」（時間到時顯示的不一定是哪個分頁）
  return { ...p, output: p.output === "current" ? "one" : p.output, id: o.id, scope, when, lastRun: Number.isFinite(Number(o.lastRun)) ? Number(o.lastRun) : 0 };
}

export function sanitizeOrganize(r: unknown): OrganizeSettings {
  const o = r && typeof r === "object" ? (r as Record<string, unknown>) : {};
  const done: Record<string, string> = {};
  if (o.done && typeof o.done === "object") for (const [k, v] of Object.entries(o.done as Record<string, unknown>)) if (typeof v === "string") done[k] = v;
  return {
    prefs: sanitizePrefs(o.prefs),
    jobs: (Array.isArray(o.jobs) ? o.jobs : []).map(sanitizeJob).filter((j): j is OrgJob => !!j),
    done,
  };
}
