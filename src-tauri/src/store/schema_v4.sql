-- 結構 v4：程式碼節點類型；seq 改成依編號前綴各自計算（docs/data-format.md §2.2、§2.7）。

INSERT OR IGNORE INTO types (key, applies_to, name, directed, color, builtin, created_at, updated_at)
  VALUES ('code', 'node', '程式碼', 0, NULL, 1, 0, 0);

-- 已經有的文件節點、程式碼節點改成自己的編號（D-01、C-01…），依原本的順序重新編號
UPDATE nodes SET seq = (
  SELECT COUNT(*) FROM nodes n2
  WHERE n2.tab_id = nodes.tab_id AND n2.type = nodes.type
    AND (n2.seq < nodes.seq OR (n2.seq = nodes.seq AND n2.id <= nodes.id))
) WHERE type IN ('file', 'code');
