const express = require("express");
const db = require("../database/db");
const { applyInterest, repayDebt } = require("../services/bank");
const { addCash, spendCash } = require("../services/economy");
const { ITEMS, listInventory, buyItem } = require("../services/inventory");
const { getLeaderboard } = require("../services/leaderboard");
const { BET_OPTIONS, createGrid, resolveSpin } = require("../services/slot");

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
function slotProgress(userId) {
  db.prepare("INSERT OR IGNORE INTO slot_progress (user_id) VALUES (?)").run(userId);
  return db.prepare("SELECT free_spins, free_multiplier, free_spins_played, free_bet FROM slot_progress WHERE user_id = ?")
    .get(userId);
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

router.get("/slot", (req, res) => {
  const userId = req.session.userId;
  const progress = slotProgress(userId);
  res.json({
    user: snapshot(userId),
    slot: { ...progress, betOptions: BET_OPTIONS, previewGrid: createGrid() }
  });
});

router.post("/slot/spin", (req, res) => {
  const requestedBet = Number(req.body && req.body.bet);
  if (!BET_OPTIONS.includes(requestedBet)) {
    return res.status(400).json({ error: "Bitte wähle einen gültigen Einsatz." });
  }

  const userId = req.session.userId;
  try {
    const result = db.transaction(() => {
      applyInterest(userId);
      const progress = slotProgress(userId);
      const isFreeSpin = progress.free_spins > 0;
      const bet = isFreeSpin ? progress.free_bet : requestedBet;

      if (!isFreeSpin) {
        spendCash(userId, bet, "slot_bet", "Einsatz: The Grand");
      }

      const spin = resolveSpin({
        bet,
        multiplier: isFreeSpin ? progress.free_multiplier : 1
      });
      if (spin.totalWin > 0) {
        addCash(userId, spin.totalWin, spin.jackpot ? "slot_jackpot" : "slot_win",
          spin.jackpot ? `${spin.jackpotTier}-Jackpot: The Grand` : "Gewinn: The Grand");
      }

      let freeSpins = Math.max(0, progress.free_spins - (isFreeSpin ? 1 : 0));
      let freeMultiplier = progress.free_multiplier;
      let freeSpinsPlayed = progress.free_spins_played + (isFreeSpin ? 1 : 0);
      let freeBet = isFreeSpin ? progress.free_bet : 0;

      if (isFreeSpin && freeSpinsPlayed % 3 === 0) {
        freeMultiplier = Math.min(5, freeMultiplier + 1);
      }
      if (spin.freeSpinsAward > 0) {
        if (freeSpins === 0) {
          freeMultiplier = 2;
          freeSpinsPlayed = 0;
          freeBet = bet;
        }
        freeSpins += spin.freeSpinsAward;
      }
      if (freeSpins === 0) {
        freeMultiplier = 1;
        freeSpinsPlayed = 0;
        freeBet = 0;
      }
      db.prepare(`
        UPDATE slot_progress
        SET free_spins = ?, free_multiplier = ?, free_spins_played = ?, free_bet = ?
        WHERE user_id = ?
      `).run(freeSpins, freeMultiplier, freeSpinsPlayed, freeBet, userId);

      return {
        user: snapshot(userId),
        slot: slotProgress(userId),
        bet,
        isFreeSpin,
        ...spin
      };
    })();
    res.json(result);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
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

