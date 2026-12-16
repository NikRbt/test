"use strict";

/* ------------------------------------------------------------------ */
/*  Elemente & Zustand                                                 */
/* ------------------------------------------------------------------ */

const $ = selector => document.querySelector(selector);

const elements = {
  platform: $("#platformRoot"),
  modal: $("#authModal"),
  tabs: $("#authTabs"),
  form: $("#authForm"),
  email: $("#email"),
  username: $("#username"),
  usernameField: $("#usernameField"),
  password: $("#password"),
  formMessage: $("#formMessage"),
  modalTitle: $("#modalTitle"),
  modalDescription: $("#modalDescription"),
  submitButton: $("#submitButton"),
  logoutButton: $("#logoutButton"),
  securityNote: $("#securityNote"),
  settingsPanel: $("#settingsPanel"),
  settingsAvatar: $("#settingsAvatar"),
  settingsName: $("#settingsName"),
  settingsEmail: $("#settingsEmail"),
  passwordForm: $("#passwordForm"),
  passwordFormUser: $("#passwordFormUser"),
  currentPassword: $("#currentPassword"),
  newPassword: $("#newPassword"),
  passwordMessage: $("#passwordMessage"),
  passwordButton: $("#passwordButton"),
  profileButton: $("#profileButton"),
  profileLabel: $("#profileLabel"),
  avatar: $("#avatar"),
  soundToggle: $("#soundToggle"),
  toast: $("#toast")
};

const gameContent = $("#gameContent");

let user = null;
let slotConfig = null;
let mode = "login";
let slotBusy = false;
let toastTimer = null;
let soundEnabled = true;
let audioContext = null;

const slotSymbols = [
  { id: "pharaoh", name: "Pharao · Wild", short: "WILD", role: "wild" },
  { id: "queen", name: "Königin", short: "KÖNIGIN", role: "regular" },
  { id: "anubis", name: "Anubis · Freispiele", short: "ANUBIS", role: "scatter" },
  { id: "scarab", name: "Skarabäus · Multiplikator", short: "×", role: "multiplier" },
  { id: "guardian", name: "Wächter · Verwandlung", short: "WÄCHTER", role: "special" },
  { id: "lapis", name: "Lapislazuli", short: "LAPIS", role: "regular" },
  { id: "ruby", name: "Rubin", short: "RUBIN", role: "regular" },
  { id: "ankh", name: "Ankh", short: "ANKH", role: "regular" },
  { id: "chest", name: "Schatztruhe · Hold & Win", short: "SCHATZ", role: "bonus" }
];
const symbolById = Object.fromEntries(slotSymbols.map(symbol => [symbol.id, symbol]));

/* ------------------------------------------------------------------ */
/*  Hilfsfunktionen                                                    */
/* ------------------------------------------------------------------ */

function formatCoins(amount) {
  return Math.floor(Number(amount || 0)).toLocaleString("de-DE");
}

function showToast(text) {
  elements.toast.textContent = text;
  elements.toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elements.toast.classList.remove("show"), 2600);
}

function showMessage(text, isError = false) {
  elements.formMessage.textContent = text;
  elements.formMessage.classList.toggle("error", isError);
}

function showPasswordMessage(text, isError = false) {
  elements.passwordMessage.textContent = text;
  elements.passwordMessage.classList.toggle("error", isError);
}

async function api(path, { method = "GET", body } = {}) {
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
  } catch {
    const error = new Error("Der Server ist gerade nicht erreichbar. Bitte versuche es gleich noch einmal.");
    error.network = true;
    throw error;
  }

  let data = null;
  try { data = await response.json(); } catch { /* keine JSON-Antwort */ }

  if (!response.ok) {
    const error = new Error((data && data.error) || "Es ist ein Fehler aufgetreten.");
    error.status = response.status;
    error.data = data;
    const isAuthCall = ["login", "register", "password"].includes(path);
    if (response.status === 401 && user && !isAuthCall) handleSessionExpired();
    throw error;
  }
  return data;
}

function liveCoins() {
  return user ? user.coins : 0;
}

/* ------------------------------------------------------------------ */
/*  Spielstand & Anzeige                                               */
/* ------------------------------------------------------------------ */

function setUser(nextUser) {
  user = nextUser;
  render();
}

function render() {
  if (!user) {
    elements.profileLabel.textContent = "Anmelden";
    elements.avatar.textContent = "?";
    return;
  }

  const name = user.username;
  elements.profileLabel.textContent = name;
  elements.avatar.textContent = name.charAt(0).toUpperCase();
  updateBalances();
}

function updateBalances() {
  if (!user) return;
  const coins = formatCoins(liveCoins());
  const slotBalance = $("#slotBalance");
  if (slotBalance) slotBalance.textContent = `${coins} DG`;
  const freeSpinCount = $("#freeSpinCount");
  if (freeSpinCount) freeSpinCount.textContent = user.freeSpins || 0;
  const freeMultiplier = $("#freeMultiplier");
  if (freeMultiplier) freeMultiplier.textContent = `×${user.freeSpins ? user.freeMultiplier : 1}`;
  const lastWin = $("#lastWin");
  if (lastWin) lastWin.textContent = `${formatCoins(user.lastWin || 0)} DG`;
}

async function refreshUser() {
  if (!user || slotBusy) return;
  try {
    const data = await api("me");
    if (slotBusy) return;
    slotConfig = data.slot;
    setUser(data.user);
  } catch {
    /* beim nächsten Mal erneut versuchen */
  }
}

/* ------------------------------------------------------------------ */
/*  Anmeldung, Registrierung, Kontoeinstellungen                       */
/* ------------------------------------------------------------------ */

function setMode(nextMode) {
  mode = nextMode;
  const registering = mode === "register";

  document.querySelectorAll(".tab").forEach(tab => {
    tab.classList.toggle("active", tab.dataset.mode === mode);
  });

  elements.modalTitle.textContent = registering ? "Konto erstellen" : "Willkommen zurück";
  elements.modalDescription.textContent = registering
    ? "Erstelle dein Konto und starte mit 1.000 Demo-Coins."
    : "Melde dich mit deinem Konto an.";
  elements.submitButton.textContent = registering ? "Registrieren" : "Anmelden";
  elements.password.autocomplete = registering ? "new-password" : "current-password";
  elements.usernameField.hidden = !registering;
  elements.username.required = registering;
  showMessage("");
}

function showLoginView() {
  elements.tabs.hidden = false;
  elements.form.hidden = false;
  elements.settingsPanel.hidden = true;
  elements.logoutButton.hidden = true;
  elements.securityNote.hidden = false;
}

function showSettingsView() {
  elements.tabs.hidden = true;
  elements.form.hidden = true;
  elements.settingsPanel.hidden = false;
  elements.logoutButton.hidden = false;
  elements.securityNote.hidden = true;
  elements.modalTitle.textContent = "Dein Konto";
  elements.modalDescription.textContent = "Spielername, E-Mail und Passwort.";
  elements.settingsAvatar.textContent = user.username.charAt(0).toUpperCase();
  elements.settingsName.textContent = user.username;
  elements.settingsEmail.textContent = user.email;
  elements.passwordFormUser.value = user.email;
  elements.passwordForm.reset();
  showPasswordMessage("");
}

function openModal(selectedMode = "login") {
  elements.modal.hidden = false;
  if (user) {
    showSettingsView();
    setTimeout(() => elements.currentPassword.focus(), 0);
  } else {
    showLoginView();
    setMode(selectedMode);
    setTimeout(() => elements.email.focus(), 0);
  }
}

function closeModal() {
  // Gäste dürfen das Pflicht-Login nicht schließen.
  if (!user) return;
  elements.modal.hidden = true;
  elements.form.reset();
  showMessage("");
}

function lockPlatform(message) {
  user = null;
  slotBusy = false;
  elements.platform.hidden = true;
  render();
  elements.modal.hidden = false;
  showLoginView();
  setMode("login");
  elements.form.reset();
  if (message) showMessage(message);
}

function handleSessionExpired() {
  lockPlatform("Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.");
}

async function logout() {
  try { await api("logout", { method: "POST" }); } catch { /* egal */ }
  lockPlatform("Du wurdest abgemeldet.");
}

function enterPlatform(data) {
  slotConfig = data.slot;
  elements.platform.hidden = false;
  setUser(data.user);
  renderSlotGame();
}

elements.form.addEventListener("submit", async event => {
  event.preventDefault();

  const email = elements.email.value.trim().toLowerCase();
  const password = elements.password.value;
  const username = elements.username.value.trim();

  const length = [...password].length;
  if (length < 15 || length > 64) {
    showMessage("Das Passwort muss zwischen 15 und 64 Zeichen lang sein.", true);
    return;
  }

  elements.submitButton.disabled = true;
  elements.submitButton.textContent = "Einen Moment …";
  showMessage("");

  try {
    const data = mode === "register"
      ? await api("register", { method: "POST", body: { email, username, password } })
      : await api("login", { method: "POST", body: { email, password } });

    showMessage(mode === "register" ? "Konto erstellt. Du bist jetzt angemeldet." : "Anmeldung erfolgreich.");
    enterPlatform(data);
    setTimeout(() => {
      closeModal();
      showToast(`Willkommen, ${data.user.username}!`);
    }, 650);
  } catch (error) {
    showMessage(error.message || "Es ist ein Fehler aufgetreten.", true);
  } finally {
    elements.submitButton.disabled = false;
    elements.submitButton.textContent = mode === "register" ? "Registrieren" : "Anmelden";
  }
});

elements.passwordForm.addEventListener("submit", async event => {
  event.preventDefault();
  elements.passwordButton.disabled = true;
  showPasswordMessage("");
  try {
    await api("password", {
      method: "POST",
      body: { currentPassword: elements.currentPassword.value, newPassword: elements.newPassword.value }
    });
    elements.passwordForm.reset();
    showPasswordMessage("Passwort geändert.");
  } catch (error) {
    showPasswordMessage(error.message, true);
  } finally {
    elements.passwordButton.disabled = false;
  }
});

elements.profileButton.addEventListener("click", () => openModal("login"));
$("#closeModal").addEventListener("click", closeModal);
elements.modal.addEventListener("click", event => {
  if (event.target === elements.modal) closeModal();
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !elements.modal.hidden) closeModal();
});
document.querySelectorAll(".tab").forEach(tab => {
  tab.addEventListener("click", () => setMode(tab.dataset.mode));
});
elements.logoutButton.addEventListener("click", logout);

elements.soundToggle.addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  elements.soundToggle.classList.toggle("is-muted", !soundEnabled);
  elements.soundToggle.setAttribute("aria-pressed", String(soundEnabled));
  elements.soundToggle.setAttribute("aria-label", soundEnabled ? "Ton ausschalten" : "Ton einschalten");
});

/* ------------------------------------------------------------------ */
/*  Pharaoh's Riches                                                   */
/* ------------------------------------------------------------------ */

function sleep(ms) {
  return new Promise(resolve => window.setTimeout(resolve, ms));
}

function characterArt(id) {
  const symbol = symbolById[id] ? id : "lapis";
  return `<svg viewBox="0 0 192 192" aria-hidden="true" focusable="false"><use href="/characters.svg#${symbol}"></use></svg>`;
}

function slotSymbolMarkup(id, index, winning = false) {
  const symbol = symbolById[id] || symbolById.lapis;
  return `<div class="slot-cell symbol-${symbol.id}${winning ? " winning-symbol" : ""}" data-cell="${index}" role="img" aria-label="${symbol.name}"><span class="symbol-art">${characterArt(symbol.id)}</span><strong>${symbol.short}</strong></div>`;
}

function gridMarkup(grid, winningPositions = []) {
  const wins = new Set(winningPositions);
  return Array.from({ length: slotConfig.columns }, (_, column) => {
    const cells = grid.map((row, rowIndex) => {
      const index = rowIndex * slotConfig.columns + column;
      return slotSymbolMarkup(row[column], index, wins.has(index));
    }).join("");
    return `<div class="slot-reel" data-reel="${column}"><div class="reel-track">${cells}</div></div>`;
  }).join("");
}

function rulesMarkup() {
  return ["pharaoh", "queen", "anubis", "scarab", "guardian"].map(id => {
    const symbol = symbolById[id];
    return `<div class="rule-item symbol-${id}"><span class="rule-icon">${characterArt(id)}</span><b>${symbol.name}</b></div>`;
  }).join("");
}

function renderSlotGame(message = "Viel Glück.", grid = null, winningPositions = []) {
  if (!user || !slotConfig) return;
  const previewGrid = grid || Array.from({ length: 5 }, (_, row) =>
    Array.from({ length: 6 }, () => randomSymbolId())
  );
  const hold = user.holdWin;
  const freeSpins = user.freeSpins || 0;
  const canSpin = !slotBusy && (hold.active || freeSpins > 0 || user.coins >= slotConfig.cost);
  const multiplier = freeSpins ? user.freeMultiplier : 1;
  gameContent.innerHTML = `
    <div class="slot-game-panel ${slotBusy ? "is-spinning" : ""}">
      <div class="slot-hud">
        <div class="hud-balance"><span>GUTHABEN</span><strong id="slotBalance">${formatCoins(user.coins)} <small>DG</small></strong></div>
        <div class="hud-pill"><span>GEWINN</span><strong id="lastWin">${formatCoins(user.lastWin || 0)} <small>DG</small></strong></div>
        <div class="hud-pill ${freeSpins ? "is-active" : ""}"><span>FREISPIELE</span><strong id="freeSpinCount">${freeSpins}</strong></div>
        <div class="hud-pill ${freeSpins ? "is-active" : ""}"><span>MULTIPLIKATOR</span><strong id="freeMultiplier">×${multiplier || 2}</strong></div>
      </div>
      <div class="slot-layout">
        <div class="slot-board-wrap">
          <div class="slot-board" id="slotBoard${hold.active ? " hold-board" : ""}" aria-label="Sechs Walzen mit je fünf Symbolen" aria-live="polite">${hold.active ? holdBoardMarkup(hold) : gridMarkup(previewGrid, winningPositions)}</div>
        </div>
        <aside class="slot-sidebar"><div class="legend-heading">SYMBOLKRÄFTE</div>${rulesMarkup()}<div class="legend-bonus">3 <span class="chest-mini">${characterArt("chest")}</span> <b>HOLD &amp; WIN</b></div></aside>
      </div>
      <div class="slot-controls">
        <div class="bet-control"><span>EINSATZ</span><strong>${formatCoins(slotConfig.cost)} DG</strong></div>
        <p class="slot-result" id="slotResult" aria-live="polite">${message}</p>
        <button class="button slot-spin-button${slotBusy ? " is-busy" : ""}" id="${hold.active ? "holdStep" : "slotSpin"}" type="button" ${canSpin ? "" : "disabled"} aria-label="${hold.active ? "Hold and Win Feld aufdecken" : "Walzen drehen"}">
          ${hold.active ? "FELD AUFDECKEN" : `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M37 18A14 14 0 0 0 12 13l-3 4m0-4v5h5M11 30a14 14 0 0 0 25 5l3-4m0 4v-5h-5" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg><span>${slotBusy ? "DREHT…" : freeSpins ? `FREISPIEL · ×${multiplier || 2}` : "DREHEN"}</span>`}
        </button>
      </div>
      <div class="slot-footer">
        <span>${formatCoins(user.rounds || 0)} RUNDE${user.rounds === 1 ? "" : "N"}</span>
        <span>${formatCoins(user.totalWinnings || 0)} DG GEWONNEN</span>
        <details class="slot-history" id="slotHistory"><summary>VERLAUF</summary><div class="history-list" id="historyList">Noch keine Runden geladen.</div></details>
        <span class="demo-stamp">VIRTUELLES SPIELGELD</span>
      </div>
    </div>`;
  fitReels();
  const spinButton = $("#slotSpin");
  if (spinButton) spinButton.addEventListener("click", spinSlot);
  const holdButton = $("#holdStep");
  if (holdButton) holdButton.addEventListener("click", playHoldStep);
  $("#slotHistory").addEventListener("toggle", event => {
    if (event.currentTarget.open) loadSlotHistory();
  });
}

function holdBoardMarkup(hold) {
  const positions = Array.from({ length: 9 }, (_, index) => {
    const value = hold.positions[index];
    return `<span class="hold-cell${value ? " coin-found" : ""}">${value ? `<svg viewBox="0 0 192 192" aria-hidden="true"><use href="/characters.svg#chest"></use></svg><b>${value}</b>` : '<i aria-hidden="true"></i>'}</span>`;
  }).join("");
  return `<div class="hold-overlay"><div class="hold-title"><span>HOLD &amp; WIN</span><b>${hold.spins}<small> VERSUCHE</small></b></div><div class="hold-coins">${positions}</div><small class="hold-hint">Treffer setzen deine Versuche zurück</small></div>`;
}

function fitReels() {
  document.querySelectorAll(".slot-reel").forEach(reel => {
    const height = reel.clientHeight / 5;
    reel.style.setProperty("--cell-height", `${height}px`);
    reel.querySelectorAll(".slot-cell").forEach(cell => {
      cell.style.height = `${height}px`;
      const art = cell.querySelector(".symbol-art");
      if (art) {
        const size = Math.max(0, Math.min(cell.clientWidth * .82, height * .78, 112));
        art.style.width = `${size}px`;
        art.style.height = `${size}px`;
      }
    });
  });
}

window.addEventListener("resize", () => requestAnimationFrame(fitReels));

function randomSymbolId() {
  return slotSymbols[Math.floor(Math.random() * slotSymbols.length)].id;
}

function startReelSpin() {
  const board = $("#slotBoard");
  if (!board) return;
  board.classList.add("is-spinning");
  document.querySelectorAll(".slot-reel").forEach((reel, column) => {
    const track = reel.querySelector(".reel-track");
    const height = reel.clientHeight / 5;
    const fillers = Array.from({ length: 20 }, (_, row) =>
      slotSymbolMarkup(randomSymbolId(), row * slotConfig.columns + column)
    ).join("");
    track.innerHTML = `${fillers}${fillers}`;
    track.style.setProperty("--cell-height", `${height}px`);
    track.style.animationDelay = `${column * -70}ms`;
    reel.classList.add("is-spinning");
  });
  fitReels();
}

async function stopReels(grid) {
  const reels = [...document.querySelectorAll(".slot-reel")];
  if (!reels.length) return;
  const fillerCount = 14;
  reels.forEach((reel, column) => {
    const track = reel.querySelector(".reel-track");
    const height = reel.clientHeight / 5;
    const fillers = Array.from({ length: fillerCount }, (_, row) =>
      slotSymbolMarkup(randomSymbolId(), row * slotConfig.columns + column)
    ).join("");
    const finalCells = grid.map((row, rowIndex) =>
      slotSymbolMarkup(row[column], rowIndex * slotConfig.columns + column)
    ).join("");
    track.innerHTML = `${fillers}${finalCells}`;
    track.style.setProperty("--cell-height", `${height}px`);
    track.style.height = `${(fillerCount + 5) * height}px`;
    track.style.animation = "none";
    track.style.transition = "none";
    track.style.transform = "translateY(0)";
    reel.classList.remove("is-spinning");
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        track.style.transition = `transform ${1250 + column * 125}ms cubic-bezier(.12,.72,.16,1)`;
        track.style.transform = `translateY(-${fillerCount * height}px)`;
        if (column === reels.length - 1) playGameSound("reel-stop");
      });
    });
  });
  fitReels();
  await sleep(1250 + (reels.length - 1) * 125 + 100);
  const board = $("#slotBoard");
  if (!board) return;
  board.classList.remove("is-spinning");
  board.innerHTML = gridMarkup(grid);
  fitReels();
}

function showFeatureBurst(symbolId, title, caption, kind = "") {
  const wrap = $(".slot-board-wrap");
  if (!wrap) return;
  wrap.querySelector(".feature-burst")?.remove();
  const burst = document.createElement("div");
  burst.className = `feature-burst ${kind}`;
  burst.innerHTML = `<span class="burst-art">${characterArt(symbolId)}</span><strong></strong><small></small>`;
  burst.querySelector("strong").textContent = title;
  burst.querySelector("small").textContent = caption;
  wrap.append(burst);
  window.setTimeout(() => burst.remove(), 1900);
}

function playGameSound(kind) {
  if (!soundEnabled) return;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  audioContext = audioContext || new AudioContextClass();
  const notes = kind === "free" ? [523, 659, 784, 1047]
    : kind === "big-win" ? [392, 523, 659, 784, 1047]
      : kind === "reel-stop" ? [175]
        : kind === "win" ? [392, 523, 659] : [220];
  const start = audioContext.currentTime;
  notes.forEach((frequency, index) => {
    const oscillator = audioContext.createOscillator();
    const volume = audioContext.createGain();
    const at = start + index * (kind === "reel-stop" ? .025 : .09);
    oscillator.type = "triangle";
    oscillator.frequency.setValueAtTime(frequency, at);
    volume.gain.setValueAtTime(.0001, at);
    volume.gain.exponentialRampToValueAtTime(kind === "reel-stop" ? .018 : .055, at + .025);
    volume.gain.exponentialRampToValueAtTime(.0001, at + .21);
    oscillator.connect(volume);
    volume.connect(audioContext.destination);
    oscillator.start(at);
    oscillator.stop(at + .22);
  });
}

async function loadSlotHistory() {
  const list = $("#historyList");
  if (!list) return;
  list.textContent = "Rundenverlauf wird geladen …";
  try {
    const data = await api("slot/history");
    list.replaceChildren();
    if (!data.rows.length) {
      list.textContent = "Noch keine gespielten Runden.";
      return;
    }
    for (const round of data.rows) {
      const item = document.createElement("div");
      item.className = "history-row";
      const description = document.createElement("span");
      const type = round.mode === "free" ? "Freispiel" : round.mode === "hold" ? "Hold & Win" : "Spin";
      const details = round.mode === "hold"
        ? type
        : `${type} · ${formatCoins(round.wager)} DG Einsatz${round.cascades ? ` · ${round.cascades} Kaskaden` : ""}`;
      description.textContent = `${new Date(round.createdAt).toLocaleString("de-DE")} · ${details}`;
      const prize = document.createElement("strong");
      prize.textContent = `+${formatCoins(round.win)} DG`;
      item.append(description, prize);
      list.append(item);
    }
  } catch (error) {
    list.textContent = `Rundenverlauf konnte nicht geladen werden: ${error.message}`;
  }
}

async function spinSlot() {
  if (slotBusy || !user || !slotConfig || user.holdWin.active) return;
  slotBusy = true;
  renderSlotGame("Viel Glück …");
  startReelSpin();
  playGameSound("spin");
  let data;
  try {
    data = await api("slot/spin", { method: "POST" });
  } catch (error) {
    slotBusy = false;
    if (error.data && error.data.user) setUser(error.data.user);
    showToast(error.message);
    if (user) renderSlotGame(error.message);
    return;
  }

  const firstGrid = data.cascades.length ? data.cascades[0].grid : data.finalGrid;
  await stopReels(firstGrid);
  for (const cascade of data.cascades) {
    const board = $("#slotBoard");
    if (!board) break;
    board.innerHTML = gridMarkup(cascade.grid, cascade.wins.flatMap(win => win.positions));
    fitReels();
    if (cascade.wins.length) {
      await sleep(530);
      board.innerHTML = gridMarkup(cascade.nextGrid);
      fitReels();
      board.classList.add("cascade-drop");
      window.setTimeout(() => board.classList.remove("cascade-drop"), 420);
      await sleep(380);
    } else {
      await sleep(220);
    }
  }
  slotBusy = false;
  setUser(data.user);
  const notes = [];
  if (data.won) notes.push(`+${formatCoins(data.won)} DG`);
  if (data.freeAward) notes.push(`+${data.freeAward} Freispiele`);
  if (data.cascades.length > 1) notes.push(`${data.cascades.length - 1} Kaskaden`);
  if (data.cascades.length && data.cascades[0].multiplier > 1) {
    notes.push(`×${Math.max(...data.cascades.map(cascade => cascade.multiplier))}`);
  }
  renderSlotGame(notes.join("  ·  ") || "—", data.finalGrid);
  if (data.won) playGameSound(data.won >= 100 ? "big-win" : "win");
  if (data.holdTriggered) {
    playGameSound("free");
    showFeatureBurst("chest", "HOLD & WIN", "Dein Schatzbonus beginnt", "bonus-burst");
  } else if (data.freeAward) {
    playGameSound("free");
    showFeatureBurst("anubis", "FREISPIELE", `+${data.freeAward} Freispiele`, "bonus-burst");
  } else if (data.won >= 100) {
    showFeatureBurst("scarab", "GROSSER GEWINN", `+${formatCoins(data.won)} DG`, "win-burst");
  } else if (data.guardianTransforms) {
    showFeatureBurst("guardian", "WÄCHTER", "Symbole verwandelt", "bonus-burst");
  }
}

async function playHoldStep() {
  if (slotBusy || !user || !user.holdWin.active) return;
  slotBusy = true;
  renderSlotGame("Der Wächter öffnet ein Feld …");
  try {
    const data = await api("slot/hold", { method: "POST" });
    playGameSound(data.found ? "win" : "spin");
    await sleep(500);
    setUser(data.user);
    const message = data.ended
      ? `+${formatCoins(data.won)} DG`
      : data.found ? `Münze gefunden · ${data.spins} Versuche` : `${data.spins} Versuche`;
    slotBusy = false;
    renderSlotGame(message);
    if (data.ended && data.won) {
      playGameSound("big-win");
      showFeatureBurst("chest", "SCHATZ GEFUNDEN", `+${formatCoins(data.won)} DG`, "win-burst");
    }
  } catch (error) {
    slotBusy = false;
    if (error.data && error.data.user) setUser(error.data.user);
    showToast(error.message);
    if (user) renderSlotGame(error.message);
  }
}

/* ------------------------------------------------------------------ */
/*  Start                                                              */
/* ------------------------------------------------------------------ */

setInterval(() => {
  if (document.visibilityState === "visible") refreshUser();
}, 30 * 1000);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    refreshUser();
  }
});

async function start() {
  try {
    const data = await api("me");
    enterPlatform(data);
    elements.modal.hidden = true;
  } catch (error) {
    lockPlatform(
      error.network
        ? error.message
        : "Bitte anmelden oder ein Konto erstellen, um fortzufahren."
    );
  }
}

start();
