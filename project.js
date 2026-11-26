"use strict";

(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const state = {
    account: null,
    dashboard: null,
    memos: [],
    notifications: [],
    view: "dashboard",
    search: "",
    statusFilter: "all",
    editMemoId: null
  };
  const typeNames = {
    Student: "Student",
    Staff: "Teaching Staff",
    "Non-staff": "Non-Teaching Staff"
  };
  const viewNames = {
    dashboard: "Dashboard",
    memos: "University Memos",
    announcements: "Announcements",
    submit: "Submit Request",
    submissions: "My Submissions",
    notifications: "Notifications",
    documents: "Documents",
    profile: "My Profile"
  };
  const icon = (name) => `<svg aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
  const initials = (value) => String(value || "GV").trim().split(/\s+/).slice(0, 2)
    .map((part) => part[0] || "").join("").toUpperCase() || "GV";
  const slug = (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const dateLabel = (value, options = { day: "numeric", month: "short", year: "numeric" }) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "Date unavailable" : new Intl.DateTimeFormat("en", options).format(date);
  };
  const shortName = (name) => String(name || "there").trim().split(/\s+/)[0];
  const userTypeName = (type) => typeNames[type] || "University member";
  const statusLabel = (status) => ({
    "Pending Approval": "Pending review",
    "Pending Review": "Pending review",
    Submitted: "Submitted",
    Forwarded: "Forwarded",
    "Returned for Correction": "Returned for correction"
  })[status] || status || "Unknown";
  const displayStatus = (memo) => {
    if (memo.status !== "Pending Approval") return memo.status;
    const latest = (memo.history || []).at(-1)?.action || "";
    return latest.toLowerCase().startsWith("forwarded") ? "Forwarded" : "Pending Review";
  };
  const statusMarkup = (status) =>
    `<span class="status-badge status-${slug(status)}">${escapeHtml(statusLabel(status))}</span>`;

  async function apiRequest(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
    let response;
    try {
      response = await fetch(url, {
        ...options,
        headers,
        credentials: "same-origin"
      });
    } catch (error) {
      if (error.name === "AbortError") throw error;
      if (url.startsWith("/api/")) {
        throw new Error("Cannot reach the MemoFlow server. Run `npm start` and open http://localhost:3000 instead of VS Code Live Server.");
      }
      throw error;
    }
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      throw new Error(`The MemoFlow API returned HTTP ${response.status} without JSON. Run \`npm start\` and open http://localhost:3000 instead of VS Code Live Server.`);
    }
    let value;
    try {
      const body = await response.text();
      value = body ? JSON.parse(body) : {};
    } catch {
      throw new Error(`The MemoFlow API returned an unreadable response (HTTP ${response.status}).`);
    }
    if (!response.ok) throw new Error(value.error || `The MemoFlow server returned HTTP ${response.status}.`);
    if (!value || typeof value !== "object") throw new Error("The MemoFlow API returned an invalid response.");
    return value;
  }

  function showAuthMessage(message, success = false) {
    const output = $("#auth-message");
    output.textContent = message;
    output.classList.toggle("success", success);
  }

  function showToast(message, type = "success") {
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.textContent = message;
    $("#toast-region").append(toast);
    window.setTimeout(() => toast.remove(), 4200);
  }

  function setAuthView(view) {
    const registering = view === "register";
    $("#signin-panel").classList.toggle("hidden", registering);
    $("#register-panel").classList.toggle("hidden", !registering);
    $("#signin-tab").classList.toggle("active", !registering);
    $("#register-tab").classList.toggle("active", registering);
    $("#signin-tab").setAttribute("aria-selected", String(!registering));
    $("#register-tab").setAttribute("aria-selected", String(registering));
    $("#auth-title").textContent = registering ? "Create your account" : "Welcome back";
    $("#auth-description").textContent = registering
      ? "Enter your details to join the university community."
      : "Sign in to your university workspace.";
    showAuthMessage("");
  }

  function updateIdentifierLabels(form) {
    const type = form.elements.type.value;
    $("#identifier-label").textContent = type === "Student"
      ? "Matriculation number or email" : "Staff ID or email";
    form.elements.identifier.placeholder = type === "Student"
      ? "Enter your matriculation number or email" : "Enter your staff ID or email";
  }

  function setRegistrationFields(type) {
    for (const group of $$("[data-register-fields]")) {
      const active = group.dataset.registerFields === type;
      group.classList.toggle("hidden", !active);
      for (const field of $$("input", group)) {
        field.disabled = !active;
        field.required = active;
      }
    }
  }

  async function withButtonBusy(button, action, workingText) {
    const original = button.textContent;
    button.disabled = true;
    button.textContent = workingText;
    try {
      await action();
    } finally {
      button.disabled = false;
      button.textContent = original;
    }
  }

  async function authenticate(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const submit = form.querySelector("button[type='submit']");
    await withButtonBusy(submit, async () => {
      try {
        const { account } = await apiRequest("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({
            type: String(data.get("type")),
            identifier: String(data.get("identifier") || "").trim(),
            password: String(data.get("password") || ""),
            rememberMe: data.get("rememberMe") === "on"
          })
        });
        await openWorkspace(account);
        form.reset();
      } catch (error) {
        showAuthMessage(error.message || "Sign-in failed. Check your details and try again.");
      }
    }, "Signing in…");
  }

  async function registerAccount(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const password = String(data.get("password") || "");
    if (password !== String(data.get("confirmPassword") || "")) {
      showAuthMessage("The passwords do not match.");
      form.elements.confirmPassword.focus();
      return;
    }
    const submit = form.querySelector("button[type='submit']");
    await withButtonBusy(submit, async () => {
      try {
        const { account } = await apiRequest("/api/auth/register", {
          method: "POST",
          body: JSON.stringify({
            type: String(data.get("type")),
            name: String(data.get("name") || "").trim(),
            identifier: String(data.get("identifier") || "").trim(),
            email: String(data.get("email") || "").trim(),
            faculty: String(data.get("faculty") || "").trim(),
            department: String(data.get("department") || "").trim(),
            academicLevel: String(data.get("academicLevel") || "").trim(),
            designation: String(data.get("designation") || "").trim(),
            unit: String(data.get("unit") || "").trim(),
            password
          })
        });
        form.reset();
        setRegistrationFields(form.elements.type.value);
        await openWorkspace(account);
      } catch (error) {
        showAuthMessage(error.message || "Account registration failed. Check your details and try again.");
      }
    }, "Creating account…");
  }

  async function fetchWorkspaceData() {
    const [dashboard, memos, notifications] = await Promise.all([
      apiRequest("/api/portal/dashboard"),
      apiRequest("/api/memos"),
      apiRequest("/api/notifications")
    ]);
    if (!Array.isArray(memos) || !Array.isArray(notifications)) {
      throw new Error("The portal returned an invalid data response.");
    }
    state.dashboard = dashboard;
    state.account = dashboard.account;
    state.memos = memos;
    state.notifications = notifications;
  }

  function setAvatar(initialsElement, photoElement) {
    initialsElement.textContent = initials(state.account.name);
    photoElement.classList.add("hidden");
    if (state.account.hasProfilePicture) {
      photoElement.src = `/api/portal/profile-picture?v=${Date.now()}`;
      photoElement.classList.remove("hidden");
      photoElement.onerror = () => photoElement.classList.add("hidden");
    } else {
      photoElement.removeAttribute("src");
    }
  }

  async function openWorkspace(account) {
    state.account = account;
    try {
      await fetchWorkspaceData();
    } catch (error) {
      showAuthMessage(error.message || "Could not load your university data.");
      return;
    }
    $("#auth-screen").classList.add("hidden");
    $("#app-shell").classList.remove("hidden");
    const type = state.account.type;
    const isStudent = type === "Student";
    $("#sidebar-name").textContent = state.account.name;
    $("#sidebar-role").textContent = userTypeName(type);
    $("#submit-nav-label").textContent = isStudent ? "Submit Request" : "Submit Memo / Request";
    $("#heading-action-label").textContent = isStudent ? "New request" : "New submission";
    $("#top-avatar").setAttribute("aria-label", `Profile for ${state.account.name}`);
    setAvatar($("#sidebar-initials"), $("#sidebar-photo"));
    setAvatar($("#top-initials"), $("#top-photo"));
    state.view = "dashboard";
    state.search = "";
    $("#global-search").value = "";
    render();
  }

  async function restoreSession() {
    try {
      const { account } = await apiRequest("/api/auth/session");
      await openWorkspace(account);
    } catch (error) {
      if (error.message !== "Please sign in to continue.") {
        console.error("Could not restore the portal session.", error);
        showAuthMessage("Your session could not be restored. Please sign in again.");
      }
    }
  }

  async function refreshWorkspace() {
    await fetchWorkspaceData();
    render();
  }

  function pageIntro(view) {
    const name = shortName(state.account.name);
    if (view === "dashboard") return {
      title: `Welcome back, ${name}`,
      subtitle: "Your university updates, correspondence and requests at a glance."
    };
    const copy = {
      memos: ["University Memos", "Official memos shared with your category, faculty or department."],
      announcements: ["Announcements", "University, faculty and departmental updates for your account."],
      submit: [state.account.type === "Student" ? "Submit a Request" : "New Correspondence", "Send an official request or memo into the university review workflow."],
      submissions: ["My Submissions", "Follow your submitted requests and review their approval history."],
      notifications: ["Notifications", "A record of updates and activity related to your account."],
      documents: ["Documents", "Download official documents and files attached to your submissions."],
      profile: ["My Profile", "Your university account details."]
    };
    const [title, subtitle] = copy[view] || copy.dashboard;
    return { title, subtitle };
  }

  function setHeading() {
    const intro = pageIntro(state.view);
    $("#breadcrumb-current").textContent = viewNames[state.view] || "Dashboard";
    $("#page-title").textContent = intro.title;
    $("#page-subtitle").textContent = intro.subtitle;
    $("#heading-action-label").textContent = state.account.type === "Student" ? "New request" : "New submission";
    $("#new-submission-button").classList.toggle("hidden", state.view === "submit");
    $("#new-submission-button").dataset.view = "submit";
    const hasUnread = state.notifications.some((item) => !item.isRead);
    $("#notification-indicator").classList.toggle("hidden", !hasUnread);
    const count = state.notifications.filter((item) => !item.isRead).length;
    $("#notification-count").textContent = count > 99 ? "99+" : String(count);
    $("#notification-count").classList.toggle("hidden", count === 0);
  }

  function renderStats(counts) {
    const stats = [
      ["My submissions", counts.total, "list"],
      ["Pending review", counts.pending, "send"],
      ["Approved", counts.approved, "check"],
      ["Rejected", counts.rejected, "doc"]
    ];
    return `<div class="stat-grid">${stats.map(([label, value, symbol]) => `
      <article class="stat-card"><div class="stat-head"><span>${label}</span><span class="stat-symbol">${icon(symbol)}</span></div>
      <div class="stat-value">${Number(value) || 0}</div></article>`).join("")}</div>`;
  }

  function announcementItem(item, compact = false) {
    const body = escapeHtml(item.body || "");
    const preview = compact && body.length > 200 ? `${body.slice(0, 197)}…` : body;
    return `<article class="announcement-item"><h3>${escapeHtml(item.title)}</h3>
      <p>${preview}</p><div class="item-meta"><span class="scope-pill">${escapeHtml(item.scope || "University")}</span>
      <span>${dateLabel(item.publishedAt)}</span></div></article>`;
  }

  function attachmentLinks(items = []) {
    if (!items.length) return "";
    return `<div class="attachment-links">${items.map((item) =>
      `<a class="attachment-link" href="/api/attachments/${encodeURIComponent(item.id)}" download>${icon("download")}${escapeHtml(item.filename)}</a>`
    ).join("")}</div>`;
  }

  function memoCard(memo, compact = false) {
    const id = escapeHtml(memo.id);
    const toggle = `memo-${slug(memo.id)}`;
    const description = compact ? "" : `<p>${escapeHtml(memo.requestType || memo.category || "Official correspondence")} · ${escapeHtml(memo.department || "University")} · ${dateLabel(memo.createdAt)}</p>`;
    const expanded = `<div class="memo-expanded hidden" id="${toggle}">
      <div>${escapeHtml(memo.body || "")}</div>
      ${memo.history?.length ? `<ol class="history-list">${memo.history.map((entry) =>
        `<li>${escapeHtml(entry.action)}${entry.actor ? ` · ${escapeHtml(entry.actor)}` : ""}<small>${dateLabel(entry.at, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}${entry.note ? ` · ${escapeHtml(entry.note)}` : ""}</small></li>`
      ).join("")}</ol>` : ""}
      ${attachmentLinks(memo.attachments || [])}
    </div>`;
    return `<article class="memo-item" data-searchable="${escapeHtml([memo.title, memo.id, memo.author, memo.department, displayStatus(memo)].join(" ").toLowerCase())}">
      <div class="memo-topline"><h3>${escapeHtml(memo.title)}</h3>${statusMarkup(displayStatus(memo))}</div>
      ${description}
      <div class="item-meta"><span>Ref. ${id}</span><span>Updated ${dateLabel(memo.updatedAt || memo.createdAt)}</span>
        <button class="text-button" type="button" data-toggle-memo="${toggle}" aria-expanded="false">View details</button></div>
      ${expanded}
    </article>`;
  }

  function emptyState(message, detail, glyph = "doc") {
    return `<div class="empty-state">${icon(glyph)}<strong>${escapeHtml(message)}</strong><p>${escapeHtml(detail)}</p></div>`;
  }

  function panelHeading(title, subtitle, linkView, linkText) {
    return `<div class="panel-heading"><div><h2>${title}</h2><p>${subtitle}</p></div>
      ${linkView ? `<button class="text-button" type="button" data-view="${linkView}">${linkText} →</button>` : ""}</div>`;
  }

  function renderDashboard() {
    const account = state.account;
    const dashboard = state.dashboard;
    const greeting = new Date().getHours() < 12 ? "Good morning" : new Date().getHours() < 17 ? "Good afternoon" : "Good evening";
    const description = account.type === "Student"
      ? `${account.faculty || "University"}${account.department ? ` · ${account.department}` : ""}${account.academicLevel ? ` · ${account.academicLevel}` : ""}`
      : `${account.position ? `${account.position} · ` : ""}${account.department || "University office"}${account.unit ? ` · ${account.unit}` : ""}`;
    const announcements = dashboard.announcements || [];
    const official = dashboard.officialMemos || [];
    const submissions = dashboard.submissions || [];
    return `<section class="welcome-banner"><div class="welcome-copy"><div class="eyebrow">${escapeHtml(userTypeName(account.type))} PORTAL</div>
      <h2>${greeting}, ${escapeHtml(shortName(account.name))}</h2>
      <p>${escapeHtml(description || "Your university workspace is ready.")}</p></div>
      <button class="button" type="button" data-view="submit">${icon("plus")}<span>${account.type === "Student" ? "Submit request" : "New correspondence"}</span></button></section>
      ${renderStats(dashboard.counts || {})}
      <div class="dashboard-grid">
        <section class="panel panel-pad">${panelHeading("Latest announcements", "Updates relevant to your university record.", "announcements", "All announcements")}
          <div class="announcement-list">${announcements.length ? announcements.slice(0, 3).map((item) => announcementItem(item, true)).join("")
            : emptyState("No announcements yet", "New university updates will appear here.", "megaphone")}</div></section>
        <section class="panel panel-pad">${panelHeading("Official memos", "Approved documents for your audience.", "memos", "View memos")}
          <div class="memo-feed">${official.length ? official.slice(0, 4).map((memo) => memoCard(memo, true)).join("")
            : emptyState("No official memos yet", "Memos released to your university audience will appear here.", "doc")}</div></section>
      </div>
      <section class="panel panel-pad">${panelHeading("Recent submissions", "Track the latest activity on your correspondence.", "submissions", "View submissions")}
        <div class="memo-feed">${submissions.length ? submissions.slice(0, 4).map((memo) => memoCard(memo, true)).join("")
          : emptyState("No submissions yet", "Start a request or correspondence when you are ready.", "send")}</div></section>`;
  }

  function matchingSearch(items, values) {
    const term = state.search.toLowerCase();
    return !term || values(items).join(" ").toLowerCase().includes(term);
  }

  function renderMemos() {
    const records = state.memos.filter((memo) => memo.isOfficial === true && memo.status === "Approved")
      .filter((memo) => matchingSearch(memo, (item) => [item.title, item.id, item.body, item.department, item.faculty]));
    return `<section class="panel panel-pad">${panelHeading("Official university memos", "Published documents shared with your account category or department.", null, null)}
      <div class="memo-feed">${records.length ? records.map((memo) => memoCard(memo)).join("")
        : emptyState("No memos match", state.search ? "Try another search term." : "Official memos shared with your category or department will appear here.", "doc")}</div></section>`;
  }

  function renderAnnouncements() {
    const items = (state.dashboard.announcements || []).filter((item) =>
      matchingSearch(item, (value) => [value.title, value.body, value.scope, value.department, value.faculty]));
    return `<section class="panel panel-pad">${panelHeading("Announcements", "Official university notices matched to your account category and profile.", null, null)}
      <div class="announcement-list">${items.length ? items.map((item) => announcementItem(item)).join("")
        : emptyState("No announcements match", state.search ? "Try another search term." : "New announcements will appear here once they are published.", "megaphone")}</div></section>`;
  }

  function ownSubmissions() {
    return state.memos.filter((memo) => memo.authorEmail === state.account.email);
  }

  function renderSubmissions() {
    const all = ownSubmissions();
    const records = all.filter((memo) => state.statusFilter === "all" || displayStatus(memo) === state.statusFilter)
      .filter((memo) => matchingSearch(memo, (item) => [item.title, item.id, item.body, item.status, item.requestType]));
    const statuses = [...new Set(all.map(displayStatus))];
    return `<section class="panel"><div class="filter-row">
      <input type="search" id="submission-search" value="${escapeHtml(state.search)}" placeholder="Search reference, title or status" aria-label="Search submissions">
      <select id="status-filter" aria-label="Filter by status"><option value="all">All statuses</option>
        ${statuses.map((status) => `<option value="${escapeHtml(status)}" ${state.statusFilter === status ? "selected" : ""}>${escapeHtml(statusLabel(status))}</option>`).join("")}
      </select></div>
      ${records.length ? `<div class="table-wrap"><table class="portal-table"><thead><tr><th>Reference / subject</th><th>Submitted</th><th>Last updated</th><th>Status</th><th></th></tr></thead><tbody>
      ${records.map((memo) => `<tr><td class="primary-cell">${escapeHtml(memo.title)}<br><small>${escapeHtml(memo.id)}</small></td>
      <td>${dateLabel(memo.createdAt)}</td><td>${dateLabel(memo.updatedAt)}</td><td>${statusMarkup(displayStatus(memo))}</td>
      <td>${memo.status === "Returned for Correction" ? `<button class="table-action" type="button" data-edit-memo="${escapeHtml(memo.id)}">Update</button>` : ""}
      <button class="table-action" type="button" data-toggle-memo="memo-${slug(memo.id)}">Details</button>
      <div class="memo-expanded hidden" id="memo-${slug(memo.id)}">${escapeHtml(memo.body)}${memo.history?.length ? `<ol class="history-list">${memo.history.map((entry) => `<li>${escapeHtml(entry.action)}${entry.actor ? ` · ${escapeHtml(entry.actor)}` : ""}<small>${dateLabel(entry.at)}${entry.note ? ` · ${escapeHtml(entry.note)}` : ""}</small></li>`).join("")}</ol>` : ""}${attachmentLinks(memo.attachments || [])}</div></td></tr>`).join("")}
      </tbody></table></div>` : emptyState("No submissions found", state.search || state.statusFilter !== "all" ? "Change your search or status filter." : "Requests and memos you submit will be tracked here.", "list")}
      </section>`;
  }

  function renderNotifications() {
    const unread = state.notifications.filter((item) => !item.isRead).length;
    return `<section class="panel panel-pad"><div class="panel-heading"><div><h2>Notification history</h2>
      <p>${unread} unread notification${unread === 1 ? "" : "s"}.</p></div>
      ${unread ? '<button class="text-button" type="button" data-action="read-all">Mark all read</button>' : ""}</div>
      <div class="notification-list">${state.notifications.length ? state.notifications.map((item) => `<article class="notification-item ${item.isRead ? "" : "unread"}" data-notification-id="${item.id}">
        <span class="notification-icon">${icon(item.kind === "announcement" ? "megaphone" : "bell")}</span>
        <div class="notification-copy"><strong>${escapeHtml(item.title)}</strong><p>${escapeHtml(item.message)}</p>
        <time>${dateLabel(item.createdAt, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</time></div>
        ${item.isRead ? "" : '<span class="unread-dot" aria-label="Unread"></span>'}</article>`).join("")
        : emptyState("You are all caught up", "New memo, announcement and workflow updates will appear here.", "bell")}</div></section>`;
  }

  function renderDocuments() {
    const docs = state.memos.flatMap((memo) => (memo.attachments || []).map((file) => ({ ...file, memo })));
    const filtered = docs.filter((item) => matchingSearch(item, (value) => [value.filename, value.memo.title, value.memo.id]));
    return `<section class="panel"><div class="panel-pad">${panelHeading("Documents", "Files from official memos and your own submissions.", null, null)}</div>
      ${filtered.length ? `<div class="table-wrap"><table class="portal-table"><thead><tr><th>Document</th><th>Related memo</th><th>Added</th><th></th></tr></thead><tbody>
      ${filtered.map((item) => `<tr><td class="primary-cell">${escapeHtml(item.filename)}</td><td>${escapeHtml(item.memo.title)}</td><td>${dateLabel(item.createdAt)}</td>
      <td><a class="table-action" href="/api/attachments/${encodeURIComponent(item.id)}" download>Download</a></td></tr>`).join("")}
      </tbody></table></div>` : emptyState("No documents available", state.search ? "Try another search term." : "Documents you receive or attach to a submission will appear here.", "folder")}</section>`;
  }

  function profileValue(value) {
    return value ? escapeHtml(value) : "Not provided";
  }

  function renderProfile() {
    const user = state.account;
    const fields = [
      ["Full name", user.name],
      ["University email", user.email],
      [user.type === "Student" ? "Matriculation number" : "Staff identification number", user.type === "Student" ? user.matricNumber : user.staffId],
      ["Account category", userTypeName(user.type)],
      ["Faculty", user.faculty],
      ["Department", user.department],
      ...(user.type === "Student"
        ? [["Academic level", user.academicLevel]]
        : [["Position / academic title", user.position], ["Unit / office", user.unit]]),
      ["Campus", user.campus]
    ];
    return `<section class="profile-summary panel"><span class="avatar profile-large" id="profile-large-avatar"><span id="profile-initials">${initials(user.name)}</span><img id="profile-photo" alt=""></span>
      <div><h2>${escapeHtml(user.name)}</h2><p>${escapeHtml(userTypeName(user.type))} · Verified university account</p></div></section>
      <div class="profile-grid"><section class="panel"><div class="panel-pad">${panelHeading("Verified profile", "Details are linked to your university record.", null, null)}</div>
        <div class="profile-details">${fields.map(([label, value]) => `<div class="detail-pair"><span>${escapeHtml(label)}</span><strong>${profileValue(value)}</strong></div>`).join("")}</div></section>
        <section class="panel profile-photo-panel"><h2>Profile picture</h2><p>Upload a clear PNG or JPEG image (up to 1 MB). Your university identity information cannot be changed here.</p>
          <form id="profile-picture-form"><label class="field">Choose image<input type="file" name="picture" accept="image/png,image/jpeg" required></label>
          <button class="button button-primary" type="submit">Update picture</button></form>
          <div class="secure-note">${icon("check")}<span>Portal access is limited to your selected account category. Profile details are self-reported.</span></div></section></div>`;
  }

  function requestTypes() {
    if (state.account.type === "Student") {
      return ["Student request", "Complaint", "Application", "Academic correspondence"];
    }
    if (state.account.type === "Staff") {
      return ["Academic correspondence", "Official request", "Academic report"];
    }
    return ["Administrative request", "Official correspondence", "Administrative report"];
  }

  function renderSubmit() {
    const isStudent = state.account.type === "Student";
    const editing = state.editMemoId ? ownSubmissions().find((memo) => memo.id === state.editMemoId) : null;
    const heading = isStudent ? "Submit a request" : "Submit official correspondence";
    const subtitle = isStudent
      ? "Complaints, applications and requests are routed to the appropriate university office."
      : "Your submission is routed according to your account category and department.";
    const categories = [
      ["general", "General"], ["academic", "Academic"], ["finance", "Finance"],
      ["administrative", "Administrative"], ["welfare", "Welfare"]
    ];
    const targetRoles = [
      "Vice Chancellor", "Registrar", "Bursar", "Head of Campus", "Dean", "Head of Department"
    ];
    const currentTarget = String(editing?.assignedRole || "").split("|")[0];
    const defaultCategory = state.account.type === "Non-staff" ? "administrative" : "academic";
    return `<section class="panel submission-card"><div class="panel-heading"><div><h2>${heading}</h2><p>${subtitle}</p></div></div>
      <form class="submission-form" id="submission-form">
        <label class="field field-full">Request or correspondence type
          <select name="requestType" required>${requestTypes().map((type) => `<option ${editing?.requestType === type ? "selected" : ""}>${escapeHtml(type)}</option>`).join("")}</select>
        </label>
        <label class="field">Category
          <select name="category" required>${categories.map(([value, label]) => `<option value="${value}" ${(editing?.category || defaultCategory) === value ? "selected" : ""}>${label}</option>`).join("")}</select>
        </label>
        <label class="field">Send to position
          <select name="targetRole"><option value="">Use normal department routing</option>${targetRoles.map((role) => `<option value="${escapeHtml(role)}" ${currentTarget === role ? "selected" : ""}>${escapeHtml(role)}</option>`).join("")}</select>
        </label>
        <label class="field field-full">Subject <span aria-hidden="true">*</span>
          <input name="title" required maxlength="120" value="${escapeHtml(editing?.title || "")}" placeholder="Write a clear subject for your submission">
        </label>
        <label class="field field-full">Details <span aria-hidden="true">*</span>
          <textarea name="body" required maxlength="5000" rows="7" placeholder="Include the relevant background, dates and action requested.">${escapeHtml(editing?.body || "")}</textarea>
        </label>
        <label class="field">Priority
          <select name="priority"><option ${editing?.priority === "Normal" || !editing ? "selected" : ""}>Normal</option><option ${editing?.priority === "High" ? "selected" : ""}>High</option><option ${editing?.priority === "Urgent" ? "selected" : ""}>Urgent</option></select>
        </label>
        <label class="field">Supporting documents <span class="optional">(optional)</span>
          <span class="file-picker">PDF, PNG, JPEG or DOCX · 1 MB maximum per file
            <input type="file" name="attachments" accept=".pdf,.png,.jpg,.jpeg,.docx,application/pdf,image/png,image/jpeg,application/vnd.openxmlformats-officedocument.wordprocessingml.document" multiple>
          </span>
        </label>
        <div class="form-footer"><small>Your submission reference and approval history will be available in My Submissions.</small>
          <button class="button button-primary" type="submit">${icon("send")}<span>${editing ? "Update and resubmit" : "Submit for review"}</span></button></div>
      </form></section>`;
  }

  function renderContent() {
    const content = $("#portal-content");
    if (state.view === "dashboard") content.innerHTML = renderDashboard();
    else if (state.view === "memos") content.innerHTML = renderMemos();
    else if (state.view === "announcements") content.innerHTML = renderAnnouncements();
    else if (state.view === "submit") content.innerHTML = renderSubmit();
    else if (state.view === "submissions") content.innerHTML = renderSubmissions();
    else if (state.view === "notifications") content.innerHTML = renderNotifications();
    else if (state.view === "documents") content.innerHTML = renderDocuments();
    else if (state.view === "profile") content.innerHTML = renderProfile();
    if (state.view === "profile") setAvatar($("#profile-initials"), $("#profile-photo"));
    if (state.view === "submissions") {
      $("#status-filter").value = state.statusFilter;
      $("#submission-search").addEventListener("input", (event) => {
        state.search = event.target.value.trim();
        const cursor = event.target.selectionStart;
        renderContent();
        $("#submission-search").focus();
        $("#submission-search").setSelectionRange(cursor, cursor);
      });
      $("#status-filter").addEventListener("change", (event) => {
        state.statusFilter = event.target.value;
        renderContent();
      });
    }
    if (state.view === "submit") $("#submission-form").addEventListener("submit", submitMemo);
    if (state.view === "profile") $("#profile-picture-form").addEventListener("submit", updateProfilePicture);
  }

  function render() {
    if (!state.account || !state.dashboard) return;
    $("#today-label").textContent = new Intl.DateTimeFormat("en", {
      weekday: "long", day: "numeric", month: "long", year: "numeric"
    }).format(new Date()).toUpperCase();
    setHeading();
    $$(".nav-link").forEach((link) => link.classList.toggle("active", link.dataset.view === state.view));
    renderContent();
  }

  function setView(view) {
    if (!viewNames[view]) return;
    state.view = view;
    state.search = "";
    $("#global-search").value = "";
    render();
    closeMobileNav();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeMobileNav() {
    $("#sidebar").classList.remove("open");
    $("#mobile-scrim").classList.remove("show");
    $("#mobile-menu").setAttribute("aria-expanded", "false");
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
      reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
      reader.readAsDataURL(file);
    });
  }

  function validateAttachments(files) {
    const allowed = new Set([
      "application/pdf", "image/png", "image/jpeg",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ]);
    for (const file of files) {
      const extension = file.name.split(".").pop().toLowerCase();
      if (file.size > 1024 * 1024 || !allowed.has(file.type) ||
          !["pdf", "png", "jpg", "jpeg", "docx"].includes(extension)) {
        throw new Error(`${file.name}: select a PDF, PNG, JPEG or DOCX file no larger than 1 MB.`);
      }
    }
  }

  async function submitMemo(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const files = [...form.elements.attachments.files];
    const submit = form.querySelector("button[type='submit']");
    try {
      validateAttachments(files);
    } catch (error) {
      showToast(error.message, "error");
      return;
    }
    await withButtonBusy(submit, async () => {
      let memo;
      try {
        const formData = {
          ...(state.editMemoId ? { id: state.editMemoId } : {}),
          title: String(data.get("title") || "").trim(),
          body: String(data.get("body") || "").trim(),
          requestType: String(data.get("requestType") || ""),
          category: String(data.get("category") || ""),
          targetRole: String(data.get("targetRole") || ""),
          priority: String(data.get("priority") || "Normal"),
          deliveryMode: "approval",
          status: "Draft"
        };
        memo = await apiRequest("/api/memos", {
          method: "PUT",
          body: JSON.stringify(formData)
        });
        for (const file of files) {
          await apiRequest(`/api/memos/${encodeURIComponent(memo.id)}/attachments`, {
            method: "POST",
            body: JSON.stringify({
              filename: file.name,
              mimeType: file.type,
              contentBase64: await fileToBase64(file)
            })
          });
        }
        await apiRequest("/api/memos", {
          method: "PUT",
          body: JSON.stringify({ ...formData, id: memo.id, status: "Pending Approval" })
        });
        state.editMemoId = null;
        await refreshWorkspace();
        setView("submissions");
        showToast("Your submission was received and sent for review.");
      } catch (error) {
        console.error("Could not submit correspondence.", error);
        if (memo?.id) {
          showToast(`Your draft ${memo.id} was saved. ${error.message} You can retry from the submission form.`, "error");
        } else {
          showToast(error.message || "The submission could not be completed.", "error");
        }
      }
    }, "Submitting…");
  }

  async function updateProfilePicture(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = form.elements.picture.files[0];
    if (!file) return;
    if (file.size > 1024 * 1024 || !["image/png", "image/jpeg"].includes(file.type)) {
      showToast("Select a PNG or JPEG image no larger than 1 MB.", "error");
      return;
    }
    const button = form.querySelector("button[type='submit']");
    await withButtonBusy(button, async () => {
      try {
        await apiRequest("/api/portal/profile-picture", {
          method: "PUT",
          body: JSON.stringify({ mimeType: file.type, contentBase64: await fileToBase64(file) })
        });
        const { account } = await apiRequest("/api/auth/session");
        state.account = account;
        setAvatar($("#sidebar-initials"), $("#sidebar-photo"));
        setAvatar($("#top-initials"), $("#top-photo"));
        setAvatar($("#profile-initials"), $("#profile-photo"));
        form.reset();
        showToast("Profile picture updated.");
      } catch (error) {
        showToast(error.message || "Could not update your picture.", "error");
      }
    }, "Saving…");
  }

  async function signOut() {
    const button = $("#logout-button");
    try {
      button.disabled = true;
      await apiRequest("/api/auth/logout", { method: "POST", body: "{}" });
      state.account = null;
      state.dashboard = null;
      state.memos = [];
      state.notifications = [];
      $("#app-shell").classList.add("hidden");
      $("#auth-screen").classList.remove("hidden");
      setAuthView("signin");
    } catch (error) {
      showToast(error.message || "Could not sign out. Please try again.", "error");
    } finally {
      button.disabled = false;
    }
  }

  async function markNotificationRead(notificationId) {
    try {
      await apiRequest(`/api/notifications/${encodeURIComponent(notificationId)}`, {
        method: "PATCH",
        body: "{}"
      });
      const item = state.notifications.find((notification) => String(notification.id) === String(notificationId));
      if (item) item.isRead = true;
      render();
    } catch (error) {
      showToast(error.message || "Could not update the notification.", "error");
    }
  }

  async function markAllNotificationsRead() {
    try {
      await apiRequest("/api/notifications/read-all", { method: "POST", body: "{}" });
      state.notifications.forEach((item) => { item.isRead = true; });
      render();
      showToast("All notifications marked as read.");
    } catch (error) {
      showToast(error.message || "Could not update notifications.", "error");
    }
  }

  document.addEventListener("click", (event) => {
    const authTab = event.target.closest("[data-auth-view]");
    if (authTab) {
      setAuthView(authTab.dataset.authView);
      return;
    }
    if (event.target.closest("#forgot-password-link")) {
      event.preventDefault();
      showAuthMessage("Please contact your university administrator for help resetting your password.", true);
      return;
    }
    const passwordToggle = event.target.closest("[data-password-toggle]");
    if (passwordToggle) {
      const input = passwordToggle.parentElement.querySelector("input");
      const visible = input.type === "password";
      input.type = visible ? "text" : "password";
      passwordToggle.textContent = visible ? "Hide" : "Show";
      passwordToggle.setAttribute("aria-label", `${visible ? "Hide" : "Show"} password`);
      return;
    }
    const viewLink = event.target.closest("[data-view]");
    if (viewLink) {
      if (viewLink.dataset.view === "submit" && state.view !== "submit") state.editMemoId = null;
      setView(viewLink.dataset.view);
      return;
    }
    const editMemo = event.target.closest("[data-edit-memo]");
    if (editMemo) {
      state.editMemoId = editMemo.dataset.editMemo;
      setView("submit");
      return;
    }
    const memoToggle = event.target.closest("[data-toggle-memo]");
    if (memoToggle) {
      const details = document.getElementById(memoToggle.dataset.toggleMemo);
      if (details) {
        const expanded = details.classList.toggle("hidden");
        memoToggle.setAttribute("aria-expanded", String(!expanded));
        memoToggle.textContent = expanded ? "View details" : "Hide details";
      }
      return;
    }
    const notification = event.target.closest("[data-notification-id]");
    if (notification && state.view === "notifications") {
      const item = state.notifications.find((record) => String(record.id) === notification.dataset.notificationId);
      if (item && !item.isRead) markNotificationRead(item.id);
      return;
    }
    if (event.target.closest("[data-action='read-all']")) {
      markAllNotificationsRead();
      return;
    }
    if (event.target.closest("#top-notifications")) {
      setView("notifications");
      return;
    }
    if (event.target.closest("#mobile-menu")) {
      $("#sidebar").classList.add("open");
      $("#mobile-scrim").classList.add("show");
      $("#mobile-menu").setAttribute("aria-expanded", "true");
      return;
    }
    if (event.target.closest("#mobile-scrim")) closeMobileNav();
  });

  document.addEventListener("change", (event) => {
    if (event.target.matches("#signin-panel [name='type']")) updateIdentifierLabels($("#signin-panel"));
    if (event.target.matches("#register-panel [name='type']")) setRegistrationFields(event.target.value);
  });

  $("#signin-panel").addEventListener("submit", authenticate);
  $("#register-panel").addEventListener("submit", registerAccount);
  $("#logout-button").addEventListener("click", signOut);
  $("#global-search").addEventListener("input", (event) => {
    state.search = event.target.value.trim();
    if (["memos", "announcements", "documents"].includes(state.view)) renderContent();
  });
  $("#search-box").addEventListener("click", () => {
    if (window.matchMedia("(max-width: 760px)").matches) {
      $("#search-box").classList.add("search-open");
      $("#global-search").focus();
    }
  });
  $("#global-search").addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.target.value = "";
      state.search = "";
      $("#search-box").classList.remove("search-open");
      renderContent();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMobileNav();
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      $("#global-search").focus();
    }
  });
  $("#signin-panel").elements.type.addEventListener("change", () => updateIdentifierLabels($("#signin-panel")));
  updateIdentifierLabels($("#signin-panel"));
  setRegistrationFields($("#register-panel").elements.type.value);
  restoreSession();
})();
