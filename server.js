"use strict";

const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

/* ------------------------------------------------------------------ */
/*  Konfiguration                                                      */
/* ------------------------------------------------------------------ */

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
// Auf Render: DB_PATH=/var/data/fettcoin.db (Persistent Disk), sonst gehen Konten bei jedem Deploy verloren.
const DB_PATH = process.env.DB_PATH || path.join(__dirname, "data", "fettcoin.db");

const START_COINS = 1000;
const DAILY_BASE = 100;
const DAILY_STREAK_STEP = 25;
const DAILY_STREAK_MAX_STEPS = 6;
const DAILY_COOLDOWN_MS = 20 * 60 * 60 * 1000;
const DAILY_STREAK_WINDOW_MS = 48 * 60 * 60 * 1000;

const SLOT = {
  cost: 10,
  columns: 6,
  rows: 5,
  minCluster: 5,
  maxCascades: 8,
  scatterNeed: 3,
  freeAward: 10,
  extraScatterSpins: 2,
  holdNeed: 3,
  holdAttempts: 3,
  holdHitChance: 0.38,
  holdValues: [25, 50, 100],
  symbols: [
    { id: "pharaoh", role: "wild", weight: 5 },
    { id: "queen", role: "regular", weight: 7, payout: 18 },
    { id: "anubis", role: "scatter", weight: 5 },
    { id: "scarab", role: "multiplier", weight: 7 },
    { id: "guardian", role: "special", weight: 6 },
    { id: "lapis", role: "regular", weight: 19, payout: 7 },
    { id: "ruby", role: "regular", weight: 18, payout: 8 },
    { id: "ankh", role: "regular", weight: 17, payout: 10 },
    { id: "chest", role: "bonus", weight: 4 }
  ]
};
const SLOT_TOTAL_WEIGHT = SLOT.symbols.reduce((sum, s) => sum + s.weight, 0);
const SLOT_SYMBOL_BY_ID = Object.fromEntries(SLOT.symbols.map(symbol => [symbol.id, symbol]));

const COMMON_PASSWORDS = new Set([
  "123456789012345",
  "passwordpassword",
  "qwertyqwerty123",
  "fettcoinfettcoin"
]);

/* ------------------------------------------------------------------ */
/*  Datenbank                                                          */
/* ------------------------------------------------------------------ */

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("busy_timeout = 5000");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    coins INTEGER NOT NULL DEFAULT 1000,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY,
    sess TEXT NOT NULL,
    expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS slot_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    mode TEXT NOT NULL,
    wager INTEGER NOT NULL,
    win INTEGER NOT NULL,
    cascades INTEGER NOT NULL DEFAULT 0,
    free_award INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_slot_history_user_date ON slot_history(user_id, created_at DESC);
`);

// Einfache Migration: fehlende Spalten ergänzen (alte fettcoin.db bleibt nutzbar).
const existingColumns = new Set(db.prepare("PRAGMA table_info(users)").all().map(c => c.name));
const wantedColumns = [
  ["username", "TEXT"],
  ["slot_free_spins", "INTEGER NOT NULL DEFAULT 0"],
  ["slot_free_spin_progress", "INTEGER NOT NULL DEFAULT 0"],
  ["slot_last_played", "INTEGER NOT NULL DEFAULT 0"],
  ["slot_hold_active", "INTEGER NOT NULL DEFAULT 0"],
  ["slot_hold_positions", "TEXT NOT NULL DEFAULT '[]'"],
  ["slot_hold_spins", "INTEGER NOT NULL DEFAULT 0"],
  ["slot_rounds", "INTEGER NOT NULL DEFAULT 0"],
  ["slot_total_winnings", "INTEGER NOT NULL DEFAULT 0"],
  ["slot_biggest_win", "INTEGER NOT NULL DEFAULT 0"],
  ["slot_last_win", "INTEGER NOT NULL DEFAULT 0"],
  ["daily_streak", "INTEGER NOT NULL DEFAULT 0"],
  ["last_daily_at", "INTEGER NOT NULL DEFAULT 0"]
];
for (const [name, type] of wantedColumns) {
  if (!existingColumns.has(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${type}`);
}

// Alte Konten ohne Benutzernamen bekommen einen aus der E-Mail (nur lokaler Teil, eindeutig gemacht).
for (const row of db.prepare("SELECT id, email FROM users WHERE username IS NULL OR username = ''").all()) {
  let base = row.email.split("@")[0].replace(/[^\p{L}\p{N}_-]/gu, "").slice(0, 14);
  if (base.length < 3) base = "spieler";
  let candidate = base;
  while (db.prepare("SELECT 1 FROM users WHERE username = ? COLLATE NOCASE").get(candidate)) {
    candidate = `${base}${crypto.randomInt(100, 9999)}`;
  }
  db.prepare("UPDATE users SET username = ? WHERE id = ?").run(candidate, row.id);
}
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username COLLATE NOCASE)");
db.exec("CREATE INDEX IF NOT EXISTS idx_users_coins ON users(coins DESC)");

// Session-Secret: aus Umgebung oder einmalig erzeugt und in der DB gespeichert.
function getSessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const row = db.prepare("SELECT value FROM meta WHERE key = 'session_secret'").get();
  if (row) return row.value;
  const secret = crypto.randomBytes(48).toString("hex");
  db.prepare("INSERT INTO meta (key, value) VALUES ('session_secret', ?)").run(secret);
  return secret;
}

class SqliteStore extends session.Store {
  constructor(database) {
    super();
    this.getStmt = database.prepare("SELECT sess FROM sessions WHERE sid = ? AND expires > ?");
    this.setStmt = database.prepare(
      "INSERT INTO sessions (sid, sess, expires) VALUES (?, ?, ?) " +
      "ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires = excluded.expires"
    );
    this.touchStmt = database.prepare("UPDATE sessions SET expires = ? WHERE sid = ?");
    this.delStmt = database.prepare("DELETE FROM sessions WHERE sid = ?");
    this.cleanStmt = database.prepare("DELETE FROM sessions WHERE expires <= ?");
    setInterval(() => this.cleanStmt.run(Date.now()), 60 * 60 * 1000).unref();
  }
  expiresOf(sess) {
    const raw = sess && sess.cookie && sess.cookie.expires;
    const time = raw ? new Date(raw).getTime() : NaN;
    return Number.isFinite(time) ? time : Date.now() + 24 * 60 * 60 * 1000;
  }
  get(sid, cb) {
    try {
      const row = this.getStmt.get(sid, Date.now());
      cb(null, row ? JSON.parse(row.sess) : null);
    } catch (error) { cb(error); }
  }
  set(sid, sess, cb) {
    try { this.setStmt.run(sid, JSON.stringify(sess), this.expiresOf(sess)); cb && cb(null); }
    catch (error) { cb && cb(error); }
  }
  touch(sid, sess, cb) {
    try { this.touchStmt.run(this.expiresOf(sess), sid); cb && cb(null); }
    catch (error) { cb && cb(error); }
  }
  destroy(sid, cb) {
    try { this.delStmt.run(sid); cb && cb(null); }
    catch (error) { cb && cb(error); }
  }
}

/* ------------------------------------------------------------------ */
/*  Hilfsfunktionen                                                    */
/* ------------------------------------------------------------------ */

const DUMMY_HASH = bcrypt.hashSync("kein-echtes-passwort", 12);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[\p{L}\p{N}_-]{3,20}$/u;

function validEmail(email) {
  return typeof email === "string" && email.length <= 254 && EMAIL_RE.test(email);
}

function validUsername(name) {
  return typeof name === "string" && USERNAME_RE.test(name);
}

function passwordProblem(password) {
  if (typeof password !== "string") return "Bitte gib ein Passwort ein.";
  const length = [...password].length;
  if (length < 15 || length > 64) return "Das Passwort muss zwischen 15 und 64 Zeichen lang sein.";
  if (Buffer.byteLength(password, "utf8") > 72) return "Das Passwort ist zu lang (zu viele Sonderzeichen).";
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return "Bitte wähle ein weniger leicht zu erratendes Passwort.";
  return null;
}

function dailyReward(streak) {
  return DAILY_BASE + DAILY_STREAK_STEP * Math.min(Math.max(streak - 1, 0), DAILY_STREAK_MAX_STEPS);
}

function getUserRow(id) {
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id);
}

function freeSpinMultiplier(progress) {
  return progress < 5 ? 2 : progress < 10 ? 3 : 5;
}

function saveUser(user) {
  db.prepare(`
    UPDATE users SET
      coins = ?, slot_free_spins = ?, slot_free_spin_progress = ?, slot_last_played = ?,
      slot_hold_active = ?, slot_hold_positions = ?, slot_hold_spins = ?,
      slot_rounds = ?, slot_total_winnings = ?, slot_biggest_win = ?, slot_last_win = ?,
      daily_streak = ?, last_daily_at = ?
    WHERE id = ?
  `).run(
    user.coins, user.slot_free_spins, user.slot_free_spin_progress, user.slot_last_played,
    user.slot_hold_active, user.slot_hold_positions, user.slot_hold_spins,
    user.slot_rounds, user.slot_total_winnings, user.slot_biggest_win, user.slot_last_win,
    user.daily_streak, user.last_daily_at,
    user.id
  );
}

function publicUser(user, t) {
  const nextDailyAt = user.last_daily_at ? user.last_daily_at + DAILY_COOLDOWN_MS : 0;
  const streakAlive = user.last_daily_at && t - user.last_daily_at <= DAILY_STREAK_WINDOW_MS;
  const nextStreak = streakAlive ? user.daily_streak + 1 : 1;
  return {
    email: user.email,
    username: user.username,
    coins: user.coins,
    freeSpins: user.slot_free_spins,
    freeMultiplier: freeSpinMultiplier(user.slot_free_spin_progress),
    holdWin: {
      active: Boolean(user.slot_hold_active),
      positions: JSON.parse(user.slot_hold_positions || "[]"),
      spins: user.slot_hold_spins
    },
    rounds: user.slot_rounds,
    totalWinnings: user.slot_total_winnings,
    biggestWin: user.slot_biggest_win,
    lastWin: user.slot_last_win,
    dailyStreak: streakAlive ? user.daily_streak : 0,
    dailyAvailable: t >= nextDailyAt,
    dailyReward: dailyReward(nextStreak),
    nextDailyAt,
    serverTime: t
  };
}

// Führt eine Aktion atomar für einen Spieler aus: laden, ändern, speichern.
function withUser(userId, action) {
  const run = db.transaction(() => {
    const user = getUserRow(userId);
    if (!user) return null;
    const t = Date.now();
    const extra = action(user, t) || {};
    saveUser(user);
    return { ...extra, user: publicUser(user, t) };
  });
  return run();
}

function randomSymbol() {
  let roll = crypto.randomInt(SLOT_TOTAL_WEIGHT);
  for (const symbol of SLOT.symbols) {
    roll -= symbol.weight;
    if (roll < 0) return symbol.id;
  }
  return SLOT.symbols[0].id;
}

function randomGrid() {
  return Array.from({ length: SLOT.rows }, () =>
    Array.from({ length: SLOT.columns }, randomSymbol)
  );
}

function gridPositions(grid, id) {
  const positions = [];
  grid.flat().forEach((symbol, index) => {
    if (symbol === id) positions.push(index);
  });
  return positions;
}

function transformByGuardians(grid) {
  const transformed = new Set();
  for (const position of gridPositions(grid, "guardian").slice(0, 3)) {
    const row = Math.floor(position / SLOT.columns);
    const column = position % SLOT.columns;
    const neighbors = [[row - 1, column], [row + 1, column], [row, column - 1], [row, column + 1]]
      .filter(([r, c]) => r >= 0 && r < SLOT.rows && c >= 0 && c < SLOT.columns)
      .map(([r, c]) => r * SLOT.columns + c)
      .filter(index => {
        const r = Math.floor(index / SLOT.columns);
        const c = index % SLOT.columns;
        return SLOT_SYMBOL_BY_ID[grid[r][c]].role === "regular" && !transformed.has(index);
      });
    if (!neighbors.length) continue;
    const target = neighbors[crypto.randomInt(neighbors.length)];
    grid[Math.floor(target / SLOT.columns)][target % SLOT.columns] = "pharaoh";
    transformed.add(target);
  }
  return transformed.size;
}

function findWinningClusters(grid) {
  const wins = [];
  const groupKeys = new Set();
  for (let row = 0; row < SLOT.rows; row += 1) {
    for (let column = 0; column < SLOT.columns; column += 1) {
      const id = grid[row][column];
      if (SLOT_SYMBOL_BY_ID[id].role !== "regular") continue;
      const start = row * SLOT.columns + column;
      const visited = new Set([start]);
      const queue = [start];
      for (let cursor = 0; cursor < queue.length; cursor += 1) {
        const index = queue[cursor];
        const r = Math.floor(index / SLOT.columns);
        const c = index % SLOT.columns;
        for (const [nr, nc] of [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) {
          if (nr < 0 || nr >= SLOT.rows || nc < 0 || nc >= SLOT.columns) continue;
          const next = nr * SLOT.columns + nc;
          if (!visited.has(next) && (grid[nr][nc] === id || grid[nr][nc] === "pharaoh")) {
            visited.add(next);
            queue.push(next);
          }
        }
      }
      if (visited.size < SLOT.minCluster) continue;
      const positions = [...visited].sort((a, b) => a - b);
      const key = `${id}:${positions.join(",")}`;
      if (groupKeys.has(key)) continue;
      groupKeys.add(key);
      wins.push({ id, positions });
    }
  }
  return wins;
}

function collapseGrid(grid, removed) {
  const next = Array.from({ length: SLOT.rows }, () => Array(SLOT.columns));
  for (let column = 0; column < SLOT.columns; column += 1) {
    const survivors = [];
    for (let row = SLOT.rows - 1; row >= 0; row -= 1) {
      if (!removed.has(row * SLOT.columns + column)) survivors.unshift(grid[row][column]);
    }
    while (survivors.length < SLOT.rows) survivors.unshift(randomSymbol());
    for (let row = 0; row < SLOT.rows; row += 1) next[row][column] = survivors[row];
  }
  return next;
}

function calculateCascades(initialGrid, baseMultiplier) {
  const cascades = [];
  let grid = initialGrid;
  let amount = 0;
  for (let round = 0; round < SLOT.maxCascades; round += 1) {
    const wins = findWinningClusters(grid);
    if (!wins.length) break;
    const multiplier = Math.min(10, baseMultiplier + gridPositions(grid, "scarab").length * 2);
    const paidWins = wins.map(win => {
      const symbol = SLOT_SYMBOL_BY_ID[win.id];
      const factor = Math.max(1, win.positions.length - SLOT.minCluster + 1);
      const winAmount = Math.floor(symbol.payout * factor * multiplier);
      amount += winAmount;
      return { ...win, amount: winAmount };
    });
    const removed = new Set(paidWins.flatMap(win => win.positions));
    const nextGrid = collapseGrid(grid, removed);
    cascades.push({
      grid: grid.map(row => [...row]),
      wins: paidWins,
      nextGrid: nextGrid.map(row => [...row]),
      multiplier
    });
    grid = nextGrid;
  }
  return { amount, cascades, finalGrid: grid };
}

function slotConfigForClient() {
  return {
    cost: SLOT.cost,
    columns: SLOT.columns,
    rows: SLOT.rows,
    minCluster: SLOT.minCluster,
    scatterNeed: SLOT.scatterNeed,
    freeAward: SLOT.freeAward,
    payouts: Object.fromEntries(
      SLOT.symbols.filter(s => s.role === "regular").map(s => [s.id, s.payout])
    )
  };
}

/* ------------------------------------------------------------------ */
/*  Rate-Limits (im Speicher, reicht für einen einzelnen Server)       */
/* ------------------------------------------------------------------ */

const buckets = new Map();

function rateLimit({ windowMs, max, message, key }) {
  return (req, res, next) => {
    const id = `${key}:${key === "user" ? req.session.userId : req.ip}:${req.path}`;
    const t = Date.now();
    let bucket = buckets.get(id);
    if (!bucket || t - bucket.start >= windowMs) {
      bucket = { start: t, count: 0, windowMs };
      buckets.set(id, bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      res.set("Retry-After", String(Math.ceil((bucket.start + windowMs - t) / 1000)));
      return res.status(429).json({ error: message });
    }
    next();
  };
}

setInterval(() => {
  const t = Date.now();
  for (const [id, bucket] of buckets) {
    if (t - bucket.start >= bucket.windowMs) buckets.delete(id);
  }
}, 60 * 1000).unref();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 20, key: "ip",
  message: "Zu viele Versuche. Bitte warte ein paar Minuten."
});
const apiLimiter = rateLimit({
  windowMs: 60 * 1000, max: 240, key: "ip",
  message: "Zu viele Anfragen. Bitte kurz warten."
});
const spinLimiter = rateLimit({
  windowMs: 1000, max: 3, key: "user",
  message: "Nicht so schnell."
});

/* ------------------------------------------------------------------ */
/*  App                                                                */
/* ------------------------------------------------------------------ */

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1); // Render sitzt hinter einem Proxy

app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  });
  next();
});

app.get("/healthz", (req, res) => res.type("text").send("ok"));

// Nur diese Dateien sind öffentlich – nicht server.js, nicht die Datenbank.
const PUBLIC_FILES = {
  "/": "index.html",
  "/index.html": "index.html",
  "/app.js": "app.js",
  "/style.css": "style.css",
  "/egypt-night.svg": "egypt-night.svg",
  "/characters.svg": "characters.svg"
};
app.get(Object.keys(PUBLIC_FILES), (req, res) => {
  res.set("Cache-Control", "no-cache");
  res.sendFile(path.join(__dirname, PUBLIC_FILES[req.path]));
});
app.get("/favicon.ico", (req, res) => res.status(204).end());

app.use("/api", express.json({ limit: "10kb" }));
app.use("/api", apiLimiter);

app.use("/api", session({
  name: "fettcoin.sid",
  secret: getSessionSecret(),
  store: new SqliteStore(db),
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: "auto",
    maxAge: 1000 * 60 * 60 * 24 * 7
  }
}));

// Einfacher CSRF-Schutz: Anfragen mit Origin-Header müssen von derselben Seite kommen.
app.use("/api", (req, res, next) => {
  if (req.method !== "GET" && req.headers.origin) {
    let sameHost = false;
    try { sameHost = new URL(req.headers.origin).host === req.headers.host; } catch { /* ungültig */ }
    if (!sameHost) return res.status(403).json({ error: "Anfrage abgelehnt." });
  }
  next();
});

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: "Nicht angemeldet." });
  next();
}

function startSession(req, userId) {
  return new Promise((resolve, reject) => {
    req.session.regenerate(error => {
      if (error) return reject(error);
      req.session.userId = userId;
      req.session.save(saveError => (saveError ? reject(saveError) : resolve()));
    });
  });
}

const wrap = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

/* ---------- Konto ---------- */

app.post("/api/register", authLimiter, wrap(async (req, res) => {
  const body = req.body || {};
  const email = String(body.email || "").trim().toLowerCase();
  const username = String(body.username || "").trim();
  const password = body.password;

  if (!validEmail(email)) return res.status(400).json({ error: "Bitte gib eine gültige E-Mail-Adresse ein." });
  if (!validUsername(username)) {
    return res.status(400).json({ error: "Der Spielername braucht 3–20 Zeichen (Buchstaben, Zahlen, _ und -)." });
  }
  const problem = passwordProblem(password);
  if (problem) return res.status(400).json({ error: problem });

  if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) {
    return res.status(409).json({ error: "Für diese E-Mail-Adresse gibt es bereits ein Konto." });
  }
  if (db.prepare("SELECT 1 FROM users WHERE username = ? COLLATE NOCASE").get(username)) {
    return res.status(409).json({ error: "Dieser Spielername ist leider schon vergeben." });
  }

  const hash = await bcrypt.hash(password, 12);
  let userId;
  try {
    userId = db.prepare(
      "INSERT INTO users (email, username, password_hash, coins) VALUES (?, ?, ?, ?)"
    ).run(email, username, hash, START_COINS).lastInsertRowid;
  } catch {
    return res.status(409).json({ error: "E-Mail oder Spielername ist bereits vergeben." });
  }

  await startSession(req, Number(userId));
  const user = getUserRow(userId);
  res.json({ ok: true, user: publicUser(user, Date.now()), slot: slotConfigForClient() });
}));

app.post("/api/login", authLimiter, wrap(async (req, res) => {
  const body = req.body || {};
  const email = String(body.email || "").trim().toLowerCase();
  const password = body.password;

  if (typeof password !== "string" || password.length > 200) {
    return res.status(400).json({ error: "E-Mail oder Passwort ist falsch." });
  }

  const row = db.prepare("SELECT id, password_hash FROM users WHERE email = ?").get(email);
  // Immer einen Hash vergleichen, damit die Antwortzeit nichts über existierende Konten verrät.
  const ok = await bcrypt.compare(password, row ? row.password_hash : DUMMY_HASH);
  if (!row || !ok) return res.status(401).json({ error: "E-Mail oder Passwort ist falsch." });

  await startSession(req, row.id);
  const result = withUser(row.id, () => ({}));
  res.json({ ok: true, user: result.user, slot: slotConfigForClient() });
}));

app.post("/api/logout", (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("fettcoin.sid");
    res.json({ ok: true });
  });
});

app.get("/api/me", requireAuth, (req, res) => {
  const result = withUser(req.session.userId, () => ({}));
  if (!result) return res.status(401).json({ error: "Konto nicht gefunden." });
  res.json({ user: result.user, slot: slotConfigForClient() });
});

app.post("/api/password", requireAuth, authLimiter, wrap(async (req, res) => {
  const body = req.body || {};
  const row = getUserRow(req.session.userId);
  if (!row) return res.status(401).json({ error: "Konto nicht gefunden." });

  if (typeof body.currentPassword !== "string" || !(await bcrypt.compare(body.currentPassword, row.password_hash))) {
    return res.status(400).json({ error: "Das aktuelle Passwort ist falsch." });
  }
  const problem = passwordProblem(body.newPassword);
  if (problem) return res.status(400).json({ error: problem });

  const hash = await bcrypt.hash(body.newPassword, 12);
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, row.id);
  res.json({ ok: true });
}));

/* ---------- Tagesbonus & Rangliste ---------- */

app.post("/api/daily", requireAuth, (req, res) => {
  let claimed = false;
  const result = withUser(req.session.userId, (user, t) => {
    const nextAt = user.last_daily_at ? user.last_daily_at + DAILY_COOLDOWN_MS : 0;
    if (t < nextAt) return { reward: 0 };
    const streakAlive = user.last_daily_at && t - user.last_daily_at <= DAILY_STREAK_WINDOW_MS;
    user.daily_streak = streakAlive ? user.daily_streak + 1 : 1;
    user.last_daily_at = t;
    const reward = dailyReward(user.daily_streak);
    user.coins += reward;
    claimed = true;
    return { reward };
  });
  if (!result) return res.status(401).json({ error: "Konto nicht gefunden." });
  if (!claimed) return res.status(409).json({ error: "Der Tagesbonus ist noch nicht wieder verfügbar.", user: result.user });
  res.json(result);
});

app.get("/api/leaderboard", requireAuth, (req, res) => {
  const top = db.prepare(
    "SELECT username, coins FROM users ORDER BY coins DESC, id ASC LIMIT 10"
  ).all().map((row, index) => ({ rank: index + 1, username: row.username, coins: row.coins }));

  const me = getUserRow(req.session.userId);
  const rank = me
    ? db.prepare("SELECT COUNT(*) AS n FROM users WHERE coins > ?").get(me.coins).n + 1
    : null;
  const total = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  res.json({ top, me: me ? { username: me.username, coins: me.coins, rank } : null, total });
});

/* ---------- Pharaoh's Riches ---------- */

app.post("/api/slot/open", requireAuth, (req, res) => {
  const result = withUser(req.session.userId, () => ({}));
  if (!result) return res.status(401).json({ error: "Konto nicht gefunden." });
  res.json({ ...result, slot: slotConfigForClient() });
});

app.post("/api/slot/spin", requireAuth, spinLimiter, (req, res) => {
  let failure = null;
  const result = withUser(req.session.userId, (user, t) => {
    const isFree = user.slot_free_spins > 0;
    if (user.slot_hold_active) {
      failure = "Beende zuerst das Hold-&-Win-Bonusspiel.";
      return;
    }
    if (!isFree && user.coins < SLOT.cost) {
      failure = "Dafür reichen deine Demo-Coins nicht.";
      return;
    }

    if (isFree) user.slot_free_spins -= 1;
    else user.coins -= SLOT.cost;
    user.slot_last_played = t;

    const baseMultiplier = isFree ? freeSpinMultiplier(user.slot_free_spin_progress) : 1;
    if (isFree) user.slot_free_spin_progress += 1;

    const grid = randomGrid();
    const guardianTransforms = transformByGuardians(grid);
    const scatterCount = gridPositions(grid, "anubis").length;
    const chestCount = gridPositions(grid, "chest").length;
    const freeAward = scatterCount >= SLOT.scatterNeed
      ? SLOT.freeAward + (scatterCount - SLOT.scatterNeed) * SLOT.extraScatterSpins
      : 0;
    const cascadeResult = calculateCascades(grid, baseMultiplier);
    const won = cascadeResult.amount;

    user.coins += won;
    user.slot_free_spins += freeAward;
    if (user.slot_free_spins === 0) user.slot_free_spin_progress = 0;
    user.slot_rounds += 1;
    user.slot_last_win = won;
    user.slot_total_winnings += won;
    user.slot_biggest_win = Math.max(user.slot_biggest_win, won);
    db.prepare(`
      INSERT INTO slot_history (user_id, created_at, mode, wager, win, cascades, free_award)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(user.id, t, isFree ? "free" : "paid", isFree ? 0 : SLOT.cost, won, cascadeResult.cascades.length, freeAward);

    const holdTriggered = chestCount >= SLOT.holdNeed && !user.slot_hold_active;
    if (holdTriggered) {
      const positions = Array(9).fill(0);
      let seeded = 0;
      while (seeded < Math.min(chestCount, positions.length)) {
        const index = crypto.randomInt(positions.length);
        if (positions[index]) continue;
        positions[index] = SLOT.holdValues[crypto.randomInt(SLOT.holdValues.length)];
        seeded += 1;
      }
      user.slot_hold_active = 1;
      user.slot_hold_positions = JSON.stringify(positions);
      user.slot_hold_spins = SLOT.holdAttempts;
    }

    return {
      mode: isFree ? "free" : "paid",
      cascades: cascadeResult.cascades,
      finalGrid: cascadeResult.finalGrid,
      multiplier: baseMultiplier,
      won,
      freeAward,
      scatterCount,
      guardianTransforms,
      holdTriggered
    };
  });
  if (!result) return res.status(401).json({ error: "Konto nicht gefunden." });
  if (failure) return res.status(409).json({ error: failure, user: result.user });
  res.json(result);
});

app.post("/api/slot/hold", requireAuth, spinLimiter, (req, res) => {
  let failure = null;
  const result = withUser(req.session.userId, user => {
    if (!user.slot_hold_active) {
      failure = "Es ist gerade kein Hold-&-Win-Bonus aktiv.";
      return;
    }
    const positions = JSON.parse(user.slot_hold_positions || "[]");
    const empty = positions.map((value, index) => value ? -1 : index).filter(index => index >= 0);
    let found = false;
    if (empty.length && crypto.randomInt(100) < SLOT.holdHitChance * 100) {
      const index = empty[crypto.randomInt(empty.length)];
      positions[index] = SLOT.holdValues[crypto.randomInt(SLOT.holdValues.length)];
      user.slot_hold_spins = SLOT.holdAttempts;
      found = true;
    } else {
      user.slot_hold_spins -= 1;
    }

    const ended = !empty.length || positions.every(Boolean) || user.slot_hold_spins <= 0;
    let won = 0;
    if (ended) {
      won = positions.reduce((sum, value) => sum + value, 0);
      if (positions.every(Boolean)) won += 1000;
      user.coins += won;
      user.slot_last_win = won;
      user.slot_total_winnings += won;
      user.slot_biggest_win = Math.max(user.slot_biggest_win, won);
      db.prepare(`
        INSERT INTO slot_history (user_id, created_at, mode, wager, win)
        VALUES (?, ?, 'hold', 0, ?)
      `).run(user.id, Date.now(), won);
      user.slot_hold_active = 0;
      user.slot_hold_positions = "[]";
      user.slot_hold_spins = 0;
    } else {
      user.slot_hold_positions = JSON.stringify(positions);
    }
    return { found, ended, won, spins: user.slot_hold_spins };
  });
  if (!result) return res.status(401).json({ error: "Konto nicht gefunden." });
  if (failure) return res.status(409).json({ error: failure, user: result.user });
  res.json(result);
});

app.get("/api/slot/history", requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT created_at AS createdAt, mode, wager, win, cascades, free_award AS freeAward
    FROM slot_history WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 20
  `).all(req.session.userId);
  res.json({ rows });
});

/* ---------- Fehlerbehandlung ---------- */

app.use("/api", (req, res) => res.status(404).json({ error: "Nicht gefunden." }));

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error && error.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Ungültige Anfrage." });
  }
  console.error(error);
  res.status(500).json({ error: "Interner Serverfehler." });
});

app.use((req, res) => res.status(404).type("text").send("Nicht gefunden."));

const server = app.listen(PORT, HOST, () => {
  console.log(`Pharaoh's Riches läuft auf http://${HOST}:${PORT} (Datenbank: ${DB_PATH})`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
