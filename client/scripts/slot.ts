import { Application, Container, Graphics, Sprite, Text } from "pixi.js";
import type { Texture } from "pixi.js";
import { gsap } from "gsap";

const COLUMNS = 6;
const ROWS = 5;
const SPIN_CYCLE_LENGTH = ROWS;
const SYMBOLS = [
  { id: "king", name: "Der König", label: "KING", role: "royal", accent: 0xffd879, background: 0x332711 },
  { id: "queen", name: "Die Königin", label: "QUEEN", role: "royal", accent: 0xff9add, background: 0x321a32 },
  { id: "city", name: "Die Skyline", label: "CITY", role: "regular", accent: 0x79def0, background: 0x172b32 },
  { id: "diamond", name: "Diamant", label: "GEM", role: "regular", accent: 0x8bdcff, background: 0x182737 },
  { id: "chip", name: "Casino-Chip", label: "CHIP", role: "regular", accent: 0xc9a0ff, background: 0x281d36 },
  { id: "wild", name: "Wild Joker", label: "WILD", role: "wild", accent: 0xe8acff, background: 0x2d1839 },
  { id: "scatter", name: "Freispiel-Stern", label: "FREE", role: "scatter", accent: 0xffe48e, background: 0x332819 },
  { id: "multiplier", name: "Multiplikator", label: "×", role: "multiplier", accent: 0x7ff0bd, background: 0x142c27 },
  { id: "vault", name: "Tresor-Bonus", label: "BONUS", role: "bonus", accent: 0x8ce2ff, background: 0x162b35 }
] as const;
type SymbolId = (typeof SYMBOLS)[number]["id"];
type SymbolDefinition = (typeof SYMBOLS)[number];
type SlotApi = <T>(path: string, options?: {
  method?: "GET" | "POST";
  body?: Record<string, number>;
}) => Promise<T>;
type SlotUser = {
  id: number;
  username: string;
  cash: number;
  debt: number;
  level: number;
  xp: number;
};
type SlotProgress = {
  free_spins: number;
  free_multiplier: number;
  free_spins_played: number;
  free_bet: number;
  betOptions?: number[];
  previewGrid?: unknown;
};
type LocalSlot = SlotProgress & {
  betOptions: number[];
  previewGrid: SymbolId[][];
};
type SlotWin = { symbol: string; positions: number[]; count: number };
type SlotCascade = {
  grid: unknown;
  wins: SlotWin[];
  nextGrid: unknown;
  multiplier: number;
};
type SlotStateResponse = { user: SlotUser; slot: SlotProgress };
type SlotSpinResponse = {
  user: SlotUser;
  slot: SlotProgress;
  initialGrid: unknown;
  finalGrid: unknown;
  cascades: SlotCascade[];
  totalWin: number;
  jackpot: number;
  jackpotTier: "MEGA" | "GRAND" | null;
  freeSpinsAward: number;
  vaultBonus: number;
};
type ReelView = {
  mask: Graphics;
  symbols: Container;
  spinTween?: ReturnType<typeof gsap.to>;
};

const SYMBOL_BY_ID = Object.fromEntries(SYMBOLS.map(symbol => [symbol.id, symbol])) as Record<SymbolId, SymbolDefinition>;
const sleep = (duration: number) => new Promise<void>(resolve => window.setTimeout(resolve, duration));

export function initSlot({ api, money, onUser, toast }: {
  api: SlotApi;
  money: (value: number) => string;
  onUser: (user: SlotUser) => void;
  toast: (message: string, error?: boolean) => void;
}) {
  let busy = false;
  let currentUser: SlotUser | null = null;
  let slot: LocalSlot | null = null;
  let selectedBet = 250000;
  let soundEnabled = true;
  let audioContext: AudioContext | null = null;
  let application: Application | null = null;
  let rendererPromise: Promise<void> | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let reels: ReelView[] = [];
  let currentGrid: SymbolId[][] = safeGrid([]);
  let currentWins = new Set<number>();
  let cellWidth = 1;
  let cellHeight = 1;

  function required<T extends Element>(selector: string): T {
    const element = document.querySelector<T>(selector);
    if (!element) throw new Error(`Slot-Element fehlt: ${selector}`);
    return element;
  }

  function isSymbolId(value: unknown): value is SymbolId {
    return typeof value === "string" && Object.hasOwn(SYMBOL_BY_ID, value);
  }

  function safeGrid(value: unknown): SymbolId[][] {
    const rows = Array.isArray(value) ? value : [];
    return Array.from({ length: ROWS }, (_, row) => {
      const source = Array.isArray(rows[row]) ? rows[row] as unknown[] : [];
      return Array.from({ length: COLUMNS }, (_, column) =>
        isSymbolId(source[column]) ? source[column] : "city"
      );
    });
  }

  function symbolFor(id: string): SymbolDefinition {
    return isSymbolId(id) ? SYMBOL_BY_ID[id] : SYMBOL_BY_ID.city;
  }

  function characterArt(id: string): string {
    const symbol = symbolFor(id);
    return `<svg viewBox="0 0 128 128" aria-hidden="true" focusable="false"><use href="#${symbol.id}"></use></svg>`;
  }

  function renderLegend(): void {
    required<HTMLDivElement>("#slot-legend").innerHTML = SYMBOLS.map(symbol => `
      <div class="slot-legend-item role-${symbol.role}">
        <span>${characterArt(symbol.id)}</span><b>${symbol.name}</b>
      </div>
    `).join("");
  }

  async function loadTextures(): Promise<void> {
    const response = await fetch("/slot-symbols.svg", { credentials: "same-origin" });
    if (!response.ok) throw new Error("Die Casino-Symbole konnten nicht geladen werden.");
    const source = new DOMParser().parseFromString(await response.text(), "image/svg+xml");
    if (source.querySelector("parsererror")) throw new Error("Die Casino-Symbole sind beschädigt.");

    const definitions = Array.from(source.documentElement.children)
      .filter(element => element.localName === "defs");
    if (!definitions.length) throw new Error("Die Casino-Symbole enthalten keine Bilddefinitionen.");
    const symbolNodes = SYMBOLS.map(symbol => {
      const node = source.querySelector(`symbol#${symbol.id}`);
      if (!node) throw new Error(`Das Casino-Symbol ${symbol.id} fehlt.`);
      return { symbol, node };
    });

    const spriteHost = required<SVGSVGElement>("#slot-sprite-host");
    spriteHost.replaceChildren(...definitions.map(definition => document.importNode(definition, true)));

    const serializer = new XMLSerializer();
    const definitionsMarkup = definitions.map(definition => serializer.serializeToString(definition)).join("");
    await Promise.all(symbolNodes.map(async ({ symbol, node }) => {
      const children = Array.from(node.childNodes).map(child => serializer.serializeToString(child)).join("");
      const viewBox = node.getAttribute("viewBox") || "0 0 128 128";
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="${viewBox}" fill="none">${definitionsMarkup}${children}</svg>`;
      const uri = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
      try {
        const image = new Image();
        image.src = uri;
        await image.decode();
        textures.set(symbol.id, Texture.from(image));
      } finally {
        URL.revokeObjectURL(uri);
      }
    }));
  }

  const textures = new Map<SymbolId, Texture>();

  function getTexture(id: SymbolId): Texture {
    const texture = textures.get(id);
    if (!texture) throw new Error(`Die Textur für ${id} wurde nicht geladen.`);
    return texture;
  }

  function clearReel(reel: ReelView): void {
    for (const cell of reel.symbols.removeChildren()) {
      gsap.killTweensOf(cell);
      cell.children.forEach(child => gsap.killTweensOf(child.scale));
      cell.destroy({ children: true });
    }
  }

  function createCell(id: SymbolId, row: number, column: number, wins: Set<number>, reveal: boolean): Container {
    const app = application;
    if (!app) throw new Error("Der Slot-Renderer ist nicht initialisiert.");
    const symbol = SYMBOL_BY_ID[id];
    const position = row * COLUMNS + column;
    const winning = wins.has(position);
    const cell = new Container();
    cell.pivot.set(cellWidth / 2, cellHeight / 2);
    cell.position.set(cellWidth / 2, (row + 0.5) * cellHeight);
    cell.alpha = reveal ? 0 : 1;

    const background = new Graphics();
    background
      .roundRect(2, 2, Math.max(1, cellWidth - 4), Math.max(1, cellHeight - 4), 7)
      .fill({ color: symbol.background, alpha: 0.98 })
      .stroke({ color: winning ? 0xfff0a5 : symbol.accent, width: winning ? 2 : 1, alpha: winning ? 1 : 0.3 });
    const accent = new Graphics()
      .roundRect(2, 7, 3, Math.max(1, cellHeight - 14), 2)
      .fill({ color: symbol.accent, alpha: 0.85 });
    const art = new Sprite(getTexture(id));
    const artSize = Math.min(cellWidth * 0.78, cellHeight * 0.68);
    art.anchor.set(0.5);
    art.position.set(cellWidth / 2, cellHeight * 0.43);
    art.width = artSize;
    art.height = artSize;
    const artScaleX = art.scale.x;
    const artScaleY = art.scale.y;

    const label = new Text({
      text: symbol.label,
      style: {
        fontFamily: "Arial, sans-serif",
        fontSize: Math.max(6, Math.min(9, cellHeight * 0.12)),
        fontWeight: "bold",
        fill: symbol.accent,
        letterSpacing: 0.6
      }
    });
    label.anchor.set(0.5);
    label.position.set(cellWidth / 2, cellHeight * 0.88);
    cell.addChild(background, accent, art, label);

    if (reveal) {
      gsap.fromTo(cell, { alpha: 0, y: cell.y - 14 }, {
        alpha: 1,
        y: cell.y,
        duration: 0.36,
        delay: column * 0.025 + row * 0.008,
        ease: "back.out(1.5)"
      });
    }
    if (winning) {
      gsap.to(art.scale, {
        x: artScaleX * 1.07,
        y: artScaleY * 1.07,
        duration: 0.38,
        yoyo: true,
        repeat: -1,
        ease: "sine.inOut"
      });
    }
    return cell;
  }

  function fillColumn(reel: ReelView, column: number, ids: SymbolId[], wins: Set<number>, reveal: boolean): void {
    clearReel(reel);
    ids.forEach((id, row) => reel.symbols.addChild(createCell(id, row, column, wins, reveal)));
  }

  function refreshReelLayout(): void {
    if (!application) return;
    const width = application.screen.width;
    const height = application.screen.height;
    cellWidth = width / COLUMNS;
    cellHeight = height / ROWS;
    reels.forEach((reel, column) => {
      reel.symbols.x = column * cellWidth;
      reel.mask.x = column * cellWidth;
      reel.mask.clear().rect(0, 0, cellWidth, height).fill({ color: 0xffffff });
    });
  }

  function drawGrid(grid: unknown, winningPositions: number[] = [], reveal = false): void {
    if (!application) return;
    currentGrid = safeGrid(grid);
    currentWins = new Set(winningPositions);
    refreshReelLayout();
    reels.forEach((reel, column) => {
      gsap.killTweensOf(reel.symbols);
      reel.symbols.y = 0;
      fillColumn(reel, column, currentGrid.map(row => row[column]), currentWins, reveal);
    });
    const spokenRows = currentGrid
      .map(row => row.map(id => SYMBOL_BY_ID[id].name).join(", "))
      .join(". ");
    required<HTMLElement>("#slot-board").setAttribute("aria-label", `Slot, fünf Reihen. ${spokenRows}`);
  }

  async function initializeRenderer(): Promise<void> {
    await loadTextures();
    const host = required<HTMLElement>("#slot-board");
    const app = new Application();
    await app.init({
      width: Math.max(1, host.clientWidth),
      height: Math.max(1, host.clientHeight),
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      preference: "webgl"
    });
    application = app;
    app.canvas.setAttribute("aria-hidden", "true");
    app.canvas.style.width = "100%";
    app.canvas.style.height = "100%";
    host.replaceChildren(app.canvas);

    reels = Array.from({ length: COLUMNS }, () => {
      const mask = new Graphics();
      const symbols = new Container();
      symbols.mask = mask;
      app.stage.addChild(mask, symbols);
      return { mask, symbols };
    });
    drawGrid(currentGrid);
    resizeObserver = new ResizeObserver(() => {
      if (!application) return;
      const width = Math.max(1, host.clientWidth);
      const height = Math.max(1, host.clientHeight);
      if (application.screen.width !== width || application.screen.height !== height) {
        application.renderer.resize(width, height);
        refreshReelLayout();
        if (!busy) drawGrid(currentGrid, [...currentWins]);
      }
    });
    resizeObserver.observe(host);
  }

  async function ensureRenderer(): Promise<void> {
    if (!rendererPromise) {
      rendererPromise = initializeRenderer().catch(error => {
        rendererPromise = null;
        throw error;
      });
    }
    await rendererPromise;
  }

  function updateReadouts(lastWin: number | null = null): void {
    const freeSpins = slot?.free_spins ?? 0;
    const activeBet = freeSpins > 0 ? slot?.free_bet ?? selectedBet : selectedBet;
    required<HTMLElement>("#slot-free-count").textContent = String(freeSpins);
    required<HTMLElement>("#slot-multiplier").textContent = `×${freeSpins > 0 ? slot?.free_multiplier ?? 1 : 1}`;
    required<HTMLElement>("#slot-jackpot").textContent = money(activeBet * 50000);
    if (lastWin !== null) required<HTMLElement>("#slot-last-win").textContent = money(lastWin);

    document.querySelectorAll<HTMLButtonElement>("[data-bet]").forEach(button => {
      button.classList.toggle("selected", Number(button.dataset.bet) === selectedBet);
      button.disabled = busy || freeSpins > 0;
    });
    const canAfford = freeSpins > 0 || (currentUser !== null && currentUser.cash >= selectedBet);
    const spinButton = required<HTMLButtonElement>("#slot-spin");
    spinButton.disabled = busy || !canAfford;
    spinButton.classList.toggle("is-spinning", busy);
    spinButton.setAttribute("aria-busy", String(busy));
    required<HTMLSpanElement>("#slot-spin .spin-label").textContent = busy
      ? "DREHT …"
      : freeSpins > 0 ? `FREISPIEL · ×${slot?.free_multiplier ?? 1}` : "DREHEN";
    required<HTMLElement>("#slot-win-total").textContent = busy
      ? "VIEL GLÜCK"
      : freeSpins > 0 ? "FREISPIEL BEREIT" : "BEREIT";
  }

  function setResult(message: string, winText = ""): void {
    required<HTMLElement>("#slot-result").textContent = message;
    required<HTMLElement>("#slot-win-total").textContent = winText || "BEREIT";
  }

  function updateSoundButton(): void {
    const button = required<HTMLButtonElement>("#slot-sound-toggle");
    button.textContent = soundEnabled ? "♫" : "♪";
    button.setAttribute("aria-label", soundEnabled ? "Soundeffekte ausschalten" : "Soundeffekte einschalten");
    button.setAttribute("aria-pressed", String(soundEnabled));
  }

  function playTone(frequency: number, duration = 0.08, type: OscillatorType = "sine", volume = 0.025, delay = 0): void {
    if (!soundEnabled) return;
    if (!window.AudioContext) {
      soundEnabled = false;
      updateSoundButton();
      toast("Dein Browser unterstützt keine Soundeffekte.", true);
      return;
    }

    try {
      if (!audioContext) audioContext = new AudioContext();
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
      toast(`Soundeffekt nicht verfügbar: ${error instanceof Error ? error.message : "Unbekannter Fehler"}`, true);
    }
  }

  function randomSymbol(): SymbolId {
    return SYMBOLS[Math.floor(Math.random() * SYMBOLS.length)].id;
  }

  function startSpinAnimation(): void {
    const host = required<HTMLElement>("#slot-board");
    host.classList.add("slot-spinning");
    const distance = cellHeight * SPIN_CYCLE_LENGTH;
    reels.forEach((reel, column) => {
      reel.spinTween?.kill();
      gsap.killTweensOf(reel.symbols);
      reel.symbols.y = 0;
      const cycle = Array.from({ length: SPIN_CYCLE_LENGTH }, randomSymbol);
      fillColumn(reel, column, [...cycle, ...cycle, ...cycle], new Set(), false);
      reel.spinTween = gsap.to(reel.symbols, {
        y: -distance,
        duration: 0.24,
        ease: "none",
        repeat: -1
      });
    });
  }

  async function stopSpinAnimation(value: unknown): Promise<void> {
    const grid = safeGrid(value);
    const timeline = gsap.timeline();
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = reducedMotion ? 0.3 : 0.66;
    const stagger = reducedMotion ? 0.04 : 0.1;

    reels.forEach((reel, column) => {
      reel.spinTween?.kill();
      reel.spinTween = undefined;
      gsap.killTweensOf(reel.symbols);
      reel.symbols.y = 0;
      const landing = grid.map(row => row[column]);
      const fillers = Array.from({ length: ROWS * 2 }, randomSymbol);
      fillColumn(reel, column, [...fillers, ...landing], new Set(), false);
      timeline.to(reel.symbols, {
        y: -cellHeight * ROWS * 2,
        duration: duration + column * 0.025,
        ease: "power3.out",
        onComplete: () => {
          reel.symbols.y = 0;
          fillColumn(reel, column, landing, new Set(), false);
          playTone(270 + column * 48, 0.07, "triangle", 0.018);
        }
      }, column * stagger);
    });

    await new Promise<void>(resolve => timeline.eventCallback("onComplete", () => resolve()));
    required<HTMLElement>("#slot-board").classList.remove("slot-spinning");
    drawGrid(grid);
  }

  function animateCascadeDrop(): void {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    reels.forEach((reel, column) => {
      gsap.fromTo(reel.symbols, { y: -12 }, {
        y: 0,
        duration: reducedMotion ? 0.12 : 0.36,
        delay: column * 0.025,
        ease: "back.out(1.5)"
      });
    });
  }

  function showFeature(symbolId: string, title: string, caption: string, kind: string): void {
    const frame = required<HTMLElement>(".slot-board-frame");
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

  async function load(): Promise<void> {
    if (busy) return;
    try {
      await ensureRenderer();
      const data = await api<SlotStateResponse>("/api/game/slot");
      currentUser = data.user;
      slot = {
        ...data.slot,
        betOptions: data.slot.betOptions ?? [25000, 50000, 100000, 250000],
        previewGrid: safeGrid(data.slot.previewGrid)
      };
      if (slot.free_spins > 0) selectedBet = slot.free_bet;
      onUser(currentUser);
      renderLegend();
      drawGrid(slot.previewGrid, [], true);
      updateReadouts();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Der Slot konnte nicht geladen werden.";
      setResult(message, "FEHLER");
      toast(message, true);
    }
  }

  async function spin(): Promise<void> {
    if (busy || !slot || !currentUser || !application) return;
    busy = true;
    const bet = slot.free_spins > 0 ? slot.free_bet : selectedBet;
    setResult(slot.free_spins > 0 ? "Dein Freispiel startet …" : "Die Walzen drehen …");
    updateReadouts();

    try {
      startSpinAnimation();
      playTone(115, 0.22, "sawtooth", 0.012);
      const data = await api<SlotSpinResponse>("/api/game/slot/spin", {
        method: "POST",
        body: { bet: selectedBet }
      });
      await stopSpinAnimation(data.initialGrid);

      for (const cascade of data.cascades) {
        const positions = cascade.wins.flatMap(win => win.positions);
        drawGrid(cascade.grid, positions, true);
        setResult(`${cascade.multiplier > 1 ? `×${cascade.multiplier} MULTIPLIKATOR · ` : ""}${cascade.wins.map(win => `${symbolFor(win.symbol).label} ×${win.count}`).join(" · ")}`);
        await sleep(580);
        drawGrid(cascade.nextGrid, [], true);
        animateCascadeDrop();
        await sleep(500);
      }
      drawGrid(data.finalGrid, [], true);

      currentUser = data.user;
      slot = {
        ...data.slot,
        betOptions: data.slot.betOptions ?? slot.betOptions,
        previewGrid: safeGrid(data.finalGrid)
      };
      if (slot.free_spins > 0) selectedBet = slot.free_bet;
      onUser(currentUser);
      updateReadouts(data.totalWin);

      const details: string[] = [];
      if (data.jackpotTier) details.push(`${data.jackpotTier}-JACKPOT`);
      if (data.freeSpinsAward) details.push(`+${data.freeSpinsAward} FREISPIELE`);
      if (data.vaultBonus) details.push("TRESOR-BONUS");
      const wonSymbols = [...new Set(data.cascades.flatMap(cascade =>
        cascade.wins.map(win => `${symbolFor(win.symbol).label} ×${win.count}`)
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
      const message = error instanceof Error ? error.message : "Der Spin ist fehlgeschlagen.";
      await stopSpinAnimation(slot.previewGrid);
      drawGrid(slot.previewGrid, [], true);
      setResult(message, "SPIN FEHLGESCHLAGEN");
      toast(message, true);
    } finally {
      busy = false;
      updateReadouts();
    }
  }

  document.querySelectorAll<HTMLButtonElement>("[data-bet]").forEach(button => {
    button.addEventListener("click", () => {
      if (busy || (slot && slot.free_spins > 0)) return;
      selectedBet = Number(button.dataset.bet);
      updateReadouts();
    });
  });
  required<HTMLButtonElement>("#slot-spin").addEventListener("click", () => void spin());
  required<HTMLButtonElement>("#slot-sound-toggle").addEventListener("click", () => {
    soundEnabled = !soundEnabled;
    updateSoundButton();
    if (soundEnabled) playTone(620, 0.1, "sine", 0.025);
  });
  document.addEventListener("keydown", event => {
    const focusedTag = document.activeElement?.tagName;
    if (
      event.code !== "Space" ||
      event.repeat ||
      ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(focusedTag ?? "") ||
      !required<HTMLElement>("#view-casino").classList.contains("active")
    ) return;
    event.preventDefault();
    required<HTMLButtonElement>("#slot-spin").click();
  });
  updateSoundButton();

  return { load };
}
