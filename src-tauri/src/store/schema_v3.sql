-- 結構 v3：文件節點類型與對話附檔（docs/data-format.md §2.7、§2.8）。

ALTER TABLE chat_messages ADD COLUMN files TEXT NOT NULL DEFAULT '[]';

UPDATE types SET name = '文件總覽' WHERE key = 'document' AND builtin = 1;
INSERT OR IGNORE INTO types (key, applies_to, name, directed, color, builtin, created_at, updated_at)
  VALUES ('file', 'node', '文件', 0, NULL, 1, 0, 0);
