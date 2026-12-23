-- 知識庫結構 v1，對應 docs/data-format.md（格式 v4）。
-- 原則：enum 一律 TEXT、不用 CHECK（§0-6）；不用外鍵（§4），完整性由資料存取層維護。

CREATE TABLE vault_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE types (
  key        TEXT PRIMARY KEY,
  applies_to TEXT NOT NULL,
  name       TEXT NOT NULL,
  directed   INTEGER NOT NULL DEFAULT 0,
  color      TEXT,
  builtin    INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE tabs (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  position     INTEGER NOT NULL,
  locked       INTEGER NOT NULL DEFAULT 0,
  file_storage TEXT NOT NULL DEFAULT 'link',
  anchor_x     REAL NOT NULL DEFAULT 0,
  anchor_y     REAL NOT NULL DEFAULT 0,
  camera_x     REAL,
  camera_y     REAL,
  camera_z     REAL,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

CREATE TABLE tab_zones (
  tab_id TEXT NOT NULL,
  bx     INTEGER NOT NULL,
  by     INTEGER NOT NULL,
  color  TEXT NOT NULL,
  PRIMARY KEY (tab_id, bx, by)
);

CREATE TABLE nodes (
  id         TEXT PRIMARY KEY,
  tab_id     TEXT NOT NULL,
  seq        INTEGER NOT NULL,
  type       TEXT NOT NULL,
  title      TEXT NOT NULL DEFAULT '',
  body       TEXT NOT NULL DEFAULT '',
  color      TEXT,
  x          REAL NOT NULL,
  y          REAL NOT NULL,
  pinned     INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  ai_model   TEXT,
  confidence REAL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX nodes_tab ON nodes (tab_id);

CREATE TABLE relations (
  id         TEXT PRIMARY KEY,
  tab_id     TEXT NOT NULL,
  from_id    TEXT NOT NULL,
  to_id      TEXT NOT NULL,
  type       TEXT NOT NULL,
  note       TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  ai_model   TEXT,
  confidence REAL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (from_id, to_id, type)
);
CREATE INDEX relations_tab ON relations (tab_id);
CREATE INDEX relations_to ON relations (to_id);

CREATE TABLE sources (
  id          TEXT PRIMARY KEY,
  tab_id      TEXT NOT NULL,
  kind        TEXT NOT NULL,
  uri         TEXT,
  storage     TEXT NOT NULL DEFAULT 'external',
  stored_name TEXT,
  title       TEXT NOT NULL DEFAULT '',
  mime        TEXT,
  size        INTEGER,
  sha256      TEXT,
  page_count  INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX sources_tab ON sources (tab_id);

CREATE TABLE attachments (
  id         TEXT PRIMARY KEY,
  node_id    TEXT NOT NULL,
  source_id  TEXT NOT NULL,
  label      TEXT NOT NULL DEFAULT '',
  position   INTEGER NOT NULL,
  loc_kind   TEXT NOT NULL DEFAULT 'none',
  loc_start  REAL,
  loc_end    REAL,
  loc_anchor TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX attachments_node ON attachments (node_id);
CREATE INDEX attachments_source ON attachments (source_id);

CREATE TABLE citations (
  id          TEXT PRIMARY KEY,
  target_kind TEXT NOT NULL,
  target_id   TEXT NOT NULL,
  source_id   TEXT NOT NULL,
  loc_kind    TEXT NOT NULL DEFAULT 'none',
  loc_start   REAL,
  loc_end     REAL,
  loc_anchor  TEXT,
  quote       TEXT NOT NULL DEFAULT '',
  created_by  TEXT NOT NULL,
  ai_model    TEXT,
  confidence  REAL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX citations_target ON citations (target_id);
CREATE INDEX citations_source ON citations (source_id);

CREATE TABLE vault_crypto (
  id          INTEGER PRIMARY KEY,
  level       TEXT NOT NULL,
  kdf         TEXT NOT NULL,
  kdf_params  TEXT NOT NULL,
  salt        TEXT NOT NULL,
  wrapped_dek TEXT NOT NULL,
  wrap_nonce  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE tab_secrets (
  tab_id     TEXT PRIMARY KEY,
  nonce      TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  aad        TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
