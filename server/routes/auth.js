const express = require("express");
const bcrypt = require("bcryptjs");
const db = require("../database/db");
const { applyInterest } = require("../services/bank");

const router = express.Router();

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    cash: user.cash,
    debt: user.debt,
    level: user.level,
    xp: user.xp,
    netWorth: user.cash - user.debt
  };
}

router.post("/register", async (req, res) => {
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "");
  if (!/^[a-zA-Z0-9_]{3,18}$/.test(username)) {
    return res.status(400).json({ error: "Benutzername: 3–18 Zeichen, nur Buchstaben, Zahlen und _." });
  }
  if (password.length < 8 || password.length > 72) {
    return res.status(400).json({ error: "Das Passwort muss 8–72 Zeichen lang sein." });
  }

  try {
    const hash = await bcrypt.hash(password, 12);
    const now = Date.now();
    const result = db.prepare(`
      INSERT INTO users (username, password_hash, cash, debt, level, xp, last_interest_at, created_at)
      VALUES (?, ?, 25000000, 10000000000, 1, 0, ?, ?)
    `).run(username, hash, now, now);
    req.session.userId = Number(result.lastInsertRowid);
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.session.userId);
    res.status(201).json({ user: publicUser(user) });
  } catch (error) {
    if (String(error.message).includes("UNIQUE")) {
      return res.status(409).json({ error: "Dieser Benutzername ist bereits vergeben." });
    }
    res.status(500).json({ error: "Registrierung fehlgeschlagen." });
  }
});

router.post("/login", async (req, res) => {
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "");
  const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username);
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: "Benutzername oder Passwort falsch." });
  }
  req.session.userId = user.id;
  applyInterest(user.id);
  res.json({ user: publicUser(db.prepare("SELECT * FROM users WHERE id = ?").get(user.id)) });
});

router.post("/logout", (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

router.get("/me", (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: "Nicht angemeldet" });
  applyInterest(req.session.userId);
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.session.userId);
  res.json({ user: publicUser(user) });
});

module.exports = router;
