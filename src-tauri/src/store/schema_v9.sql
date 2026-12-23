-- 結構 v9：對話節點類型（docs/data-format.md §2.7）。編號前綴 T，和文件、程式碼節點一樣各自從 1 開始。

INSERT OR IGNORE INTO types (key, applies_to, name, directed, color, builtin, created_at, updated_at)
  VALUES ('chat', 'node', '對話', 0, NULL, 1, 0, 0);
