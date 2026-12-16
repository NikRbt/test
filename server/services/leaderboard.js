const db = require("../database/db");
const { applyInterest } = require("./bank");

function getLeaderboard(limit = 20) {
  const users = db.prepare("SELECT id FROM users").all();
  for (const user of users) applyInterest(user.id);

  return db.prepare(`
    SELECT username, cash, debt, (cash - debt) AS net_worth, level, xp
    FROM users
    ORDER BY net_worth DESC, cash DESC
    LIMIT ?
  `).all(limit);
}

module.exports = { getLeaderboard };
