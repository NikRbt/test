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
let currentGame = null;     // "mint" | "slot" | null
let slotBusy = false;
let toastTimer = null;
let pressQueue = 0;
let pressRunning = false;

const slotSymbols = [
  { id: "mira", name: "Mira · Mooswächterin", short: "MIRA", role: "regular" },
  { id: "ori", name: "Ori · Glühkäfer", short: "ORI", role: "regular" },
  { id: "vela", name: "Vela · Sternenfüchsin", short: "VELA", role: "regular" },
  { id: "moon", name: "Mondtor · Freispiele", short: "FREISPIEL", role: "free" },
  { id: "elder", name: "Elder · Bonusgeist", short: "BONUS", role: "bonus" }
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
  if (!user) return 0;
  if (!user.mintLevel) return user.coins;
  const seconds = Math.max(0, Math.floor((performance.now() - syncedAt) / 1000));
  return user.coins + user.mintLevel * seconds;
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
    elements.welcomeTitle.textContent = "Willkommen bei Fettcoin";
    elements.welcomeText.textContent = "Melde dich an oder erstelle ein Konto, um zu spielen.";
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

  const mintBalance = $("#mintBalance");
  if (mintBalance) mintBalance.textContent = `${coins} DC`;
  const upgrade = $("#mintUpgrade");
  if (upgrade) upgrade.disabled = liveCoins() < user.mintUpgradeCost;
  const slotBalance = $("#slotBalance");
  if (slotBalance) slotBalance.innerHTML = `${coins} <small>DC</small>`;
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
    if (currentGame === "mint") updateMintPanel();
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
/*  Spiele-Fenster                                                     */
/* ------------------------------------------------------------------ */

function gameShell(id, title, description) {
  $("#gameEyebrow").textContent = id === "mint" ? "DEINE WERKSTATT" : "WALDLICHT · DEMO-SPIEL";
  $("#gameTitle").textContent = title;
  $("#gameDescription").textContent = description;
  gameModal.hidden = false;
  document.body.classList.add("dialog-open");
  currentGame = id;
}

function closeGame() {
  gameModal.hidden = true;
  document.body.classList.remove("dialog-open");
  currentGame = null;
  refreshLeaderboard();
}

document.querySelectorAll(".game-button").forEach(button => button.addEventListener("click", () => {
  if (!user) {
    openModal("login");
    return;
  }
  if (button.dataset.game === "mint") openMintGame();
  if (button.dataset.game === "slot") openSlotGame();
}));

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

/* ------------------------------------------------------------------ */
/*  Münzmanufaktur                                                     */
/* ------------------------------------------------------------------ */

function openMintGame() {
  gameShell("mint", "Die Münzmanufaktur", "Eine ruhige Werkstatt, die mit jedem Ausbau mehr für dich produziert.");
  renderMintGame();
  refreshUser();
}

function mintFeedbackText() {
  return `Jeder Ausbau produziert dauerhaft ${user.mintLevel + 1} DC pro Sekunde.`;
}

function updateMintPanel() {
  if (!user || currentGame !== "mint") return;
  const production = $("#mintProduction");
  const level = $("#mintLevel");
  const cost = $("#mintUpgradeCost");
  const feedback = $("#mintFeedback");
  if (production) production.innerHTML = `${user.mintLevel} <small>DC / Sek.</small>`;
  if (level) level.textContent = `Stufe ${user.mintLevel}`;
  if (cost) cost.textContent = `${formatCoins(user.mintUpgradeCost)} DC`;
  if (feedback && !feedback.dataset.custom) feedback.textContent = mintFeedbackText();
  updateBalances();
}

function renderMintGame() {
  if (!user) return;
  gameContent.innerHTML = `
    <div class="mint-game-panel">
      <div class="mint-machine" aria-hidden="true"><div class="machine-window"><span class="mint-disc"></span></div><div class="machine-slot"></div><span class="machine-light"></span></div>
      <div class="mint-stats"><div><span>Kontostand</span><strong id="mintBalance">${formatCoins(liveCoins())} DC</strong></div><div><span>Produktion</span><strong id="mintProduction">${user.mintLevel} <small>DC / Sek.</small></strong></div><div><span>Presse</span><strong id="mintLevel">Stufe ${user.mintLevel}</strong></div></div>
      <div class="mint-actions"><button class="button mint-press" id="mintPress" type="button">Münze prägen <span>+1 DC</span></button><button class="button button-light mint-upgrade" id="mintUpgrade" type="button" ${liveCoins() < user.mintUpgradeCost ? "disabled" : ""}>Presse ausbauen <span id="mintUpgradeCost">${formatCoins(user.mintUpgradeCost)} DC</span></button></div>
      <p class="game-feedback" id="mintFeedback" aria-live="polite">${mintFeedbackText()}</p>
    </div>`;

  $("#mintPress").addEventListener("click", pressMint);
  $("#mintUpgrade").addEventListener("click", upgradeMint);
}

async function flushPresses() {
  if (pressRunning) return;
  pressRunning = true;
  while (pressQueue > 0 && user) {
    pressQueue -= 1;
    try {
      const data = await api("mint/press", { method: "POST" });
      // Noch nicht bestätigte Klicks bleiben sichtbar.
      setUser({ ...data.user, coins: data.user.coins + pressQueue });
      if (currentGame === "mint") updateMintPanel();
    } catch (error) {
      pressQueue = 0;
      if (error.status === 429) showToast(error.message);
      await refreshUser();
    }
  }
  pressRunning = false;
}

function pressMint() {
  if (!user) return;
  // Sofort sichtbar, der Server bestätigt gleich danach.
  user = { ...user, coins: user.coins + 1 };
  pressQueue += 1;
  updateBalances();

  const press = $("#mintPress");
  press.classList.add("pressed");
  setTimeout(() => press.classList.remove("pressed"), 180);
  const disc = $(".mint-disc");
  if (disc) {
    disc.classList.remove("mint-spin");
    void disc.offsetWidth;
    disc.classList.add("mint-spin");
  }
  flushPresses();
}

async function upgradeMint() {
  const button = $("#mintUpgrade");
  if (button) button.disabled = true;
  try {
    const data = await api("mint/upgrade", { method: "POST" });
    setUser(data.user);
    renderMintGame();
    showToast("Die Presse wurde verbessert.");
  } catch (error) {
    if (error.data && error.data.user) setUser(error.data.user);
    showToast(error.message);
    if (currentGame === "mint") updateMintPanel();
  }
}

/* ------------------------------------------------------------------ */
/*  Sternenlauf (Slot) – die Ergebnisse kommen vom Server               */
/* ------------------------------------------------------------------ */

function getSlotState() {
  if (!user) return { coins: 0, freeSpins: 0, bonusSpins: 0, bonusProgress: 0 };
  return {
    coins: liveCoins(),
    freeSpins: user.freeSpins,
    bonusSpins: user.bonusSpins,
    bonusProgress: user.bonusProgress
  };
}

async function openSlotGame() {
  gameShell("slot", "Waldlicht: Sternenlauf", "Vier Walzen, sechzehn Felder und fünf handgezeichnete Waldgeister.");
  try {
    const data = await api("slot/open", { method: "POST" });
    slotConfig = data.slot;
    setUser(data.user);
    if (data.gifted) showToast(`Willkommen zurück! ${data.user.freeSpins} Freispiele warten auf dich.`);
  } catch (error) {
    if (!slotConfig) {
      closeGame();
      showToast(error.message);
      return;
    }
  }
  if (currentGame === "slot") renderSlotGame();
}

function slotRulesMarkup() {
  const cfg = slotConfig;
  const line = id => `${formatCoins(cfg.payouts[id])} / ${formatCoins(cfg.payouts[id] * 2)} DC`;
  return `<span><b>Mira · Mooswächterin</b><i>3 / 4 in einer Reihe: ${line("mira")}</i></span><span><b>Ori · Glühkäfer</b><i>3 / 4 in einer Reihe: ${line("ori")}</i></span><span><b>Vela · Sternenfüchsin</b><i>3 / 4 in einer Reihe: ${line("vela")}</i></span><span><b>Mondtor</b><i>${cfg.moonNeed} beliebige Felder: ${cfg.freeAward} Freispiele</i></span><span><b>Elder · Bonusgeist</b><i>${cfg.bonusNeed} Treffer insgesamt: ${cfg.bonusAward} Bonusdrehs</i></span><span><b>Bonusdrehs</b><i>Jeder Gewinn wird ×${cfg.bonusMultiplier}</i></span>`;
}

function renderSlotGame(result = "Drei gleiche Figuren auf einer Linie zahlen aus. Genug Mondtore starten Freispiele.", displayGrid = null, winningLines = []) {
  if (!user || !slotConfig) return;
  const cfg = slotConfig;
  const state = getSlotState();
  const freeMode = state.freeSpins > 0;
  const bonusMode = !freeMode && state.bonusSpins > 0;
  const canSpin = !slotBusy && (freeMode || bonusMode || state.coins >= cfg.cost);
  gameContent.innerHTML = `
    <div class="slot-game-panel ${slotBusy ? "is-spinning" : ""}">
      <div class="slot-topline"><div><span>DEMO-GUTHABEN</span><strong id="slotBalance">${formatCoins(state.coins)} <small>DC</small></strong></div><div class="slot-mode-counters"><div class="free-spin-counter ${state.freeSpins ? "has-spins" : ""}"><span>FREISPIELE</span><strong>${state.freeSpins}</strong></div><div class="free-spin-counter bonus-spin-counter ${state.bonusSpins ? "has-spins" : ""}"><span>BONUS · ×${cfg.bonusMultiplier}</span><strong>${state.bonusSpins}</strong></div></div></div>
      <div class="slot-stage" id="slotStage">
        <div class="slot-marquee"><span>W A L D L I C H T</span><i></i></div>
        <div class="slot-reels" aria-label="Vier Walzen mit je vier sichtbaren Symbolen" aria-live="polite">${[0, 1, 2, 3].map(column => `<div class="slot-reel" data-reel="${column}"><div class="reel-track">${Array.from({ length: 4 }, (_, row) => {
          const symbol = displayGrid ? displayGrid[row][column] : slotSymbols[(row + column) % 3];
          const wins = winningLines.some(win => win.row === row && column >= win.start && column < win.start + win.length);
          return slotSymbolMarkup(symbol, wins);
        }).join("")}</div></div>`).join("")}</div>
        <div class="slot-lights" aria-hidden="true">${Array.from({ length: 12 }, () => "<i></i>").join("")}</div>
      </div>
      <div class="slot-bonus-meter"><div class="bonus-copy"><span>ELDERS BONUSPFAD</span><strong>${state.bonusProgress} / ${cfg.bonusNeed} Treffer</strong></div><div class="bonus-track"><i style="width:${Math.min(100, state.bonusProgress * 100 / cfg.bonusNeed)}%"></i></div><p>Jeder Elder zählt. Bei ${cfg.bonusNeed} Treffern gibt es <b>${cfg.bonusAward} Bonusdrehs mit doppeltem Gewinn</b>.</p></div>
      <p class="slot-result" id="slotResult" aria-live="polite">${result}</p>
      <button class="button slot-spin-button" id="slotSpin" type="button" ${canSpin ? "" : "disabled"}>${bonusMode ? `Bonus drehen · ${state.bonusSpins} ×${cfg.bonusMultiplier} übrig` : freeMode ? `Freispiel drehen · ${state.freeSpins} übrig` : `Drehen · ${cfg.cost} Demo-Coins`}</button>
      <details class="slot-rules"><summary>Figuren, Linien und Regeln</summary><div class="slot-rules-grid">${slotRulesMarkup()}</div></details>
      <p class="slot-disclaimer">Nur virtuelle Demo-Punkte. Kein Einsatz mit echtem Geld, keine Auszahlung, keine Preise.</p>
    </div>`;
  $("#slotSpin").addEventListener("click", spinSlot);
}

function slotSymbolMarkup(symbol, isWinning = false) {
  return `<div class="slot-symbol symbol-${symbol.id}${isWinning ? " winning-symbol" : ""}" aria-label="${symbol.name}"><span class="slot-portrait portrait-${symbol.id}" aria-hidden="true"><i></i><b></b></span><strong>${symbol.short}</strong></div>`;
}

function randomFillerSymbol() {
  return slotSymbols[Math.floor(Math.random() * slotSymbols.length)];
}

async function spinSlot() {
  if (slotBusy || !user || !slotConfig) return;
  const cfg = slotConfig;
  const state = getSlotState();
  if (!state.freeSpins && !state.bonusSpins && state.coins < cfg.cost) return;

  slotBusy = true;
  const button = $("#slotSpin");
  button.disabled = true;
  button.textContent = "Die Waldgeister drehen …";
  $("#slotResult").textContent = "Die vier Walzen laufen …";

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

  // Ergebnis steht fest. Sichtbar wird erst der Einsatz abgezogen, der Gewinn erscheint nach der Animation.
  user = {
    ...user,
    coins: user.coins - (data.mode === "paid" ? cfg.cost : 0)
  };
  render();

  const isBonusSpin = data.mode === "bonus";
  const grid = data.grid.map(row => row.map(id => symbolById[id]));
  $("#slotResult").textContent = isBonusSpin
    ? `Bonuslauf aktiv · Gewinne zählen ×${cfg.bonusMultiplier}.`
    : "Die vier Walzen laufen …";

  const cellSize = Math.max(54, Math.floor($(".slot-reel").clientHeight / 4));
  document.querySelectorAll(".slot-reel").forEach((reel, column) => {
    const track = reel.querySelector(".reel-track");
    const filler = Array.from({ length: 24 }, () => slotSymbolMarkup(randomFillerSymbol())).join("");
    const finalSymbols = grid.map(row => slotSymbolMarkup(row[column])).join("");
    const duration = 1900 + column * 280;
    track.innerHTML = `${filler}${finalSymbols}`;
    track.style.setProperty("--cell-size", `${cellSize}px`);
    track.style.setProperty("--reel-stop", `${-24 * cellSize}px`);
    track.style.setProperty("--reel-duration", `${duration}ms`);
    track.style.transition = "none";
    track.style.transform = "translateY(0)";
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        track.style.transition = `transform ${duration}ms cubic-bezier(.12,.74,.15,1)`;
        track.style.transform = `translateY(${-24 * cellSize}px)`;
      });
    });
    window.setTimeout(() => reel.classList.add("reel-landed"), duration);
  });

  window.setTimeout(() => {
    slotBusy = false;
    setUser(data.user);

    const prizes = [];
    if (data.won) prizes.push(`${data.wins.length} Gewinnlinie${data.wins.length === 1 ? "" : "n"} · +${formatCoins(data.won)} DC${isBonusSpin ? ` (×${cfg.bonusMultiplier})` : ""}`);
    if (data.freeAward) prizes.push(`${cfg.moonNeed} Mondtore · ${data.freeAward} Freispiele`);
    if (data.bonusAward) prizes.push(`Elder-Bonus · ${data.bonusAward} Bonusdrehs mit ×${cfg.bonusMultiplier}`);
    const message = prizes.length
      ? prizes.join(" · ")
      : data.mode !== "paid"
        ? "Keine Gewinnlinie diesmal. Der Freidreh hat nichts gekostet."
        : "Noch kein Treffer. Drei gleiche Waldgeister auf einer Reihe gewinnen.";

    if (currentGame !== "slot") return;
    renderSlotGame(message, grid, data.wins);
    if (data.won || data.freeAward || data.bonusAward) {
      $("#slotStage")?.classList.add("slot-celebrate");
      setTimeout(() => $("#slotStage")?.classList.remove("slot-celebrate"), 1600);
    }
  }, 2900);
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
