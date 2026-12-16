import Chart from "chart.js/auto";
import { api } from "./api.js";

const $ = selector => document.querySelector(selector);
const state = { user: null, entries: [], columns: [], editingId: null, cashflowChart: null, categoryChart: null, toastTimer: null };
const chartColors = ["#65b994", "#62a8bd", "#e0ad5d", "#dc796e", "#9aa7cf", "#a5b56d", "#cf8eab", "#8198a5"];

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]));
}

function formatMoney(cents) {
  return new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(cents / 100);
}

function showToast(message, error = false) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.toggle("error", error);
  node.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => node.classList.remove("show"), 3000);
}

function showAuth() {
  state.cashflowChart?.destroy();
  state.categoryChart?.destroy();
  $("#app-shell").classList.add("hidden");
  $("#auth-screen").classList.remove("hidden");
}

async function showFinanceApp(user) {
  state.user = user;
  $("#profile-name").textContent = user.username;
  $("#profile-initial").textContent = user.username.slice(0, 1).toUpperCase();
  $("#auth-screen").classList.add("hidden");
  $("#app-shell").classList.remove("hidden");
  await loadFinanceData();
}

async function loadFinanceData() {
  try {
    const data = await api("/api/finance");
    state.entries = data.entries;
    state.columns = data.columns;
    renderAll();
  } catch (error) {
    if (error.status === 401) showAuth();
    else showToast(error.message, true);
  }
}

function renderAll() {
  renderDashboard();
  renderEntries();
}

function getPeriodEntries() {
  const days = $("#period-filter").value;
  if (days === "all") return state.entries;
  const start = new Date();
  start.setDate(start.getDate() - Number(days) + 1);
  const firstDay = toLocalDate(start);
  return state.entries.filter(entry => entry.date >= firstDay);
}

function monthKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function toLocalDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatMonth(key) {
  const [year, month] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("de-DE", { month: "short", year: "2-digit" }).format(new Date(year, month - 1, 1));
}

function renderDashboard() {
  const entries = getPeriodEntries();
  const income = entries.filter(entry => entry.type === "income");
  const expenses = entries.filter(entry => entry.type === "expense");
  const incomeCents = income.reduce((total, entry) => total + entry.amountCents, 0);
  const expenseCents = expenses.reduce((total, entry) => total + entry.amountCents, 0);
  const balance = $("#balance-total");
  balance.textContent = formatMoney(incomeCents - expenseCents);
  balance.classList.toggle("negative-value", incomeCents < expenseCents);
  $("#income-total").textContent = formatMoney(incomeCents);
  $("#expense-total").textContent = formatMoney(expenseCents);
  $("#income-count").textContent = `${income.length} ${income.length === 1 ? "Buchung" : "Buchungen"}`;
  $("#expense-count").textContent = `${expenses.length} ${expenses.length === 1 ? "Buchung" : "Buchungen"}`;

  const monthly = new Map();
  for (const entry of entries) {
    const key = entry.date.slice(0, 7);
    const values = monthly.get(key) || { income: 0, expense: 0 };
    values[entry.type] += entry.amountCents;
    monthly.set(key, values);
  }
  let monthKeys = [...monthly.keys()].sort();
  if ($("#period-filter").value !== "all") {
    const months = Number($("#period-filter").value) <= 90 ? 3 : 12;
    const current = new Date();
    monthKeys = Array.from({ length: months }, (_, index) => {
      const date = new Date(current.getFullYear(), current.getMonth() - months + index + 1, 1);
      return monthKey(date);
    });
  } else {
    monthKeys = monthKeys.slice(-12);
  }

  const hasCashflow = entries.length > 0 && monthKeys.length > 0;
  $("#cashflow-chart").classList.toggle("hidden", !hasCashflow);
  $("#cashflow-empty").classList.toggle("hidden", hasCashflow);
  state.cashflowChart?.destroy();
  state.cashflowChart = null;
  if (hasCashflow) {
    state.cashflowChart = new Chart($("#cashflow-chart"), {
      type: "line",
      data: {
        labels: monthKeys.map(formatMonth),
        datasets: [
          { label: "Einnahmen", data: monthKeys.map(key => (monthly.get(key)?.income || 0) / 100), borderColor: chartColors[0], backgroundColor: "#65b99420", fill: true, tension: .32, pointRadius: 3, pointHoverRadius: 5 },
          { label: "Ausgaben", data: monthKeys.map(key => (monthly.get(key)?.expense || 0) / 100), borderColor: chartColors[3], backgroundColor: "#dc796e18", fill: true, tension: .32, pointRadius: 3, pointHoverRadius: 5 }
        ]
      },
      options: {
        maintainAspectRatio: false,
        interaction: { intersect: false, mode: "index" },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: context => `${context.dataset.label}: ${formatMoney(Math.round(context.raw * 100))}` } } },
        scales: {
          x: { grid: { display: false }, ticks: { color: "#87968b" } },
          y: { beginAtZero: true, grid: { color: "#ffffff0d" }, ticks: { color: "#87968b", callback: value => new Intl.NumberFormat("de-DE", { notation: "compact", maximumFractionDigits: 1 }).format(value) } }
        }
      }
    });
  }

  const categories = new Map();
  for (const entry of expenses) categories.set(entry.category, (categories.get(entry.category) || 0) + entry.amountCents);
  const categoryData = [...categories.entries()].sort((a, b) => b[1] - a[1]);
  const hasCategories = categoryData.length > 0;
  $("#category-chart").classList.toggle("hidden", !hasCategories);
  $("#category-empty").classList.toggle("hidden", hasCategories);
  state.categoryChart?.destroy();
  state.categoryChart = null;
  if (hasCategories) {
    state.categoryChart = new Chart($("#category-chart"), {
      type: "doughnut",
      data: { labels: categoryData.map(([category]) => category), datasets: [{ data: categoryData.map(([, amount]) => amount / 100), backgroundColor: categoryData.map((_, index) => chartColors[index % chartColors.length]), borderColor: "#18211d", borderWidth: 3, hoverOffset: 4 }] },
      options: { maintainAspectRatio: false, cutout: "70%", plugins: { legend: { display: false }, tooltip: { callbacks: { label: context => `${context.label}: ${formatMoney(Math.round(context.raw * 100))}` } } } }
    });
  }
  $("#category-legend").innerHTML = categoryData.slice(0, 6).map(([category, amount], index) => `
    <div class="legend-row"><i style="--legend-color:${chartColors[index % chartColors.length]}"></i><span>${escapeHtml(category)}</span><strong>${formatMoney(amount)}</strong></div>`).join("");

  const recent = state.entries.slice(0, 5);
  $("#recent-entries").innerHTML = recent.map(entry => `
    <div class="recent-row"><span class="transaction-icon ${entry.type}">${entry.type === "income" ? "＋" : "−"}</span><span class="recent-main"><strong>${escapeHtml(entry.category)}</strong><small>${escapeHtml(entry.description || entry.date)}</small></span><time>${formatDate(entry.date)}</time><strong class="recent-amount ${entry.type}">${entry.type === "income" ? "+" : "−"}${formatMoney(entry.amountCents)}</strong></div>`).join("");
  $("#recent-empty").classList.toggle("hidden", recent.length > 0);
}

function formatDate(value) {
  return new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${value}T00:00:00.000Z`));
}

function renderEntries() {
  const customHeaders = state.columns.map(column => `
    <th><span>${escapeHtml(column.label)}</span><button class="column-remove" type="button" data-remove-column="${column.id}" title="Spalte entfernen" aria-label="Spalte ${escapeHtml(column.label)} entfernen">×</button></th>`).join("");
  $("#entries-head").innerHTML = `<tr><th>DATUM</th><th>ART</th><th>KATEGORIE</th><th>BESCHREIBUNG</th><th class="amount-heading">BETRAG</th>${customHeaders}<th><span class="sr-only">Aktionen</span></th></tr>`;

  const query = $("#entry-search").value.trim().toLocaleLowerCase("de-DE");
  const type = $("#type-filter").value;
  const entries = state.entries.filter(entry => {
    if (type !== "all" && entry.type !== type) return false;
    if (!query) return true;
    return [entry.date, entry.category, entry.description, ...state.columns.map(column => entry.customData[column.fieldKey])]
      .some(value => String(value ?? "").toLocaleLowerCase("de-DE").includes(query));
  });
  $("#result-count").textContent = `${entries.length} ${entries.length === 1 ? "Eintrag" : "Einträge"}`;
  $("#entries-body").innerHTML = entries.map(entry => `
    <tr>
      <td class="date-cell">${formatDate(entry.date)}</td>
      <td><span class="type-badge ${entry.type}">${entry.type === "income" ? "Einnahme" : "Ausgabe"}</span></td>
      <td class="category-cell">${escapeHtml(entry.category)}</td>
      <td class="description-cell">${escapeHtml(entry.description || "–")}</td>
      <td class="amount-cell ${entry.type}">${entry.type === "income" ? "+" : "−"}${formatMoney(entry.amountCents)}</td>
      ${state.columns.map(column => `<td class="custom-cell">${escapeHtml(entry.customData[column.fieldKey] ?? "–")}</td>`).join("")}
      <td class="row-actions"><button type="button" data-edit-entry="${entry.id}" aria-label="Buchung bearbeiten" title="Bearbeiten">✎</button><button type="button" data-delete-entry="${entry.id}" aria-label="Buchung löschen" title="Löschen">×</button></td>
    </tr>`).join("");
  $("#entries-empty").classList.toggle("hidden", state.entries.length > 0);
  $("#entries-filter-empty").classList.toggle("hidden", state.entries.length === 0 || entries.length > 0);
}

function showView(view) {
  document.querySelectorAll(".workspace-view").forEach(section => section.classList.toggle("active", section.id === `view-${view}`));
  document.querySelectorAll(".nav-btn").forEach(button => button.classList.toggle("active", button.dataset.view === view));
  if (view === "dashboard") renderDashboard();
  if (view === "entries") renderEntries();
}

function renderCustomFields(values = {}) {
  $("#custom-entry-fields").innerHTML = state.columns.map(column => `
    <label>${escapeHtml(column.label)}<input data-custom-field="${escapeHtml(column.fieldKey)}" type="${column.type === "number" ? "number" : column.type}" ${column.type === "number" ? 'step="any"' : ""} value="${escapeHtml(values[column.fieldKey] ?? "")}" placeholder="Optional"></label>`).join("");
  $("#custom-entry-fields").classList.toggle("hidden", state.columns.length === 0);
}

function openEntryDialog(entry = null) {
  state.editingId = entry?.id ?? null;
  $("#entry-form").reset();
  $("#entry-error").textContent = "";
  $("#entry-dialog-title").textContent = entry ? "Buchung bearbeiten" : "Buchung hinzufügen";
  $("#entry-submit").textContent = entry ? "Änderungen speichern" : "Buchung speichern";
  $("#entry-date").value = entry?.date ?? toLocalDate(new Date());
  $("#entry-amount").value = entry ? (entry.amountCents / 100).toFixed(2) : "";
  $("#entry-category").value = entry?.category ?? "";
  $("#entry-description").value = entry?.description ?? "";
  const typeRadio = document.querySelector(`input[name="type"][value="${entry?.type ?? "expense"}"]`);
  if (typeRadio) typeRadio.checked = true;
  renderCustomFields(entry?.customData);
  $("#entry-dialog").showModal();
}

document.querySelectorAll("[data-auth]").forEach(button => button.addEventListener("click", () => {
  const mode = button.dataset.auth;
  document.querySelectorAll("[data-auth]").forEach(tab => tab.classList.toggle("active", tab === button));
  $("#auth-title").textContent = mode === "login" ? "Willkommen zurück." : "Konto erstellen.";
  $("#auth-subtitle").textContent = mode === "login" ? "Melde dich mit deinem Konto an." : "Wähle deine Zugangsdaten.";
  $("#auth-submit").textContent = mode === "login" ? "Anmelden" : "Konto erstellen";
  $("#password").autocomplete = mode === "login" ? "current-password" : "new-password";
  $("#auth-form").dataset.mode = mode;
  $("#auth-error").textContent = "";
}));

$("#auth-form").addEventListener("submit", async event => {
  event.preventDefault();
  $("#auth-error").textContent = "";
  try {
    const data = await api(`/api/auth/${$("#auth-form").dataset.mode || "login"}`, {
      method: "POST",
      body: { username: $("#username").value, password: $("#password").value }
    });
    await showFinanceApp(data.user);
  } catch (error) {
    $("#auth-error").textContent = error.message;
  }
});

$("#logout").addEventListener("click", async () => {
  try {
    await api("/api/auth/logout", { method: "POST" });
    showAuth();
  } catch (error) {
    showToast(error.message, true);
  }
});

document.querySelectorAll("[data-view]").forEach(button => button.addEventListener("click", () => showView(button.dataset.view)));
document.querySelectorAll("[data-new-entry]").forEach(button => button.addEventListener("click", () => openEntryDialog()));
document.querySelectorAll("[data-close-dialog]").forEach(button => button.addEventListener("click", () => $(`#${button.dataset.closeDialog}`).close()));
$("#period-filter").addEventListener("change", renderDashboard);
$("#entry-search").addEventListener("input", renderEntries);
$("#type-filter").addEventListener("change", renderEntries);

$("#entry-form").addEventListener("submit", async event => {
  event.preventDefault();
  $("#entry-error").textContent = "";
  const customData = Object.fromEntries([...document.querySelectorAll("[data-custom-field]")]
    .map(input => [input.dataset.customField, input.value]));
  const body = {
    date: $("#entry-date").value,
    type: new FormData(event.currentTarget).get("type"),
    category: $("#entry-category").value,
    description: $("#entry-description").value,
    amount: $("#entry-amount").value,
    customData
  };
  try {
    const url = state.editingId ? `/api/finance/entries/${state.editingId}` : "/api/finance/entries";
    await api(url, { method: state.editingId ? "PUT" : "POST", body });
    $("#entry-dialog").close();
    await loadFinanceData();
    showToast(state.editingId ? "Buchung aktualisiert." : "Buchung gespeichert.");
    state.editingId = null;
  } catch (error) {
    $("#entry-error").textContent = error.message;
  }
});

$("#entries-body").addEventListener("click", async event => {
  const editButton = event.target.closest("[data-edit-entry]");
  const deleteButton = event.target.closest("[data-delete-entry]");
  if (editButton) {
    const entry = state.entries.find(item => item.id === Number(editButton.dataset.editEntry));
    if (entry) openEntryDialog(entry);
  }
  if (deleteButton && window.confirm("Diese Buchung wirklich löschen?")) {
    try {
      await api(`/api/finance/entries/${deleteButton.dataset.deleteEntry}`, { method: "DELETE" });
      await loadFinanceData();
      showToast("Buchung gelöscht.");
    } catch (error) { showToast(error.message, true); }
  }
});

$("#entries-head").addEventListener("click", async event => {
  const removeColumnButton = event.target.closest("[data-remove-column]");
  if (removeColumnButton && window.confirm("Spalte und alle zugehörigen Werte wirklich löschen?")) {
    try {
      await api(`/api/finance/columns/${removeColumnButton.dataset.removeColumn}`, { method: "DELETE" });
      await loadFinanceData();
      showToast("Spalte entfernt.");
    } catch (error) { showToast(error.message, true); }
  }
});

$("#add-column").addEventListener("click", () => {
  $("#column-error").textContent = "";
  $("#column-form").reset();
  $("#column-dialog").showModal();
});

$("#column-form").addEventListener("submit", async event => {
  event.preventDefault();
  $("#column-error").textContent = "";
  try {
    await api("/api/finance/columns", {
      method: "POST",
      body: { label: $("#column-label").value, type: $("#column-type").value }
    });
    $("#column-dialog").close();
    await loadFinanceData();
    showToast("Eigene Spalte erstellt.");
  } catch (error) { $("#column-error").textContent = error.message; }
});

$("#export-csv").addEventListener("click", () => {
  const columns = ["date", "type", "category", "description", "amount", ...state.columns.map(column => column.fieldKey)];
  const header = ["Datum", "Art", "Kategorie", "Beschreibung", "Betrag", ...state.columns.map(column => column.label)];
  const escapeCell = value => `"${String(value ?? "").replace(/"/g, '""')}"`;
  const rows = state.entries.map(entry => [entry.date, entry.type === "income" ? "Einnahme" : "Ausgabe", entry.category, entry.description, (entry.amountCents / 100).toFixed(2), ...state.columns.map(column => entry.customData[column.fieldKey] ?? "")]);
  const csv = [header, ...rows].map(row => row.map(escapeCell).join(";")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
  link.download = "finanzraum-buchungen.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 0);
});

(async () => {
  try {
    const data = await api("/api/auth/me");
    await showFinanceApp(data.user);
  } catch {
    showAuth();
  }
})();
