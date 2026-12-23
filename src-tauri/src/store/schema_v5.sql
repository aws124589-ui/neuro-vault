-- 結構 v5：對話搬家（docs/data-format.md §2.8）：對話記錄它從哪裡來。

ALTER TABLE chats ADD COLUMN origin TEXT NOT NULL DEFAULT 'local';
ALTER TABLE chats ADD COLUMN origin_id TEXT;
ALTER TABLE chats ADD COLUMN origin_url TEXT;
