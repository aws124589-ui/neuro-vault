//! 對話紀錄（docs/data-format.md §2.8）。對話屬於分頁；問答不保存，只有「對話」功能的紀錄存在這裡。
//! 筆記模式的「書僮」對話也存在這裡：`node_id` 記錄它屬於哪個節點（一般的對話是 None），一般的對話清單不列出它。

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::error::{invalid, Error, Result};
use super::{new_id, now_ms, tabs};

pub const TITLE_MAX: usize = 60;
pub const CONTENT_MAX: usize = 100_000;
/// 反白詢問時引用的文字最多幾個字
pub const QUOTE_MAX: usize = 2_000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Chat {
    pub id: String,
    pub tab_id: String,
    pub title: String,
    /// 從哪裡來：local（在本程式聊的）、chatgpt、claude、paste（對話搬家）
    #[serde(default = "local")]
    pub origin: String,
    /// 原本服務裡的對話 id（偵測重複搬入）
    #[serde(default)]
    pub origin_id: Option<String>,
    /// 原本的網址（例如分享連結）
    #[serde(default)]
    pub origin_url: Option<String>,
    /// 書僮的對話屬於哪個節點；一般的對話是 None
    #[serde(default)]
    pub node_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

fn local() -> String {
    "local".into()
}

/// 對話搬家可以用的來源
pub const IMPORT_ORIGINS: [&str; 5] = ["chatgpt", "claude", "gemini", "grok", "paste"];

/// 對話搬家：前端解析好的一段對話
#[derive(Debug, Clone, Deserialize)]
pub struct ImportedChat {
    pub title: String,
    pub origin: String,
    #[serde(default)]
    pub origin_id: Option<String>,
    #[serde(default)]
    pub origin_url: Option<String>,
    #[serde(default)]
    pub created_at: Option<i64>,
    #[serde(default)]
    pub updated_at: Option<i64>,
    pub messages: Vec<ImportedMessage>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ImportedMessage {
    pub role: String,
    pub content: String,
    #[serde(default)]
    pub ai_model: Option<String>,
    #[serde(default)]
    pub created_at: Option<i64>,
}

/// 訊息附上的檔案：只存連結（§2.8）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChatFile {
    pub name: String,
    pub path: String,
    #[serde(default)]
    pub size: Option<i64>,
}

/// 一則訊息最多附幾個檔案
pub const FILES_MAX: usize = 8;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChatMessage {
    pub id: String,
    pub chat_id: String,
    pub seq: i64,
    pub role: String,
    pub content: String,
    pub ai_model: Option<String>,
    #[serde(default)]
    pub files: Vec<ChatFile>,
    /// 在書頁上反白後詢問書僮時引用的文字（只有使用者的訊息才有）
    #[serde(default)]
    pub quote: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// 對話清單上的一列（含訊息數）
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ChatSummary {
    pub id: String,
    pub tab_id: String,
    pub title: String,
    pub count: i64,
    pub origin: String,
    pub created_at: i64,
    pub updated_at: i64,
}

fn clean_title(title: &str) -> String {
    let t: String = title.split_whitespace().collect::<Vec<_>>().join(" ");
    t.chars().take(TITLE_MAX).collect()
}

const CHAT_COLUMNS: &str = "id, tab_id, title, origin, origin_id, origin_url, created_at, updated_at, node_id";

fn chat_row(r: &rusqlite::Row) -> rusqlite::Result<Chat> {
    Ok(Chat {
        id: r.get(0)?,
        tab_id: r.get(1)?,
        title: r.get(2)?,
        origin: r.get(3)?,
        origin_id: r.get(4)?,
        origin_url: r.get(5)?,
        created_at: r.get(6)?,
        updated_at: r.get(7)?,
        node_id: r.get(8)?,
    })
}

fn files_from(s: &str) -> Vec<ChatFile> {
    // 讀不懂的內容當成沒有附檔，不讓整段對話打不開
    serde_json::from_str(s).unwrap_or_default()
}

fn files_json(files: &[ChatFile]) -> String {
    let list: Vec<&ChatFile> = files.iter().filter(|f| !f.path.trim().is_empty()).take(FILES_MAX).collect();
    serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
}

fn msg_row(r: &rusqlite::Row) -> rusqlite::Result<ChatMessage> {
    Ok(ChatMessage {
        id: r.get(0)?,
        chat_id: r.get(1)?,
        seq: r.get(2)?,
        role: r.get(3)?,
        content: r.get(4)?,
        ai_model: r.get(5)?,
        files: files_from(&r.get::<_, String>(8)?),
        quote: r.get(9)?,
        created_at: r.get(6)?,
        updated_at: r.get(7)?,
    })
}

const MSG_COLUMNS: &str = "id, chat_id, seq, role, content, ai_model, created_at, updated_at, files, quote";

pub fn get(c: &Connection, id: &str) -> Result<Chat> {
    c.query_row(&format!("SELECT {CHAT_COLUMNS} FROM chats WHERE id = ?1"), [id], chat_row)
        .optional()?
        .ok_or(Error::NotFound(tr!("對話", "Chat")))
}

/// 分頁的對話清單，最近的在前。
pub fn list(c: &Connection, tab_id: &str) -> Result<Vec<ChatSummary>> {
    let mut st = c.prepare(
        "SELECT c.id, c.tab_id, c.title, (SELECT COUNT(*) FROM chat_messages m WHERE m.chat_id = c.id), c.origin, c.created_at, c.updated_at
         FROM chats c WHERE c.tab_id = ?1 AND c.node_id IS NULL ORDER BY c.updated_at DESC, c.id",
    )?;
    let rows = st.query_map([tab_id], |r| {
        Ok(ChatSummary {
            id: r.get(0)?,
            tab_id: r.get(1)?,
            title: r.get(2)?,
            count: r.get(3)?,
            origin: r.get(4)?,
            created_at: r.get(5)?,
            updated_at: r.get(6)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// 每個分頁有幾段對話（書僮的對話不算）。
pub fn counts(c: &Connection) -> Result<Vec<(String, i64)>> {
    let mut st = c.prepare("SELECT tab_id, COUNT(*) FROM chats WHERE node_id IS NULL GROUP BY tab_id")?;
    let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn messages(c: &Connection, chat_id: &str) -> Result<Vec<ChatMessage>> {
    let mut st = c.prepare(&format!("SELECT {MSG_COLUMNS} FROM chat_messages WHERE chat_id = ?1 ORDER BY seq"))?;
    let rows = st.query_map([chat_id], msg_row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn create(c: &Connection, tab_id: &str, title: &str) -> Result<Chat> {
    tabs::get(c, tab_id)?;
    let now = now_ms();
    let chat = Chat {
        id: new_id(),
        tab_id: tab_id.into(),
        title: clean_title(title),
        origin: local(),
        origin_id: None,
        origin_url: None,
        node_id: None,
        created_at: now,
        updated_at: now,
    };
    insert_chat(c, &chat)?;
    Ok(chat)
}

/// 節點的書僮對話（沒有時是 None）。
pub fn of_node(c: &Connection, node_id: &str) -> Result<Option<Chat>> {
    Ok(c.query_row(&format!("SELECT {CHAT_COLUMNS} FROM chats WHERE node_id = ?1 ORDER BY created_at LIMIT 1"), [node_id], chat_row).optional()?)
}

/// 節點的書僮對話：已經有就用原本的，沒有時建立。節點必須在這個分頁。
pub fn for_node(c: &Connection, tab_id: &str, node_id: &str, title: &str) -> Result<Chat> {
    let n = super::nodes::get(c, node_id)?;
    if n.tab_id != tab_id {
        return invalid(tr!("節點不在這個分頁", "The node isn't in this tab"));
    }
    if let Some(ch) = of_node(c, node_id)? {
        return Ok(ch);
    }
    let mut ch = create(c, tab_id, title)?;
    c.execute("UPDATE chats SET node_id = ?2 WHERE id = ?1", params![ch.id, node_id])?;
    ch.node_id = Some(node_id.into());
    Ok(ch)
}

/// 清掉節點已經不在的書僮對話（程式啟動時；節點刪除後先留著，讓復原接得回來）。回傳清掉幾段。
pub fn delete_orphans(c: &Connection) -> Result<usize> {
    let ids: Vec<String> = {
        let mut st = c.prepare("SELECT id FROM chats WHERE node_id IS NOT NULL AND node_id NOT IN (SELECT id FROM nodes)")?;
        let rows = st.query_map([], |r| r.get(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    for id in &ids {
        delete(c, id)?;
    }
    Ok(ids.len())
}

/// 節點用背包移到其他分頁（換了新的 id）：書僮對話跟著過去。
pub fn move_node_chats(c: &Connection, old_node: &str, new_node: &str, tab_id: &str) -> Result<()> {
    c.execute("UPDATE chats SET node_id = ?2, tab_id = ?3 WHERE node_id = ?1", params![old_node, new_node, tab_id])?;
    Ok(())
}

fn insert_chat(c: &Connection, ch: &Chat) -> Result<()> {
    c.execute(
        &format!("INSERT OR REPLACE INTO chats ({CHAT_COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)"),
        params![ch.id, ch.tab_id, clean_title(&ch.title), ch.origin, ch.origin_id, ch.origin_url, ch.created_at, ch.updated_at, ch.node_id],
    )?;
    Ok(())
}

/// 對話搬家的重複偵測：這些 origin_id 裡，哪些已經搬進來過（回傳 origin_id 與所在分頁）
pub fn find_imported(c: &Connection, origin: &str, ids: &[String]) -> Result<Vec<(String, String)>> {
    let mut st = c.prepare("SELECT origin_id, tab_id FROM chats WHERE origin = ?1 AND origin_id = ?2 LIMIT 1")?;
    let mut out = Vec::new();
    for id in ids {
        if let Some(row) = st.query_map(params![origin, id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?.next() {
            out.push(row?);
        }
    }
    Ok(out)
}

/// 對話搬家：把其他 AI 的對話存進分頁的對話紀錄。只收使用者與 AI 的非空白訊息；沒有訊息的對話略過。
/// 回傳搬進來的對話（依傳入的順序）。
pub fn import(c: &Connection, tab_id: &str, items: &[ImportedChat]) -> Result<Vec<Chat>> {
    tabs::get(c, tab_id)?;
    let tx = c.unchecked_transaction()?;
    let now = now_ms();
    let mut out = Vec::new();
    for it in items {
        if !IMPORT_ORIGINS.contains(&it.origin.as_str()) {
            return invalid(trf!("不認得的對話來源：{}", "Unknown chat source: {}", it.origin));
        }
        let msgs: Vec<&ImportedMessage> =
            it.messages.iter().filter(|m| (m.role == "user" || m.role == "assistant") && !m.content.trim().is_empty()).collect();
        if msgs.is_empty() {
            continue;
        }
        let created = it.created_at.unwrap_or(now);
        let chat = Chat {
            id: new_id(),
            tab_id: tab_id.into(),
            title: clean_title(&it.title),
            origin: it.origin.clone(),
            origin_id: it.origin_id.clone().filter(|s| !s.is_empty()),
            origin_url: it.origin_url.clone().filter(|s| !s.is_empty()),
            node_id: None,
            created_at: created,
            updated_at: it.updated_at.unwrap_or(created).max(created),
        };
        insert_chat(&tx, &chat)?;
        for (i, m) in msgs.iter().enumerate() {
            let at = m.created_at.unwrap_or(created);
            let content: String = m.content.chars().take(CONTENT_MAX).collect();
            let model = if m.role == "assistant" { m.ai_model.clone().filter(|s| !s.is_empty()) } else { None };
            tx.execute(
                &format!("INSERT INTO chat_messages ({MSG_COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, '[]', NULL)"),
                params![new_id(), chat.id, i as i64 + 1, m.role, content, model, at],
            )?;
        }
        out.push(chat);
    }
    tx.commit()?;
    Ok(out)
}

pub fn rename(c: &Connection, id: &str, title: &str) -> Result<Chat> {
    get(c, id)?;
    c.execute("UPDATE chats SET title = ?2 WHERE id = ?1", params![id, clean_title(title)])?;
    get(c, id)
}

/// 在對話最後加一則訊息。附檔只有使用者的訊息才有。（程式裡用 append_quoted；這個留給測試寫樣本）
#[cfg(test)]
pub fn append(c: &Connection, chat_id: &str, role: &str, content: &str, ai_model: Option<&str>, files: &[ChatFile]) -> Result<ChatMessage> {
    append_quoted(c, chat_id, role, content, ai_model, files, None)
}

fn clean_quote(q: Option<&str>) -> Option<String> {
    q.map(|q| q.trim().chars().take(QUOTE_MAX).collect::<String>()).filter(|q| !q.is_empty())
}

/// 同 append，另外記下反白詢問時引用的文字（只有使用者的訊息才有）。
pub fn append_quoted(c: &Connection, chat_id: &str, role: &str, content: &str, ai_model: Option<&str>, files: &[ChatFile], quote: Option<&str>) -> Result<ChatMessage> {
    if role != "user" && role != "assistant" {
        return invalid(trf!("不認得的訊息角色：{role}", "Unknown message role: {role}"));
    }
    get(c, chat_id)?;
    let content: String = content.chars().take(CONTENT_MAX).collect();
    let now = now_ms();
    let tx = c.unchecked_transaction()?;
    let seq: i64 = tx.query_row("SELECT COALESCE(MAX(seq), 0) + 1 FROM chat_messages WHERE chat_id = ?1", [chat_id], |r| r.get(0))?;
    let m = ChatMessage {
        id: new_id(),
        chat_id: chat_id.into(),
        seq,
        role: role.into(),
        content,
        ai_model: if role == "assistant" { ai_model.map(String::from) } else { None },
        files: if role == "user" { files_from(&files_json(files)) } else { Vec::new() },
        quote: if role == "user" { clean_quote(quote) } else { None },
        created_at: now,
        updated_at: now,
    };
    tx.execute(
        &format!("INSERT INTO chat_messages ({MSG_COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)"),
        params![m.id, m.chat_id, m.seq, m.role, m.content, m.ai_model, m.created_at, m.updated_at, files_json(&m.files), m.quote],
    )?;
    tx.execute("UPDATE chats SET updated_at = ?2 WHERE id = ?1", params![chat_id, now])?;
    tx.commit()?;
    Ok(m)
}

pub fn delete(c: &Connection, id: &str) -> Result<()> {
    get(c, id)?;
    c.execute("DELETE FROM chat_messages WHERE chat_id = ?1", [id])?;
    c.execute("DELETE FROM chats WHERE id = ?1", [id])?;
    Ok(())
}

/// 訊息第 index 個附檔的路徑（重新打開對話時讀檔用）。
pub fn file_path(c: &Connection, message_id: &str, index: usize) -> Result<String> {
    let files: Option<String> = c.query_row("SELECT files FROM chat_messages WHERE id = ?1", [message_id], |r| r.get(0)).optional()?;
    let files = files_from(&files.ok_or(Error::NotFound(tr!("訊息", "Message")))?);
    files.get(index).map(|f| f.path.clone()).ok_or(Error::NotFound(tr!("附檔", "Attached file")))
}

/// 刪掉一則訊息（重新回答時，換掉原本的回答）。
pub fn delete_message(c: &Connection, id: &str) -> Result<()> {
    let n = c.execute("DELETE FROM chat_messages WHERE id = ?1", [id])?;
    if n == 0 {
        return Err(Error::NotFound(tr!("訊息", "Message")));
    }
    Ok(())
}

/// 刪掉分頁的全部對話（刪除分頁、上鎖清空明文、刪除全部對話時用）。
pub fn delete_of_tab(c: &Connection, tab_id: &str) -> Result<()> {
    c.execute("DELETE FROM chat_messages WHERE chat_id IN (SELECT id FROM chats WHERE tab_id = ?1)", [tab_id])?;
    c.execute("DELETE FROM chats WHERE tab_id = ?1", [tab_id])?;
    Ok(())
}

/// 分頁的全部對話與訊息（匯出、上鎖時用）。
pub fn of_tab(c: &Connection, tab_id: &str) -> Result<(Vec<Chat>, Vec<ChatMessage>)> {
    let chats: Vec<Chat> = {
        let mut st = c.prepare(&format!("SELECT {CHAT_COLUMNS} FROM chats WHERE tab_id = ?1 ORDER BY created_at, id"))?;
        let rows = st.query_map([tab_id], chat_row)?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut msgs = Vec::new();
    for ch in &chats {
        msgs.extend(messages(c, &ch.id)?);
    }
    Ok((chats, msgs))
}

/// 寫入對話與訊息（匯入、解鎖時用）。訊息只寫屬於這批對話的。
pub fn insert_all(c: &Connection, chats: &[Chat], msgs: &[ChatMessage]) -> Result<()> {
    for ch in chats {
        insert_chat(c, ch)?;
    }
    let ids: std::collections::HashSet<&str> = chats.iter().map(|c| c.id.as_str()).collect();
    for m in msgs.iter().filter(|m| ids.contains(m.chat_id.as_str())) {
        let content: String = m.content.chars().take(CONTENT_MAX).collect();
        c.execute(
            &format!("INSERT OR REPLACE INTO chat_messages ({MSG_COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)"),
            params![m.id, m.chat_id, m.seq, m.role, content, m.ai_model, m.created_at, m.updated_at, files_json(&m.files), clean_quote(m.quote.as_deref())],
        )?;
    }
    Ok(())
}

/// 要建立對話節點的對話與位置
#[derive(Debug, Clone, Deserialize)]
pub struct ChatNodeAt {
    pub chat_id: String,
    pub x: f64,
    pub y: f64,
}

/// 這個分頁裡已經有對話節點的對話 id
pub fn with_nodes(c: &Connection, tab_id: &str) -> Result<Vec<String>> {
    let mut st = c.prepare(
        "SELECT DISTINCT s.uri FROM nodes n JOIN attachments a ON a.node_id = n.id JOIN sources s ON s.id = a.source_id
         WHERE n.tab_id = ?1 AND n.type = 'chat' AND s.kind = 'chat' AND s.uri IS NOT NULL",
    )?;
    let rows = st.query_map([tab_id], |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// 建立對話節點（§2.7）：每段對話一個 type = chat 的節點，用附件指向這段對話（來源 kind = chat、uri = 對話 id）。
/// 對話必須在同一個分頁；已經有對話節點的對話略過。回傳建立的節點。
pub fn add_nodes(c: &Connection, tab_id: &str, items: &[ChatNodeAt]) -> Result<Vec<super::nodes::Node>> {
    use super::{attachments, nodes};
    let mut done: std::collections::HashSet<String> = with_nodes(c, tab_id)?.into_iter().collect();
    let mut out = Vec::new();
    for it in items {
        if done.contains(&it.chat_id) {
            continue;
        }
        let chat = get(c, &it.chat_id)?;
        if chat.tab_id != tab_id {
            return invalid(tr!("對話不在這個分頁", "The chat isn't in this tab"));
        }
        let n = nodes::create(
            c,
            &nodes::NewNode {
                tab_id: tab_id.into(),
                x: it.x,
                y: it.y,
                title: chat.title.clone(),
                body: String::new(),
                color: None,
                ai_model: None,
                confidence: None,
                kind: nodes::CHAT_KIND.into(),
                status: None,
            },
        )?;
        attachments::add(
            c,
            &attachments::NewAttachment {
                node_id: n.id.clone(),
                label: String::new(),
                kind: "chat".into(),
                uri: chat.id.clone(),
                title: chat.title.clone(),
                loc_kind: "none".into(),
                loc_start: None,
                loc_end: None,
                loc_anchor: None,
            },
        )?;
        done.insert(chat.id);
        out.push(n);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::open_in_memory;

    #[test]
    fn adds_chat_nodes_once() {
        let c = open_in_memory().unwrap();
        let t = tabs::ensure_default(&c).unwrap();
        let a = create(&c, &t, "蛋糕").unwrap();
        let b = create(&c, &t, "麵包").unwrap();
        let at = |id: &str| ChatNodeAt { chat_id: id.into(), x: 0.0, y: 0.0 };
        let made = add_nodes(&c, &t, &[at(&a.id), at(&b.id), at(&a.id)]).unwrap();
        assert_eq!(made.len(), 2);
        assert_eq!((made[0].kind.as_str(), made[0].title.as_str(), made[0].seq, made[1].seq), ("chat", "蛋糕", 1, 2));
        // 已經有的不再建立；對話節點和一般筆記的編號分開
        assert!(add_nodes(&c, &t, &[at(&a.id)]).unwrap().is_empty());
        let note = crate::store::nodes::create(&c, &crate::store::nodes::NewNode::at(&t, 0.0, 0.0)).unwrap();
        assert_eq!(note.seq, 1);
        let mut got = with_nodes(&c, &t).unwrap();
        got.sort();
        let mut want = vec![a.id.clone(), b.id.clone()];
        want.sort();
        assert_eq!(got, want);
        // 內容不能編輯
        let p = crate::store::nodes::NodePatch { body: Some("x".into()), ..Default::default() };
        assert!(crate::store::nodes::update(&c, &made[0].id, &p).is_err());
        // 別的分頁的對話不行
        let t2 = tabs::create(&c, "B").unwrap();
        assert!(add_nodes(&c, &t2.id, &[at(&a.id)]).is_err());
    }

    #[test]
    fn create_append_list_delete() {
        let c = open_in_memory().unwrap();
        let t = tabs::ensure_default(&c).unwrap();
        let ch = create(&c, &t, "  含水量   怎麼\n提升？ ").unwrap();
        assert_eq!(ch.title, "含水量 怎麼 提升？");
        append(&c, &ch.id, "user", "問題", None, &[]).unwrap();
        let a = append(&c, &ch.id, "assistant", "回答", Some("ollama:qwen"), &[]).unwrap();
        assert_eq!(a.seq, 2);
        assert!(append(&c, &ch.id, "system", "x", None, &[]).is_err());
        let u = append(&c, &ch.id, "user", "再問", Some("ignored"), &[]).unwrap();
        assert_eq!(u.ai_model, None);
        let l = list(&c, &t).unwrap();
        assert_eq!((l.len(), l[0].count), (1, 3));
        assert_eq!(messages(&c, &ch.id).unwrap().iter().map(|m| m.content.as_str()).collect::<Vec<_>>(), vec!["問題", "回答", "再問"]);
        delete_message(&c, &a.id).unwrap();
        assert_eq!(messages(&c, &ch.id).unwrap().len(), 2);
        assert!(delete_message(&c, &a.id).is_err());
        // 刪掉之後再加的訊息接在最後面
        assert_eq!(append(&c, &ch.id, "assistant", "新回答", None, &[]).unwrap().seq, 4);
        delete(&c, &ch.id).unwrap();
        assert!(list(&c, &t).unwrap().is_empty());
        let n: i64 = c.query_row("SELECT COUNT(*) FROM chat_messages", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 0);
    }

    #[test]
    fn deleting_tab_deletes_its_chats() {
        let c = open_in_memory().unwrap();
        tabs::ensure_default(&c).unwrap();
        let t2 = tabs::create(&c, "B").unwrap().id;
        let ch = create(&c, &t2, "x").unwrap();
        append(&c, &ch.id, "user", "hi", None, &[]).unwrap();
        tabs::delete(&c, &t2).unwrap();
        let n: i64 = c.query_row("SELECT COUNT(*) FROM chats", [], |r| r.get(0)).unwrap();
        let m: i64 = c.query_row("SELECT COUNT(*) FROM chat_messages", [], |r| r.get(0)).unwrap();
        assert_eq!((n, m), (0, 0));
    }

    #[test]
    fn user_messages_keep_file_links() {
        let c = open_in_memory().unwrap();
        let t = tabs::ensure_default(&c).unwrap();
        let ch = create(&c, &t, "x").unwrap();
        let f = ChatFile { name: "報告.pdf".into(), path: "C:\\docs\\報告.pdf".into(), size: Some(12) };
        let blank = ChatFile { name: "".into(), path: " ".into(), size: None };
        let u = append(&c, &ch.id, "user", "看這份", None, &[f.clone(), blank]).unwrap();
        assert_eq!(u.files, vec![f.clone()]);
        let a = append(&c, &ch.id, "assistant", "好", None, &[f.clone()]).unwrap();
        assert!(a.files.is_empty());
        assert_eq!(messages(&c, &ch.id).unwrap()[0].files, vec![f]);
        assert_eq!(file_path(&c, &u.id, 0).unwrap(), "C:\\docs\\報告.pdf");
        assert!(file_path(&c, &u.id, 1).is_err());
        assert!(file_path(&c, "nope", 0).is_err());
        // 舊的匯出檔沒有 files 欄位
        let old: ChatMessage = serde_json::from_str(r#"{"id":"m","chat_id":"c","seq":1,"role":"user","content":"x","ai_model":null,"created_at":0,"updated_at":0}"#).unwrap();
        assert!(old.files.is_empty());
    }

    #[test]
    fn import_keeps_origin_and_skips_empty() {
        let c = open_in_memory().unwrap();
        let t = tabs::ensure_default(&c).unwrap();
        let msg = |role: &str, content: &str| ImportedMessage { role: role.into(), content: content.into(), ai_model: Some("gpt-4o".into()), created_at: Some(5) };
        let items = vec![
            ImportedChat {
                title: "睡眠癱瘓".into(),
                origin: "chatgpt".into(),
                origin_id: Some("abc".into()),
                origin_url: None,
                created_at: Some(1),
                updated_at: Some(9),
                messages: vec![msg("user", "是什麼？"), msg("system", "略過"), msg("assistant", "   "), msg("assistant", "是 REM…")],
            },
            ImportedChat { title: "空的".into(), origin: "paste".into(), origin_id: None, origin_url: None, created_at: None, updated_at: None, messages: vec![] },
        ];
        let out = import(&c, &t, &items).unwrap();
        assert_eq!(out.len(), 1);
        assert_eq!((out[0].origin.as_str(), out[0].origin_id.as_deref(), out[0].created_at, out[0].updated_at), ("chatgpt", Some("abc"), 1, 9));
        let m = messages(&c, &out[0].id).unwrap();
        assert_eq!(m.iter().map(|x| (x.seq, x.role.as_str(), x.ai_model.clone())).collect::<Vec<_>>(), vec![(1, "user", None), (2, "assistant", Some("gpt-4o".to_string()))]);
        assert_eq!(list(&c, &t).unwrap()[0].origin, "chatgpt");
        // 重複偵測：同來源同 id 才算
        assert_eq!(find_imported(&c, "chatgpt", &["abc".into(), "zzz".into()]).unwrap(), vec![("abc".to_string(), t.clone())]);
        assert!(find_imported(&c, "claude", &["abc".into()]).unwrap().is_empty());
        // 匯出、上鎖後再寫回，來源資訊不會掉
        let (chs, msgs) = of_tab(&c, &t).unwrap();
        delete_of_tab(&c, &t).unwrap();
        insert_all(&c, &chs, &msgs).unwrap();
        assert_eq!(get(&c, &out[0].id).unwrap(), out[0]);
        let bad = ImportedChat { origin: "local".into(), ..items[1].clone() };
        assert!(import(&c, &t, &[bad]).is_err());
        // 舊的匯出檔沒有來源欄位
        let old: Chat = serde_json::from_str(r#"{"id":"x","tab_id":"t","title":"a","created_at":0,"updated_at":0}"#).unwrap();
        assert_eq!(old.origin, "local");
    }

    #[test]
    fn tutor_chat_belongs_to_a_node() {
        let c = open_in_memory().unwrap();
        let t = tabs::ensure_default(&c).unwrap();
        let n = crate::store::nodes::create(&c, &crate::store::nodes::NewNode::at(&t, 0.0, 0.0)).unwrap();
        let ch = for_node(&c, &t, &n.id, "蛋糕").unwrap();
        assert_eq!(ch.node_id.as_deref(), Some(n.id.as_str()));
        // 同一個節點只有一段；一般的對話清單與計數不列出
        assert_eq!(for_node(&c, &t, &n.id, "別的").unwrap().id, ch.id);
        assert!(list(&c, &t).unwrap().is_empty());
        assert!(counts(&c).unwrap().is_empty());
        let u = append_quoted(&c, &ch.id, "user", "這段是什麼意思？", None, &[], Some("  全蛋打發  ")).unwrap();
        assert_eq!(u.quote.as_deref(), Some("全蛋打發"));
        let a = append_quoted(&c, &ch.id, "assistant", "答", None, &[], Some("不記")).unwrap();
        assert_eq!(a.quote, None);
        assert_eq!(messages(&c, &ch.id).unwrap()[0].quote.as_deref(), Some("全蛋打發"));
        // 匯出、上鎖後寫回：node_id 與 quote 都在
        let (chs, msgs) = of_tab(&c, &t).unwrap();
        delete_of_tab(&c, &t).unwrap();
        insert_all(&c, &chs, &msgs).unwrap();
        assert_eq!(of_node(&c, &n.id).unwrap().unwrap().id, ch.id);
        assert_eq!(messages(&c, &ch.id).unwrap()[0].quote.as_deref(), Some("全蛋打發"));
        // 節點刪掉後先留著，清理時才刪
        crate::store::nodes::delete(&c, &n.id).unwrap();
        assert!(of_node(&c, &n.id).unwrap().is_some());
        assert_eq!(delete_orphans(&c).unwrap(), 1);
        assert!(of_node(&c, &n.id).unwrap().is_none());
        // 別的分頁的節點不行
        let t2 = tabs::create(&c, "B").unwrap();
        let n2 = crate::store::nodes::create(&c, &crate::store::nodes::NewNode::at(&t2.id, 0.0, 0.0)).unwrap();
        assert!(for_node(&c, &t, &n2.id, "x").is_err());
        // 舊的匯出檔沒有這兩個欄位
        let old: ChatMessage = serde_json::from_str(r#"{"id":"m","chat_id":"c","seq":1,"role":"user","content":"x","ai_model":null,"created_at":0,"updated_at":0}"#).unwrap();
        assert_eq!(old.quote, None);
    }

    #[test]
    fn needs_existing_tab() {
        let c = open_in_memory().unwrap();
        assert!(create(&c, "missing", "x").is_err());
    }
}
