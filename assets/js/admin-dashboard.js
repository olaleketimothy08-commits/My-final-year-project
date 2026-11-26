"use strict";

(() => {
  const roles = [
    "Vice Chancellor", "Registrar", "Bursar", "Head of Campus", "Dean", "Head of Department"
  ];
  const rolePaths = {
    "Vice Chancellor": "vice-chancellor",
    Registrar: "registrar",
    Bursar: "bursar",
    "Head of Campus": "head-of-campus",
    Dean: "dean",
    "Head of Department": "hod"
  };
  const categories = ["academic", "administrative", "financial", "campus", "faculty", "departmental", "general"];
  const memoCategories = ["general", "academic", "finance", "administrative", "welfare"];
  const root = document.getElementById("admin-app");
  const expectedRole = document.body.dataset.dashboardRole;
  const isViceChancellor = expectedRole === "Vice Chancellor";
  let administrator;
  let dashboard;
  let admins = [];
  let users = [];
  let settings = { finalApprovalCategories: [] };
  let selectedMemo;

  root.innerHTML = `
    <div class="admin-app">
      <aside class="admin-sidebar" id="admin-sidebar">
        <a class="admin-brand" href="../../index.html">
          <img src="../../images/gvu-logo.png" alt="">
          <span><strong>GVU <b>MemoFlow</b></strong><small>ADMINISTRATIVE PORTAL</small></span>
        </a>
        <div class="sidebar-caption">WORKSPACE</div>
        <nav class="admin-nav" aria-label="Administrator navigation">
          <button class="active" type="button" data-panel="dashboard"><span class="nav-glyph">▦</span>Dashboard</button>
          <button type="button" data-panel="activity"><span class="nav-glyph">◷</span>Activity log</button>
          <button class="${isViceChancellor ? "" : "hidden"}" type="button" data-panel="reports"><span class="nav-glyph">▤</span>Reports</button>
          <button class="${isViceChancellor ? "" : "hidden"}" type="button" data-panel="users"><span class="nav-glyph">♙</span>Administrator access</button>
          <button class="${isViceChancellor ? "" : "hidden"}" type="button" data-panel="settings"><span class="nav-glyph">⚙</span>System settings</button>
        </nav>
        <div class="sidebar-account">
          <span class="user-avatar" id="admin-avatar">GV</span>
          <span class="user-meta"><strong id="admin-name">Administrator</strong><small id="admin-role">Official position</small></span>
          <button class="logout-button" id="admin-logout" type="button" aria-label="Sign out">Sign out</button>
        </div>
      </aside>
      <main class="admin-main">
        <header class="admin-topbar">
          <div class="topbar-actions"><button class="menu-button" id="sidebar-toggle" type="button" aria-label="Open menu">☰</button><span class="admin-breadcrumb">GVU MemoFlow <strong>/ <span id="breadcrumb-label">Dashboard</span></strong></span></div>
          <div class="topbar-actions"><span class="role-chip" id="role-chip"></span><span class="date-chip" id="today-label"></span></div>
        </header>
        <section id="panel-dashboard">
          <div class="admin-page-heading">
            <div><span class="eyebrow">ADMINISTRATIVE OVERVIEW</span><h1 id="welcome-heading">Your dashboard</h1><p id="dashboard-description"></p></div>
            <button class="primary-button ${["Head of Department", "Dean", "Vice Chancellor"].includes(expectedRole) ? "" : "hidden"}" type="button" id="compose-memo">＋ Create memo</button>
          </div>
          <div class="stats-grid">
            <article class="stat-card"><i class="stat-icon">◷</i><span>Pending review</span><strong id="count-pending">0</strong></article>
            <article class="stat-card"><i class="stat-icon">✓</i><span>Approved</span><strong id="count-approved">0</strong></article>
            <article class="stat-card"><i class="stat-icon">↩</i><span>Rejected / returned</span><strong id="count-rejected">0</strong></article>
            <article class="stat-card"><i class="stat-icon">▤</i><span>Total memos</span><strong id="count-total">0</strong></article>
          </div>
          <div class="dashboard-grid">
            <section class="panel">
              <div class="panel-heading"><div><h2>Memo records</h2><p id="memo-list-caption">Correspondence within your role and organizational scope</p></div><button class="secondary-button" id="refresh-dashboard" type="button">Refresh</button></div>
              <div class="table-wrap"><table class="admin-table"><thead><tr><th>MEMO</th><th>FROM</th><th>CATEGORY</th><th>STATUS</th><th>PRIORITY</th><th></th></tr></thead><tbody id="memo-rows"></tbody></table></div>
            </section>
            <div>
              <section class="panel"><div class="panel-heading"><div><h2>Notifications</h2><p>Items requiring your attention</p></div></div><div class="notification-list" id="notification-list"></div></section>
              <section class="panel" style="margin-top:15px"><div class="panel-heading"><div><h2>Recent activity</h2><p>Latest tracked actions</p></div></div><div class="activity-list" id="recent-activity"></div></section>
            </div>
          </div>
        </section>
        <section class="hidden" id="panel-activity">
          <div class="admin-page-heading"><div><span class="eyebrow">AUDIT TRAIL</span><h1>Administrative activity</h1><p>Recorded actions and comments visible within your authorized scope.</p></div></div>
          <section class="panel"><div class="table-wrap"><table class="admin-table"><thead><tr><th>DATE &amp; TIME</th><th>OFFICIAL</th><th>ACTION</th><th>MEMO / DETAILS</th></tr></thead><tbody id="activity-rows"></tbody></table></div></section>
        </section>
        <section class="hidden" id="panel-reports">
          <div class="admin-page-heading"><div><span class="eyebrow">UNIVERSITY-WIDE OVERSIGHT</span><h1>Reports</h1><p>University memo volumes and administrative account totals.</p></div></div>
          <section class="panel"><div class="stats-grid" id="report-stats"></div><h2 style="margin-top:24px">Memos by category</h2><div class="table-wrap"><table class="admin-table"><thead><tr><th>CATEGORY</th><th>COUNT</th></tr></thead><tbody id="category-report-rows"></tbody></table></div><p class="memo-subtitle" id="report-generated"></p></section>
        </section>
        <section class="hidden" id="panel-users">
          <div class="admin-page-heading"><div><span class="eyebrow">VICE CHANCELLOR ACCESS</span><h1>Administrator management</h1><p>Create official accounts and manage assigned roles and access.</p></div></div>
          <section class="panel">
            <div class="panel-heading"><div><h2>Create administrator account</h2><p>Only authorized officials can sign in. Set a temporary unique password securely.</p></div></div>
            <form class="admin-form" id="create-admin-form">
              <label>Full name<input name="name" required maxlength="100"></label>
              <label>Username<input name="username" required maxlength="50" pattern="[A-Za-z0-9._-]+"></label>
              <label>Official email<input name="email" type="email" required maxlength="254"></label>
              <label>Administrative position<select name="role" required>${roles.map((role) => `<option>${escapeHtml(role)}</option>`).join("")}</select></label>
              <label data-scope="faculty">Faculty<input name="faculty" maxlength="100"></label>
              <label data-scope="department">Department<input name="department" maxlength="100"></label>
              <label data-scope="campus">Campus<input name="campus" maxlength="100"></label>
              <label>Password (12+ characters)<input name="password" type="password" required minlength="12" maxlength="128" autocomplete="new-password"></label>
              <div class="form-actions form-wide"><button class="primary-button" type="submit">Create authorized account</button></div>
            </form>
            <p class="inline-message" id="create-admin-message" role="status"></p>
          </section>
          <section class="panel" style="margin-top:15px">
            <div class="panel-heading"><div><h2>Authorized officials</h2><p>Update organizational assignment, role, access or activation status.</p></div></div>
            <div class="table-wrap"><table class="admin-table"><thead><tr><th>OFFICIAL</th><th>ROLE</th><th>ORGANIZATIONAL SCOPE</th><th>ACCESS</th><th></th></tr></thead><tbody id="admin-rows"></tbody></table></div>
          </section>
          <section class="panel" style="margin-top:15px">
            <div class="panel-heading"><div><h2>University user accounts</h2><p>Activate or suspend student and staff access. Passwords and hashes are never displayed.</p></div></div>
            <div class="table-wrap"><table class="admin-table"><thead><tr><th>USER</th><th>ACCOUNT TYPE</th><th>DEPARTMENT / MATRIC</th><th>ACCESS</th><th></th></tr></thead><tbody id="user-rows"></tbody></table></div>
          </section>
        </section>
        <section class="hidden" id="panel-settings">
          <div class="admin-page-heading"><div><span class="eyebrow">VICE CHANCELLOR CONTROL</span><h1>System settings</h1><p>Choose categories that must receive Vice Chancellor final approval.</p></div></div>
          <section class="panel"><h2>Final approval policy</h2><p class="memo-subtitle">A category can still move through HOD, Dean and office review; this setting adds a final VC step after the reviewing office approves it.</p><form id="settings-form"><div class="setting-checks" id="settings-categories"></div><div class="form-actions"><button class="primary-button" type="submit">Save settings</button></div><p class="inline-message" id="settings-message" role="status"></p></form></section>
        </section>
        <p class="admin-footer">GVU MemoFlow · Administrative actions are recorded.</p>
      </main>
    </div>
    <div class="modal-backdrop hidden" id="memo-modal" role="dialog" aria-modal="true" aria-labelledby="memo-modal-title">
      <section class="modal-card"><div class="modal-header"><div><span class="eyebrow" id="memo-modal-reference"></span><h2 id="memo-modal-title">Memo details</h2></div><button class="modal-close" type="button" data-close-modal aria-label="Close">×</button></div>
        <p class="memo-detail-meta" id="memo-modal-meta"></p><div class="memo-detail-body" id="memo-modal-body"></div><div id="memo-modal-history"></div>
        <textarea class="memo-comment" id="memo-comment" maxlength="1000" placeholder="Add a review comment (optional)"></textarea>
        <div class="modal-actions" id="memo-modal-actions"></div>
      </section>
    </div>
    <div class="modal-backdrop hidden" id="compose-modal" role="dialog" aria-modal="true" aria-labelledby="compose-title">
      <section class="modal-card"><div class="modal-header"><div><span class="eyebrow">OFFICIAL CORRESPONDENCE</span><h2 id="compose-title">Create and submit memo</h2></div><button class="modal-close" type="button" data-close-modal aria-label="Close">×</button></div>
        <form class="admin-form" id="create-memo-form">
          <label class="form-wide">Subject<input name="title" required maxlength="120"></label>
          <label>Category<select name="category" required>${memoCategories.map((category) => `<option value="${category}">${escapeHtml(category[0].toUpperCase() + category.slice(1))}</option>`).join("")}</select></label>
          <label>Priority<select name="priority"><option>Normal</option><option>High</option><option>Urgent</option></select></label>
          <label class="form-wide hidden" id="compose-target-field">Forward to office<select name="targetRole" id="compose-target-role"></select></label>
          <label class="form-wide hidden" id="compose-faculty-field">Faculty (if forwarding to a Dean)<input name="faculty" maxlength="100"></label>
          <label class="form-wide">Memo details<textarea name="body" required maxlength="5000" rows="5"></textarea></label>
          <label class="form-check form-wide"><input name="requiresFinalApproval" type="checkbox"> Require final Vice Chancellor approval</label>
          <div class="form-actions form-wide"><button class="secondary-button" type="button" data-close-modal>Cancel</button><button class="primary-button" type="submit">Submit memo</button></div>
        </form><p class="inline-message" id="create-memo-message" role="status"></p>
      </section>
    </div>
    <div class="modal-backdrop hidden" id="edit-admin-modal" role="dialog" aria-modal="true" aria-labelledby="edit-admin-title">
      <section class="modal-card"><div class="modal-header"><div><span class="eyebrow">ACCESS MANAGEMENT</span><h2 id="edit-admin-title">Update administrator</h2></div><button class="modal-close" type="button" data-close-modal aria-label="Close">×</button></div>
        <form class="admin-form" id="edit-admin-form">
          <label>Full name<input name="name" required maxlength="100"></label>
          <label>Username<input name="username" required maxlength="50" pattern="[A-Za-z0-9._-]+"></label>
          <label>Official email<input name="email" type="email" required maxlength="254"></label>
          <label>Position<select name="role" required>${roles.map((role) => `<option>${escapeHtml(role)}</option>`).join("")}</select></label>
          <label data-scope="faculty">Faculty<input name="faculty" maxlength="100"></label>
          <label data-scope="department">Department<input name="department" maxlength="100"></label>
          <label data-scope="campus">Campus<input name="campus" maxlength="100"></label>
          <label>New password (optional)<input name="password" type="password" minlength="12" maxlength="128" autocomplete="new-password"></label>
          <div class="form-actions form-wide"><button class="secondary-button" type="button" data-close-modal>Cancel</button><button class="primary-button" type="submit">Save access changes</button></div>
        </form><p class="inline-message" id="edit-admin-message" role="status"></p>
      </section>
    </div>
    <div class="toast-region" id="admin-toast" aria-live="polite"></div>
  `;

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  async function toggleUser(id) {
    const user = users.find((item) => item.id === Number(id));
    if (!user) return;
    try {
      await request(`/api/admin/users/${user.id}`, {
        method: "PUT", body: JSON.stringify({ isActive: !user.isActive })
      });
      await loadAdmins();
      await loadDashboard();
      showToast(user.isActive ? "User account suspended." : "User account activated.");
    } catch (error) {
      handleError(error);
    }
  }

  function configureComposer() {
    const form = document.getElementById("create-memo-form");
    const targetField = document.getElementById("compose-target-field");
    const facultyField = document.getElementById("compose-faculty-field");
    const target = document.getElementById("compose-target-role");
    const canSelectOffice = ["Dean", "Vice Chancellor"].includes(administrator.role);
    targetField.classList.toggle("hidden", !canSelectOffice);
    target.required = canSelectOffice;
    target.innerHTML = (administrator.role === "Dean"
      ? ["Head of Campus", "Registrar", "Vice Chancellor"]
      : ["Registrar", "Bursar", "Head of Campus", "Dean", "Head of Department"])
      .map((role) => `<option>${escapeHtml(role)}</option>`).join("");
    facultyField.classList.toggle("hidden", administrator.role !== "Vice Chancellor");
    form.elements.faculty.required = administrator.role === "Vice Chancellor" && target.value === "Dean";
    target.addEventListener("change", () => {
      form.elements.faculty.required = administrator.role === "Vice Chancellor" && target.value === "Dean";
    });
  }

  function request(url, options = {}) {
    return fetch(url, {
      ...options,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(options.headers || {}) }
    }).then(async (response) => {
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = new Error(result.error || "The request could not be completed.");
        error.status = response.status;
        throw error;
      }
      return result;
    });
  }

  function roleSlug(role) {
    return rolePaths[role];
  }

  function showToast(message) {
    const toast = document.createElement("div");
    toast.className = "notification-item";
    toast.textContent = message;
    document.getElementById("admin-toast").append(toast);
    window.setTimeout(() => toast.remove(), 4000);
  }

  function formatDate(value, withTime = false) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return new Intl.DateTimeFormat("en-GB", withTime
      ? { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }
      : { day: "numeric", month: "short", year: "numeric" }).format(date);
  }

  function displayRole(admin) {
    if (admin.role === "Dean" && admin.faculty) return `Dean · ${admin.faculty}`;
    if (admin.role === "Head of Department" && admin.department) return `Head of Department · ${admin.department}`;
    if (admin.role === "Head of Campus" && admin.campus) return `Head of Campus · ${admin.campus}`;
    return admin.role;
  }

  function setScopeFields(form) {
    const role = form.elements.role.value;
    form.querySelector('[data-scope="faculty"]').classList.toggle("hidden", !["Dean", "Head of Department"].includes(role));
    form.querySelector('[data-scope="department"]').classList.toggle("hidden", role !== "Head of Department");
    form.querySelector('[data-scope="campus"]').classList.toggle("hidden", role !== "Head of Campus");
    form.elements.faculty.required = ["Dean", "Head of Department"].includes(role);
    form.elements.department.required = role === "Head of Department";
    form.elements.campus.required = role === "Head of Campus";
  }

  function renderMemoRows() {
    const target = document.getElementById("memo-rows");
    const rows = dashboard.memos.map((memo) => `
      <tr>
        <td><span class="memo-title">${escapeHtml(memo.title)}</span><span class="memo-subtitle">${escapeHtml(memo.id)} · ${escapeHtml(memo.department || memo.faculty || "University")}</span></td>
        <td>${escapeHtml(memo.author || "—")}</td>
        <td><span class="category-chip">${escapeHtml(memo.category || "general")}</span></td>
        <td><span class="status-pill ${memo.status === "Approved" ? "approved" : memo.status === "Rejected" ? "rejected" : ""}">${escapeHtml(memo.status || "Pending Approval")}</span></td>
        <td><span class="priority-pill">${escapeHtml(memo.priority || "Normal")}</span></td>
        <td><button class="memo-open" type="button" data-open-memo="${escapeHtml(memo.id)}">Review</button></td>
      </tr>`).join("");
    target.innerHTML = rows || '<tr><td class="empty-state" colspan="6">No memo records are currently available in your authorized scope.</td></tr>';
  }

  function renderActivities(list, targetId, table = false) {
    const target = document.getElementById(targetId);
    if (!list.length) {
      target.innerHTML = table
        ? '<tr><td colspan="4" class="empty-state">No administrative activity recorded yet.</td></tr>'
        : '<p class="empty-state">No recent activity.</p>';
      return;
    }
    if (table) {
      target.innerHTML = list.map((item) => `
        <tr><td>${escapeHtml(formatDate(item.at, true))}</td><td>${escapeHtml(item.actor)}<span class="memo-subtitle">${escapeHtml(item.role)}</span></td>
        <td>${escapeHtml(item.action)}</td><td>${escapeHtml(item.memoId || Object.entries(item.details || {}).map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(", ") : value}`).join(" · ") || "—")}</td></tr>`).join("");
      return;
    }
    target.innerHTML = list.slice(0, 6).map((item) => `
      <div class="activity-item"><i class="activity-dot"></i><div>${escapeHtml(item.actor)} ${escapeHtml(item.action.toLowerCase())}${item.memoId ? ` · ${escapeHtml(item.memoId)}` : ""}<small>${escapeHtml(formatDate(item.at, true))}</small></div></div>`).join("");
  }

  function renderDashboard() {
    administrator = dashboard.administrator;
    document.getElementById("admin-name").textContent = administrator.name;
    document.getElementById("admin-role").textContent = displayRole(administrator);
    document.getElementById("admin-avatar").textContent = administrator.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
    document.getElementById("role-chip").textContent = displayRole(administrator);
    document.getElementById("welcome-heading").textContent = `Welcome, ${administrator.name}`;
    document.getElementById("dashboard-description").textContent = `${displayRole(administrator)} dashboard · Memos and actions are limited to your assigned scope.`;
    document.getElementById("memo-list-caption").textContent = administrator.role === "Vice Chancellor"
      ? "University-wide correspondence and approval status"
      : `Correspondence visible to ${displayRole(administrator)}`;
    document.getElementById("count-pending").textContent = dashboard.counts.pending;
    document.getElementById("count-approved").textContent = dashboard.counts.approved;
    document.getElementById("count-rejected").textContent = dashboard.counts.rejected;
    document.getElementById("count-total").textContent = dashboard.counts.total;
    document.getElementById("today-label").textContent = new Intl.DateTimeFormat("en-GB", {
      weekday: "short", day: "numeric", month: "short"
    }).format(new Date());
    document.getElementById("notification-list").innerHTML = dashboard.notifications.length
      ? dashboard.notifications.map((item) => `<div class="notification-item"><strong>${escapeHtml(item.title)}</strong>${escapeHtml(item.category)} · updated ${escapeHtml(formatDate(item.updatedAt))}</div>`).join("")
      : '<p class="empty-state">You are all caught up.</p>';
    renderMemoRows();
    renderActivities(dashboard.recentActivities, "recent-activity");
    renderActivities(dashboard.recentActivities, "activity-rows", true);
  }

  async function loadDashboard() {
    dashboard = await request("/api/admin/dashboard");
    if (dashboard.administrator.role !== expectedRole) {
      const actualPath = roleSlug(dashboard.administrator.role);
      if (actualPath) window.location.replace(`/admin/${actualPath}/index.html`);
      return;
    }
    renderDashboard();
  }

  function setPanel(name) {
    if (!["dashboard", "activity", "reports", "users", "settings"].includes(name)) return;
    if (["reports", "users", "settings"].includes(name) && !isViceChancellor) return;
    document.querySelectorAll("[id^='panel-']").forEach((panel) => panel.classList.toggle("hidden", panel.id !== `panel-${name}`));
    document.querySelectorAll("[data-panel]").forEach((button) => button.classList.toggle("active", button.dataset.panel === name));
    document.getElementById("breadcrumb-label").textContent = {
      dashboard: "Dashboard", activity: "Activity log", reports: "Reports",
      users: "Administrator access", settings: "System settings"
    }[name];
    document.getElementById("admin-sidebar").classList.remove("open");
    if (name === "reports") loadReports().catch(handleError);
    if (name === "users") loadAdmins().catch(handleError);
    if (name === "settings") loadSettings().catch(handleError);
  }

  function handleError(error) {
    console.error("Administrator dashboard request failed.", error);
    if (error.status === 401) {
      window.location.replace("/admin/login.html");
      return;
    }
    showToast(error.message || "Could not load administrative data.");
  }

  function openModal(id) {
    document.getElementById(id).classList.remove("hidden");
  }

  function closeModals() {
    document.querySelectorAll(".modal-backdrop").forEach((modal) => modal.classList.add("hidden"));
  }

  function memoActions(memo) {
    const target = document.getElementById("memo-modal-actions");
    const isPending = memo.status === "Pending Approval";
    const canDecide = isPending;
    const allowedTargets = {
      "Vice Chancellor": [],
      Registrar: ["Bursar", "Head of Campus", "Vice Chancellor"],
      Bursar: ["Registrar", "Head of Campus", "Vice Chancellor"],
      "Head of Campus": ["Registrar", "Vice Chancellor"],
      Dean: ["Head of Campus", "Registrar", "Vice Chancellor"],
      "Head of Department": ["Dean"]
    }[administrator.role] || [];
    const canForward = isPending && allowedTargets.length > 0;
    if (!canForward && !canDecide) {
      target.innerHTML = '<button type="button" class="secondary-button" data-close-modal>Close</button>';
      return;
    }
    target.innerHTML = `
      ${canForward ? `<select id="memo-target-role" aria-label="Forward to office">${allowedTargets.map((role) => `<option>${escapeHtml(role)}</option>`).join("")}</select><button class="secondary-button" type="button" data-memo-action="forward">Forward</button>` : ""}
      ${canDecide ? '<button class="danger-button" type="button" data-memo-action="reject">Reject</button><button class="primary-button" type="button" data-memo-action="approve">Approve</button>' : ""}
      <button type="button" class="secondary-button" data-close-modal>Close</button>`;
  }

  function openMemo(id) {
    selectedMemo = dashboard.memos.find((memo) => memo.id === id);
    if (!selectedMemo) return;
    document.getElementById("memo-modal-reference").textContent = `${selectedMemo.id} · ${selectedMemo.category || "general"}`;
    document.getElementById("memo-modal-title").textContent = selectedMemo.title;
    document.getElementById("memo-modal-meta").textContent =
      `${selectedMemo.author || "Unknown sender"} · ${selectedMemo.department || selectedMemo.faculty || "University"} · ${selectedMemo.status}`;
    document.getElementById("memo-modal-body").textContent = selectedMemo.body || "";
    document.getElementById("memo-comment").value = "";
    const history = Array.isArray(selectedMemo.history) ? selectedMemo.history : [];
    document.getElementById("memo-modal-history").innerHTML = history.length
      ? `<div class="activity-list">${history.slice(-5).map((item) => `<div class="activity-item"><i class="activity-dot"></i><div>${escapeHtml(item.action)} · ${escapeHtml(item.actor || "System")}<small>${escapeHtml(formatDate(item.at, true))}${item.note ? ` · ${escapeHtml(item.note)}` : ""}</small></div></div>`).join("")}</div>`
      : "";
    memoActions(selectedMemo);
    openModal("memo-modal");
  }

  async function performMemoAction(action) {
    if (!selectedMemo) return;
    const input = {
      action,
      comment: document.getElementById("memo-comment").value.trim()
    };
    if (action === "forward") input.targetRole = document.getElementById("memo-target-role").value;
    try {
      await request(`/api/admin/memos/${encodeURIComponent(selectedMemo.id)}/actions`, {
        method: "POST", body: JSON.stringify(input)
      });
      closeModals();
      await loadDashboard();
      showToast(action === "approve" ? "Memo approval recorded." : action === "reject" ? "Memo returned or rejected." : "Memo forwarded.");
    } catch (error) {
      handleError(error);
    }
  }

  function updateScopeForm(form) {
    const role = form.elements.role.value;
    form.elements.faculty.required = ["Dean", "Head of Department"].includes(role);
    form.elements.department.required = role === "Head of Department";
    form.elements.campus.required = role === "Head of Campus";
  }

  function renderAdmins() {
    document.getElementById("admin-rows").innerHTML = admins.length
      ? admins.map((item) => `
        <tr><td><span class="memo-title">${escapeHtml(item.name)}</span><span class="memo-subtitle">${escapeHtml(item.username)} · ${escapeHtml(item.email)}</span></td>
          <td>${escapeHtml(item.role)}</td><td>${escapeHtml([item.faculty, item.department, item.campus].filter(Boolean).join(" · ") || "University-wide")}</td>
          <td><span class="status-pill ${item.isActive ? "approved" : "rejected"}">${item.isActive ? "Active" : "Inactive"}</span></td>
          <td><button class="memo-open" type="button" data-edit-admin="${item.id}">Manage</button></td></tr>`).join("")
      : '<tr><td class="empty-state" colspan="5">No administrator accounts have been created.</td></tr>';
  }

  function renderUsers() {
    document.getElementById("user-rows").innerHTML = users.length
      ? users.map((user) => `
        <tr><td><span class="memo-title">${escapeHtml(user.name)}</span><span class="memo-subtitle">${escapeHtml(user.email)}</span></td>
          <td>${escapeHtml(user.type)}</td><td>${escapeHtml([user.department, user.matricNumber || user.staffId].filter(Boolean).join(" · ") || "—")}</td>
          <td><span class="status-pill ${user.isActive ? "approved" : "rejected"}">${user.isActive ? "Active" : "Inactive"}</span></td>
          <td><button class="${user.isActive ? "danger-button" : "secondary-button"}" type="button" data-toggle-user="${user.id}">${user.isActive ? "Suspend" : "Activate"}</button></td></tr>`).join("")
      : '<tr><td class="empty-state" colspan="5">No ordinary user accounts have been registered.</td></tr>';
  }

  async function loadAdmins() {
    admins = await request("/api/admin/admins");
    renderAdmins();
    users = await request("/api/admin/users");
    renderUsers();
  }

  async function loadReports() {
    const report = await request("/api/admin/reports");
    document.getElementById("report-stats").innerHTML = [
      ["Active administrators", report.totalAdministrators],
      ["All memos", report.memoCounts.total],
      ["Pending", report.memoCounts.pending],
      ["Approved", report.memoCounts.approved],
      ["Rejected", report.memoCounts.rejected]
    ].map(([label, count]) => `<article class="stat-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(count)}</strong></article>`).join("");
    document.getElementById("category-report-rows").innerHTML = Object.entries(report.byCategory)
      .map(([category, count]) => `<tr><td>${escapeHtml(category)}</td><td>${escapeHtml(count)}</td></tr>`).join("");
    document.getElementById("report-generated").textContent = `Generated ${formatDate(report.generatedAt, true)} for ${report.generatedFor}.`;
  }

  async function loadSettings() {
    settings = await request("/api/admin/settings");
    document.getElementById("settings-categories").innerHTML = categories.map((category) => `
      <label class="form-check"><input type="checkbox" name="finalApprovalCategories" value="${category}" ${settings.finalApprovalCategories.includes(category) ? "checked" : ""}>${escapeHtml(category[0].toUpperCase() + category.slice(1))}</label>`).join("");
  }

  async function submitAdminCreate(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const message = document.getElementById("create-admin-message");
    const submit = form.querySelector("button[type='submit']");
    submit.disabled = true;
    message.textContent = "";
    const data = Object.fromEntries(new FormData(form).entries());
    try {
      await request("/api/admin/admins", { method: "POST", body: JSON.stringify(data) });
      form.reset();
      setScopeFields(form);
      message.textContent = "Administrator account created. Share the temporary password securely.";
      await loadAdmins();
      await loadDashboard();
    } catch (error) {
      message.textContent = error.message;
      handleError(error);
    } finally {
      submit.disabled = false;
    }
  }

  function editAdmin(id) {
    const item = admins.find((admin) => admin.id === Number(id));
    if (!item) return;
    const form = document.getElementById("edit-admin-form");
    form.dataset.adminId = item.id;
    ["name", "username", "email", "role", "faculty", "department", "campus"].forEach((key) => {
      form.elements[key].value = item[key] || "";
    });
    form.elements.password.value = "";
    document.getElementById("edit-admin-message").textContent = item.isActive
      ? "This account is active. Save changes below or use Deactivate in the account row."
      : "This account is inactive. Saving changes keeps it inactive; use Activate in the account row.";
    const button = form.querySelector("button[type='submit']");
    button.textContent = "Save access changes";
    form.querySelector("[data-toggle-admin]")?.remove();
    const toggle = document.createElement("button");
    toggle.className = item.isActive ? "danger-button" : "secondary-button";
    toggle.type = "button";
    toggle.dataset.toggleAdmin = String(item.id);
    toggle.textContent = item.isActive ? "Deactivate account" : "Activate account";
    form.querySelector(".form-actions").prepend(toggle);
    setScopeFields(form);
    openModal("edit-admin-modal");
  }

  async function saveAdminEdit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    if (!data.password) delete data.password;
    const submit = form.querySelector("button[type='submit']");
    submit.disabled = true;
    try {
      await request(`/api/admin/admins/${form.dataset.adminId}`, {
        method: "PUT", body: JSON.stringify(data)
      });
      closeModals();
      await loadAdmins();
      await loadDashboard();
      showToast("Administrator account and permissions updated.");
    } catch (error) {
      document.getElementById("edit-admin-message").textContent = error.message;
      handleError(error);
    } finally {
      submit.disabled = false;
    }
  }

  async function toggleAdmin(id) {
    const item = admins.find((admin) => admin.id === Number(id));
    if (!item) return;
    try {
      await request(`/api/admin/admins/${item.id}`, {
        method: "PUT", body: JSON.stringify({ isActive: !item.isActive })
      });
      closeModals();
      await loadAdmins();
      await loadDashboard();
      showToast(item.isActive ? "Administrator access deactivated." : "Administrator access activated.");
    } catch (error) {
      handleError(error);
    }
  }

  async function submitMemo(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    data.requiresFinalApproval = form.elements.requiresFinalApproval.checked;
    data.targetRole = form.elements.targetRole.value;
    data.faculty = administrator.role === "Vice Chancellor"
      ? form.elements.faculty.value.trim()
      : administrator.faculty;
    data.department = administrator.department;
    data.campus = administrator.campus;
    const submit = form.querySelector("button[type='submit']");
    submit.disabled = true;
    try {
      await request("/api/admin/memos", { method: "POST", body: JSON.stringify(data) });
      form.reset();
      closeModals();
      await loadDashboard();
      showToast("Memo submitted into the approval workflow.");
    } catch (error) {
      document.getElementById("create-memo-message").textContent = error.message;
      handleError(error);
    } finally {
      submit.disabled = false;
    }
  }

  async function saveSettings(event) {
    event.preventDefault();
    const finalApprovalCategories = [...document.querySelectorAll("#settings-categories input:checked")].map((input) => input.value);
    try {
      settings = await request("/api/admin/settings", {
        method: "PUT", body: JSON.stringify({ finalApprovalCategories })
      });
      document.getElementById("settings-message").textContent = "Approval settings saved.";
      await loadDashboard();
    } catch (error) {
      document.getElementById("settings-message").textContent = error.message;
      handleError(error);
    }
  }

  async function signOut() {
    try {
      await request("/api/admin/logout", { method: "POST", body: "{}" });
      window.location.replace("/admin/login.html");
    } catch (error) {
      handleError(error);
    }
  }

  document.addEventListener("click", (event) => {
    const panelButton = event.target.closest("[data-panel]");
    if (panelButton) setPanel(panelButton.dataset.panel);
    const memoButton = event.target.closest("[data-open-memo]");
    if (memoButton) openMemo(memoButton.dataset.openMemo);
    const closeButton = event.target.closest("[data-close-modal]");
    if (closeButton) closeModals();
    const actionButton = event.target.closest("[data-memo-action]");
    if (actionButton) performMemoAction(actionButton.dataset.memoAction);
    const editButton = event.target.closest("[data-edit-admin]");
    if (editButton) editAdmin(editButton.dataset.editAdmin);
    const toggleButton = event.target.closest("[data-toggle-admin]");
    if (toggleButton) toggleAdmin(toggleButton.dataset.toggleAdmin);
    const toggleUserButton = event.target.closest("[data-toggle-user]");
    if (toggleUserButton) toggleUser(toggleUserButton.dataset.toggleUser);
    if (event.target.id === "compose-memo") openModal("compose-modal");
    if (event.target.id === "admin-logout") signOut();
    if (event.target.id === "sidebar-toggle") document.getElementById("admin-sidebar").classList.toggle("open");
    if (event.target.classList.contains("modal-backdrop")) closeModals();
  });

  document.addEventListener("change", (event) => {
    if (event.target.matches("#create-admin-form select[name='role'], #edit-admin-form select[name='role']")) {
      updateScopeForm(event.target.form);
    }
  });
  document.getElementById("create-admin-form").addEventListener("submit", submitAdminCreate);
  document.getElementById("edit-admin-form").addEventListener("submit", saveAdminEdit);
  document.getElementById("create-memo-form").addEventListener("submit", submitMemo);
  document.getElementById("settings-form").addEventListener("submit", saveSettings);
  document.getElementById("refresh-dashboard").addEventListener("click", () => loadDashboard().catch(handleError));
  document.querySelectorAll("[data-close-modal]").forEach((button) => button.addEventListener("click", closeModals));
  document.querySelectorAll("#create-admin-form, #edit-admin-form").forEach(setScopeFields);

  request("/api/admin/session").then(async ({ administrator: sessionAdmin }) => {
    if (sessionAdmin.role !== expectedRole) {
      const path = roleSlug(sessionAdmin.role);
      if (path) window.location.replace(`/admin/${path}/index.html`);
      return;
    }
    configureComposer();
    await loadDashboard();
  }).catch(handleError);
})();
