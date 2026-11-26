"use strict";

(() => {
  const localHosts = ["localhost", "127.0.0.1", "[::1]"];
  const API_BASE = window.location.protocol === "http:" &&
      localHosts.includes(window.location.hostname) && window.location.port !== "3000"
    ? `${window.location.protocol}//${window.location.hostname}:3000`
    : "";
  const forwardTargets = {
    "Vice Chancellor": [],
    Registrar: ["Bursar", "Head of Campus", "Vice Chancellor"],
    Bursar: ["Registrar", "Head of Campus", "Vice Chancellor"],
    "Head of Campus": ["Registrar", "Vice Chancellor"],
    Dean: ["Head of Campus", "Registrar", "Vice Chancellor"],
    "Head of Department": ["Dean"]
  };
  const state = {
    administrator: null,
    dashboard: null,
    users: [],
    view: "dashboard",
    selectedMemo: null,
    search: "",
    status: "",
    from: "",
    to: ""
  };
  const root = document.getElementById("admin-app");

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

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
      throw new Error("Cannot reach the MemoFlow server. Start it with `npm start` and retry.");
    }
    if (!(response.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
      throw new Error("The MemoFlow API returned an unreadable response.");
    }
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("The MemoFlow API returned invalid JSON.");
    }
    if (!response.ok) {
      const error = new Error(result.error || "The request could not be completed.");
      error.status = response.status;
      throw error;
    }
    return result;
  }

  function goToLogin() {
    window.location.replace(`${API_BASE}/admin/login.html`);
  }

  function displayRole(admin) {
    if (admin.role === "Dean" && admin.faculty) return `Dean · ${admin.faculty}`;
    if (admin.role === "Head of Department" && admin.department) return `Head of Department · ${admin.department}`;
    if (admin.role === "Head of Campus" && admin.campus) return `Head of Campus · ${admin.campus}`;
    return admin.role;
  }

  function formatDate(value, withTime = false) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return new Intl.DateTimeFormat("en-GB", withTime
      ? { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }
      : { day: "numeric", month: "short", year: "numeric" }).format(date);
  }

  function renderShell() {
    const canManageUsers = ["Vice Chancellor", "Registrar"].includes(state.administrator.role);
    const initials = state.administrator.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
    const views = [
      ["dashboard", "Dashboard", "▦"],
      ["inbox", "Inbox", "✉"],
      ["pending", "Pending Approval", "◷"],
      ["approved", "Approved", "✓"],
      ["rejected", "Rejected", "↩"],
      ["all", "All Memos", "▤"]
    ];
    root.innerHTML = `
      <div class="admin-app">
        <aside class="admin-sidebar" id="admin-sidebar">
          <a class="admin-brand" href="../index.html">
            <img src="../images/gvu-logo.png" alt="Glorious Vision University">
            <span><strong>GVU <b>MemoFlow</b></strong><small>ADMINISTRATIVE PORTAL</small></span>
          </a>
          <div class="sidebar-caption">WORKSPACE</div>
          <nav class="admin-nav" aria-label="Administrator navigation">
            ${views.map(([key, label, glyph]) => `<button type="button" data-view="${key}" class="${key === "dashboard" ? "active" : ""}"><span class="nav-glyph">${glyph}</span>${label}</button>`).join("")}
            ${canManageUsers ? '<button type="button" data-view="users"><span class="nav-glyph">♙</span>Users</button>' : ""}
          </nav>
          <div class="sidebar-account">
            <span class="user-avatar">${escapeHtml(initials)}</span>
            <span class="user-meta"><strong>${escapeHtml(state.administrator.name)}</strong><small>${escapeHtml(displayRole(state.administrator))}</small></span>
            <button class="logout-button" id="admin-logout" type="button">Log out</button>
          </div>
        </aside>
        <main class="admin-main">
          <header class="admin-topbar">
            <div class="topbar-actions"><button class="menu-button" id="sidebar-toggle" type="button" aria-label="Open menu">☰</button><span class="admin-breadcrumb">GVU MemoFlow <strong>/ <span id="breadcrumb-label">Dashboard</span></strong></span></div>
            <span class="role-chip">${escapeHtml(displayRole(state.administrator))}</span>
          </header>
          <section class="admin-page-heading">
            <div><span class="eyebrow">ADMINISTRATIVE WORKSPACE</span><h1 id="workspace-title">Dashboard</h1><p id="workspace-subtitle">Live memo activity for your authorized position.</p></div>
            <button class="secondary-button" id="refresh-workspace" type="button">Refresh</button>
          </section>
          <section class="stats-grid workspace-stats" id="workspace-stats" aria-label="Memo summary"></section>
          <section class="panel workspace-panel" id="memo-panel">
            <div class="panel-heading"><div><h2 id="memo-list-title">All Memos</h2><p id="memo-list-description">Memos visible to your administrative position.</p></div></div>
            <div class="memo-filters">
              <label>Search title or sender<input id="memo-search" type="search" placeholder="Search memos" autocomplete="off"></label>
              <label>Status<select id="memo-status-filter"><option value="">All statuses</option><option>Pending Approval</option><option>Forwarded</option><option>Approved</option><option>Rejected</option><option>Returned for Correction</option><option>Archived</option></select></label>
              <label>From date<input id="memo-from-date" type="date"></label>
              <label>To date<input id="memo-to-date" type="date"></label>
            </div>
            <div class="table-wrap"><table class="admin-table"><thead><tr><th>TITLE</th><th>SENDER</th><th>CATEGORY</th><th>DATE</th><th>STATUS</th><th></th></tr></thead><tbody id="memo-rows"></tbody></table></div>
          </section>
          <section class="panel hidden" id="users-panel">
            <div class="panel-heading"><div><h2>University Users</h2><p>Activate, deactivate, or reset user access.</p></div></div>
            <p class="inline-message" id="users-message" role="status" aria-live="polite"></p>
            <div class="table-wrap"><table class="admin-table"><thead><tr><th>USER</th><th>TYPE</th><th>DEPARTMENT / ID</th><th>STATUS</th><th>ACCESS ACTIONS</th></tr></thead><tbody id="user-rows"></tbody></table></div>
            <div class="temporary-password hidden" id="temporary-password-panel" role="status">
              <strong>Temporary password for <span id="temporary-password-user"></span></strong>
              <code id="temporary-password-value"></code>
              <button class="secondary-button" id="copy-temporary-password" type="button">Copy password</button>
            </div>
          </section>
          <p class="admin-footer">GVU MemoFlow · Administrative actions are recorded.</p>
        </main>
      </div>
      <div class="modal-backdrop hidden" id="memo-modal" role="dialog" aria-modal="true" aria-labelledby="memo-modal-title">
        <section class="modal-card workspace-memo-modal">
          <div class="modal-header"><div><span class="eyebrow" id="memo-modal-reference"></span><h2 id="memo-modal-title">Memo details</h2></div><button class="modal-close" type="button" data-close-memo aria-label="Close">×</button></div>
          <p class="memo-detail-meta" id="memo-modal-meta"></p>
          <div class="memo-detail-body" id="memo-modal-body"></div>
          <h3 class="history-heading">Approval history</h3>
          <div id="memo-modal-history" class="memo-history"></div>
          <label class="comment-label" for="memo-comment">Comment <textarea class="memo-comment" id="memo-comment" maxlength="1000" placeholder="Add a comment to the history"></textarea></label>
          <p class="inline-message" id="memo-action-message" role="status"></p>
          <div class="modal-actions" id="memo-modal-actions"></div>
        </section>
      </div>
      <div class="toast-region" id="workspace-toast" aria-live="polite"></div>
    `;
    updateDashboardView();
  }

  function summaryCards() {
    const counts = state.dashboard.counts;
    const cards = state.administrator.role === "Bursar"
      ? [
        ["Pending Finance Approvals", counts.pendingFinance],
        ["Approved", counts.approved],
        ["Rejected", counts.rejected],
        ["Total", counts.total]
      ]
      : [
        ["Total memos", counts.total],
        ["Pending", counts.pending],
        ["Approved", counts.approved],
        ["Rejected", counts.rejected]
      ];
    if (state.administrator.role === "Registrar") cards.push(["Active Users", counts.activeUsers || 0]);
    document.getElementById("workspace-stats").innerHTML = cards.map(([label, count]) => `
      <article class="stat-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(count)}</strong></article>
    `).join("");
  }

  function currentMemos() {
    const dashboard = state.dashboard;
    let rows = state.view === "inbox" ? dashboard.inbox
      : state.view === "pending" ? dashboard.pendingMemos
        : state.view === "approved" ? dashboard.memos.filter((memo) => memo.status === "Approved")
          : state.view === "rejected" ? dashboard.memos.filter((memo) => memo.status === "Rejected")
            : dashboard.memos;
    const query = state.search.toLowerCase();
    rows = rows.filter((memo) => {
      const sender = `${memo.author || ""} ${memo.authorEmail || ""}`.toLowerCase();
      const matchesSearch = !query || `${memo.title || ""} ${sender}`.toLowerCase().includes(query);
      const created = String(memo.createdAt || "").slice(0, 10);
      return matchesSearch &&
        (!state.status || memo.status === state.status) &&
        (!state.from || created >= state.from) &&
        (!state.to || created <= state.to);
    });
    return rows;
  }

  function renderMemoRows() {
    const rows = currentMemos();
    document.getElementById("memo-rows").innerHTML = rows.length
      ? rows.map((memo) => `
        <tr>
          <td><span class="memo-title">${escapeHtml(memo.title)}</span><span class="memo-subtitle">${escapeHtml(memo.id)} · ${escapeHtml(memo.department || memo.faculty || memo.campus || "University")}</span></td>
          <td>${escapeHtml(memo.author || "—")}<span class="memo-subtitle">${escapeHtml(memo.authorEmail || "")}</span></td>
          <td><span class="category-chip">${escapeHtml(memo.category || "general")}</span></td>
          <td>${escapeHtml(formatDate(memo.createdAt))}</td>
          <td><span class="status-pill ${memo.status === "Approved" ? "approved" : memo.status === "Rejected" ? "rejected" : ""}">${escapeHtml(memo.status || "Pending Approval")}</span></td>
          <td><button class="memo-open" type="button" data-open-memo="${escapeHtml(memo.id)}">Details</button></td>
        </tr>`).join("")
      : '<tr><td class="empty-state" colspan="6">No memos match this view and filter.</td></tr>';
  }

  function renderUsers() {
    document.getElementById("user-rows").innerHTML = state.users.length
      ? state.users.map((user) => `
        <tr>
          <td><span class="memo-title">${escapeHtml(user.name)}</span><span class="memo-subtitle">${escapeHtml(user.email)}</span></td>
          <td>${escapeHtml(user.type)}</td>
          <td>${escapeHtml([user.department, user.matricNumber || user.staffId].filter(Boolean).join(" · ") || "—")}</td>
          <td><span class="status-pill ${user.isActive ? "approved" : "rejected"}">${user.isActive ? "Active" : "Inactive"}</span></td>
          <td><div class="user-actions"><button class="${user.isActive ? "danger-button" : "secondary-button"}" type="button" data-toggle-user="${user.id}">${user.isActive ? "Deactivate" : "Activate"}</button><button class="secondary-button" type="button" data-reset-user="${user.id}">Reset password</button></div></td>
        </tr>`).join("")
      : '<tr><td class="empty-state" colspan="5">No university user accounts found.</td></tr>';
  }

  function updateDashboardView() {
    const titles = {
      dashboard: ["Dashboard", "Recent memo activity visible to your position.", "All Memos", "Your authorized memo scope."],
      inbox: ["Inbox", "Memos addressed to your active administrative position.", "Position Inbox", "Items assigned to your position."],
      pending: ["Pending Approval", "Memos waiting for action in your authorized queue.", "Pending Memos", "Only work your active position may review."],
      approved: ["Approved", "Completed approvals visible to your position.", "Approved Memos", "Approved records in your authorized scope."],
      rejected: ["Rejected", "Rejected correspondence visible to your position.", "Rejected Memos", "Rejected records in your authorized scope."],
      all: ["All Memos", "All memo records available to your position.", "All Memos", "Memos visible to your administrative scope."],
      users: ["Users", "Manage access to university user accounts.", "Users", "Activate, deactivate, or reset user passwords."]
    }[state.view];
    document.getElementById("workspace-title").textContent = titles[0];
    document.getElementById("workspace-subtitle").textContent = titles[1];
    document.getElementById("breadcrumb-label").textContent = titles[0];
    document.getElementById("memo-list-title").textContent = titles[2];
    document.getElementById("memo-list-description").textContent = titles[3];
    document.getElementById("memo-panel").classList.toggle("hidden", state.view === "users");
    document.getElementById("users-panel").classList.toggle("hidden", state.view !== "users");
    document.querySelectorAll("[data-view]").forEach((button) => {
      button.classList.toggle("active", button.dataset.view === state.view);
    });
    document.getElementById("admin-sidebar").classList.remove("open");
    renderMemoRows();
    if (state.view === "users") {
      loadUsers().catch(showError);
    }
  }

  function isPending(memo) {
    return memo.status === "Pending Approval" || memo.status === "Forwarded";
  }

  function canActOnMemo(memo) {
    if (!isPending(memo)) return false;
    const admin = state.administrator;
    const assigned = String(memo.assignedRole || memo.approver || "");
    if (["Vice Chancellor", "Registrar"].includes(admin.role)) return true;
    if (admin.role === "Bursar" &&
        ["finance", "financial"].includes(String(memo.category || "").toLowerCase())) return true;
    if (admin.role === "Head of Campus" && admin.campus && memo.campus === admin.campus) return true;
    const unit = admin.role === "Dean" ? admin.faculty
      : admin.role === "Head of Department" ? admin.department
        : admin.role === "Head of Campus" ? admin.campus : "";
    return assigned === `${admin.role}|${unit}` ||
      assigned === admin.role && (!unit || (
        admin.role === "Dean" ? memo.faculty === unit
          :           admin.role === "Head of Department" ? memo.department === unit
            : admin.role === "Head of Campus" ? memo.campus === unit : true
      ));
  }

  function renderMemoDetails(memo) {
    state.selectedMemo = memo;
    document.getElementById("memo-modal-reference").textContent =
      `${memo.id} · ${memo.category || "general"} · ${memo.status}`;
    document.getElementById("memo-modal-title").textContent = memo.title;
    document.getElementById("memo-modal-meta").textContent =
      `${memo.author || "Unknown sender"}${memo.authorEmail ? ` · ${memo.authorEmail}` : ""} · ${formatDate(memo.createdAt, true)} · ${memo.department || memo.faculty || memo.campus || "University"}`;
    document.getElementById("memo-modal-body").textContent = memo.body || "";
    document.getElementById("memo-action-message").textContent = "";
    const history = Array.isArray(memo.history) ? memo.history : [];
    document.getElementById("memo-modal-history").innerHTML = history.length
      ? history.map((item) => `
        <div class="activity-item"><i class="activity-dot"></i><div>
          <strong>${escapeHtml(item.action)}</strong> · ${escapeHtml(item.actor || "System")}
          ${item.role ? ` · ${escapeHtml(item.role)}` : ""}
          <small>${escapeHtml(formatDate(item.at, true))}${item.comment || item.note ? ` · ${escapeHtml(item.comment || item.note)}` : ""}</small>
        </div></div>`).join("")
      : '<p class="empty-state">No history has been recorded.</p>';
    const canAct = canActOnMemo(memo);
    const targets = forwardTargets[state.administrator.role] || [];
    document.getElementById("memo-modal-actions").innerHTML = `
      ${canAct && targets.length ? `<select id="memo-forward-target" aria-label="Forward to position">${targets.map((role) => `<option value="${escapeHtml(role)}">${escapeHtml(role)}</option>`).join("")}</select><button class="secondary-button" type="button" data-memo-action="forward">Forward</button>` : ""}
      ${canAct ? '<button class="danger-button" type="button" data-memo-action="reject">Reject</button><button class="primary-button" type="button" data-memo-action="approve">Approve</button>' : ""}
      <button class="secondary-button" type="button" data-memo-action="comment">Add comment</button>
      <button class="secondary-button" type="button" data-close-memo>Close</button>`;
    document.getElementById("memo-modal").classList.remove("hidden");
  }

  async function openMemo(id) {
    try {
      const memo = await request(`/api/admin/memos/${encodeURIComponent(id)}`);
      renderMemoDetails(memo);
    } catch (error) {
      showError(error);
    }
  }

  async function performMemoAction(action) {
    const memo = state.selectedMemo;
    if (!memo) return;
    const comment = document.getElementById("memo-comment").value.trim();
    const message = document.getElementById("memo-action-message");
    if (action === "reject" && !comment) {
      message.textContent = "A comment is required when rejecting a memo.";
      document.getElementById("memo-comment").focus();
      return;
    }
    if (action === "comment" && !comment) {
      message.textContent = "Enter a comment before adding it to the history.";
      document.getElementById("memo-comment").focus();
      return;
    }
    const input = { action, comment };
    if (action === "forward") input.targetRole = document.getElementById("memo-forward-target").value;
    const button = document.querySelector(`[data-memo-action="${action}"]`);
    if (button) button.disabled = true;
    try {
      const updated = await request(`/api/admin/memos/${encodeURIComponent(memo.id)}/actions`, {
        method: "POST",
        body: JSON.stringify(input)
      });
      await loadDashboard();
      if (action === "comment") {
        renderMemoDetails(updated);
      } else {
        closeMemo();
        showToast(action === "approve" ? "Memo approved." : action === "reject" ? "Memo rejected." : "Memo forwarded.");
      }
    } catch (error) {
      message.textContent = error.message || "The memo action could not be completed.";
      showError(error);
    } finally {
      if (button) button.disabled = false;
    }
  }

  function closeMemo() {
    document.getElementById("memo-modal").classList.add("hidden");
    state.selectedMemo = null;
  }

  async function loadDashboard() {
    state.dashboard = await request("/api/admin/dashboard");
    state.administrator = state.dashboard.administrator;
    summaryCards();
    updateDashboardView();
  }

  async function loadUsers() {
    if (!["Vice Chancellor", "Registrar"].includes(state.administrator.role)) {
      throw new Error("Your active position cannot manage user accounts.");
    }
    state.users = await request("/api/admin/users");
    renderUsers();
  }

  async function toggleUser(id) {
    const user = state.users.find((item) => item.id === Number(id));
    if (!user) return;
    try {
      await request(`/api/admin/users/${user.id}`, {
        method: "PUT",
        body: JSON.stringify({ isActive: !user.isActive })
      });
      await loadUsers();
      await loadDashboard();
      document.getElementById("users-message").textContent = user.isActive
        ? "User account deactivated; existing sessions were ended."
        : "User account activated.";
    } catch (error) {
      showError(error);
    }
  }

  async function resetUserPassword(id) {
    const user = state.users.find((item) => item.id === Number(id));
    if (!user || !window.confirm(`Reset the password for ${user.name}? Their current sessions will be ended.`)) return;
    try {
      const result = await request(`/api/admin/users/${user.id}/password`, { method: "POST", body: "{}" });
      document.getElementById("temporary-password-user").textContent = user.name;
      document.getElementById("temporary-password-value").textContent = result.temporaryPassword;
      document.getElementById("temporary-password-panel").classList.remove("hidden");
      document.getElementById("users-message").textContent = "Password reset. Share this temporary password securely.";
    } catch (error) {
      showError(error);
    }
  }

  function showToast(message) {
    const toast = document.createElement("div");
    toast.className = "notification-item";
    toast.textContent = message;
    const region = document.getElementById("workspace-toast");
    if (!region) {
      root.replaceChildren(toast);
      return;
    }
    region.append(toast);
    window.setTimeout(() => toast.remove(), 3500);
  }

  function showError(error) {
    console.error("Administrator workspace request failed.", error);
    if (error.status === 401) {
      goToLogin();
      return;
    }
    showToast(error.message || "The request could not be completed.");
  }

  async function signOut() {
    try {
      await request("/api/admin/logout", { method: "POST", body: "{}" });
      goToLogin();
    } catch (error) {
      showError(error);
    }
  }

  document.addEventListener("click", (event) => {
    const target = event.target;
    const viewButton = target.closest("[data-view]");
    if (viewButton) {
      state.view = viewButton.dataset.view;
      updateDashboardView();
    }
    const memoButton = target.closest("[data-open-memo]");
    if (memoButton) openMemo(memoButton.dataset.openMemo);
    const actionButton = target.closest("[data-memo-action]");
    if (actionButton) performMemoAction(actionButton.dataset.memoAction);
    const toggleButton = target.closest("[data-toggle-user]");
    if (toggleButton) toggleUser(toggleButton.dataset.toggleUser);
    const resetButton = target.closest("[data-reset-user]");
    if (resetButton) resetUserPassword(resetButton.dataset.resetUser);
    if (target.closest("[data-close-memo]")) closeMemo();
    if (target.id === "sidebar-toggle") document.getElementById("admin-sidebar").classList.toggle("open");
    if (target.id === "admin-logout") signOut();
    if (target.id === "refresh-workspace") loadDashboard().catch(showError);
    if (target.id === "copy-temporary-password") {
      if (!navigator.clipboard || !navigator.clipboard.writeText) {
        showToast("Copy is unavailable; select and copy the password manually.");
      } else {
        navigator.clipboard.writeText(document.getElementById("temporary-password-value").textContent)
          .then(() => showToast("Temporary password copied."))
          .catch(() => showToast("Copy failed; select and copy the password manually."));
      }
    }
    if (target.classList.contains("modal-backdrop")) closeMemo();
  });

  document.addEventListener("input", (event) => {
    if (event.target.id === "memo-search") {
      state.search = event.target.value.trim();
      renderMemoRows();
    }
  });

  document.addEventListener("change", (event) => {
    const filters = {
      "memo-status-filter": "status",
      "memo-from-date": "from",
      "memo-to-date": "to"
    };
    const property = filters[event.target.id];
    if (property) {
      state[property] = event.target.value;
      renderMemoRows();
    }
  });

  async function start() {
    try {
      const { administrator } = await request("/api/admin/session");
      state.administrator = administrator;
      state.dashboard = await request("/api/admin/dashboard");
      state.administrator = state.dashboard.administrator;
      renderShell();
      summaryCards();
      renderMemoRows();
    } catch (error) {
      showError(error);
    }
  }

  start();
})();
