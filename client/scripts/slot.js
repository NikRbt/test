const COLUMNS = 6;
const ROWS = 5;
const SYMBOLS = [
  { id: "king", name: "Der König", label: "KING", role: "royal" },
  { id: "queen", name: "Die Königin", label: "QUEEN", role: "royal" },
  { id: "city", name: "Die Skyline", label: "CITY", role: "regular" },
  { id: "diamond", name: "Diamant", label: "GEM", role: "regular" },
  { id: "chip", name: "Casino-Chip", label: "CHIP", role: "regular" },
  { id: "wild", name: "Wild Joker", label: "WILD", role: "wild" },
  { id: "scatter", name: "Freispiel-Stern", label: "FREE", role: "scatter" },
  { id: "multiplier", name: "Multiplikator", label: "×", role: "multiplier" },
  { id: "vault", name: "Tresor-Bonus", label: "BONUS", role: "bonus" }
];
const SYMBOL_BY_ID = Object.fromEntries(SYMBOLS.map(symbol => [symbol.id, symbol]));

const sleep = duration => new Promise(resolve => window.setTimeout(resolve, duration));

export function initSlot({ api, money, onUser, toast }) {
  let spriteLoaded = false;
  let busy = false;
  let currentUser = null;
  let slot = null;
  let selectedBet = 250000;
  let soundEnabled = true;
  let audioContext = null;

  function characterArt(id) {
    const symbol = SYMBOL_BY_ID[id] ? id : "city";
    return `<svg viewBox="0 0 128 128" aria-hidden="true" focusable="false"><use href="#${symbol}"></use></svg>`;
  }

  async function loadSprite() {
    if (spriteLoaded) return;
    const response = await fetch("/assets/slot-symbols.svg", { credentials: "same-origin" });
    if (!response.ok) throw new Error("Die Casino-Symbole konnten nicht geladen werden.");
    const source = new DOMParser().parseFromString(await response.text(), "image/svg+xml");
    if (source.querySelector("parsererror")) throw new Error("Die Casino-Symbole sind beschädigt.");

    const missing = SYMBOLS.filter(symbol => !source.querySelector(`symbol#${symbol.id}`));
    if (missing.length) throw new Error(`Casino-Symbole fehlen: ${missing.map(symbol => symbol.id).join(", ")}`);
    const definitions = Array.from(source.documentElement.children)
      .filter(element => element.localName === "defs")
      .map(element => document.importNode(element, true));
    if (!definitions.length) throw new Error("Die Casino-Symbole enthalten keine Bilddefinitionen.");
    document.querySelector("#slot-sprite-host").replaceChildren(...definitions);
    spriteLoaded = true;
  }

  function safeGrid(grid) {
    return Array.from({ length: ROWS }, (_, row) =>
      Array.from({ length: COLUMNS }, (_, column) => {
        const id = grid && grid[row] && grid[row][column];
        return SYMBOL_BY_ID[id] ? id : "city";
      })
    );
  }

  function cellMarkup(id, position, wins = new Set(), reveal = false) {
    const symbol = SYMBOL_BY_ID[id] || SYMBOL_BY_ID.city;
    const winning = wins.has(position);
    return `<div class="slot-cell symbol-${symbol.id} role-${symbol.role}${winning ? " slot-winning" : ""}${reveal ? " slot-reveal" : ""}" data-position="${position}" role="img" aria-label="${symbol.name}">
      <span class="slot-symbol-art">${characterArt(symbol.id)}</span><strong>${symbol.label}</strong>
    </div>`;
  }

  function boardMarkup(grid, winningPositions = [], reveal = false) {
    const normalized = safeGrid(grid);
    const wins = new Set(winningPositions);
    return Array.from({ length: COLUMNS }, (_, column) => {
      const cells = normalized.map((row, rowIndex) =>
        cellMarkup(row[column], rowIndex * COLUMNS + column, wins, reveal)
      ).join("");
      return `<div class="slot-reel" data-reel="${column}"><div class="slot-reel-track">${cells}</div></div>`;
    }).join("");
  }

  function renderBoard(grid, winningPositions = [], reveal = false) {
    document.querySelector("#slot-board").innerHTML = boardMarkup(grid, winningPositions, reveal);
  }

  function renderLegend() {
    document.querySelector("#slot-legend").innerHTML = SYMBOLS.map(symbol => `
      <div class="slot-legend-item role-${symbol.role}">
        <span>${characterArt(symbol.id)}</span><b>${symbol.name}</b>
      </div>
    `).join("");
  }

  function updateReadouts(lastWin = null) {
    const freeSpins = slot ? slot.free_spins : 0;
    const activeBet = freeSpins ? slot.free_bet : selectedBet;
    document.querySelector("#slot-free-count").textContent = String(freeSpins);
    document.querySelector("#slot-multiplier").textContent = `×${freeSpins ? slot.free_multiplier : 1}`;
    document.querySelector("#slot-jackpot").textContent = money(activeBet * 50000);
    if (lastWin !== null) document.querySelector("#slot-last-win").textContent = money(lastWin);

    document.querySelectorAll("[data-bet]").forEach(button => {
      button.classList.toggle("selected", Number(button.dataset.bet) === selectedBet);
      button.disabled = busy || freeSpins > 0;
    });
    const canAfford = freeSpins > 0 || (currentUser && currentUser.cash >= selectedBet);
    const spinButton = document.querySelector("#slot-spin");
    spinButton.disabled = busy || !canAfford;
    spinButton.classList.toggle("is-spinning", busy);
    spinButton.setAttribute("aria-busy", String(busy));
    spinButton.querySelector(".spin-label").textContent = busy
      ? "DREHT …"
      : freeSpins ? `FREISPIEL · ×${slot.free_multiplier}` : "DREHEN";
    document.querySelector("#slot-win-total").textContent = busy
      ? "VIEL GLÜCK"
      : freeSpins ? "FREISPIEL BEREIT" : "BEREIT";
  }

  function setResult(message, winText = "") {
    document.querySelector("#slot-result").textContent = message;
    document.querySelector("#slot-win-total").textContent = winText || "BEREIT";
  }

  function updateSoundButton() {
    const button = document.querySelector("#slot-sound-toggle");
    button.textContent = soundEnabled ? "♫" : "♪";
    button.setAttribute("aria-label", soundEnabled ? "Soundeffekte ausschalten" : "Soundeffekte einschalten");
    button.setAttribute("aria-pressed", String(soundEnabled));
  }

  function playTone(frequency, duration = 0.08, type = "sine", volume = 0.025, delay = 0) {
    if (!soundEnabled) return;
    const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextConstructor) {
      soundEnabled = false;
      updateSoundButton();
      toast("Dein Browser unterstützt keine Soundeffekte.", true);
      return;
    }

    try {
      if (!audioContext) audioContext = new AudioContextConstructor();
      const startsAt = audioContext.currentTime + delay;
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, startsAt);
      gain.gain.setValueAtTime(volume, startsAt);
      gain.gain.exponentialRampToValueAtTime(0.001, startsAt + duration);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start(startsAt);
      oscillator.stop(startsAt + duration);
    } catch (error) {
      soundEnabled = false;
      updateSoundButton();
      toast(`Soundeffekt nicht verfügbar: ${error.message}`, true);
    }
  }

  function randomSymbol() {
    return SYMBOLS[Math.floor(Math.random() * SYMBOLS.length)].id;
  }

  function startSpinAnimation() {
    const board = document.querySelector("#slot-board");
    board.classList.add("slot-spinning");
    board.querySelectorAll(".slot-reel").forEach((reel, column) => {
      const track = reel.querySelector(".slot-reel-track");
      const fillers = Array.from({ length: ROWS }, (_, row) =>
        cellMarkup(randomSymbol(), row * COLUMNS + column)
      ).join("");
      track.innerHTML = `${fillers}${fillers}`;
      track.style.animationDelay = `${column * -55}ms`;
      reel.classList.add("is-spinning");
    });
  }

  async function stopSpinAnimation(grid) {
    const board = document.querySelector("#slot-board");
    const normalized = safeGrid(grid);
    const reels = Array.from(board.querySelectorAll(".slot-reel"));
    for (let column = 0; column < reels.length; column += 1) {
      const reel = reels[column];
      reel.classList.remove("is-spinning");
      const track = reel.querySelector(".slot-reel-track");
      track.style.animationDelay = "";
      track.innerHTML = normalized.map((row, rowIndex) =>
        cellMarkup(row[column], rowIndex * COLUMNS + column)
      ).join("");
      playTone(270 + column * 48, 0.07, "triangle", 0.018);
      if (column < reels.length - 1) await sleep(85);
    }
    board.classList.remove("slot-spinning");
  }

  function showFeature(symbolId, title, caption, kind) {
    const frame = document.querySelector(".slot-board-frame");
    frame.querySelector(".slot-event")?.remove();
    const event = document.createElement("div");
    event.className = `slot-event ${kind}`;
    const art = document.createElement("span");
    art.className = "slot-event-art";
    art.innerHTML = characterArt(symbolId);
    const heading = document.createElement("strong");
    heading.textContent = title;
    const description = document.createElement("small");
    description.textContent = caption;
    event.append(art, heading, description);
    frame.append(event);
    window.setTimeout(() => event.remove(), 2200);
  }

  async function load() {
    try {
      await loadSprite();
      const data = await api("/api/game/slot");
      currentUser = data.user;
      slot = data.slot;
      if (slot.free_spins > 0) selectedBet = slot.free_bet;
      onUser(currentUser);
      renderLegend();
      renderBoard(slot.previewGrid, [], true);
      updateReadouts();
    } catch (error) {
      setResult(error.message, "FEHLER");
      toast(error.message, true);
    }
  }

  async function spin() {
    if (busy || !slot || !currentUser) return;
    busy = true;
    const startedAt = Date.now();
    const bet = slot.free_spins > 0 ? slot.free_bet : selectedBet;
    setResult(slot.free_spins > 0 ? "Dein Freispiel startet …" : "Die Walzen drehen …");
    updateReadouts();
    startSpinAnimation();
    playTone(115, 0.22, "sawtooth", 0.012);

    try {
      const data = await api("/api/game/slot/spin", {
        method: "POST",
        body: { bet: selectedBet }
      });
      await sleep(Math.max(0, 650 - (Date.now() - startedAt)));
      await stopSpinAnimation(data.initialGrid);

      if (!data.cascades.length) renderBoard(data.finalGrid, [], true);
      for (const cascade of data.cascades) {
        const positions = cascade.wins.flatMap(win => win.positions);
        renderBoard(cascade.grid, positions, true);
        setResult(`${cascade.multiplier > 1 ? `×${cascade.multiplier} MULTIPLIKATOR · ` : ""}${cascade.wins.map(win => `${SYMBOL_BY_ID[win.symbol].label} ×${win.count}`).join(" · ")}`);
        await sleep(580);
        renderBoard(cascade.nextGrid, [], true);
        document.querySelector("#slot-board").classList.add("cascade-drop");
        window.setTimeout(() => document.querySelector("#slot-board")?.classList.remove("cascade-drop"), 420);
        await sleep(390);
      }
      renderBoard(data.finalGrid, [], true);

      currentUser = data.user;
      slot = { ...data.slot, previewGrid: data.finalGrid };
      if (slot.free_spins > 0) selectedBet = slot.free_bet;
      onUser(currentUser);
      updateReadouts(data.totalWin);

      const details = [];
      if (data.jackpotTier) details.push(`${data.jackpotTier}-JACKPOT`);
      if (data.freeSpinsAward) details.push(`+${data.freeSpinsAward} FREISPIELE`);
      if (data.vaultBonus) details.push("TRESOR-BONUS");
      const wonSymbols = [...new Set(data.cascades.flatMap(cascade =>
        cascade.wins.map(win => `${SYMBOL_BY_ID[win.symbol].label} ×${win.count}`)
      ))];
      if (wonSymbols.length) details.push(...wonSymbols);
      if (data.cascades.length > 1) details.push(`${data.cascades.length} KASKADEN`);
      const result = data.totalWin > 0
        ? `+${money(data.totalWin)} · ${details.join(" · ") || "GEWINN"}`
        : details.length ? details.join(" · ") : "Kein Treffer – der nächste Spin kann alles drehen.";
      setResult(result, data.totalWin > 0 ? `+${money(data.totalWin)}` : "KEIN GEWINN");

      if (data.jackpotTier) {
        [440, 554, 659, 880, 1100].forEach((frequency, index) =>
          playTone(frequency, 0.2, "triangle", 0.035, index * 0.13)
        );
        showFeature("king", `${data.jackpotTier}-JACKPOT`, `+${money(data.jackpot)} auf dein Guthaben`, "jackpot-event");
      } else if (data.freeSpinsAward) {
        [560, 740, 920].forEach((frequency, index) =>
          playTone(frequency, 0.16, "sine", 0.03, index * 0.12)
        );
        showFeature("scatter", "FREISPIELE", `+${data.freeSpinsAward} Freispiele · ×${slot.free_multiplier}`, "free-event");
      } else if (data.vaultBonus) {
        [520, 690, 820].forEach((frequency, index) =>
          playTone(frequency, 0.15, "sine", 0.027, index * 0.11)
        );
        showFeature("vault", "TRESOR GEKNACKT", `+${money(data.vaultBonus)}`, "bonus-event");
      } else if (data.totalWin > bet * 100) {
        [660, 880, 1040].forEach((frequency, index) =>
          playTone(frequency, 0.15, "sine", 0.027, index * 0.12)
        );
        showFeature("queen", "GROSSER GEWINN", `+${money(data.totalWin)}`, "win-event");
      }
    } catch (error) {
      await stopSpinAnimation(slot.previewGrid);
      renderBoard(slot.previewGrid, [], true);
      setResult(error.message, "SPIN FEHLGESCHLAGEN");
      toast(error.message, true);
    } finally {
      busy = false;
      updateReadouts();
    }
  }

  document.querySelectorAll("[data-bet]").forEach(button => {
    button.addEventListener("click", () => {
      if (busy || (slot && slot.free_spins > 0)) return;
      selectedBet = Number(button.dataset.bet);
      updateReadouts();
    });
  });
  document.querySelector("#slot-spin").addEventListener("click", spin);
  document.querySelector("#slot-sound-toggle").addEventListener("click", () => {
    soundEnabled = !soundEnabled;
    updateSoundButton();
    if (soundEnabled) playTone(620, 0.1, "sine", 0.025);
  });
  document.addEventListener("keydown", event => {
    const focusedTag = document.activeElement && document.activeElement.tagName;
    if (
      event.code !== "Space" ||
      event.repeat ||
      ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(focusedTag) ||
      !document.querySelector("#view-casino").classList.contains("active")
    ) return;
    event.preventDefault();
    document.querySelector("#slot-spin").click();
  });
  updateSoundButton();

  return { load };
}
