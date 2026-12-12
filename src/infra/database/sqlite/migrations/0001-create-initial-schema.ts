import { Migration } from "../migrator"

export const createInitialSchema: Migration = {
  id: "0001-create-initial-schema",
  up(database) {
    database.exec(`
CREATE TABLE IF NOT EXISTS owner (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  telegram_id INTEGER NOT NULL,
  paired_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pairing_codes (
  hash TEXT PRIMARY KEY,
  used_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  chat_id INTEGER NOT NULL,
  thread_id INTEGER NOT NULL DEFAULT 0,
  claude_session_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (chat_id, thread_id)
);
CREATE TABLE IF NOT EXISTS proposals (
  id TEXT PRIMARY KEY,
  branch TEXT NOT NULL,
  clone_dir TEXT NOT NULL,
  diff_hash TEXT NOT NULL,
  summary TEXT NOT NULL,
  tests_result TEXT NOT NULL,
  status TEXT NOT NULL,
  pr_number INTEGER,
  base_sha TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  rowid_ INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  action TEXT NOT NULL,
  proposal_id TEXT,
  sha TEXT,
  pr INTEGER
);
CREATE TABLE IF NOT EXISTS spend (
  date TEXT PRIMARY KEY,
  usd REAL NOT NULL
);
`)
  },
}
