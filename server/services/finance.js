function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function normalizeEntry(input, columns) {
  const date = String(input.date || "");
  const type = String(input.type || "");
  const category = String(input.category || "").trim();
  const description = String(input.description || "").trim();
  const amount = Number(input.amount);

  if (!validDate(date)) throw new Error("Bitte ein gültiges Datum angeben.");
  if (type !== "income" && type !== "expense") throw new Error("Bitte Einnahme oder Ausgabe auswählen.");
  if (!category || category.length > 80) throw new Error("Die Kategorie muss 1 bis 80 Zeichen lang sein.");
  if (description.length > 300) throw new Error("Die Beschreibung darf höchstens 300 Zeichen lang sein.");
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000_000) {
    throw new Error("Der Betrag muss größer als 0 und höchstens 1 Milliarde sein.");
  }

  const supplied = input.customData && typeof input.customData === "object" && !Array.isArray(input.customData)
    ? input.customData
    : {};
  const customData = {};

  for (const column of columns) {
    const raw = supplied[column.fieldKey];
    if (raw === undefined || raw === null || raw === "") continue;
    if (column.type === "number") {
      const value = Number(raw);
      if (!Number.isFinite(value)) throw new Error(`"${column.label}" muss eine Zahl sein.`);
      customData[column.fieldKey] = value;
    } else {
      const value = String(raw).trim();
      if (value.length > 500) throw new Error(`"${column.label}" darf höchstens 500 Zeichen enthalten.`);
      if (column.type === "date" && !validDate(value)) throw new Error(`"${column.label}" muss ein gültiges Datum sein.`);
      customData[column.fieldKey] = value;
    }
  }

  return {
    date,
    type,
    category,
    description,
    amountCents: Math.round(amount * 100),
    customData
  };
}

function summarizeEntries(entries) {
  const monthly = new Map();
  const categories = new Map();
  let incomeCents = 0;
  let expenseCents = 0;

  for (const entry of entries) {
    const month = entry.date.slice(0, 7);
    const period = monthly.get(month) || { month, incomeCents: 0, expenseCents: 0 };
    if (entry.type === "income") {
      incomeCents += entry.amountCents;
      period.incomeCents += entry.amountCents;
    } else {
      expenseCents += entry.amountCents;
      period.expenseCents += entry.amountCents;
      categories.set(entry.category, (categories.get(entry.category) || 0) + entry.amountCents);
    }
    monthly.set(month, period);
  }

  return {
    incomeCents,
    expenseCents,
    balanceCents: incomeCents - expenseCents,
    monthly: [...monthly.values()].sort((a, b) => a.month.localeCompare(b.month)),
    expensesByCategory: [...categories.entries()]
      .map(([category, amountCents]) => ({ category, amountCents }))
      .sort((a, b) => b.amountCents - a.amountCents)
  };
}

module.exports = { normalizeEntry, summarizeEntries };