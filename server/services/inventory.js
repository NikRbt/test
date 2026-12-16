const db = require("../database/db");
const { spendCash } = require("./economy");

const ITEMS = {
  lucky_charm: { name: "Glücks-Chip", price: 2500000, description: "Kosmetischer Sammler-Gegenstand für den Prototyp." },
  income_badge: { name: "Händler-Abzeichen", price: 5000000, description: "Schaltet später einen Einkommensbonus frei." },
  premium_watch: { name: "Chrono-Uhr", price: 8500000, description: "Seltenes Sammlerstück für dein Inventar." }
};

function listInventory(userId) {
  return db.prepare(`
    SELECT i.item_key, i.quantity, i.id
    FROM inventory i WHERE i.user_id = ? ORDER BY i.id
  `).all(userId).map(row => ({ ...ITEMS[row.item_key], key: row.item_key, quantity: row.quantity }));
}

function buyItem(userId, key) {
  const item = ITEMS[key];
  if (!item) throw new Error("Gegenstand nicht verfügbar");
  const existing = db.prepare("SELECT quantity FROM inventory WHERE user_id = ? AND item_key = ?")
    .get(userId, key);
  if (existing) throw new Error("Du besitzt diesen Gegenstand bereits");

  const tx = db.transaction(() => {
    spendCash(userId, item.price, "purchase", `Gadget gekauft: ${item.name}`);
    db.prepare("INSERT INTO inventory (user_id, item_key, quantity) VALUES (?, ?, 1)")
      .run(userId, key);
  });
  tx();
  return item;
}

module.exports = { ITEMS, listInventory, buyItem };
