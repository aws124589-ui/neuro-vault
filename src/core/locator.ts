import { t as tr } from "../i18n";
/**
 * 解析使用者輸入（或舊版匯入）的文檔路徑，拆成「來源」與「位置」（docs/data-format.md §1.1、§5.3）。
 * 例：`報告|C:\資料\報告.pdf#page=3` → 來源 C:\資料\報告.pdf，位置第 3 頁，名稱「報告」。
 */

export type LocKind = "none" | "page" | "slide" | "sheet" | "time" | "anchor" | "message";

export interface Loc {
  loc_kind: LocKind;
  loc_start: number | null;
  loc_end: number | null;
  loc_anchor: string | null;
}

export interface ParsedDoc extends Loc {
  /** 使用者指定的顯示名稱（沒有時是空字串） */
  label: string;
  kind: "url" | "file";
  /** 已經移除位置片段的網址或路徑 */
  uri: string;
  /** 來源的預設名稱：網址取「網域 / 最後一段」，路徑取檔名 */
  title: string;
}

export const NO_LOC: Loc = { loc_kind: "none", loc_start: null, loc_end: null, loc_anchor: null };

/** `?t=` / `&t=` 只在這些影音網站上代表時間（其他網站的 t 參數可能是別的意思）。 */
const TIME_PARAM_HOSTS = ["youtube.com", "youtu.be", "bilibili.com"];

/** 時間寫法：90、90s、1m30s、1h2m3s、1:30、1:02:03。無法解析時回傳 null。 */
export function parseTime(s: string): number | null {
  const t = s.trim().toLowerCase();
  if (/^\d+(\.\d+)?s?$/.test(t)) return parseFloat(t);
  const hms = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/.exec(t);
  if (hms && (hms[1] || hms[2] || hms[3])) return (+(hms[1] ?? 0)) * 3600 + (+(hms[2] ?? 0)) * 60 + parseFloat(hms[3] ?? "0");
  if (/^\d+(:\d{1,2}){1,2}$/.test(t)) return t.split(":").reduce((acc, p) => acc * 60 + +p, 0);
  return null;
}

function hostMatches(uri: string): boolean {
  try {
    const h = new URL(uri).hostname.replace(/^www\.|^m\./, "");
    return TIME_PARAM_HOSTS.some((d) => h === d || h.endsWith("." + d));
  } catch {
    return false;
  }
}

/** 從網址或路徑中取出位置片段；取不出來時原樣回傳。 */
export function extractLoc(uri: string, kind: "url" | "file"): { uri: string; loc: Loc } {
  const page = /#page=(\d+)$/i.exec(uri);
  if (page) return { uri: uri.slice(0, page.index), loc: { ...NO_LOC, loc_kind: "page", loc_start: +page[1] } };

  const media = /#t=(?:npt:)?([^,#&]+)(?:,([^#&]+))?$/i.exec(uri);
  if (media) {
    const s = parseTime(media[1]);
    const e = media[2] ? parseTime(media[2]) : null;
    if (s !== null) return { uri: uri.slice(0, media.index), loc: { ...NO_LOC, loc_kind: "time", loc_start: s, loc_end: e } };
  }

  if (kind === "url" && hostMatches(uri)) {
    const m = /([?&])t=([^&#]+)/.exec(uri);
    const s = m ? parseTime(decodeURIComponent(m[2])) : null;
    if (m && s !== null) {
      let rest = uri.slice(0, m.index) + (m[1] === "?" ? "?" : "") + uri.slice(m.index + m[0].length).replace(/^&/, "");
      rest = rest.replace(/\?(#|$)/, "$1").replace(/\?&/, "?");
      return { uri: rest, loc: { ...NO_LOC, loc_kind: "time", loc_start: s } };
    }
  }
  return { uri, loc: { ...NO_LOC } };
}

/** 解析輸入：`名稱|路徑` 或單純路徑。空白輸入回傳 null。 */
export function parseDocInput(raw: string): ParsedDoc | null {
  let label = "";
  let path = raw.trim();
  const bar = path.indexOf("|");
  if (bar > 0) {
    label = path.slice(0, bar).trim();
    path = path.slice(bar + 1).trim();
  }
  path = path.replace(/^["'“”]+|["'“”]+$/g, "");
  if (!path) return null;

  let kind: "url" | "file";
  // 單一字母加冒號是磁碟代號（C:\… 或少見的 C:相對路徑），不是網址的 scheme
  if (/^[a-z]:/i.test(path) || /^\\\\/.test(path) || /^\/\//.test(path)) {
    kind = "file";
    path = path.replace(/\//g, "\\");
  } else if (path.startsWith("/")) kind = "file";
  else if (/^[a-z][a-z0-9+.-]*:/i.test(path)) kind = "url";
  else {
    kind = "url";
    path = "https://" + path;
  }

  const { uri, loc } = extractLoc(path, kind);
  return { label, kind, uri, title: defaultTitle(uri, kind), ...loc };
}

function defaultTitle(uri: string, kind: "url" | "file"): string {
  if (kind === "url" && /^https?:/i.test(uri)) {
    try {
      const u = new URL(uri);
      const tail = decodeURIComponent(u.pathname.replace(/\/$/, "").split("/").pop() ?? "");
      return u.hostname.replace(/^www\./, "") + (tail ? " / " + tail : "");
    } catch {
      return uri;
    }
  }
  return uri.split(/[\\/]/).filter(Boolean).pop() ?? uri;
}

function fmtTime(sec: number): string {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/** 位置的顯示文字：p.3、p.3–7、投影片 2、工作表 2、1:30、#install；沒有位置時是空字串。 */
export function locLabel(l: { loc_kind: string; loc_start: number | null; loc_end: number | null; loc_anchor: string | null }): string {
  const range = (a: number, b: number | null, f: (n: number) => string = String) => (b != null ? `${f(a)}–${f(b)}` : f(a));
  switch (l.loc_kind) {
    case "page":
      return l.loc_start != null ? "p." + range(l.loc_start, l.loc_end) : "";
    case "slide":
      return l.loc_start != null ? tr("loc.slide", { n: range(l.loc_start, l.loc_end) }) : "";
    case "sheet":
      return l.loc_start != null ? tr("loc.sheet", { n: range(l.loc_start, l.loc_end) }) : "";
    case "time":
      return l.loc_start != null ? range(l.loc_start, l.loc_end, fmtTime) : "";
    case "anchor":
      return l.loc_anchor ? "#" + l.loc_anchor : "";
    case "message":
      return l.loc_start != null ? tr("loc.message", { n: range(l.loc_start, l.loc_end) }) : "";
    default:
      return "";
  }
}
