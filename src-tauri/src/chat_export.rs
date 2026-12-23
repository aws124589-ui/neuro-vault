//! 對話搬家的大檔讀取（第 3 批）：匯出檔裡的對話清單是一個很大的 JSON 陣列，
//! 這裡邊讀邊找出每個元素（一段對話）在檔案裡的位置，前端再一次拿一小批去解析。
//! zip 先把清單檔解到暫存檔；整份檔案不會放進記憶體。

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;

use crate::store::{Error, Result};

/// 來源檔最大 4 GB
pub const MAX_SIZE: u64 = 4 * 1024 * 1024 * 1024;
/// 一次最多拿幾段
const MAX_BATCH: usize = 500;

/// 已經打開的匯出檔（一次通常只有一個）
#[derive(Default)]
pub struct Exports(Mutex<HashMap<String, Session>>);

struct Session {
    /// 清單檔（zip 裡可能分成好幾個，例如 ChatGPT 的 conversations-000.json、-001.json…）
    paths: Vec<PathBuf>,
    /// 解壓出來的暫存檔：關閉時刪掉
    temp: bool,
    /// 每段對話：在第幾個清單檔、[開始, 結束)
    items: Vec<(usize, u64, u64)>,
}

#[derive(Debug, Serialize)]
pub struct Opened {
    pub session: String,
    /// 陣列裡有幾個元素
    pub count: usize,
    /// zip 裡用的是哪個檔（不是 zip 時是空字串）
    pub entry: String,
}

fn io(e: std::io::Error) -> Error {
    Error::Invalid(trf!("讀取檔案失敗：{e}", "Couldn't read the file: {e}"))
}

fn base_name(n: &str) -> String {
    n.rsplit(['/', '\\']).next().unwrap_or(n).to_lowercase()
}

/// conversations.json，或分成好幾個的 conversations-000.json、conversations-001.json…（ChatGPT 2026 起的匯出）
fn is_list_name(n: &str) -> bool {
    let b = base_name(n);
    let Some(stem) = b.strip_suffix(".json") else { return false };
    stem == "conversations" || stem.strip_prefix("conversations-").is_some_and(|d| !d.is_empty() && d.bytes().all(|c| c.is_ascii_digit()))
}

/// zip 裡的對話清單：先找 conversations.json 或分段的 conversations-NNN.json（ChatGPT、Claude，依名稱排序），
/// 再找路徑有 gemini 的 JSON（Google Takeout），最後是 Grok 的 prod-grok-backend.json
pub fn pick_entries(names: &[String]) -> Vec<usize> {
    let mut v: Vec<usize> = (0..names.len()).filter(|&i| is_list_name(&names[i])).collect();
    v.sort_by_key(|&i| base_name(&names[i]));
    if v.is_empty() {
        v.extend(names.iter().position(|n| n.to_lowercase().contains("gemini") && n.to_lowercase().ends_with(".json")));
    }
    // Grok：export_data/<使用者 id>/prod-grok-backend.json
    if v.is_empty() {
        v.extend(names.iter().position(|n| base_name(n) == "prod-grok-backend.json"));
    }
    v
}

/// zip 裡找不到對話清單時的說明：Google Takeout 常見的兩種選錯
fn no_list_error(names: &[String]) -> Error {
    let lower: Vec<String> = names.iter().map(|n| n.to_lowercase()).collect();
    let activity_html = lower.iter().any(|n| n.ends_with(".html") && (n.contains("myactivity") || n.contains("我的活動") || n.contains("我的活动")));
    if activity_html {
        return Error::Invalid(tr!(
            "這個 Takeout 的「我的活動」是 HTML 格式。請重新匯出：在「多種格式」把「我的活動」改成 JSON",
            "This Takeout's \"My Activity\" is in HTML. Export again and set \"My Activity\" to JSON under \"Multiple formats\""
        )
        .into());
    }
    if lower.iter().any(|n| n.starts_with("takeout/")) {
        return Error::Invalid(tr!(
            "這個 Takeout 裡沒有 Gemini 的對話紀錄（Takeout 的「Gemini」項目只有 Gems 等設定）。對話紀錄在「我的活動」：重新匯出時只勾「我的活動」，「包含所有活動紀錄」只選 Gemini 應用程式，格式改成 JSON",
            "This Takeout has no Gemini chats (the \"Gemini\" item only has Gems and other settings). Chats are in \"My Activity\": export again with only \"My Activity\" checked, choose just Gemini Apps under \"All activity data included\", and set the format to JSON"
        )
        .into());
    }
    Error::Invalid(tr!("zip 裡找不到對話清單（conversations.json 或 Gemini 的 JSON）", "No chat list in the zip (conversations.json or a Gemini JSON)").into())
}

/// 最外層是物件時，對話清單放在這個欄位（Grok：{"conversations": [...]}）
const LIST_KEY: &[u8] = b"conversations";

/// 找出對話清單裡每個元素（物件或陣列）的位置 [開始, 結束)。
/// 清單是最外層的 JSON 陣列（ChatGPT、Claude、Gemini），或最外層物件裡的 conversations 陣列（Grok）；都不是時回傳錯誤。
pub fn scan(r: impl Read, total: u64, mut progress: impl FnMut(f64)) -> Result<Vec<(u64, u64)>> {
    let not_list = || Error::Invalid(tr!("這個檔案不是對話清單（JSON 陣列）", "This file isn't a chat list (a JSON array)").into());
    let mut r = BufReader::with_capacity(1 << 20, r);
    let mut buf = [0u8; 1 << 16];
    let (mut depth, mut in_str, mut esc, mut began) = (0usize, false, false, false);
    // 清單元素所在的深度（找到清單之前是 None）
    let mut list: Option<usize> = None;
    // 最外層物件的欄位名稱：正在讀的字串、上一個字串、冒號後面要接的欄位
    let (mut key, mut last, mut pending) = (Vec::new(), Vec::new(), false);
    let mut start = 0u64;
    let mut pos = 0u64;
    let mut items = Vec::new();
    let mut next_report = 0u64;
    'read: loop {
        let n = r.read(&mut buf).map_err(io)?;
        if n == 0 {
            break;
        }
        for &b in &buf[..n] {
            if in_str {
                if esc {
                    esc = false;
                } else if b == b'\\' {
                    esc = true;
                } else if b == b'"' {
                    in_str = false;
                    if depth == 1 && list.is_none() {
                        last = std::mem::take(&mut key);
                    }
                } else if depth == 1 && list.is_none() && key.len() <= LIST_KEY.len() {
                    key.push(b);
                }
            } else if !began {
                // 開頭可能有 BOM 與空白；第一個有意義的字元必須是 [ 或 {
                match b {
                    b'[' => {
                        began = true;
                        depth = 1;
                        list = Some(1);
                    }
                    b'{' => {
                        began = true;
                        depth = 1;
                    }
                    0xEF | 0xBB | 0xBF | b' ' | b'\t' | b'\r' | b'\n' => {}
                    _ => return Err(not_list()),
                }
            } else {
                match b {
                    b'"' => {
                        in_str = true;
                        key.clear();
                    }
                    b':' if depth == 1 => pending = last == LIST_KEY,
                    b',' if depth == 1 => pending = false,
                    b'{' | b'[' => {
                        if b == b'[' && depth == 1 && list.is_none() && pending {
                            list = Some(2);
                        } else if Some(depth) == list {
                            start = pos;
                        }
                        depth += 1;
                    }
                    b'}' | b']' => {
                        depth = depth.saturating_sub(1);
                        if Some(depth) == list {
                            items.push((start, pos + 1));
                        } else if list.is_some_and(|l| depth < l) {
                            // 清單結束
                            break 'read;
                        }
                    }
                    _ => {}
                }
            }
            pos += 1;
        }
        if pos >= next_report {
            next_report = pos + (8 << 20);
            if total > 0 {
                progress((pos as f64 / total as f64).min(1.0));
            }
        }
        if began && depth == 0 {
            break;
        }
    }
    if list.is_none() {
        return Err(not_list());
    }
    if total > 0 {
        progress(1.0);
    }
    Ok(items)
}

impl Exports {
    /// 打開匯出檔。progress 回報 0～1：zip 時前半是解壓，後半是切段。
    pub fn open(&self, src: &Path, tmp_dir: &Path, mut progress: impl FnMut(f64)) -> Result<Opened> {
        let size = std::fs::metadata(src).map_err(io)?.len();
        if size > MAX_SIZE {
            return Err(Error::Invalid(trf!("檔案超過 {} GB 上限", "The file exceeds the {} GB limit", MAX_SIZE >> 30)));
        }
        let mut head = [0u8; 4];
        let is_zip = File::open(src).and_then(|mut f| f.read_exact(&mut head)).is_ok() && head == *b"PK\x03\x04";
        let (paths, temp, entry) = if is_zip {
            let bad_zip = || Error::Invalid(tr!("無法解開這個 zip 檔", "Can't open this zip file").into());
            let mut zip = zip::ZipArchive::new(File::open(src).map_err(io)?).map_err(|_| bad_zip())?;
            // 讀不出來的檔名留空字串：位置要和 by_index 對得上，不能略過
            let names: Vec<String> = zip.file_names().map(|n| n.map(|n| n.into_owned()).unwrap_or_default()).collect();
            let picked = pick_entries(&names);
            if picked.is_empty() {
                return Err(no_list_error(&names));
            }
            let mut total = 0u64;
            for &i in &picked {
                total += zip.by_index(i).map_err(|_| bad_zip())?.size();
            }
            let total = total.max(1);
            // 每次打開新的匯出檔時，清掉上次留下的暫存檔
            let _ = std::fs::remove_dir_all(tmp_dir);
            std::fs::create_dir_all(tmp_dir).map_err(io)?;
            let mut paths = Vec::new();
            let mut buf = vec![0u8; 1 << 20];
            let mut done = 0u64;
            for &i in &picked {
                let mut f = zip.by_index(i).map_err(|_| bad_zip())?;
                let out = tmp_dir.join(format!("{}.json", uuid::Uuid::new_v4()));
                let mut w = std::io::BufWriter::new(File::create(&out).map_err(io)?);
                paths.push(out);
                loop {
                    let n = f.read(&mut buf).map_err(io)?;
                    if n == 0 {
                        break;
                    }
                    w.write_all(&buf[..n]).map_err(io)?;
                    done += n as u64;
                    progress(done as f64 / total as f64 * 0.5);
                }
                w.flush().map_err(io)?;
            }
            let entry = if picked.len() == 1 { names[picked[0]].clone() } else { format!("{} … ({})", names[picked[0]], picked.len()) };
            (paths, true, entry)
        } else {
            (vec![src.to_path_buf()], false, String::new())
        };
        let sizes: Vec<u64> = paths.iter().map(|p| std::fs::metadata(p).map(|m| m.len()).unwrap_or(0)).collect();
        let total = sizes.iter().sum::<u64>().max(1) as f64;
        let base = if temp { 0.5 } else { 0.0 };
        let mut items = Vec::new();
        let mut before = 0u64;
        for (k, p) in paths.iter().enumerate() {
            let size = sizes[k];
            let res = File::open(p).map_err(io).and_then(|f| scan(f, size, |x| progress(base + (before as f64 + x * size as f64) / total * (1.0 - base))));
            match res {
                Ok(v) => items.extend(v.into_iter().map(|(a, b)| (k, a, b))),
                Err(e) => {
                    if temp {
                        for p in &paths {
                            let _ = std::fs::remove_file(p);
                        }
                    }
                    return Err(e);
                }
            }
            before += size;
        }
        let session = uuid::Uuid::new_v4().to_string();
        let count = items.len();
        let mut m = self.0.lock().map_err(|_| Error::Invalid(tr!("讀取狀態異常", "Bad reader state").into()))?;
        m.insert(session.clone(), Session { paths, temp, items });
        Ok(Opened { session, count, entry })
    }

    /// 第 start 個起的 n 個元素，組成一個 JSON 陣列的文字
    pub fn items(&self, session: &str, start: usize, n: usize) -> Result<String> {
        let (paths, ranges) = {
            let m = self.0.lock().map_err(|_| Error::Invalid(tr!("讀取狀態異常", "Bad reader state").into()))?;
            let s = m.get(session).ok_or(Error::NotFound(tr!("匯出檔", "Export file")))?;
            let end = (start + n.min(MAX_BATCH)).min(s.items.len());
            (s.paths.clone(), s.items[start.min(end)..end].to_vec())
        };
        // 連續的對話通常在同一個清單檔，換檔時才重新打開
        let mut open: Option<(usize, File)> = None;
        let mut out = String::from("[");
        for (i, (k, a, b)) in ranges.iter().enumerate() {
            if open.as_ref().map(|o| o.0) != Some(*k) {
                open = Some((*k, File::open(&paths[*k]).map_err(io)?));
            }
            let f = &mut open.as_mut().expect("剛打開").1;
            f.seek(SeekFrom::Start(*a)).map_err(io)?;
            let mut v = vec![0u8; (b - a) as usize];
            f.read_exact(&mut v).map_err(io)?;
            if i > 0 {
                out.push(',');
            }
            out.push_str(&String::from_utf8_lossy(&v));
        }
        out.push(']');
        Ok(out)
    }

    pub fn close(&self, session: &str) {
        if let Ok(mut m) = self.0.lock() {
            if let Some(s) = m.remove(session) {
                if s.temp {
                    for p in &s.paths {
                        let _ = std::fs::remove_file(p);
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scans_top_level_items_with_tricky_strings() {
        let text = "\u{feff} [ {\"a\":\"x]}\\\"{\",\"b\":[1,{\"c\":2}]} , {\"t\":\"中文\"},[1,2] ]";
        let items = scan(text.as_bytes(), text.len() as u64, |_| {}).unwrap();
        let got: Vec<&str> = items.iter().map(|&(a, b)| &text[a as usize..b as usize]).collect();
        assert_eq!(got, vec!["{\"a\":\"x]}\\\"{\",\"b\":[1,{\"c\":2}]}", "{\"t\":\"中文\"}", "[1,2]"]);
        assert!(scan("{\"a\":1}".as_bytes(), 7, |_| {}).is_err());
        // Grok：最外層是物件，清單在 conversations；其他欄位裡的陣列、字串裡的 conversations 不算
        let g = "{\"x\":\"conversations\",\"projects\":[{\"p\":1}],\"conversations\" : [ {\"c\":[1]}, {\"d\":\"]\"} ],\"media_posts\":[{\"m\":2}]}";
        let items = scan(g.as_bytes(), g.len() as u64, |_| {}).unwrap();
        let got: Vec<&str> = items.iter().map(|&(a, b)| &g[a as usize..b as usize]).collect();
        assert_eq!(got, vec!["{\"c\":[1]}", "{\"d\":\"]\"}"]);
        assert!(scan("{\"projects\":[1]}".as_bytes(), 16, |_| {}).is_err());
        assert!(scan("".as_bytes(), 0, |_| {}).is_err());
    }

    #[test]
    fn picks_list_entry() {
        let n = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(pick_entries(&n(&["user.json", "chat.html", "conversations.json"])), vec![2]);
        // ChatGPT 2026 起分成好幾個檔，依名稱排序
        assert_eq!(pick_entries(&n(&["conversations-001.json", "chat.html", "conversations-000.json", "conversations-x.json", "conversation_asset_file_names.json"])), vec![2, 0]);
        assert_eq!(pick_entries(&n(&["Takeout/我的活動/Gemini Apps/MyActivity.json", "Takeout/a.json"])), vec![0]);
        assert!(pick_entries(&n(&["a.json"])).is_empty());
        assert_eq!(pick_entries(&n(&["ttl/30d/export_data/u/prod-mc-billing.json", "ttl/30d/export_data/u/prod-grok-backend.json"])), vec![1]);
        // Takeout 選錯：只有「Gemini」項目的設定、或「我的活動」是 HTML
        let msg = |v: &[&str]| no_list_error(&n(v)).to_string();
        assert!(msg(&["Takeout/Gemini/gemini_gems_data.html"]).contains("Gems"));
        assert!(msg(&["Takeout/我的活動/Gemini 應用程式/我的活動.html"]).contains("HTML"));
    }

    #[test]
    fn opens_zip_and_reads_batches() {
        let dir = std::env::temp_dir().join(format!("nv-exp-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("export.zip");
        {
            let mut z = zip::ZipWriter::new(File::create(&src).unwrap());
            z.start_file("user.json", zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(b"{}").unwrap();
            z.start_file("conversations.json", zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all("[{\"title\":\"一\"},{\"title\":\"二\"},{\"title\":\"三\"}]".as_bytes()).unwrap();
            z.finish().unwrap();
        }
        let ex = Exports::default();
        let mut last = 0.0;
        let o = ex.open(&src, &dir.join("tmp"), |p| last = p).unwrap();
        assert_eq!((o.count, o.entry.as_str()), (3, "conversations.json"));
        assert!(last > 0.9);
        assert_eq!(ex.items(&o.session, 1, 5).unwrap(), "[{\"title\":\"二\"},{\"title\":\"三\"}]");
        assert_eq!(ex.items(&o.session, 9, 5).unwrap(), "[]");
        ex.close(&o.session);
        assert!(ex.items(&o.session, 0, 1).is_err());
        assert_eq!(std::fs::read_dir(dir.join("tmp")).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn opens_zip_with_split_lists() {
        let dir = std::env::temp_dir().join(format!("nv-exp-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("export.zip");
        {
            let mut z = zip::ZipWriter::new(File::create(&src).unwrap());
            for (name, body) in [("conversations-001.json", "[{\"t\":3}]"), ("chat.html", "<p>"), ("conversations-000.json", "[{\"t\":1},{\"t\":2}]")] {
                z.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
                z.write_all(body.as_bytes()).unwrap();
            }
            z.finish().unwrap();
        }
        let ex = Exports::default();
        let o = ex.open(&src, &dir.join("tmp"), |_| {}).unwrap();
        assert_eq!(o.count, 3);
        assert_eq!(ex.items(&o.session, 0, 5).unwrap(), "[{\"t\":1},{\"t\":2},{\"t\":3}]");
        assert_eq!(ex.items(&o.session, 1, 2).unwrap(), "[{\"t\":2},{\"t\":3}]");
        ex.close(&o.session);
        assert_eq!(std::fs::read_dir(dir.join("tmp")).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(dir);
    }
}

