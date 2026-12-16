const db = require("../database/db");
const { applyInterest } = require("./bank");

function addCash(userId, amount, type, description) {
  const value = Math.floor(Number(amount));
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error("Ungültiger Betrag");

  applyInterest(userId);
  const tx = db.transaction(() => {
    const user = db.prepare("SELECT id FROM users WHERE id = ?").get(userId);
    if (!user) throw new Error("Spieler nicht gefunden");
    db.prepare("UPDATE users SET cash = cash + ?, xp = xp + 10 WHERE id = ?")
      .run(value, userId);
    db.prepare(`INSERT INTO transactions
      (user_id, type, cash_delta, debt_delta, description, created_at)
      VALUES (?, ?, ?, 0, ?, ?)`)
      .run(userId, type, value, description, Date.now());
  });
  tx();
  return { earned: value };
}

function spendCash(userId, amount, type, description) {
  const value = Math.floor(Number(amount));
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error("Ungültiger Betrag");

  applyInterest(userId);
  const tx = db.transaction(() => {
    const user = db.prepare("SELECT cash FROM users WHERE id = ?").get(userId);
    if (!user || user.cash < value) throw new Error("Nicht genügend Guthaben");
    db.prepare("UPDATE users SET cash = cash - ? WHERE id = ?").run(value, userId);
    db.prepare(`INSERT INTO transactions
      (user_id, type, cash_delta, debt_delta, description, created_at)
      VALUES (?, ?, ?, 0, ?, ?)`)
      .run(userId, type, -value, description, Date.now());
  });
  tx();
  return { spent: value };
}

module.exports = { addCash, spendCash };
