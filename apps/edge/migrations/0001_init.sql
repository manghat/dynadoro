-- Dynadoro Edge D1 schema: non-content metadata only (zero-knowledge).
-- Mirrors the privacy footprint of server/server.mjs.

CREATE TABLE IF NOT EXISTS accounts (
  id         TEXT PRIMARY KEY,
  identity   TEXT UNIQUE NOT NULL,
  email      TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  seen_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_account_id ON sessions(account_id);

CREATE TABLE IF NOT EXISTS auth_codes (
  code_hash  TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  challenge  TEXT NOT NULL,
  until      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS plans (
  account_id TEXT PRIMARY KEY,
  trial      INTEGER NOT NULL,
  paid       INTEGER NOT NULL DEFAULT 0,
  renews     INTEGER NOT NULL DEFAULT 0,
  due        INTEGER NOT NULL DEFAULT 0,
  customer   INTEGER NOT NULL DEFAULT 0,
  asked      INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS trials (
  identity   TEXT PRIMARY KEY,
  trial      INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS server_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key        TEXT PRIMARY KEY,
  count      INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
