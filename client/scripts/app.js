import { api } from "./api.js";

const $ = selector => document.querySelector(selector);
let authMode = "login";

function setAuthMode(mode) {
  authMode = mode;
  document.querySelectorAll("[data-auth]").forEach(button => {
    button.classList.toggle("active", button.dataset.auth === mode);
  });
  $("#auth-title").textContent = mode === "login" ? "Willkommen zurück." : "Konto erstellen.";
  $("#auth-subtitle").textContent = mode === "login" ? "Melde dich mit deinem Konto an." : "Wähle deine Zugangsdaten.";
  $("#auth-submit").textContent = mode === "login" ? "Anmelden" : "Konto erstellen";
  $("#password").autocomplete = mode === "login" ? "current-password" : "new-password";
  $("#auth-error").textContent = "";
}

function showAuth() {
  $("#account-view").classList.add("hidden");
  $("#auth-form-view").classList.remove("hidden");
}

function showAccount(user) {
  $("#account-username").textContent = user.username;
  $("#auth-form-view").classList.add("hidden");
  $("#account-view").classList.remove("hidden");
}

document.querySelectorAll("[data-auth]").forEach(button => {
  button.addEventListener("click", () => setAuthMode(button.dataset.auth));
});

$("#auth-form").addEventListener("submit", async event => {
  event.preventDefault();
  $("#auth-error").textContent = "";
  try {
    const data = await api(`/api/auth/${authMode}`, {
      method: "POST",
      body: { username: $("#username").value, password: $("#password").value }
    });
    showAccount(data.user);
  } catch (error) {
    $("#auth-error").textContent = error.message;
  }
});

$("#logout").addEventListener("click", async () => {
  try {
    await api("/api/auth/logout", { method: "POST" });
    showAuth();
  } catch (error) {
    $("#account-error").textContent = error.message;
  }
});

(async () => {
  try {
    const data = await api("/api/auth/me");
    showAccount(data.user);
  } catch {
    showAuth();
  }
})();
