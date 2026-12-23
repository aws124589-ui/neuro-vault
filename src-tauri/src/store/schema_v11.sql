-- 結構 v11：問題解決（docs/data-format.md §2.2、§2.7）。問題、原因、解法三種節點，節點的狀態，三種有方向的關係。

ALTER TABLE nodes ADD COLUMN status TEXT;

INSERT OR IGNORE INTO types (key, applies_to, name, directed, color, builtin, created_at, updated_at) VALUES
  ('question', 'node', '問題', 0, NULL, 1, 0, 0),
  ('cause', 'node', '原因', 0, NULL, 1, 0, 0),
  ('solution', 'node', '解法', 0, NULL, 1, 0, 0),
  ('cause_of', 'relation', '是…的原因', 1, NULL, 1, 0, 0),
  ('solves', 'relation', '解決', 1, NULL, 1, 0, 0),
  ('sub_of', 'relation', '是…的子問題', 1, NULL, 1, 0, 0);
