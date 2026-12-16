const express = require("express");
const db = require("../database/db");
const { applyInterest, repayDebt } = require("../services/bank");
const { addCash } = require("../services/economy");
const { ITEMS, listInventory, buyItem } = require("../services/inventory");
const { getLeaderboard } = require("../services/leaderboard");

const router = express.Router();
const missions = {
  city_delivery: { title: "Express-Lieferung", reward: 1500000, cooldown: 60 * 60 * 1000 },
  street_promo: { title: "Werbeaktion", reward: 900000, cooldown: 30 * 60 * 1000 },
  business_contract: { title: "Kleiner Geschäftsauftrag", reward: 2500000, cooldown: 4 * 60 * 60 * 1000 }
};
const completions = new Map();

function requireUser(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: "Bitte zuerst anmelden." });
  next();
}
function snapshot(userId) {
  applyInterest(userId);
  const user = db.prepare("SELECT id, username, cash, debt, level, xp FROM users WHERE id = ?").get(userId);
  return { ...user, netWorth: user.cash - user.debt };
}

router.use(requireUser);

router.get("/state", (req, res) => {
  const user = snapshot(req.session.userId);
  const properties = db.prepare("SELECT property_key FROM properties WHERE user_id = ?").all(user.id);
  res.json({
    user,
    inventory: listInventory(user.id),
    properties: properties.map(p => p.property_key),
    missions: Object.entries(missions).map(([key, mission]) => ({
      key, ...mission,
      available: Date.now() >= (completions.get(`${user.id}:${key}`) || 0)
    }))
  });
});

router.post("/mission/:key", (req, res) => {
  const mission = missions[req.params.key];
  if (!mission) return res.status(404).json({ error: "Auftrag nicht gefunden." });
  const userId = req.session.userId;
  const completionKey = `${userId}:${req.params.key}`;
  const last = completions.get(completionKey) || 0;
  if (Date.now() < last) return res.status(429).json({ error: "Dieser Auftrag ist noch nicht verfügbar." });
  completions.set(completionKey, Date.now() + mission.cooldown);
  addCash(userId, mission.reward, "mission", `Mission: ${mission.title}`);
  res.json({ ok: true, state: snapshot(userId), reward: mission.reward });
});

router.post("/bank/repay", (req, res) => {
  try {
    const result = repayDebt(req.session.userId, req.body.amount);
    res.json({ ok: true, ...result, state: snapshot(req.session.userId) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.get("/inventory", (req, res) => res.json({ items: listInventory(req.session.userId) }));

router.post("/shop/:key", (req, res) => {
  try {
    const item = buyItem(req.session.userId, req.params.key);
    res.json({ ok: true, item, state: snapshot(req.session.userId), inventory: listInventory(req.session.userId) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.get("/shop", (req, res) => {
  res.json({ items: Object.entries(ITEMS).map(([key, item]) => ({ key, ...item })) });
});

router.get("/leaderboard", (req, res) => res.json({ players: getLeaderboard(20) }));

router.post("/property/:key", (req, res) => {
  const catalog = {
    corner_office: { name: "Corner Office", price: 12000000 },
    metro_cafe: { name: "Metro Café", price: 35000000 }
  };
  const property = catalog[req.params.key];
  if (!property) return res.status(404).json({ error: "Standort nicht verfügbar." });
  try {
    const userId = req.session.userId;
    const tx = db.transaction(() => {
      const owned = db.prepare("SELECT id FROM properties WHERE user_id = ? AND property_key = ?")
        .get(userId, req.params.key);
      if (owned) throw new Error("Du besitzt diesen Standort bereits.");
      const { spendCash } = require("../services/economy");
      spendCash(userId, property.price, "property", `Standort gekauft: ${property.name}`);
      db.prepare("INSERT INTO properties (user_id, property_key, purchased_at) VALUES (?, ?, ?)")
        .run(userId, req.params.key, Date.now());
    });
    tx();
    res.json({ ok: true, state: snapshot(userId) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.get("/transactions", (req, res) => {
  const rows = db.prepare(`
    SELECT type, cash_delta, debt_delta, description, created_at
    FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 30
  `).all(req.session.userId);
  res.json({ transactions: rows });
});

module.exports = router;

