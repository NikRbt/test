import { api, money, compactMoney } from "./api.js";
import { initCity } from "./city.js";
import { initSlot } from "./slot.ts";

const $ = selector => document.querySelector(selector);
let authMode = "login";
let currentState = null;
let socket = null;
let casino = null;

function toast(message, error = false) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.toggle("error", error);
  node.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove("show"), 3200);
}
function setAuthMode(mode) {
  authMode = mode;
  document.querySelectorAll("[data-auth]").forEach(btn => btn.classList.toggle("active", btn.dataset.auth === mode));
  $("#auth-title").textContent = mode === "login" ? "Willkommen zurück." : "Dein Imperium beginnt hier.";
  $("#auth-subtitle").textContent = mode === "login" ? "Melde dich an und führe dein Imperium weiter." : "Erstelle dein Konto und starte in Metro City.";
  $("#auth-submit").textContent = mode === "login" ? "Zur Stadt" : "Konto erstellen";
  $("#password").autocomplete = mode === "login" ? "current-password" : "new-password";
  $("#auth-error").textContent = "";
}
function showGame() {
  $("#auth-screen").classList.add("hidden");
  $("#game").classList.remove("hidden");
}
function showAuth() {
  $("#game").classList.add("hidden");
  $("#auth-screen").classList.remove("hidden");
}
function go(view) {
  document.querySelectorAll(".view").forEach(v => v.classList.toggle("active", v.id === `view-${view}`));
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  if (view === "ranking") loadLeaderboard();
  if (view === "missions" || view === "inventory" || view === "shop") loadState();
  if (view === "shop") loadShop();
  if (view === "casino" && casino) casino.load();
}
function renderUser(user) {
  currentState = { ...(currentState || {}), user };
  $("#cash-value").textContent = money(user.cash);
  $("#debt-value").textContent = compactMoney(user.debt);
  $("#level-value").textContent = String(user.level).padStart(2, "0");
  $("#player-name").textContent = user.username;
  $("#bank-debt").textContent = money(user.debt);
  $("#debt-small").textContent = compactMoney(user.debt);
  const paid = Math.max(0, 100 * (1 - user.debt / 10000000000));
  $("#debt-progress").style.width = `${Math.max(0, Math.min(100, paid))}%`;
  $("#debt-percent").textContent = `${paid.toFixed(2).replace(".", ",")} %`;
}
function renderMissions(missions) {
  const icons = { city_delivery: "↗", street_promo: "✦", business_contract: "▣" };
  $("#missions-list").innerHTML = missions.map(m => `
    <article class="mission-card panel">
      <div class="mission-icon">${icons[m.key] || "◇"}</div>
      <div class="mission-info"><span class="eyebrow">CITY CONTRACT</span><h3>${m.title}</h3><p class="muted">Erledige einen Auftrag für die Stadtverwaltung.</p><strong>+ ${money(m.reward)}</strong></div>
      <button class="btn ${m.available ? "primary" : "secondary"}" data-mission="${m.key}" ${m.available ? "" : "disabled"}>${m.available ? "Auftrag erledigen" : "In Abklingzeit"}</button>
    </article>`).join("");
  document.querySelectorAll("[data-mission]").forEach(btn => btn.addEventListener("click", () => completeMission(btn.dataset.mission)));
}
function renderInventory(items) {
  $("#inventory-list").innerHTML = items.length ? items.map(item => `
    <article class="item-card panel"><div class="item-visual">◇</div><span class="tag">GADGET</span><h3>${item.name}</h3><p class="muted">${item.description}</p><small>Besitz: ${item.quantity}</small></article>`).join("") :
    `<div class="empty-state panel"><div>▦</div><h3>Dein Inventar ist noch leer.</h3><p class="muted">Besuche den Gadget-Shop und beginne deine Sammlung.</p><button class="btn primary" data-go="shop">Zum Shop</button></div>`;
  document.querySelectorAll("[data-go]").forEach(btn => btn.onclick = () => go(btn.dataset.go));
}
function renderProperties(properties = []) {
  document.querySelectorAll("[data-property]").forEach(btn => {
    const owned = properties.includes(btn.dataset.property);
    btn.disabled = owned;
    btn.textContent = owned ? "Bereits im Besitz" : "Standort kaufen";
  });
}
async function loadState() {
  try {
    const data = await api("/api/game/state");
    currentState = data;
    renderUser(data.user);
    renderMissions(data.missions);
    renderInventory(data.inventory);
    renderProperties(data.properties);
  } catch (e) { toast(e.message, true); }
}
async function loadShop() {
  try {
    const { items } = await api("/api/game/shop");
    $("#shop-list").innerHTML = items.map(item => `
      <article class="item-card panel"><div class="item-visual">◇</div><span class="tag">GADGET</span><h3>${item.name}</h3><p class="muted">${item.description}</p><strong>${money(item.price)}</strong><button class="btn secondary full" data-buy="${item.key}">Kaufen</button></article>`).join("");
    document.querySelectorAll("[data-buy]").forEach(btn => btn.addEventListener("click", () => buyItem(btn.dataset.buy)));
  } catch (e) { toast(e.message, true); }
}
async function completeMission(key) {
  try {
    const data = await api(`/api/game/mission/${key}`, { method: "POST" });
    renderUser(data.state);
    toast(`Auftrag erledigt: +${money(data.reward)}`);
    loadState();
  } catch (e) { toast(e.message, true); }
}
async function buyItem(key) {
  try {
    const data = await api(`/api/game/shop/${key}`, { method: "POST" });
    renderUser(data.state);
    renderInventory(data.inventory);
    toast("Gegenstand erfolgreich gekauft.");
    loadShop();
  } catch (e) { toast(e.message, true); }
}
async function loadLeaderboard() {
  try {
    const { players } = await api("/api/game/leaderboard");
    $("#leaderboard-list").innerHTML = players.map((p, index) => `
      <div class="table-row"><span><b class="rank">${String(index + 1).padStart(2, "0")}</b><strong>${escapeHtml(p.username)}</strong></span><span>LVL ${p.level}</span><span>${compactMoney(p.cash)}</span><strong class="${p.net_worth >= 0 ? "positive" : "negative"}">${compactMoney(p.net_worth)}</strong></div>`).join("") || `<div class="empty-state">Noch keine Spieler.</div>`;
  } catch (e) { toast(e.message, true); }
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
async function repay() {
  const amount = Number($("#repay-amount").value);
  try {
    const data = await api("/api/game/bank/repay", { method: "POST", body: { amount } });
    renderUser(data.state);
    $("#bank-message").textContent = `Erfolgreich ${money(data.paid)} zurückgezahlt.`;
    toast("Tilgung erfolgreich.");
    loadState();
  } catch (e) { $("#bank-message").textContent = e.message; }
}
async function buyProperty(key, price) {
  try {
    const result = await api(`/api/game/property/${key}`, { method: "POST" });
    renderUser(result.state);
    toast("Standort gekauft.");
    loadState();
  } catch (e) { toast(e.message, true); }
}
function connectRealtime() {
  if (!window.io) return;
  socket = window.io();
  socket.on("presence", data => {
    $("#online-count").textContent = `${data.online} Spieler online`;
    $("#online-big").textContent = data.online;
  });
  socket.on("leaderboard:update", data => {
    if ($("#view-ranking").classList.contains("active")) {
      $("#leaderboard-list").innerHTML = data.players.map((p, i) => `<div class="table-row"><span><b class="rank">${String(i + 1).padStart(2, "0")}</b><strong>${escapeHtml(p.username)}</strong></span><span>LVL ${p.level}</span><span>${compactMoney(p.cash)}</span><strong class="${p.net_worth >= 0 ? "positive" : "negative"}">${compactMoney(p.net_worth)}</strong></div>`).join("");
    }
  });
}
async function enterGame() {
  const data = await api("/api/auth/me");
  renderUser(data.user);
  showGame();
  await loadState();
  connectRealtime();
}
document.querySelectorAll("[data-auth]").forEach(btn => btn.addEventListener("click", () => setAuthMode(btn.dataset.auth)));
$("#auth-form").addEventListener("submit", async event => {
  event.preventDefault();
  $("#auth-error").textContent = "";
  try {
    const data = await api(`/api/auth/${authMode}`, { method: "POST", body: {
      username: $("#username").value,
      password: $("#password").value
    }});
    renderUser(data.user);
    showGame();
    await loadState();
    connectRealtime();
  } catch (e) { $("#auth-error").textContent = e.message; }
});
$("#logout").addEventListener("click", async () => {
  if (socket) socket.disconnect();
  await api("/api/auth/logout", { method: "POST" });
  showAuth();
});
document.querySelectorAll(".nav-btn").forEach(btn => btn.addEventListener("click", () => go(btn.dataset.view)));
document.querySelectorAll("[data-go]").forEach(btn => btn.addEventListener("click", () => go(btn.dataset.go)));
$("#repay-btn").addEventListener("click", repay);
document.querySelectorAll("[data-property]").forEach(btn => btn.addEventListener("click", () => buyProperty(btn.dataset.property, Number(btn.dataset.price))));
casino = initSlot({ api, money, onUser: renderUser, toast });
initCity(go);

(async () => {
  try { await enterGame(); }
  catch { showAuth(); }
})();
