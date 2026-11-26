"use strict";

(() => {
  const localFrontendHosts = ["localhost", "127.0.0.1", "[::1]"];
  const API_BASE = window.location.protocol === "http:" &&
      localFrontendHosts.includes(window.location.hostname) && window.location.port !== "3000"
    ? `${window.location.protocol}//${window.location.hostname}:3000`
    : "";
  const form = document.getElementById("admin-login-form");
  const message = document.getElementById("login-message");
  const demoButton = document.getElementById("use-demo-admin");
  const showMessage = (text) => { message.textContent = text; };

  async function request(url, options = {}) {
    let response;
    try {
      response = await fetch(`${API_BASE}${url}`, {
        ...options,
        credentials: "include",
        headers: { "Content-Type": "application/json", ...(options.headers || {}) }
      });
    } catch {
      throw new Error("Cannot reach the MemoFlow server. Run `npm start` and open the page from http://localhost:3000 or Live Server.");
    }
    if (!(response.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
      throw new Error("The MemoFlow API is unavailable at this address. Run `npm start` and open /admin/login.html from the Node server, not Live Server.");
    }
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("The MemoFlow server returned an unreadable response. Check the server terminal.");
    }
    if (!response.ok) throw new Error(result.error || "The request could not be completed.");
    return result;
  }

  function openDashboard() {
    window.location.replace(`${API_BASE}/admin/dashboard.html`);
  }

  request("/api/admin/session").then(() => openDashboard())
    .catch((error) => {
      if (error.message !== "Administrator sign-in is required.") {
        console.error("Could not check the administrator session.", error);
      }
    });

  request("/api/config").then((config) => {
    if (config.demoMode === true) demoButton.classList.remove("hidden");
  }).catch((error) => {
    console.error("Could not check the demo login setting.", error);
  });

  demoButton.addEventListener("click", () => {
    form.elements.usernameOrEmail.value = "admin@demo.gvu.edu";
    form.elements.password.value = "Demo1234";
    form.elements.role.focus();
    showMessage("");
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = form.querySelector("button[type='submit']");
    submit.disabled = true;
    showMessage("");
    try {
      const data = new FormData(form);
      await request("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({
          usernameOrEmail: String(data.get("usernameOrEmail") || "").trim(),
          password: String(data.get("password") || ""),
          role: String(data.get("role") || "")
        })
      });
      openDashboard();
    } catch (error) {
      console.error("Administrator sign-in failed.", error);
      showMessage(error.message || "Sign-in failed. Check your credentials and try again.");
    } finally {
      submit.disabled = false;
    }
  });

  document.querySelector("[data-password-toggle]").addEventListener("click", (event) => {
    const button = event.currentTarget;
    const input = document.getElementById("admin-password");
    const visible = input.type === "password";
    input.type = visible ? "text" : "password";
    button.textContent = visible ? "Hide" : "Show";
    button.setAttribute("aria-label", `${visible ? "Hide" : "Show"} password`);
    button.setAttribute("aria-pressed", String(visible));
  });

  document.getElementById("forgot-password").addEventListener("click", () => {
    document.getElementById("forgot-help").classList.toggle("hidden");
  });
})();
