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
const MINT_OFFLINE_CAP_SECONDS = 8 * 60 * 60;
const DAILY_BASE = 100;
const DAILY_STREAK_STEP = 25;
const DAILY_STREAK_MAX_STEPS = 6;
const DAILY_COOLDOWN_MS = 20 * 60 * 60 * 1000;
const DAILY_STREAK_WINDOW_MS = 48 * 60 * 60 * 1000;

const SLOT = {
  cost: 20,
  giftAfterMs: 30 * 60 * 1000,
  giftFreeSpins: 3,
  bonusMultiplier: 2,
  moonNeed: 6,
  freeAward: 3,
  bonusNeed: 10,
  bonusAward: 2,
  symbols: [
    { id: "mira", role: "regular", weight: 20, payout: 34 },
    { id: "ori", role: "regular", weight: 20, payout: 26 },
    { id: "vela", role: "regular", weight: 20, payout: 20 },
    { id: "moon", role: "free", weight: 8 },
    { id: "elder", role: "bonus", weight: 3 }
  ]
};
const SLOT_TOTAL_WEIGHT = SLOT.symbols.reduce((sum, s) => sum + s.weight, 0);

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
`);

// Einfache Migration: fehlende Spalten ergänzen (alte fettcoin.db bleibt nutzbar).
const existingColumns = new Set(db.prepare("PRAGMA table_info(users)").all().map(c => c.name));
const wantedColumns = [
  ["username", "TEXT"],
  ["mint_level", "INTEGER NOT NULL DEFAULT 0"],
  ["mint_updated_at", "INTEGER NOT NULL DEFAULT 0"],
  ["slot_free_spins", "INTEGER NOT NULL DEFAULT 0"],
  ["slot_bonus_spins", "INTEGER NOT NULL DEFAULT 0"],
  ["slot_bonus_progress", "INTEGER NOT NULL DEFAULT 0"],
  ["slot_last_played", "INTEGER NOT NULL DEFAULT 0"],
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

function mintCost(level) {
  return Math.floor(35 * Math.pow(1.72, level));
}

function dailyReward(streak) {
  return DAILY_BASE + DAILY_STREAK_STEP * Math.min(Math.max(streak - 1, 0), DAILY_STREAK_MAX_STEPS);
}

function getUserRow(id) {
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id);
}

// Offline-Produktion der Münzmanufaktur gutschreiben (Zeit wird serverseitig gemessen).
function settleMint(user, t) {
  if (!user.mint_updated_at) {
    user.mint_updated_at = t;
    return;
  }
  const rawSeconds = Math.max(0, Math.floor((t - user.mint_updated_at) / 1000));
  if (rawSeconds === 0) return;
  const seconds = Math.min(MINT_OFFLINE_CAP_SECONDS, rawSeconds);
  user.coins += user.mint_level * seconds;
  user.mint_updated_at = rawSeconds > MINT_OFFLINE_CAP_SECONDS ? t : user.mint_updated_at + rawSeconds * 1000;
}

function saveUser(user) {
  db.prepare(`
    UPDATE users SET
      coins = ?, mint_level = ?, mint_updated_at = ?,
      slot_free_spins = ?, slot_bonus_spins = ?, slot_bonus_progress = ?, slot_last_played = ?,
      daily_streak = ?, last_daily_at = ?
    WHERE id = ?
  `).run(
    user.coins, user.mint_level, user.mint_updated_at,
    user.slot_free_spins, user.slot_bonus_spins, user.slot_bonus_progress, user.slot_last_played,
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
    mintLevel: user.mint_level,
    mintUpgradeCost: mintCost(user.mint_level),
    freeSpins: user.slot_free_spins,
    bonusSpins: user.slot_bonus_spins,
    bonusProgress: user.slot_bonus_progress,
    slotLastPlayed: user.slot_last_played,
    dailyStreak: streakAlive ? user.daily_streak : 0,
    dailyAvailable: t >= nextDailyAt,
    dailyReward: dailyReward(nextStreak),
    nextDailyAt,
    serverTime: t
  };
}

// Führt eine Aktion atomar für einen Spieler aus: laden, Produktion gutschreiben, ändern, speichern.
function withUser(userId, action) {
  const run = db.transaction(() => {
    const user = getUserRow(userId);
    if (!user) return null;
    const t = Date.now();
    settleMint(user, t);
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
    if (roll < 0) return symbol;
  }
  return SLOT.symbols[0];
}

function calculateSlotWin(grid, multiplier) {
  let amount = 0;
  const wins = [];
  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column <= 1; column += 1) {
      const first = grid[row][column];
      if (first.role !== "regular") continue;
      let matches = 1;
      while (column + matches < 4 && grid[row][column + matches].id === first.id) matches += 1;
      if (matches >= 3) {
        const lineWin = first.payout * (matches === 4 ? 2 : 1) * multiplier;
        amount += lineWin;
        wins.push({ row, start: column, length: matches, id: first.id, amount: lineWin });
        break;
      }
    }
  }
  return { amount, wins };
}

function slotConfigForClient() {
  return {
    cost: SLOT.cost,
    moonNeed: SLOT.moonNeed,
    freeAward: SLOT.freeAward,
    bonusNeed: SLOT.bonusNeed,
    bonusAward: SLOT.bonusAward,
    bonusMultiplier: SLOT.bonusMultiplier,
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
const pressLimiter = rateLimit({
  windowMs: 1000, max: 15, key: "user",
  message: "Nicht so schnell."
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
  "/style.css": "style.css"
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
      "INSERT INTO users (email, username, password_hash, coins, mint_updated_at) VALUES (?, ?, ?, ?, ?)"
    ).run(email, username, hash, START_COINS, Date.now()).lastInsertRowid;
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

/* ---------- Münzmanufaktur ---------- */

app.post("/api/mint/press", requireAuth, pressLimiter, (req, res) => {
  const result = withUser(req.session.userId, user => { user.coins += 1; });
  if (!result) return res.status(401).json({ error: "Konto nicht gefunden." });
  res.json(result);
});

app.post("/api/mint/upgrade", requireAuth, (req, res) => {
  let bought = false;
  const result = withUser(req.session.userId, user => {
    const price = mintCost(user.mint_level);
    if (user.coins < price) return;
    user.coins -= price;
    user.mint_level += 1;
    bought = true;
  });
  if (!result) return res.status(401).json({ error: "Konto nicht gefunden." });
  if (!bought) return res.status(409).json({ error: "Dafür reichen deine Demo-Coins noch nicht.", user: result.user });
  res.json(result);
});

/* ---------- Sternenlauf (Slot) ---------- */

app.post("/api/slot/open", requireAuth, (req, res) => {
  let gifted = false;
  const result = withUser(req.session.userId, (user, t) => {
    if (user.slot_last_played && t - user.slot_last_played > SLOT.giftAfterMs) {
      user.slot_free_spins = Math.max(user.slot_free_spins, SLOT.giftFreeSpins);
      user.slot_last_played = t;
      gifted = true;
    }
  });
  if (!result) return res.status(401).json({ error: "Konto nicht gefunden." });
  res.json({ ...result, gifted, slot: slotConfigForClient() });
});

app.post("/api/slot/spin", requireAuth, spinLimiter, (req, res) => {
  let failure = null;
  const result = withUser(req.session.userId, (user, t) => {
    const isFree = user.slot_free_spins > 0;
    const isBonus = !isFree && user.slot_bonus_spins > 0;
    const paid = !isFree && !isBonus;
    if (paid && user.coins < SLOT.cost) {
      failure = "Dafür reichen deine Demo-Coins nicht.";
      return;
    }

    if (isFree) user.slot_free_spins -= 1;
    if (isBonus) user.slot_bonus_spins -= 1;
    if (paid) user.coins -= SLOT.cost;
    user.slot_last_played = t;

    const grid = Array.from({ length: 4 }, () => Array.from({ length: 4 }, randomSymbol));
    const multiplier = isBonus ? SLOT.bonusMultiplier : 1;
    const won = calculateSlotWin(grid, multiplier);
    const cells = grid.flat();
    const moonCount = cells.filter(s => s.role === "free").length;
    const elderCount = cells.filter(s => s.role === "bonus").length;

    const freeAward = moonCount >= SLOT.moonNeed ? SLOT.freeAward : 0;
    const bonusAward = user.slot_bonus_progress + elderCount >= SLOT.bonusNeed ? SLOT.bonusAward : 0;

    user.coins += won.amount;
    user.slot_free_spins += freeAward;
    user.slot_bonus_spins += bonusAward;
    user.slot_bonus_progress = bonusAward
      ? 0
      : Math.min(SLOT.bonusNeed - 1, user.slot_bonus_progress + elderCount);

    return {
      mode: isFree ? "free" : isBonus ? "bonus" : "paid",
      grid: grid.map(row => row.map(s => s.id)),
      wins: won.wins,
      won: won.amount,
      freeAward,
      bonusAward,
      elderCount,
      moonCount
    };
  });
  if (!result) return res.status(401).json({ error: "Konto nicht gefunden." });
  if (failure) return res.status(409).json({ error: failure, user: result.user });
  res.json(result);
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
  console.log(`Fettcoin läuft auf http://${HOST}:${PORT} (Datenbank: ${DB_PATH})`);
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
