-- 結構 v7：個人知識庫（docs/data-format.md §2.9）。
-- kb_entries 是使用者的資料（會匯出）；kb_chunks 是快取（切好的段落與向量，不匯出）。

CREATE TABLE IF NOT EXISTS kb_entries (
  id             TEXT PRIMARY KEY,
  title          TEXT NOT NULL DEFAULT '',
  body           TEXT NOT NULL DEFAULT '',
  source_kind    TEXT NOT NULL DEFAULT 'node',
  source_tab_id  TEXT,
  source_node_id TEXT,
  source_label   TEXT,
  source_uri     TEXT,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS kb_entries_node ON kb_entries (source_node_id) WHERE source_node_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS kb_entries_tab ON kb_entries (source_tab_id);

CREATE TABLE IF NOT EXISTS kb_chunks (
  entry_id TEXT NOT NULL,
  seq      INTEGER NOT NULL,
  text     TEXT NOT NULL,
  model    TEXT,
  vec      BLOB,
  PRIMARY KEY (entry_id, seq)
);
CREATE INDEX IF NOT EXISTS kb_chunks_model ON kb_chunks (model);
