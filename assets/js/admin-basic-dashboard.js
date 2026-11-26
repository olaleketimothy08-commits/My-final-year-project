"use strict";

(() => {
  const localFrontendHosts = ["localhost", "127.0.0.1", "[::1]"];
  const API_BASE = window.location.protocol === "http:" &&
      localFrontendHosts.includes(window.location.hostname) && window.location.port !== "3000"
    ? `${window.location.protocol}//${window.location.hostname}:3000`
    : "";
  const name = document.getElementById("dashboard-title");
  const position = document.getElementById("active-position");
  const message = document.getElementById("dashboard-message");
  const logoutButton = document.getElementById("admin-logout");

  async function request(url, options = {}) {
    let response;
    try {
      response = await fetch(`${API_BASE}${url}`, {
        ...options,
        credentials: "include",
        headers: {
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          ...(options.headers || {})
        }
      });
    } catch {
      throw new Error("Cannot reach the MemoFlow server.");
    }

    if (!(response.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
      throw new Error("The MemoFlow server returned an unreadable response.");
    }
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("The MemoFlow server returned invalid JSON.");
    }
    if (!response.ok) {
      const error = new Error(result.error || "The request could not be completed.");
      error.status = response.status;
      throw error;
    }
    return result;
  }

  async function loadAdministrator() {
    try {
      const { administrator } = await request("/api/admin/session");
      name.textContent = administrator.name;
      position.textContent = administrator.role;
    } catch (error) {
      if (error.status === 401) {
        window.location.replace(`${API_BASE}/admin/login.html`);
        return;
      }
      message.textContent = error.message || "Could not load your administrator session.";
    }
  }

  logoutButton.addEventListener("click", async () => {
    logoutButton.disabled = true;
    message.textContent = "Signing out…";
    try {
      await request("/api/admin/logout", { method: "POST", body: "{}" });
      window.location.replace(`${API_BASE}/admin/login.html`);
    } catch (error) {
      message.textContent = error.message || "Could not sign out.";
      logoutButton.disabled = false;
    }
  });

  loadAdministrator();
})();
