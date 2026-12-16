const Database = require("better-sqlite3");
const path = require("node:path");
const fs = require("node:fs");

const dataDir = path.join(__dirname, "..", "..", "data");
fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, "empire-city.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
`);

const userColumns = db.prepare("PRAGMA table_info(users)").all();
const legacyGameColumns = ["cash", "debt", "level", "xp", "last_interest_at"];

if (userColumns.some(column => legacyGameColumns.includes(column.name))) {
  db.pragma("foreign_keys = OFF");
  db.exec(`
    BEGIN;
    CREATE TABLE users_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL COLLATE NOCASE UNIQUE,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    INSERT INTO users_new (id, username, password_hash, created_at)
    SELECT id, username, password_hash, created_at FROM users;
    DROP TABLE users;
    ALTER TABLE users_new RENAME TO users;
    DROP TABLE IF EXISTS inventory;
    DROP TABLE IF EXISTS properties;
    DROP TABLE IF EXISTS transactions;
    DROP TABLE IF EXISTS slot_progress;
    COMMIT;
  `);
  db.pragma("foreign_keys = ON");
} else {
  db.exec(`
    DROP TABLE IF EXISTS inventory;
    DROP TABLE IF EXISTS properties;
    DROP TABLE IF EXISTS transactions;
    DROP TABLE IF EXISTS slot_progress;
  `);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS finance_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    entry_date TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
    category TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    custom_data TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_finance_entries_user_date
  ON finance_entries(user_id, entry_date DESC, id DESC);

  CREATE TABLE IF NOT EXISTS finance_columns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    field_key TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('text', 'number', 'date')),
    position INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE(user_id, field_key)
  );

  CREATE INDEX IF NOT EXISTS idx_finance_columns_user_position
  ON finance_columns(user_id, position, id);
`);

module.exports = db;
