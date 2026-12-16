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
  welcomeTitle: $("#welcomeTitle"),
  welcomeText: $("#welcomeText"),
  coinBalance: $("#coinBalance"),
  accountHeading: $("#accountHeading"),
  accountDescription: $("#accountDescription"),
  accountCoins: $("#accountCoins"),
  accountStatus: $("#accountStatus"),
  accountAction: $("#accountAction"),
  dailyText: $("#dailyText"),
  dailyStreak: $("#dailyStreak"),
  dailyButton: $("#dailyButton"),
  leaderboardList: $("#leaderboardList"),
  leaderboardMe: $("#leaderboardMe"),
  toast: $("#toast")
};

const gameModal = $("#gameModal");
const gameContent = $("#gameContent");

// Spielzustand kommt immer vom Server. Der Browser rechnet nur die Anzeige der Manufaktur hoch.
let user = null;            // zuletzt bekannter Spielstand
let syncedAt = 0;           // performance.now() zum Zeitpunkt des letzten Spielstands
let slotConfig = null;      // Regeln des Slots (vom Server)
let mode = "login";
let currentGame = null;
let slotBusy = false;
let toastTimer = null;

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
  syncedAt = performance.now();
  render();
}

function render() {
  if (!user) {
    elements.profileLabel.textContent = "Anmelden";
    elements.avatar.textContent = "?";
    elements.welcomeTitle.textContent = "Die Schätze des Pharaos warten";
    elements.welcomeText.textContent = "Sechs Walzen. Fünf Reihen. Eine Reise durch das goldene Ägypten.";
    elements.coinBalance.textContent = "1.000";
    elements.accountHeading.textContent = "Noch nicht angemeldet";
    elements.accountDescription.textContent = "Deine Kontoinformationen erscheinen nach der Anmeldung.";
    elements.accountCoins.textContent = "—";
    elements.accountStatus.textContent = "Gast";
    elements.accountAction.textContent = "Anmelden oder registrieren";
    return;
  }

  const name = user.username;
  elements.profileLabel.textContent = name;
  elements.avatar.textContent = name.charAt(0).toUpperCase();
  elements.welcomeTitle.textContent = `Willkommen zurück, ${name}`;
  elements.welcomeText.textContent = "Dein Spielstand wird auf dem Server gespeichert und ist auf jedem Gerät da.";
  elements.accountHeading.textContent = name;
  elements.accountDescription.textContent = user.email;
  elements.accountStatus.textContent = "Angemeldet";
  elements.accountAction.textContent = "Kontoeinstellungen";
  updateBalances();
  renderDaily();
}

function updateBalances() {
  if (!user) return;
  const coins = formatCoins(liveCoins());
  elements.coinBalance.textContent = coins;
  elements.accountCoins.textContent = coins;

  const slotBalance = $("#slotBalance");
  if (slotBalance) slotBalance.textContent = `${coins} DG`;
}

function formatDuration(ms) {
  const totalMinutes = Math.max(1, Math.ceil(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours ? `${hours} Std. ${String(minutes).padStart(2, "0")} Min.` : `${minutes} Min.`;
}

function renderDaily() {
  if (!user) {
    elements.dailyText.textContent = "Melde dich an, um deinen Bonus abzuholen.";
    elements.dailyButton.disabled = true;
    elements.dailyStreak.textContent = "";
    return;
  }

  const serverNow = user.serverTime + (performance.now() - syncedAt);
  const available = serverNow >= user.nextDailyAt;

  elements.dailyButton.disabled = !available;
  elements.dailyText.textContent = available
    ? `Dein Bonus wartet: +${formatCoins(user.dailyReward)} Demo-Coins.`
    : `Nächster Bonus in ${formatDuration(user.nextDailyAt - serverNow)}`;

  const streak = user.dailyStreak;
  elements.dailyStreak.textContent = streak > 0
    ? `Serie: ${streak} ${streak === 1 ? "Tag" : "Tage"} in Folge`
    : "Starte heute deine Serie.";
}

async function claimDaily() {
  elements.dailyButton.disabled = true;
  try {
    const data = await api("daily", { method: "POST" });
    setUser(data.user);
    showToast(`Tagesbonus: +${formatCoins(data.reward)} Demo-Coins`);
    refreshLeaderboard();
  } catch (error) {
    if (error.data && error.data.user) setUser(error.data.user);
    showToast(error.message);
  }
}

async function refreshLeaderboard() {
  if (!user) return;
  try {
    const data = await api("leaderboard");
    elements.leaderboardList.replaceChildren();

    if (!data.top.length) {
      const empty = document.createElement("li");
      empty.className = "leaderboard-empty";
      empty.textContent = "Noch niemand in der Rangliste.";
      elements.leaderboardList.append(empty);
    }

    for (const entry of data.top) {
      const item = document.createElement("li");
      item.className = "leaderboard-row";
      if (data.me && entry.username === data.me.username) item.classList.add("is-me");

      const rank = document.createElement("span");
      rank.className = "leaderboard-rank";
      rank.textContent = entry.rank;

      const name = document.createElement("span");
      name.className = "leaderboard-name";
      name.textContent = entry.username;

      const coins = document.createElement("strong");
      coins.className = "leaderboard-coins";
      coins.textContent = `${formatCoins(entry.coins)} DC`;

      item.append(rank, name, coins);
      elements.leaderboardList.append(item);
    }

    elements.leaderboardMe.textContent = data.me
      ? `Du bist Platz ${data.me.rank} von ${data.total}.`
      : "";
  } catch {
    /* Rangliste ist nicht kritisch */
  }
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
  currentGame = null;
  slotBusy = false;
  gameModal.hidden = true;
  document.body.classList.remove("dialog-open");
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
  refreshLeaderboard();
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
elements.accountAction.addEventListener("click", () => openModal("login"));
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
elements.dailyButton.addEventListener("click", claimDaily);

/* ------------------------------------------------------------------ */
/*  Pharaoh's Riches                                                   */
/* ------------------------------------------------------------------ */

function gameShell(title, description) {
  $("#gameEyebrow").textContent = "DAS GOLDENE REICH · NUR DEMO-GOLD";
  $("#gameTitle").textContent = title;
  $("#gameDescription").textContent = description;
  gameModal.hidden = false;
  document.body.classList.add("dialog-open");
  currentGame = "slot";
}

function closeGame() {
  gameModal.hidden = true;
  document.body.classList.remove("dialog-open");
  currentGame = null;
  refreshLeaderboard();
}

$("#previewButton").addEventListener("click", () => {
  if (!user) {
    openModal("login");
    return;
  }
  openSlotGame();
});
$("#closeGame").addEventListener("click", closeGame);
gameModal.addEventListener("click", event => { if (event.target === gameModal) closeGame(); });
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !gameModal.hidden && elements.modal.hidden) closeGame();
});

function sleep(ms) {
  return new Promise(resolve => window.setTimeout(resolve, ms));
}

async function openSlotGame() {
  gameShell("Pharaoh's Riches", "Sechs Walzen, fünf Reihen und die Schätze des alten Ägyptens.");
  try {
    const data = await api("slot/open", { method: "POST" });
    slotConfig = data.slot;
    setUser(data.user);
  } catch (error) {
    closeGame();
    showToast(error.message);
    return;
  }
  if (currentGame === "slot") renderSlotGame();
}

function characterArt(id) {
  const head = {
    pharaoh: `<path d="M25 35 17 10 39 22 50 4 61 22 83 10 75 35Z" fill="#087e89"/><path d="m25 31-8 39 16 21 17-11 17 11 16-21-8-39Z" fill="#087e89" stroke="#f4cb66" stroke-width="4"/><path d="M36 40q14-12 28 0v30q-14 14-28 0Z" fill="#d99356"/><path d="m39 44 10 2-7 4Zm22 0-10 2 7 4Z" fill="#251a26"/><path d="M42 59q8 6 16 0M45 70h10v17H45z" fill="#d7a747"/>`,
    queen: `<path d="M22 42 17 16l18 13L50 5l15 24 18-13-5 29Z" fill="#d6aa4c" stroke="#ffdf81" stroke-width="4"/><path d="M34 40q16-14 32 0v31q-16 13-32 0Z" fill="#e1a271"/><path d="M37 45h10v3H37m16 0h10v-3H53Z" fill="#271c23"/><path d="M44 62q6 4 12 0" fill="none" stroke="#823c42" stroke-width="3"/><path d="M34 40 22 71l12 15 9-16-4-10m25-20 12 31-12 15-9-16 4-10" fill="#171c37" stroke="#d6aa4c" stroke-width="3"/>`,
    anubis: `<path d="M40 43 23 14 29 55 18 70l12 18 24-3 15 3 12-18-11-15 6-41-19 29Z" fill="#232342" stroke="#e1b34d" stroke-width="4"/><path d="m37 46 13 6 13-6-4 22-10 8-11-8Z" fill="#836f72"/><path d="m39 53 9 2-6 4Zm22 0-9 2 6 4Z" fill="#f3cf67"/><path d="m45 67 5 4 5-4" fill="none" stroke="#262039" stroke-width="3"/><path d="M45 78h10v13H45z" fill="#c6933d"/>`,
    scarab: `<path d="M50 20 62 8 71 27l18 7-11 14 4 29-19-4-13 18-13-18-19 4 4-29L11 34l18-7 9-19Z" fill="#16a8a0" stroke="#e5c25e" stroke-width="4"/><path d="M50 22 39 39l11 12 11-12Zm-12 23-5 23 17 12m12-35 5 23-17 12M28 34l14 7m30-7-14 7" fill="none" stroke="#f4d875" stroke-width="4"/><circle cx="50" cy="17" r="7" fill="#d3a94a"/>`,
    guardian: `<path d="m50 7 29 11v22q0 27-29 44Q21 67 21 40V18Z" fill="#17344d" stroke="#e3b751" stroke-width="5"/><path d="M34 41q16-14 32 0v26q-16 11-32 0Z" fill="#c68b5c"/><path d="m29 35 21-19 21 19-9 7H38Z" fill="#bb8036" stroke="#f3d16f" stroke-width="3"/><path d="M37 47h10m6 0h10" stroke="#211d2b" stroke-width="4"/><path d="M42 64q8 5 16 0" fill="none" stroke="#382533" stroke-width="3"/><path d="M35 77 50 70l15 7-5 14H40Z" fill="#087d8c"/>`
  }[id];
  if (head) return `<svg viewBox="0 0 100 100" aria-hidden="true">${head}</svg>`;
  const icons = { lapis: "◆", ruby: "✦", ankh: "☥", chest: "♜" };
  return `<span class="simple-glyph" aria-hidden="true">${icons[id] || "✧"}</span>`;
}

function slotSymbolMarkup(id, index, winning = false) {
  const symbol = symbolById[id] || symbolById.lapis;
  return `<div class="slot-cell symbol-${symbol.id}${winning ? " winning-symbol" : ""}" data-cell="${index}" aria-label="${symbol.name}"><span class="symbol-art">${characterArt(symbol.id)}</span><strong>${symbol.short}</strong></div>`;
}

function gridMarkup(grid, winningPositions = []) {
  const wins = new Set(winningPositions);
  return grid.flatMap(row => row).map((id, index) => slotSymbolMarkup(id, index, wins.has(index))).join("");
}

function rulesMarkup() {
  return `<div class="rule-item"><span class="rule-icon rule-pharaoh">${characterArt("pharaoh")}</span><span><b>Pharao · Wild</b><small>Ersetzt alle Gewinnsymbole.</small></span></div>
    <div class="rule-item"><span class="rule-icon">${characterArt("queen")}</span><span><b>Königin · Premium</b><small>Das wertvollste Cluster-Symbol.</small></span></div>
    <div class="rule-item"><span class="rule-icon">${characterArt("anubis")}</span><span><b>Anubis · Freispiele</b><small>3 Scatter = 10 Freispiele; jeder weitere +2.</small></span></div>
    <div class="rule-item"><span class="rule-icon">${characterArt("scarab")}</span><span><b>Skarabäus · Multiplikator</b><small>Jeder Treffer erhöht den Kaskaden-Multiplikator.</small></span></div>
    <div class="rule-item"><span class="rule-icon">${characterArt("guardian")}</span><span><b>Wächter · Spezial</b><small>Verwandelt Zeichen in benachbarten Feldern zu Wilds.</small></span></div>`;
}

function renderSlotGame(message = "Finde verbundene Gruppen aus mindestens 8 gleichen Symbolen.", grid = null, winningPositions = []) {
  if (!user || !slotConfig) return;
  const previewGrid = grid || Array.from({ length: 5 }, (_, row) =>
    Array.from({ length: 6 }, (_, col) => ["queen", "lapis", "ruby", "ankh", "scarab", "guardian"][(row * 2 + col) % 6])
  );
  const hold = user.holdWin;
  const freeSpins = user.freeSpins || 0;
  const canSpin = !slotBusy && !hold.active && (freeSpins > 0 || user.coins >= slotConfig.cost);
  const multiplier = freeSpins ? user.freeMultiplier : 1;
  gameContent.innerHTML = `
    <div class="slot-game-panel ${slotBusy ? "is-spinning" : ""}">
      <div class="slot-hud">
        <div class="hud-balance"><span>DEIN DEMO-GOLD</span><strong id="slotBalance">${formatCoins(user.coins)} DG</strong></div>
        <div class="hud-pill"><span>FREISPIELE</span><strong>${freeSpins}</strong></div>
        <div class="hud-pill ${freeSpins ? "is-active" : ""}"><span>MULTIPLIKATOR</span><strong>×${multiplier || 2}</strong></div>
        <div class="hud-pill"><span>LETZTER GEWINN</span><strong>${formatCoins(user.lastWin || 0)} DG</strong></div>
      </div>
      <div class="slot-layout">
        <div class="slot-board-wrap">
          <div class="slot-machine-heading"><span>✦</span><b>PHARAOH'S RICHES</b><span>✦</span></div>
          <div class="slot-board" id="slotBoard" aria-label="Sechs Walzen mit je fünf Symbolen" aria-live="polite">${gridMarkup(previewGrid, winningPositions)}</div>
          <div class="slot-board-foot"><span>6 WALZEN · 5 REIHEN</span><span>CLUSTER-GEWINNE · KASKADEN</span></div>
          ${hold.active ? `<div class="hold-feature"><div class="hold-title"><span>♜</span><div><b>HOLD &amp; WIN</b><small>${hold.spins} Versuche verbleiben</small></div></div><div class="hold-coins">${Array.from({ length: 9 }, (_, i) => `<span class="${hold.positions[i] ? "coin-found" : ""}">${hold.positions[i] ? `✦<small>${hold.positions[i]}</small>` : "·"}</span>`).join("")}</div><button class="button hold-button" id="holdStep" type="button" ${slotBusy ? "disabled" : ""}>Schatzfeld aufdecken</button></div>` : ""}
        </div>
        <aside class="slot-sidebar"><div class="temple-card"><span class="temple-sun">☼</span><b>IM TEMPEL</b><p>Jeder Gewinn verschwindet. Neue Symbole fallen nach und können weitere Gewinne bilden.</p></div><h3>Die Wächter</h3>${rulesMarkup()}<div class="jackpot-card"><span>✦ SCHATZTRUHE</span><b>Hold &amp; Win</b><small>3 Schatzsymbole starten das Bonusspiel.</small></div></aside>
      </div>
      <div class="slot-controls"><div class="bet-control"><span>EINSATZ</span><strong>${formatCoins(slotConfig.cost)} DG</strong></div><p class="slot-result" id="slotResult" aria-live="polite">${message}</p><button class="button slot-spin-button" id="slotSpin" type="button" ${canSpin ? "" : "disabled"}>${slotBusy ? "Die Walzen drehen …" : hold.active ? "Bonusspiel aktiv" : freeSpins ? `Freispiel drehen · ×${multiplier || 2}` : `DREHEN · ${formatCoins(slotConfig.cost)} DG`}</button></div>
      <div class="slot-stats"><span>RUNDE <b>${formatCoins(user.rounds || 0)}</b></span><span>GESAMTGEWINN <b>${formatCoins(user.totalWinnings || 0)} DG</b></span><span>GRÖSSTER GEWINN <b>${formatCoins(user.biggestWin || 0)} DG</b></span></div>
      <details class="slot-history" id="slotHistory"><summary>Letzte Runden &amp; Gewinne anzeigen</summary><div class="history-list" id="historyList">Öffne den Verlauf, um deine letzten Runden zu laden.</div></details>
      <p class="slot-disclaimer">Reine Browser-Demo mit virtuellem Spielgeld · keine Käufe, Auszahlungen oder realen Preise.</p>
    </div>`;
  $("#slotSpin").addEventListener("click", spinSlot);
  $("#slotHistory").addEventListener("toggle", event => {
    if (event.currentTarget.open) loadSlotHistory();
  });
  const holdButton = $("#holdStep");
  if (holdButton) holdButton.addEventListener("click", playHoldStep);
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
  renderSlotGame("Die Walzen erwachen. Das Ergebnis steht bereits fest.");
  $("#slotBoard").classList.add("reels-spinning");
  let data;
  try {
    data = await api("slot/spin", { method: "POST" });
  } catch (error) {
    slotBusy = false;
    if (error.data && error.data.user) setUser(error.data.user);
    showToast(error.message);
    if (currentGame === "slot") renderSlotGame(error.message);
    return;
  }

  await sleep(850);
  for (const cascade of data.cascades) {
    if (currentGame !== "slot") break;
    const board = $("#slotBoard");
    if (!board) break;
    board.classList.remove("reels-spinning");
    board.innerHTML = gridMarkup(cascade.grid, cascade.wins.flatMap(win => win.positions));
    if (cascade.wins.length) {
      await sleep(530);
      board.innerHTML = gridMarkup(cascade.nextGrid);
      await sleep(260);
    } else {
      await sleep(450);
    }
  }
  slotBusy = false;
  setUser(data.user);
  if (currentGame !== "slot") return;
  const notes = [];
  if (data.won) notes.push(`+${formatCoins(data.won)} Demo-Gold gewonnen`);
  if (data.freeAward) notes.push(`${data.freeAward} Freispiele mit ×2 Multiplikator`);
  if (data.holdTriggered) notes.push("Die Schatztruhe öffnet Hold & Win!");
  if (data.guardianTransforms) notes.push(`Der Wächter verwandelte ${data.guardianTransforms} Symbole zu Wilds`);
  if (data.cascades.length > 1) notes.push(`${data.cascades.length - 1} Kaskaden`);
  renderSlotGame(notes.join(" · ") || "Die Zeichen ziehen weiter. Versuch dein Glück erneut.", data.finalGrid);
  if (data.won || data.freeAward || data.holdTriggered) $("#slotBoard").classList.add("board-celebrate");
}

async function playHoldStep() {
  if (slotBusy || !user || !user.holdWin.active) return;
  slotBusy = true;
  renderSlotGame("Ein Schatz könnte sich in jedem Feld verbergen.");
  try {
    const data = await api("slot/hold", { method: "POST" });
    await sleep(650);
    setUser(data.user);
    const message = data.ended
      ? `Hold & Win beendet · +${formatCoins(data.won)} Demo-Gold`
      : data.found ? `Münze gefunden · ${data.spins} Versuche verbleiben` : `Kein Schatz · ${data.spins} Versuche verbleiben`;
    slotBusy = false;
    renderSlotGame(message);
  } catch (error) {
    slotBusy = false;
    if (error.data && error.data.user) setUser(error.data.user);
    showToast(error.message);
    if (currentGame === "slot") renderSlotGame(error.message);
  }
}

/* ------------------------------------------------------------------ */
/*  Start                                                              */
/* ------------------------------------------------------------------ */

// Anzeige der Manufaktur läuft sekündlich weiter, der Server bleibt die Quelle der Wahrheit.
setInterval(() => {
  if (!user) return;
  updateBalances();
  renderDaily();
}, 1000);

setInterval(() => {
  if (document.visibilityState === "visible") refreshUser();
}, 30 * 1000);

setInterval(() => {
  if (document.visibilityState === "visible") refreshLeaderboard();
}, 60 * 1000);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    refreshUser();
    refreshLeaderboard();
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
