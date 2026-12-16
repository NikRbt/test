const db = require("../database/db");

const INTEREST_INTERVAL_MS = 10 * 60 * 1000;
const INTEREST_RATE = 0.001; // 0,1 % pro vollständigem 10-Minuten-Intervall

function applyInterest(userId, now = Date.now()) {
  const user = db.prepare("SELECT debt, last_interest_at FROM users WHERE id = ?").get(userId);
  if (!user) throw new Error("Spieler nicht gefunden");

  const intervals = Math.floor((now - user.last_interest_at) / INTEREST_INTERVAL_MS);
  if (intervals <= 0 || user.debt <= 0) return;

  const multiplier = Math.pow(1 + INTEREST_RATE, intervals);
  const nextDebt = Math.ceil(user.debt * multiplier);
  const interest = nextDebt - user.debt;
  const nextInterestAt = user.last_interest_at + intervals * INTEREST_INTERVAL_MS;

  const tx = db.transaction(() => {
    db.prepare("UPDATE users SET debt = ?, last_interest_at = ? WHERE id = ?")
      .run(nextDebt, nextInterestAt, userId);
    db.prepare(`INSERT INTO transactions
      (user_id, type, cash_delta, debt_delta, description, created_at)
      VALUES (?, 'interest', 0, ?, ?, ?)`)
      .run(userId, interest, `Bankzinsen (${intervals} Intervall/e)`, now);
  });
  tx();
}

function repayDebt(userId, requestedAmount) {
  const amount = Math.floor(Number(requestedAmount));
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error("Ungültiger Tilgungsbetrag");
  }

  applyInterest(userId);
  const user = db.prepare("SELECT cash, debt FROM users WHERE id = ?").get(userId);
  const payment = Math.min(amount, user.cash, user.debt);
  if (payment <= 0) throw new Error("Keine Tilgung möglich");

  const tx = db.transaction(() => {
    db.prepare("UPDATE users SET cash = cash - ?, debt = debt - ? WHERE id = ?")
      .run(payment, payment, userId);
    db.prepare(`INSERT INTO transactions
      (user_id, type, cash_delta, debt_delta, description, created_at)
      VALUES (?, 'repayment', ?, ?, 'Schuldentilgung', ?)`)
      .run(userId, -payment, -payment, Date.now());
  });
  tx();
  return { paid: payment };
}

module.exports = { applyInterest, repayDebt, INTEREST_INTERVAL_MS, INTEREST_RATE };
