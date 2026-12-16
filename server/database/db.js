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

module.exports = db;
