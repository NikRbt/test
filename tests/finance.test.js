const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeEntry, summarizeEntries } = require("../server/services/finance");

test("normalizes user-entered amounts to cents and accepts owned custom columns", () => {
  const entry = normalizeEntry({
    date: "2026-04-03",
    type: "expense",
    category: "  Wohnen ",
    description: " Miete ",
    amount: "845.75",
    customData: { provider: "Hausverwaltung", ignored: "not stored" }
  }, [{ fieldKey: "provider", label: "Anbieter", type: "text" }]);

  assert.deepEqual(entry, {
    date: "2026-04-03",
    type: "expense",
    category: "Wohnen",
    description: "Miete",
    amountCents: 84575,
    customData: { provider: "Hausverwaltung" }
  });
});

test("rejects invalid dates, zero amounts and malformed custom values", () => {
  const base = { date: "2026-02-31", type: "income", category: "Gehalt", amount: 10 };
  assert.throws(() => normalizeEntry(base, []), /gültiges Datum/);
  assert.throws(() => normalizeEntry({ ...base, date: "2026-99-99" }, []), /gültiges Datum/);
  assert.throws(() => normalizeEntry({ ...base, date: "2026-02-28", amount: 0 }, []), /Betrag/);
  assert.throws(() => normalizeEntry({
    ...base,
    date: "2026-02-28",
    customData: { mileage: "viele" }
  }, [{ fieldKey: "mileage", label: "Kilometer", type: "number" }]), /Zahl/);
});

test("summarizes totals, monthly cash flow and expense categories", () => {
  const summary = summarizeEntries([
    { date: "2026-01-03", type: "income", category: "Gehalt", amountCents: 300000 },
    { date: "2026-01-08", type: "expense", category: "Wohnen", amountCents: 90000 },
    { date: "2026-01-12", type: "expense", category: "Essen", amountCents: 25000 },
    { date: "2026-02-01", type: "expense", category: "Wohnen", amountCents: 10000 }
  ]);

  assert.equal(summary.incomeCents, 300000);
  assert.equal(summary.expenseCents, 125000);
  assert.equal(summary.balanceCents, 175000);
  assert.deepEqual(summary.monthly, [
    { month: "2026-01", incomeCents: 300000, expenseCents: 115000 },
    { month: "2026-02", incomeCents: 0, expenseCents: 10000 }
  ]);
  assert.deepEqual(summary.expensesByCategory, [
    { category: "Wohnen", amountCents: 100000 },
    { category: "Essen", amountCents: 25000 }
  ]);
});