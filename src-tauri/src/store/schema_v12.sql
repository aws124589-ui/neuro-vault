-- 結構 v12：問題節點改用自己的編號前綴 Q（docs/data-format.md §2.2）。
-- 每個分頁的問題依建立順序重新編成 1、2、3…；原因、解法照舊和筆記共用 N。
-- 受保護（加密）分頁的節點在密文裡，這裡改不到：照舊的數字顯示成 Q-xx，新的問題接在最大值後面。

CREATE TEMP TABLE q_seq AS
  SELECT id, ROW_NUMBER() OVER (PARTITION BY tab_id ORDER BY created_at, seq) AS s FROM nodes WHERE type = 'question';
UPDATE nodes SET seq = (SELECT s FROM q_seq WHERE q_seq.id = nodes.id) WHERE type = 'question';
DROP TABLE q_seq;
