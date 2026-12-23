/**
 * 設定了同步資料夾時，「寫入知識庫」把節點寫成檔案（md／txt／json）。
 * 這裡的寫法和 Rust 的 store/kb.rs note_file 一致：知識庫存的內文 = 之後同步重新匯入時抽出的文字，
 * 所以用它就能判斷節點寫出去之後有沒有改過。
 */

export const NOTE_FORMATS = ["md", "txt", "json"] as const;
export type NoteFormat = (typeof NOTE_FORMATS)[number];
/** JSON 筆記檔的格式名稱（data-format 原則 7） */
export const NOTE_FORMAT_NAME = "neurovault-note";

const extOf = (uri: string) => (/\.([a-z0-9]+)$/i.exec(uri)?.[1] ?? "").toLowerCase();

/** 寫成這個格式的檔案後，知識庫裡的內文 */
export function noteText(fmt: string, title: string, body: string): string {
  if (fmt === "md") return `# ${title}\n\n${body}`.trim();
  return `${title}\n\n${body}`.trim();
}

/** 依檔案路徑的副檔名算出預期的內文（判斷「內容已變更」用） */
export const noteTextFor = (uri: string, title: string, body: string) => noteText(extOf(uri), title, body);

/** 匯入時：本程式寫出去的 JSON 筆記檔只取標題與內文（其他 JSON 回傳 null，照原樣匯入） */
export function noteFromJson(text: string): string | null {
  try {
    const o = JSON.parse(text) as Record<string, unknown>;
    if (o?.format !== NOTE_FORMAT_NAME || typeof o.title !== "string" || typeof o.body !== "string") return null;
    return `${o.title}\n\n${o.body}`.trim();
  } catch {
    return null;
  }
}
