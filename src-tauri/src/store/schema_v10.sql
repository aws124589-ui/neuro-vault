-- 結構 v10：書僮的對話（docs/data-format.md §2.8）。對話可以屬於一個節點，訊息記錄反白詢問時引用的文字。

ALTER TABLE chats ADD COLUMN node_id TEXT;
ALTER TABLE chat_messages ADD COLUMN quote TEXT;
CREATE INDEX IF NOT EXISTS chats_node ON chats(node_id);
