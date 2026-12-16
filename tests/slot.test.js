const test = require("node:test");
const assert = require("node:assert/strict");
const { BET_OPTIONS, COLUMNS, ROWS, createGrid, findWins, resolveSpin } = require("../server/services/slot");

test("slot grid uses six columns and five rows", () => {
  const grid = createGrid(() => 0);
  assert.equal(grid.length, ROWS);
  assert.equal(grid[0].length, COLUMNS);
});

test("five connected matching symbols pay and wilds substitute", () => {
  const grid = Array.from({ length: ROWS }, () => Array(COLUMNS).fill("vault"));
  grid[0].splice(0, 5, "queen", "queen", "wild", "queen", "queen");

  const wins = findWins(grid);
  assert.equal(wins.length, 1);
  assert.equal(wins[0].symbol, "queen");
  assert.equal(wins[0].positions.length, 5);
});

test("diagonal symbols do not count as a cluster", () => {
  const grid = Array.from({ length: ROWS }, () => Array(COLUMNS).fill("vault"));
  for (let index = 0; index < ROWS; index += 1) grid[index][index] = "queen";

  assert.deepEqual(findWins(grid), []);
});

test("three scatter symbols award eight free spins", () => {
  let draws = 0;
  const rng = () => draws++ < 3 ? 53 : 0;
  const spin = resolveSpin({ bet: BET_OPTIONS[0], rng });

  assert.equal(spin.scatterCount, 3);
  assert.equal(spin.freeSpinsAward, 8);
});

test("six kings trigger the mega jackpot at fifty thousand times the bet", () => {
  const spin = resolveSpin({ bet: BET_OPTIONS[3], rng: () => 0 });

  assert.equal(spin.jackpotTier, "MEGA");
  assert.equal(spin.jackpot, BET_OPTIONS[3] * 50000);
  assert.ok(spin.totalWin >= spin.jackpot);
});
