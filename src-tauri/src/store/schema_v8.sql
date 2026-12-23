-- 結構 v8：個人知識庫的同步資料夾（docs/data-format.md §2.9）。
-- kb_files 是快取：匯入過的檔案當時的修改時間與大小，用來判斷檔案有沒有改過。不匯出。

CREATE TABLE IF NOT EXISTS kb_files (
  uri   TEXT PRIMARY KEY,
  mtime INTEGER NOT NULL,
  size  INTEGER NOT NULL
);
