//! 檔案管理器的清單：跨分頁列出節點、對話紀錄與附件的來源（只讀，不改資料）。
//! 呼叫端負責挑分頁：鎖定中（還沒解鎖）的分頁完全不列出（commands.rs 的 library_list）。

use std::collections::HashSet;

use rusqlite::Connection;
use serde::Serialize;

use super::error::Result;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LibNode {
    pub id: String,
    pub tab_id: String,
    pub seq: i64,
    #[serde(rename = "type")]
    pub kind: String,
    pub title: String,
    /// 內文的字數
    pub chars: i64,
    pub links: i64,
    pub attachments: i64,
    pub created_by: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LibChat {
    pub id: String,
    pub tab_id: String,
    pub title: String,
    pub origin: String,
    pub messages: i64,
    /// 訊息內容的位元組數
    pub bytes: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

/// 附件指向的來源（本機檔案、資料夾或網址；對話來源不列，對話另外列）
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LibSource {
    pub id: String,
    pub tab_id: String,
    pub kind: String,
    pub uri: Option<String>,
    pub title: String,
    pub storage: String,
    /// 有幾個附件用到它
    pub uses: i64,
    /// 用到它的第一個節點（開啟時跳到這個節點）
    pub node_id: Option<String>,
    pub created_at: i64,
    /// 磁碟上的狀態（commands.rs 讀檔案後填）：file／dir／missing；網址與沒有路徑的是空字串
    pub disk: String,
    /// 檔案的位元組數（disk = file 時才有）
    pub file_size: Option<i64>,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize)]
pub struct Library {
    pub nodes: Vec<LibNode>,
    pub chats: Vec<LibChat>,
    pub sources: Vec<LibSource>,
}

/// 列出這條連線裡、屬於 tabs 的分頁的資料。
pub fn list(c: &Connection, tabs: &HashSet<String>) -> Result<Library> {
    let mut out = Library::default();
    if tabs.is_empty() {
        return Ok(out);
    }
    let keep = |t: &String| tabs.contains(t);

    let mut st = c.prepare(
        "SELECT n.id, n.tab_id, n.seq, n.type, n.title, length(n.body),
           (SELECT COUNT(*) FROM relations r WHERE r.from_id = n.id OR r.to_id = n.id),
           (SELECT COUNT(*) FROM attachments a WHERE a.node_id = n.id),
           n.created_by, n.created_at, n.updated_at
         FROM nodes n",
    )?;
    let rows = st.query_map([], |r| {
        Ok(LibNode {
            id: r.get(0)?,
            tab_id: r.get(1)?,
            seq: r.get(2)?,
            kind: r.get(3)?,
            title: r.get(4)?,
            chars: r.get(5)?,
            links: r.get(6)?,
            attachments: r.get(7)?,
            created_by: r.get(8)?,
            created_at: r.get(9)?,
            updated_at: r.get(10)?,
        })
    })?;
    for n in rows {
        let n = n?;
        if keep(&n.tab_id) {
            out.nodes.push(n);
        }
    }

    let mut st = c.prepare(
        "SELECT h.id, h.tab_id, h.title, h.origin,
           (SELECT COUNT(*) FROM chat_messages m WHERE m.chat_id = h.id),
           (SELECT COALESCE(SUM(length(CAST(m.content AS BLOB))), 0) FROM chat_messages m WHERE m.chat_id = h.id),
           h.created_at, h.updated_at
         FROM chats h WHERE h.node_id IS NULL",
    )?;
    let rows = st.query_map([], |r| {
        Ok(LibChat {
            id: r.get(0)?,
            tab_id: r.get(1)?,
            title: r.get(2)?,
            origin: r.get(3)?,
            messages: r.get(4)?,
            bytes: r.get(5)?,
            created_at: r.get(6)?,
            updated_at: r.get(7)?,
        })
    })?;
    for h in rows {
        let h = h?;
        if keep(&h.tab_id) {
            out.chats.push(h);
        }
    }

    let mut st = c.prepare(
        "SELECT s.id, s.tab_id, s.kind, s.uri, s.title, s.storage,
           (SELECT COUNT(*) FROM attachments a WHERE a.source_id = s.id),
           (SELECT a.node_id FROM attachments a WHERE a.source_id = s.id ORDER BY a.created_at, a.id LIMIT 1),
           s.created_at
         FROM sources s WHERE s.kind <> 'chat'",
    )?;
    let rows = st.query_map([], |r| {
        Ok(LibSource {
            id: r.get(0)?,
            tab_id: r.get(1)?,
            kind: r.get(2)?,
            uri: r.get(3)?,
            title: r.get(4)?,
            storage: r.get(5)?,
            uses: r.get(6)?,
            node_id: r.get(7)?,
            created_at: r.get(8)?,
            disk: String::new(),
            file_size: None,
        })
    })?;
    for s in rows {
        let s = s?;
        if keep(&s.tab_id) {
            out.sources.push(s);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::attachments::{self, NewAttachment};
    use crate::store::nodes::{self, NewNode};
    use crate::store::{chats, open_in_memory, relations, tabs};

    #[test]
    fn lists_only_the_given_tabs() {
        let c = open_in_memory().unwrap();
        let a = tabs::create(&c, "A").unwrap().id;
        let b = tabs::create(&c, "B").unwrap().id;
        let mut n1 = NewNode::at(&a, 0.0, 0.0);
        n1.title = "蛋糕".into();
        n1.body = "麵粉與糖".into();
        let n1 = nodes::create(&c, &n1).unwrap();
        let n2 = nodes::create(&c, &NewNode::at(&a, 10.0, 0.0)).unwrap();
        nodes::create(&c, &NewNode::at(&b, 0.0, 0.0)).unwrap();
        relations::create(&c, &n1.id, &n2.id, "related").unwrap();
        attachments::add(
            &c,
            &NewAttachment {
                node_id: n1.id.clone(),
                label: String::new(),
                kind: "file".into(),
                uri: "C:\\docs\\cake.pdf".into(),
                title: "cake.pdf".into(),
                loc_kind: "none".into(),
                loc_start: None,
                loc_end: None,
                loc_anchor: None,
            },
        )
        .unwrap();
        let chat = chats::create(&c, &a, "聊蛋糕").unwrap();
        chats::append(&c, &chat.id, "user", "怎麼做", None, &[]).unwrap();
        chats::create(&c, &b, "別的").unwrap();

        let lib = list(&c, &HashSet::from([a.clone()])).unwrap();
        assert_eq!(lib.nodes.len(), 2);
        let cake = lib.nodes.iter().find(|n| n.id == n1.id).unwrap();
        assert_eq!((cake.chars, cake.links, cake.attachments), (4, 1, 1));
        assert_eq!(lib.chats.len(), 1);
        assert_eq!((lib.chats[0].messages, lib.chats[0].bytes), (1, "怎麼做".len() as i64));
        assert_eq!(lib.sources.len(), 1);
        assert_eq!(lib.sources[0].uses, 1);
        assert_eq!(lib.sources[0].node_id.as_deref(), Some(n1.id.as_str()));

        assert_eq!(list(&c, &HashSet::new()).unwrap(), Library::default());
    }
}
