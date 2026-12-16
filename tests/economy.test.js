const test = require("node:test");
const assert = require("node:assert/strict");
const { INTEREST_INTERVAL_MS, INTEREST_RATE } = require("../server/services/bank");

test("interest configuration uses ten-minute intervals", () => {
  assert.equal(INTEREST_INTERVAL_MS, 600000);
  assert.equal(INTEREST_RATE, 0.001);
});

test("one interval compounds debt by 0.1 percent", () => {
  const debt = 10_000_000_000;
  const next = Math.ceil(debt * Math.pow(1 + INTEREST_RATE, 1));
  assert.equal(next, 10_010_000_000);
});
