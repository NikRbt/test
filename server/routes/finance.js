const { randomUUID } = require("node:crypto");
const express = require("express");
const db = require("../database/db");
const { normalizeEntry, summarizeEntries } = require("../services/finance");

const router = express.Router();

router.use((req, res, next) => {
  if (!req.session.userId) return res.status(401).json({ error: "Bitte zuerst anmelden." });
  next();
});

function getColumns(userId) {
  return db.prepare(`
    SELECT id, label, field_key AS fieldKey, type, position
    FROM finance_columns WHERE user_id = ? ORDER BY position, id
  `).all(userId);
}

function getEntries(userId) {
  return db.prepare(`
    SELECT id, entry_date AS date, type, category, description,
           amount_cents AS amountCents, custom_data AS customData
    FROM finance_entries WHERE user_id = ? ORDER BY entry_date DESC, id DESC
  `).all(userId).map(entry => {
    let customData = {};
    try { customData = JSON.parse(entry.customData); } catch {}
    return { ...entry, customData };
  });
}

function sendValidationError(res, error) {
  return res.status(400).json({ error: error.message });
}

router.get("/", (req, res) => {
  const entries = getEntries(req.session.userId);
  res.json({ entries, columns: getColumns(req.session.userId), overview: summarizeEntries(entries) });
});

router.post("/entries", (req, res) => {
  let entry;
  try { entry = normalizeEntry(req.body, getColumns(req.session.userId)); }
  catch (error) { return sendValidationError(res, error); }

  const result = db.prepare(`
    INSERT INTO finance_entries
      (user_id, entry_date, type, category, description, amount_cents, custom_data, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    req.session.userId,
    entry.date,
    entry.type,
    entry.category,
    entry.description,
    entry.amountCents,
    JSON.stringify(entry.customData),
    Date.now()
  );
  res.status(201).json({ id: Number(result.lastInsertRowid), ...entry });
});

router.put("/entries/:id", (req, res) => {
  let entry;
  try { entry = normalizeEntry(req.body, getColumns(req.session.userId)); }
  catch (error) { return sendValidationError(res, error); }

  const result = db.prepare(`
    UPDATE finance_entries
    SET entry_date = ?, type = ?, category = ?, description = ?, amount_cents = ?, custom_data = ?
    WHERE id = ? AND user_id = ?
  `).run(
    entry.date,
    entry.type,
    entry.category,
    entry.description,
    entry.amountCents,
    JSON.stringify(entry.customData),
    req.params.id,
    req.session.userId
  );
  if (!result.changes) return res.status(404).json({ error: "Buchung nicht gefunden." });
  res.json({ id: Number(req.params.id), ...entry });
});

router.delete("/entries/:id", (req, res) => {
  const result = db.prepare("DELETE FROM finance_entries WHERE id = ? AND user_id = ?")
    .run(req.params.id, req.session.userId);
  if (!result.changes) return res.status(404).json({ error: "Buchung nicht gefunden." });
  res.json({ ok: true });
});

router.post("/columns", (req, res) => {
  const label = String(req.body.label || "").trim();
  const type = String(req.body.type || "text");
  if (!label || label.length > 40) return res.status(400).json({ error: "Der Spaltenname muss 1 bis 40 Zeichen lang sein." });
  if (!new Set(["text", "number", "date"]).has(type)) return res.status(400).json({ error: "Dieser Spaltentyp wird nicht unterstützt." });

  const slug = label.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const fieldKey = `${slug || "feld"}-${randomUUID().slice(0, 8)}`;
  const position = db.prepare("SELECT COUNT(*) AS count FROM finance_columns WHERE user_id = ?")
    .get(req.session.userId).count;
  const result = db.prepare(`
    INSERT INTO finance_columns (user_id, label, field_key, type, position, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(req.session.userId, label, fieldKey, type, position, Date.now());
  res.status(201).json({ id: Number(result.lastInsertRowid), label, fieldKey, type, position });
});

router.delete("/columns/:id", (req, res) => {
  const column = db.prepare("SELECT field_key FROM finance_columns WHERE id = ? AND user_id = ?")
    .get(req.params.id, req.session.userId);
  if (!column) return res.status(404).json({ error: "Spalte nicht gefunden." });

  const removeColumnValues = db.transaction(() => {
    const entries = db.prepare("SELECT id, custom_data FROM finance_entries WHERE user_id = ?")
      .all(req.session.userId);
    const updateEntry = db.prepare("UPDATE finance_entries SET custom_data = ? WHERE id = ? AND user_id = ?");
    for (const entry of entries) {
      let customData = {};
      try { customData = JSON.parse(entry.custom_data); } catch {}
      delete customData[column.field_key];
      updateEntry.run(JSON.stringify(customData), entry.id, req.session.userId);
    }
    db.prepare("DELETE FROM finance_columns WHERE id = ? AND user_id = ?")
      .run(req.params.id, req.session.userId);
  });
  removeColumnValues();
  res.json({ ok: true });
});

module.exports = router;