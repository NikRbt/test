const { randomInt } = require("node:crypto");

const COLUMNS = 6;
const ROWS = 5;
const MAX_CASCADES = 6;
const FREE_SPINS_PER_TRIGGER = 8;
const BET_OPTIONS = [25000, 50000, 100000, 250000];
const PAYING_SYMBOLS = ["king", "queen", "city", "diamond", "chip"];
const PAYTABLE = {
  king: { 5: 30, 6: 70, 7: 160 },
  queen: { 5: 12, 6: 28, 7: 65 },
  city: { 5: 5, 6: 12, 7: 30 },
  diamond: { 5: 4, 6: 10, 7: 24 },
  chip: { 5: 3, 6: 8, 7: 20 }
};
const SYMBOL_WEIGHTS = [
  ["king", 2],
  ["queen", 5],
  ["city", 14],
  ["diamond", 12],
  ["chip", 16],
  ["wild", 4],
  ["scatter", 2],
  ["multiplier", 3],
  ["vault", 3]
];
const WEIGHT_TOTAL = SYMBOL_WEIGHTS.reduce((total, [, weight]) => total + weight, 0);

function randomSymbol(rng = randomInt) {
  let roll = rng(WEIGHT_TOTAL);
  for (const [symbol, weight] of SYMBOL_WEIGHTS) {
    if (roll < weight) return symbol;
    roll -= weight;
  }
  throw new Error("Slot-Symbol konnte nicht gezogen werden.");
}

function createGrid(rng = randomInt) {
  return Array.from({ length: ROWS }, () =>
    Array.from({ length: COLUMNS }, () => randomSymbol(rng))
  );
}

function findWins(grid) {
  const wins = [];
  const claimedWilds = new Set();
  const neighbors = [[-1, 0], [1, 0], [0, -1], [0, 1]];

  for (const symbol of PAYING_SYMBOLS) {
    const visited = new Set();
    for (let row = 0; row < ROWS; row += 1) {
      for (let column = 0; column < COLUMNS; column += 1) {
        const start = row * COLUMNS + column;
        if (visited.has(start) || (grid[row][column] !== symbol && grid[row][column] !== "wild")) continue;

        const queue = [[row, column]];
        const positions = [];
        visited.add(start);
        for (let cursor = 0; cursor < queue.length; cursor += 1) {
          const [currentRow, currentColumn] = queue[cursor];
          const index = currentRow * COLUMNS + currentColumn;
          if (grid[currentRow][currentColumn] === "wild" && claimedWilds.has(index)) continue;
          positions.push(index);

          for (const [rowOffset, columnOffset] of neighbors) {
            const nextRow = currentRow + rowOffset;
            const nextColumn = currentColumn + columnOffset;
            const nextIndex = nextRow * COLUMNS + nextColumn;
            if (
              nextRow >= 0 && nextRow < ROWS &&
              nextColumn >= 0 && nextColumn < COLUMNS &&
              !visited.has(nextIndex) &&
              (grid[nextRow][nextColumn] === symbol || (grid[nextRow][nextColumn] === "wild" && !claimedWilds.has(nextIndex)))
            ) {
              visited.add(nextIndex);
              queue.push([nextRow, nextColumn]);
            }
          }
        }

        const hasNaturalSymbol = positions.some(index => grid[Math.floor(index / COLUMNS)][index % COLUMNS] === symbol);
        if (positions.length >= 5 && hasNaturalSymbol) {
          for (const index of positions) {
            if (grid[Math.floor(index / COLUMNS)][index % COLUMNS] === "wild") claimedWilds.add(index);
          }
          wins.push({ symbol, positions });
        }
      }
    }
  }
  return wins;
}

function collapseGrid(grid, positions, rng = randomInt) {
  const cleared = new Set(positions);
  const columns = Array.from({ length: COLUMNS }, (_, column) => {
    const remaining = grid
      .map((row, rowIndex) => ({ symbol: row[column], index: rowIndex * COLUMNS + column }))
      .filter(cell => !cleared.has(cell.index))
      .map(cell => cell.symbol);
    const fillers = Array.from({ length: ROWS - remaining.length }, () => randomSymbol(rng));
    return [...fillers, ...remaining];
  });
  return Array.from({ length: ROWS }, (_, row) =>
    Array.from({ length: COLUMNS }, (_, column) => columns[column][row])
  );
}

function countSymbol(grid, symbol) {
  return grid.reduce((total, row) => total + row.filter(cell => cell === symbol).length, 0);
}

function payoutMultiplier(symbol, count) {
  const tier = count >= 7 ? 7 : count;
  return PAYTABLE[symbol][tier] || 0;
}

function resolveSpin({ bet, multiplier = 1, rng = randomInt }) {
  const initialGrid = createGrid(rng);
  const kingCount = countSymbol(initialGrid, "king");
  const scatterCount = countSymbol(initialGrid, "scatter");
  const vaultCount = countSymbol(initialGrid, "vault");
  const multiplierCount = countSymbol(initialGrid, "multiplier");
  const spinMultiplier = Math.min(10, multiplier + Math.max(0, multiplierCount - 2));
  const jackpot = kingCount >= 6
    ? bet * 50000
    : kingCount >= 5 ? bet * 5000 : 0;
  const vaultBonus = vaultCount >= 3 ? bet * 50 * spinMultiplier : 0;
  const freeSpinsAward = scatterCount >= 3
    ? FREE_SPINS_PER_TRIGGER + (scatterCount - 3) * 2
    : 0;

  let grid = initialGrid;
  let totalWin = jackpot + vaultBonus;
  const cascades = [];
  for (let cascade = 0; cascade < MAX_CASCADES; cascade += 1) {
    const wins = findWins(grid);
    if (!wins.length) break;

    const paidWins = wins.map(win => ({
      ...win,
      count: win.positions.length,
      amount: bet * payoutMultiplier(win.symbol, win.positions.length) * spinMultiplier
    }));
    const positions = [...new Set(paidWins.flatMap(win => win.positions))];
    const nextGrid = collapseGrid(grid, positions, rng);
    const winAmount = paidWins.reduce((sum, win) => sum + win.amount, 0);
    totalWin += winAmount;
    cascades.push({ grid, wins: paidWins, nextGrid, multiplier: spinMultiplier, winAmount });
    grid = nextGrid;
  }

  return {
    initialGrid,
    finalGrid: grid,
    cascades,
    totalWin,
    jackpot,
    jackpotTier: kingCount >= 6 ? "MEGA" : kingCount >= 5 ? "GRAND" : null,
    freeSpinsAward,
    scatterCount,
    multiplierCount,
    spinMultiplier,
    vaultBonus,
    vaultCount
  };
}

module.exports = {
  BET_OPTIONS,
  COLUMNS,
  ROWS,
  createGrid,
  findWins,
  resolveSpin
};
