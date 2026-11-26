"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { after, before, test } = require("node:test");

const repositoryRoot = path.resolve(__dirname, "..");
const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "memoflow-admin-test-"));
const databasePath = path.join(temporaryDirectory, "test.db");
const testPepper = crypto.randomBytes(32).toString("hex");
const rolePasswords = new Map([
  ["Vice Chancellor", "ViceChancellor-Test-Password-1"],
  ["Dean", "Dean-Test-Password-1"],
  ["Bursar", "Bursar-Test-Password-1"],
  ["Head of Campus", "Campus-Test-Password-1"]
]);
let child;
let origin;
let serverOutput = "";

async function freePort() {
  const listener = http.createServer();
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const { port } = listener.address();
  await new Promise((resolve) => listener.close(resolve));
  return port;
}

function seedAdministrator(db, { name, username, email, role, faculty = "", department = "", password }) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  db.prepare(`
    INSERT INTO administrators (
      username, email, name, role, faculty, department, campus,
      password_salt, password_hash, password_fingerprint, is_active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, 1, ?, ?)
  `).run(username, email, name, role, faculty, department, salt.toString("hex"), hash.toString("hex"),
    crypto.createHmac("sha256", testPepper).update(password, "utf8").digest("hex"),
    new Date().toISOString(), new Date().toISOString());
}

async function waitForServerAt(serverOrigin, getOutput = () => serverOutput) {
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${serverOrigin}/api/health`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Test server did not start. Output: ${getOutput()}`);
}

async function waitForServer() {
  return waitForServerAt(origin);
}

async function api(url, { method = "GET", cookie, body } = {}) {
  return fetch(`${origin}${url}`, {
    method,
    headers: {
      Origin: origin,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body ? { "Content-Type": "application/json" } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
}

async function login(usernameOrEmail, password, role) {
  const response = await api("/api/admin/login", {
    method: "POST",
    body: { usernameOrEmail, password, role }
  });
  const data = await response.json();
  return {
    response,
    data,
    cookie: (response.headers.get("set-cookie") || "").split(";")[0]
  };
}

async function registerPortalUser({ type, name, identifier, email, password,
  faculty = "Engineering", department = "Computer Science", academicLevel = "300 Level",
  designation = "Lecturer", unit = "ICT" }) {
  return api("/api/auth/register", {
    method: "POST",
    body: {
      type, name, identifier, email, password,
      faculty: type === "Non-staff" ? "" : faculty,
      department, academicLevel, designation, unit
    }
  });
}

before(async () => {
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  const serverEnvironment = {
    ...process.env,
    NODE_ENV: "development",
    RENDER: "",
    DEMO_MODE: "true",
    PORT: String(port),
    MEMOFLOW_DB_FILE: databasePath,
    MEMOFLOW_ADMIN_PEPPER: testPepper
  };
  child = spawn(process.execPath, [path.join(repositoryRoot, "server.js")], {
    cwd: repositoryRoot,
    env: serverEnvironment,
    stdio: ["ignore", "pipe", "pipe"]
  });
  child.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
  child.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });
  await waitForServer();
  const db = new DatabaseSync(databasePath);
  seedAdministrator(db, {
    name: "Test Chancellor", username: "test-vc", email: "vc@example.test",
    role: "Vice Chancellor", password: rolePasswords.get("Vice Chancellor")
  });
  db.close();
});

after(async () => {
  if (child && child.exitCode === null) {
    child.kill();
    await new Promise((resolve) => child.once("exit", resolve));
  }
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});

test("admin login, role checks and memo approval follow the assigned workflow", async () => {
  const unauthenticated = await api("/api/admin/dashboard");
  assert.equal(unauthenticated.status, 401);
  const publicMemos = await api("/api/memos");
  assert.equal(publicMemos.status, 401);
  const crossOrigin = await fetch(`${origin}/api/admin/logout`, {
    method: "POST",
    headers: { Origin: "https://attacker.example", "Content-Type": "application/json" },
    body: "{}"
  });
  assert.equal(crossOrigin.status, 403);

  const liveServerOrigin = "http://127.0.0.1:5500";
  const preflight = await fetch(`${origin}/api/admin/login`, {
    method: "OPTIONS",
    headers: {
      Origin: liveServerOrigin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type"
    }
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), liveServerOrigin);
  const liveServerLogin = await fetch(`${origin}/api/admin/login`, {
    method: "POST",
    headers: { Origin: liveServerOrigin, "Content-Type": "application/json" },
    body: JSON.stringify({
      usernameOrEmail: "test-vc",
      password: rolePasswords.get("Vice Chancellor"),
      role: "Vice Chancellor"
    })
  });
  assert.equal(liveServerLogin.status, 200);
  assert.equal(liveServerLogin.headers.get("access-control-allow-credentials"), "true");

  const mismatchedRole = await login("test-vc", rolePasswords.get("Vice Chancellor"), "Registrar");
  assert.equal(mismatchedRole.response.status, 401);
  const vcLogin = await login("test-vc", rolePasswords.get("Vice Chancellor"), "Vice Chancellor");
  assert.equal(vcLogin.response.status, 200);
  assert.match(vcLogin.response.headers.get("set-cookie"), /HttpOnly/i);
  assert.match(vcLogin.response.headers.get("set-cookie"), /SameSite=Strict/i);
  const vcDashboard = await api("/api/admin/dashboard", { cookie: vcLogin.cookie });
  assert.equal(vcDashboard.status, 200);
  assert.equal((await vcDashboard.json()).administrator.role, "Vice Chancellor");

  const vcAdminsResponse = await api("/api/admin/admins", { cookie: vcLogin.cookie });
  assert.equal(vcAdminsResponse.status, 200);
  const vcAdmins = await vcAdminsResponse.json();
  assert.equal(vcAdmins.length, 2);
  assert.equal(vcAdmins.find((admin) => admin.email === "admin@demo.gvu.edu").isDemo, true);
  assert.equal("passwordHash" in vcAdmins[0], false);

  const createAdmin = async (input) => api("/api/admin/admins", {
    method: "POST", cookie: vcLogin.cookie, body: input
  });
  assert.equal((await createAdmin({
    name: "Test Dean", username: "test-dean", email: "dean@example.test",
    role: "Dean", faculty: "Engineering", password: rolePasswords.get("Dean")
  })).status, 201);
  assert.equal((await createAdmin({
    name: "Test HOD", username: "test-hod", email: "hod@example.test",
    role: "Head of Department", faculty: "Engineering", department: "Computer Science",
    password: "Hod-Test-Password-1"
  })).status, 201);
  assert.equal((await createAdmin({
    name: "Duplicate Password", username: "duplicate-password", email: "duplicate@example.test",
    role: "Registrar", password: rolePasswords.get("Dean")
  })).status, 409);
  assert.equal((await createAdmin({
    name: "Test Bursar", username: "test-bursar", email: "bursar@example.test",
    role: "Bursar", password: rolePasswords.get("Bursar")
  })).status, 201);
  assert.equal((await createAdmin({
    name: "Test Campus Head", username: "test-campus", email: "campus@example.test",
    role: "Head of Campus", campus: "Main Campus", password: rolePasswords.get("Head of Campus")
  })).status, 201);

  const campusMemo = async (campus) => api("/api/admin/memos", {
    method: "POST",
    cookie: vcLogin.cookie,
    body: {
      title: `${campus} facilities request`,
      body: "Please review the campus facilities request.",
      category: "administrative",
      targetRole: "Head of Campus",
      campus
    }
  });
  const mainCampusMemoResponse = await campusMemo("Main Campus");
  const otherCampusMemoResponse = await campusMemo("West Campus");
  assert.equal(mainCampusMemoResponse.status, 201);
  assert.equal(otherCampusMemoResponse.status, 201);
  const otherCampusMemo = await otherCampusMemoResponse.json();
  const campusLogin = await login("test-campus", rolePasswords.get("Head of Campus"), "Head of Campus");
  const campusMemosResponse = await api("/api/admin/memos", { cookie: campusLogin.cookie });
  const campusMemos = await campusMemosResponse.json();
  assert.equal(campusMemos.some((memo) => memo.title === "Main Campus facilities request"), true);
  assert.equal(campusMemos.some((memo) => memo.title === "West Campus facilities request"), false);
  assert.equal((await api(`/api/admin/memos/${encodeURIComponent(otherCampusMemo.id)}`, {
    cookie: campusLogin.cookie
  })).status, 403);
  assert.equal((await api(`/api/admin/memos/${encodeURIComponent(otherCampusMemo.id)}/actions`, {
    method: "POST",
    cookie: campusLogin.cookie,
    body: { action: "approve" }
  })).status, 403);

  const deniedAdminManagement = await api("/api/admin/admins", {
    cookie: (await login("test-bursar", rolePasswords.get("Bursar"), "Bursar")).cookie
  });
  assert.equal(deniedAdminManagement.status, 403);

  const hodLogin = await login("hod@example.test", "Hod-Test-Password-1", "Head of Department");
  assert.equal(hodLogin.response.status, 200);
  const submitted = await api("/api/admin/memos", {
    method: "POST",
    cookie: hodLogin.cookie,
    body: {
      title: "Department laboratory equipment request",
      body: "Please review the attached equipment request and budget.",
      category: "financial",
      priority: "High",
      requiresFinalApproval: true,
      faculty: "Engineering",
      department: "Computer Science"
    }
  });
  assert.equal(submitted.status, 201);
  const memo = await submitted.json();
  assert.equal(memo.assignedRole, "Dean|Engineering");

  const deanLogin = await login("test-dean", rolePasswords.get("Dean"), "Dean");
  assert.equal(deanLogin.response.status, 200);
  const deanQueue = await api("/api/admin/memos", { cookie: deanLogin.cookie });
  assert.equal((await deanQueue.json()).some((item) => item.id === memo.id), true);
  const forwarded = await api(`/api/admin/memos/${encodeURIComponent(memo.id)}/actions`, {
    method: "POST", cookie: deanLogin.cookie, body: { action: "forward", targetRole: "Bursar", comment: "Please review the budget." }
  });
  assert.equal(forwarded.status, 403);
  const deanForwarded = await api(`/api/admin/memos/${encodeURIComponent(memo.id)}/actions`, {
    method: "POST", cookie: deanLogin.cookie, body: { action: "forward", targetRole: "Registrar", comment: "Please review the budget." }
  });
  assert.equal(deanForwarded.status, 200);

  const registrarLogin = await login("admin@demo.gvu.edu", "Demo1234", "Registrar");
  const registrarApproval = await api(`/api/admin/memos/${encodeURIComponent(memo.id)}/actions`, {
    method: "POST", cookie: registrarLogin.cookie, body: { action: "approve", comment: "Budget checked." }
  });
  assert.equal(registrarApproval.status, 200);
  assert.equal((await registrarApproval.json()).assignedRole, "Vice Chancellor");

  const finalApproval = await api(`/api/admin/memos/${encodeURIComponent(memo.id)}/actions`, {
    method: "POST", cookie: vcLogin.cookie, body: { action: "approve", comment: "Final approval granted." }
  });
  assert.equal(finalApproval.status, 200);
  assert.equal((await finalApproval.json()).status, "Approved");

  const activity = await api("/api/admin/activity", { cookie: vcLogin.cookie });
  const activityRecords = await activity.json();
  assert.equal(activityRecords.some((item) => item.action === "Forwarded memo"), true);
  assert.equal(activityRecords.some((item) => item.action === "Approved memo"), true);
});

test("ordinary registration cannot grant administrator privileges", async () => {
  const protectedDatabase = await api("/memoflow.db");
  assert.equal(protectedDatabase.status, 404);
  const protectedBackend = await api("/server.js");
  assert.equal(protectedBackend.status, 404);
  const removedActivationRoute = await api("/api/auth/activate", { method: "POST", body: {} });
  assert.equal(removedActivationRoute.status, 404);

  const forbidden = await api("/api/auth/register", {
    method: "POST",
    body: {
      name: "Unauthorized Admin",
      email: "not-an-admin@example.test",
      type: "Admin",
      password: "Ordinary-User-Password-1"
    }
  });
  assert.equal(forbidden.status, 400);
});

test("user sessions protect memos and the Vice Chancellor can suspend accounts", async () => {
  const legacyDb = new DatabaseSync(databasePath);
  const legacyPassword = "Legacy-Sender-Password-1";
  const legacySalt = crypto.randomBytes(16).toString("hex");
  const legacyHash = crypto.pbkdf2Sync(legacyPassword, Buffer.from(legacySalt, "hex"), 120000, 32, "sha256").toString("hex");
  const legacyId = Number(legacyDb.prepare(`
    INSERT INTO accounts (name, email, type, is_admin, department, matric_number, salt, password_hash, created_at)
    VALUES (?, ?, ?, 0, '', '', ?, ?, ?)
  `).run("Legacy sender", "sender@example.test", "Staff", legacySalt, legacyHash,
    new Date().toISOString()).lastInsertRowid);
  legacyDb.close();

  const senderLogin = await api("/api/auth/login", {
    method: "POST",
    body: { type: "Staff", identifier: "sender@example.test", password: legacyPassword }
  });
  assert.equal(senderLogin.status, 200);
  const senderData = await senderLogin.json();
  assert.equal(senderData.account.id, legacyId);
  assert.equal(senderData.account.type, "Staff");
  assert.equal(senderData.account.name, "Legacy sender");
  assert.equal("passwordHash" in senderData.account, false);
  const senderCookie = senderLogin.headers.get("set-cookie").split(";")[0];

  const receiverResponse = await registerPortalUser({
    name: "Memo Receiver", email: "receiver@example.test", type: "Staff",
    identifier: "STF-1002", password: "Receiver-Account-Password-1"
  });
  assert.equal(receiverResponse.status, 201);
  const receiverCookie = receiverResponse.headers.get("set-cookie").split(";")[0];

  const privateDraft = await api("/api/memos", {
    method: "PUT", cookie: senderCookie,
    body: {
      id: "PRIVATE-DRAFT-1", title: "Unsent private draft", body: "This draft is not shared.",
      recipientEmail: "receiver@example.test", delivery: "direct", status: "Draft"
    }
  });
  assert.equal(privateDraft.status, 200);
  const receiverDrafts = await api("/api/memos", { cookie: receiverCookie });
  assert.equal((await receiverDrafts.json()).some((memo) => memo.id === "PRIVATE-DRAFT-1"), false);

  const mismatchedCategory = await api("/api/auth/login", {
    method: "POST",
    body: { type: "Non-staff", identifier: "STF-1001", password: "Sender-Account-Password-1" }
  });
  assert.equal(mismatchedCategory.status, 401);

  const selfRegistration = await api("/api/auth/register", {
    method: "POST",
    body: {
      name: "Self-registered Student", email: "fake-student@example.test", type: "Student",
      password: "Student-Account-Password-1", identifier: "FAKE-1",
      faculty: "Engineering", department: "Computer Science", academicLevel: "300 Level"
    }
  });
  assert.equal(selfRegistration.status, 201);
  const selfRegistrationData = await selfRegistration.json();
  assert.equal(selfRegistrationData.account.type, "Student");
  assert.equal(selfRegistration.headers.get("set-cookie").includes("Max-Age=28800"), true);

  const memoResponse = await api("/api/memos", {
    method: "PUT",
    cookie: senderCookie,
    body: {
      id: "USER-MEMO-1", title: "Direct test memo", body: "A private message.",
      author: "Memo Sender", authorEmail: "sender@example.test",
      recipientEmail: "receiver@example.test", recipient: "receiver@example.test",
      delivery: "direct", status: "Sent", priority: "Normal", history: []
    }
  });
  assert.equal(memoResponse.status, 200);

  const senderMemos = await api("/api/memos", { cookie: senderCookie });
  assert.equal((await senderMemos.json()).some((memo) => memo.id === "USER-MEMO-1"), true);
  const receiverMemos = await api("/api/memos", { cookie: receiverCookie });
  assert.equal((await receiverMemos.json()).some((memo) => memo.id === "USER-MEMO-1"), true);
  const unauthorizedUpdate = await api("/api/memos", {
    method: "PUT", cookie: receiverCookie,
    body: { id: "USER-MEMO-1", title: "Tampered", body: "No." }
  });
  assert.equal(unauthorizedUpdate.status, 403);

  const vcLogin = await login("test-vc", rolePasswords.get("Vice Chancellor"), "Vice Chancellor");
  const usersResponse = await api("/api/admin/users", { cookie: vcLogin.cookie });
  const users = await usersResponse.json();
  const receiver = users.find((user) => user.email === "receiver@example.test");
  assert.ok(receiver);
  const suspended = await api(`/api/admin/users/${receiver.id}`, {
    method: "PUT", cookie: vcLogin.cookie, body: { isActive: false }
  });
  assert.equal(suspended.status, 200);
  const revokedSession = await api("/api/auth/session", { cookie: receiverCookie });
  assert.equal(revokedSession.status, 401);
});

test("direct registration and sign-in route each account category to its own portal", async () => {
  const studentResponse = await registerPortalUser({
    name: "Test Student", email: "student@example.test", type: "Student",
    identifier: "GVU/2024/001", password: "Student-Account-Password-1"
  });
  const teacherResponse = await registerPortalUser({
    name: "Test Lecturer", email: "lecturer@example.test", type: "Staff",
    identifier: "STF-2001", password: "Lecturer-Account-Password-1"
  });
  const employeeResponse = await registerPortalUser({
    name: "Test Officer", email: "officer@example.test", type: "Non-staff",
    identifier: "STF-3001", password: "Officer-Account-Password-1"
  });
  assert.equal(studentResponse.status, 201);
  assert.equal(teacherResponse.status, 201);
  assert.equal(employeeResponse.status, 201);
  const studentCookie = studentResponse.headers.get("set-cookie").split(";")[0];
  const teacherCookie = teacherResponse.headers.get("set-cookie").split(";")[0];
  const employeeCookie = employeeResponse.headers.get("set-cookie").split(";")[0];

  const savedDb = new DatabaseSync(databasePath);
  const savedAccount = savedDb.prepare(
    "SELECT type, password_hash FROM accounts WHERE email = ? COLLATE NOCASE"
  ).get("student@example.test");
  savedDb.close();
  assert.equal(savedAccount.type, "Student");
  assert.match(savedAccount.password_hash, /^scrypt\$/);
  assert.notEqual(savedAccount.password_hash, "Student-Account-Password-1");

  for (const [cookie, expectedType] of [
    [studentCookie, "Student"], [teacherCookie, "Staff"], [employeeCookie, "Non-staff"]
  ]) {
    const dashboard = await api("/api/portal/dashboard", { cookie });
    assert.equal(dashboard.status, 200);
    const data = await dashboard.json();
    assert.equal(data.account.type, expectedType);
    assert.equal(data.counts.total, 0);
    assert.deepEqual(data.announcements, []);
  }
  const categoryLogins = [
    { type: "Student", identifier: "GVU/2024/001", password: "Student-Account-Password-1", expected: "Student" },
    { type: "Staff", identifier: "lecturer@example.test", password: "Lecturer-Account-Password-1", expected: "Staff" },
    { type: "Non-staff", identifier: "STF-3001", password: "Officer-Account-Password-1", expected: "Non-staff", rememberMe: true }
  ];
  for (const credentials of categoryLogins) {
    const response = await api("/api/auth/login", { method: "POST", body: credentials });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).account.type, credentials.expected);
    if (credentials.rememberMe) assert.match(response.headers.get("set-cookie"), /Max-Age=2592000/);
  }
  const loginSession = await api("/api/auth/login", {
    method: "POST",
    body: { type: "Student", identifier: "student@example.test", password: "Student-Account-Password-1" }
  });
  const studentLoginCookie = loginSession.headers.get("set-cookie").split(";")[0];
  const loggedOut = await api("/api/auth/logout", { method: "POST", cookie: studentLoginCookie, body: {} });
  assert.equal(loggedOut.status, 200);
  assert.equal((await api("/api/auth/session", { cookie: studentLoginCookie })).status, 401);

  const wrongStudentRole = await api("/api/auth/login", {
    method: "POST",
    body: { type: "Student", identifier: "STF-2001", password: "Lecturer-Account-Password-1" }
  });
  assert.equal(wrongStudentRole.status, 401);

  const submittedResponse = await api("/api/memos", {
    method: "PUT", cookie: studentCookie,
    body: {
      title: "Request for transcript",
      body: "Please review my transcript request.",
      requestType: "Student request",
      category: "welfare",
      status: "Pending Approval",
      deliveryMode: "approval",
      priority: "Normal"
    }
  });
  assert.equal(submittedResponse.status, 200);
  const submitted = await submittedResponse.json();
  assert.equal(submitted.assignedRole, "Head of Department|Computer Science");
  assert.equal(submitted.category, "welfare");
  assert.equal(submitted.history.some((entry) => entry.action === "Pending Review"), true);
  const studentDashboard = await api("/api/portal/dashboard", { cookie: studentCookie });
  assert.equal((await studentDashboard.json()).counts.pending, 1);

  const staffSubmission = await api("/api/memos", {
    method: "PUT", cookie: teacherCookie,
    body: {
      title: "Teaching staff correspondence", body: "Please review this departmental correspondence.",
      requestType: "Academic correspondence", status: "Pending Approval", deliveryMode: "approval"
    }
  });
  assert.equal((await staffSubmission.json()).assignedRole, "Head of Department|Computer Science");
  const nonTeachingSubmission = await api("/api/memos", {
    method: "PUT", cookie: employeeCookie,
    body: {
      title: "Administrative office request", body: "Please review this administrative request.",
      requestType: "Administrative request", status: "Pending Approval", deliveryMode: "approval"
    }
  });
  const nonTeachingMemo = await nonTeachingSubmission.json();
  assert.equal(nonTeachingMemo.assignedRole, "Registrar");
  assert.equal(nonTeachingMemo.category, "administrative");

  const uploadResponse = await api(`/api/memos/${encodeURIComponent(submitted.id)}/attachments`, {
    method: "POST", cookie: studentCookie,
    body: {
      filename: "transcript-request.pdf",
      mimeType: "application/pdf",
      contentBase64: Buffer.from("%PDF-1.4\nMemoFlow test file").toString("base64")
    }
  });
  assert.equal(uploadResponse.status, 201);
  const attachment = await uploadResponse.json();
  const studentDownload = await api(`/api/attachments/${attachment.id}`, { cookie: studentCookie });
  assert.equal(studentDownload.status, 200);
  assert.equal(studentDownload.headers.get("content-type"), "application/pdf");
  const restrictedDownload = await api(`/api/attachments/${attachment.id}`, { cookie: teacherCookie });
  assert.equal(restrictedDownload.status, 404);
  const profilePhoto = await api("/api/portal/profile-picture", {
    method: "PUT", cookie: studentCookie,
    body: {
      mimeType: "image/png",
      contentBase64: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64")
    }
  });
  assert.equal(profilePhoto.status, 200);
  const ownPhoto = await api("/api/portal/profile-picture", { cookie: studentCookie });
  assert.equal(ownPhoto.status, 200);
  assert.equal(ownPhoto.headers.get("content-type"), "image/png");
  const privatePhoto = await api("/api/portal/profile-picture", { cookie: teacherCookie });
  assert.equal(privatePhoto.status, 404);

  const vcLogin = await login("test-vc", rolePasswords.get("Vice Chancellor"), "Vice Chancellor");
  const hodLogin = await login("test-hod", "Hod-Test-Password-1", "Head of Department");
  const returnedResponse = await api(`/api/admin/memos/${encodeURIComponent(submitted.id)}/actions`, {
    method: "POST", cookie: hodLogin.cookie, body: { action: "return", comment: "Please attach the supporting form." }
  });
  assert.equal(returnedResponse.status, 200);
  assert.equal((await returnedResponse.json()).status, "Returned for Correction");
  const resubmittedResponse = await api("/api/memos", {
    method: "PUT", cookie: studentCookie,
    body: {
      id: submitted.id, title: "Request for transcript",
      body: "Please review my transcript request with the supporting form.",
      requestType: "Student request", status: "Pending Approval",
      deliveryMode: "approval", priority: "Normal"
    }
  });
  assert.equal(resubmittedResponse.status, 200);
  assert.equal((await resubmittedResponse.json()).status, "Pending Approval");

  const announcement = await api("/api/admin/announcements", {
    method: "POST", cookie: vcLogin.cookie,
    body: { title: "Examination notice", body: "The examination timetable is available.", scope: "students" }
  });
  assert.equal(announcement.status, 201);
  const studentAnnouncements = await api("/api/announcements", { cookie: studentCookie });
  assert.equal((await studentAnnouncements.json()).length, 1);
  const staffAnnouncements = await api("/api/announcements", { cookie: teacherCookie });
  assert.deepEqual(await staffAnnouncements.json(), []);
  const studentNotifications = await api("/api/notifications", { cookie: studentCookie });
  const notifications = await studentNotifications.json();
  assert.equal(notifications.some((item) => item.title === "Examination notice" && !item.isRead), true);

  const officialMemo = await api("/api/admin/memos", {
    method: "POST", cookie: vcLogin.cookie,
    body: {
      title: "Official student examination guide",
      body: "Read the university examination guidance before the assessment period.",
      category: "academic",
      publishToUsers: true,
      audience: "students",
      faculty: "Engineering",
      department: "Computer Science"
    }
  });
  assert.equal(officialMemo.status, 201);
  const publishedMemo = await officialMemo.json();
  const approvedOfficialMemo = await api(`/api/admin/memos/${encodeURIComponent(publishedMemo.id)}/actions`, {
    method: "POST", cookie: vcLogin.cookie, body: { action: "approve" }
  });
  assert.equal(approvedOfficialMemo.status, 200);
  const studentMemos = await api("/api/memos", { cookie: studentCookie });
  assert.equal((await studentMemos.json()).some((memo) => memo.id === publishedMemo.id), true);
  const staffMemos = await api("/api/memos", { cookie: teacherCookie });
  assert.equal((await staffMemos.json()).some((memo) => memo.id === publishedMemo.id), false);

  const duplicateRegistration = await registerPortalUser({
    name: "Duplicate Student", email: "student@example.test", type: "Student",
    identifier: "GVU/2024/001", password: "Student-Account-Password-1"
  });
  assert.equal(duplicateRegistration.status, 409);
  const reusedUniversityId = await registerPortalUser({
    name: "Wrong Category Account", email: "other@example.test", type: "Staff",
    identifier: "GVU/2024/001", password: "Student-Account-Password-1"
  });
  assert.equal(reusedUniversityId.status, 409);
});

test("demo admin signs in with Demo1234 using any selected position", async () => {
  const configResponse = await api("/api/config");
  assert.deepEqual(await configResponse.json(), { demoMode: true });
  for (const role of ["Vice Chancellor", "Registrar", "Bursar", "Head of Campus", "Dean", "Head of Department"]) {
    const demoLogin = await login("admin@demo.gvu.edu", "Demo1234", role);
    assert.equal(demoLogin.response.status, 200);
    assert.equal(demoLogin.data.administrator.isDemo, true);
    assert.equal(demoLogin.data.administrator.role, role);
    const session = await api("/api/admin/session", { cookie: demoLogin.cookie });
    assert.equal((await session.json()).administrator.role, role);
  }
  const vcDemoLogin = await login("admin@demo.gvu.edu", "Demo1234", "Vice Chancellor");
  const dashboardResponse = await api("/api/admin/dashboard", { cookie: vcDemoLogin.cookie });
  const dashboard = await dashboardResponse.json();
  const demoMemos = dashboard.memos.filter((memo) => memo.id.includes("-DEMO-"));
  assert.equal(demoMemos.length, 12);
  for (const role of ["Vice Chancellor", "Registrar", "Bursar", "Head of Campus", "Dean", "Head of Department"]) {
    assert.equal(demoMemos.filter((memo) => memo.assignedRole.startsWith(role)).length >= 2, true);
  }
  assert.equal(Array.isArray(dashboard.pendingMemos), true);
  const demoStaff = [
    {
      type: "Staff", identifier: "GVU/DEMO/TCH/001",
      email: "teaching.staff@demo.gvu.edu", loginValues: ["GVU/DEMO/TCH/001", "teaching.staff@demo.gvu.edu"]
    },
    {
      type: "Non-staff", identifier: "GVU/DEMO/NTS/001",
      email: "nonteaching.staff@demo.gvu.edu", loginValues: ["GVU/DEMO/NTS/001", "nonteaching.staff@demo.gvu.edu"]
    }
  ];
  for (const user of demoStaff) {
    for (const identifier of user.loginValues) {
      const response = await api("/api/auth/login", {
        method: "POST",
        body: { type: user.type, identifier, password: "Demo1234" }
      });
      assert.equal(response.status, 200);
      const account = (await response.json()).account;
      assert.equal(account.email, user.email);
      assert.equal(account.staffId, user.identifier);
    }
  }
  const registrarDemoLogin = await login("admin@demo.gvu.edu", "Demo1234", "Registrar");
  const demoUsersResponse = await api("/api/admin/users", { cookie: registrarDemoLogin.cookie });
  assert.equal(demoUsersResponse.status, 200);
  const demoUsers = await demoUsersResponse.json();
  assert.equal(demoUsers.find((user) => user.email === "teaching.staff@demo.gvu.edu").staffId, "GVU/DEMO/TCH/001");
  assert.equal(demoUsers.find((user) => user.email === "nonteaching.staff@demo.gvu.edu").staffId, "GVU/DEMO/NTS/001");
  const hodLogin = await login("test-hod", "Hod-Test-Password-1", "Head of Department");
  assert.equal((await api("/api/admin/users", { cookie: hodLogin.cookie })).status, 403);

  const bursarDemoLogin = await login("admin@demo.gvu.edu", "Demo1234", "Bursar");
  const bursarMemos = await api("/api/admin/memos", { cookie: bursarDemoLogin.cookie });
  const bursarRecords = await bursarMemos.json();
  const pendingFinanceMemo = demoMemos.find((memo) =>
    memo.category === "finance" && memo.assignedRole === "Bursar" && memo.status === "Pending Approval");
  assert.equal(bursarRecords.some((memo) => memo.id === pendingFinanceMemo.id), true);
  assert.equal(bursarRecords.some((memo) => memo.assignedRole === "Registrar" && memo.category === "academic"), false);
  const missingRejectionComment = await api(`/api/admin/memos/${encodeURIComponent(pendingFinanceMemo.id)}/actions`, {
    method: "POST", cookie: bursarDemoLogin.cookie, body: { action: "reject" }
  });
  assert.equal(missingRejectionComment.status, 400);
  const rejectedMemo = await api(`/api/admin/memos/${encodeURIComponent(pendingFinanceMemo.id)}/actions`, {
    method: "POST", cookie: bursarDemoLogin.cookie,
    body: { action: "reject", comment: "Please attach the budget details." }
  });
  assert.equal(rejectedMemo.status, 200);
  const rejectedData = await rejectedMemo.json();
  assert.equal(rejectedData.history.at(-1).comment, "Please attach the budget details.");
  const invalidRole = await login("admin@demo.gvu.edu", "Demo1234", "Not an administrator");
  assert.equal(invalidRole.response.status, 401);
  const loginPage = await api("/admin/login.html");
  assert.equal(loginPage.status, 200);
  assert.match(await loginPage.text(), /Use demo admin/);
});

test("DEMO_MODE=false disables demo seeding and sign-in", async () => {
  const disabledDatabasePath = path.join(temporaryDirectory, "demo-disabled.db");
  const port = await freePort();
  const disabledOrigin = `http://127.0.0.1:${port}`;
  let output = "";
  const disabledServer = spawn(process.execPath, [path.join(repositoryRoot, "server.js")], {
    cwd: repositoryRoot,
    env: {
      ...process.env,
      NODE_ENV: "development",
      RENDER: "",
      DEMO_MODE: "false",
      PORT: String(port),
      MEMOFLOW_DB_FILE: disabledDatabasePath
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  disabledServer.stdout.on("data", (chunk) => { output += chunk.toString(); });
  disabledServer.stderr.on("data", (chunk) => { output += chunk.toString(); });
  try {
    await waitForServerAt(disabledOrigin, () => output);
    const configResponse = await fetch(`${disabledOrigin}/api/config`);
    assert.deepEqual(await configResponse.json(), { demoMode: false });
    const response = await fetch(`${disabledOrigin}/api/admin/login`, {
      method: "POST",
      headers: { Origin: disabledOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        usernameOrEmail: "admin@demo.gvu.edu",
        password: "Demo1234",
        role: "Vice Chancellor"
      })
    });
    assert.equal(response.status, 401);
    const disabledStaffLogin = await fetch(`${disabledOrigin}/api/auth/login`, {
      method: "POST",
      headers: { Origin: disabledOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "Staff",
        identifier: "GVU/DEMO/TCH/001",
        password: "Demo1234"
      })
    });
    assert.equal(disabledStaffLogin.status, 401);
    const db = new DatabaseSync(disabledDatabasePath, { readOnly: true });
    try {
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM administrators WHERE email = ?").get("admin@demo.gvu.edu").count, 0);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM accounts WHERE is_demo = 1").get().count, 0);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM memos").get().count, 0);
    } finally {
      db.close();
    }
  } finally {
    if (disabledServer.exitCode === null) {
      disabledServer.kill();
      await new Promise((resolve) => disabledServer.once("exit", resolve));
    }
  }
});

test("legacy demo record is updated to the selected demo password on startup", async () => {
  const legacyDatabasePath = path.join(temporaryDirectory, "legacy-demo.db");
  const legacyDb = new DatabaseSync(legacyDatabasePath);
  legacyDb.exec(`
    CREATE TABLE administrators (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL COLLATE NOCASE UNIQUE,
      email TEXT NOT NULL COLLATE NOCASE UNIQUE,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      faculty TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT '',
      campus TEXT NOT NULL DEFAULT '',
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      password_fingerprint TEXT NOT NULL DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  const timestamp = new Date().toISOString();
  legacyDb.prepare(`
    INSERT INTO administrators (
      username, email, name, role, password_salt, password_hash, is_demo, created_at, updated_at
    ) VALUES ('demo-admin', 'admin@demo.gvu.edu', 'Old Demo', 'Registrar', ?, ?, 1, ?, ?)
  `).run(crypto.randomBytes(16).toString("hex"), crypto.randomBytes(64).toString("hex"), timestamp, timestamp);
  legacyDb.close();

  const port = await freePort();
  const legacyOrigin = `http://127.0.0.1:${port}`;
  let output = "";
  const legacyServer = spawn(process.execPath, [path.join(repositoryRoot, "server.js")], {
    cwd: repositoryRoot,
    env: {
      ...process.env,
      NODE_ENV: "development",
      RENDER: "",
      DEMO_MODE: "true",
      PORT: String(port),
      MEMOFLOW_DB_FILE: legacyDatabasePath,
      MEMOFLOW_ADMIN_PEPPER: testPepper
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  legacyServer.stdout.on("data", (chunk) => { output += chunk.toString(); });
  legacyServer.stderr.on("data", (chunk) => { output += chunk.toString(); });
  try {
    await waitForServerAt(legacyOrigin, () => output);
    const response = await fetch(`${legacyOrigin}/api/admin/login`, {
      method: "POST",
      headers: { Origin: legacyOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        usernameOrEmail: "admin@demo.gvu.edu",
        password: "Demo1234",
        role: "Vice Chancellor"
      })
    });
    assert.equal(response.status, 200);
    const session = await fetch(`${legacyOrigin}/api/admin/session`, {
      headers: { Cookie: (response.headers.get("set-cookie") || "").split(";")[0] }
    });
    assert.equal((await session.json()).administrator.role, "Vice Chancellor");
  } finally {
    if (legacyServer.exitCode === null) {
      legacyServer.kill();
      await new Promise((resolve) => legacyServer.once("exit", resolve));
    }
  }
});

test("shared administrator dashboard and its session/logout script are served from case-exact paths", async () => {
  const dashboardResponse = await api("/admin/dashboard.html");
  assert.equal(dashboardResponse.status, 200);
  const dashboardHtml = await dashboardResponse.text();
  assert.match(dashboardHtml, /admin-workspace\.js/);

  const scriptResponse = await api("/assets/js/admin-workspace.js");
  assert.equal(scriptResponse.status, 200);
  const dashboardScript = await scriptResponse.text();
  assert.match(dashboardScript, /api\/admin\/dashboard/);
  assert.match(dashboardScript, /api\/admin\/logout/);
});

test("legacy account and directory records survive removal of activation-only columns", async () => {
  const legacyPath = path.join(temporaryDirectory, "legacy-accounts.db");
  const legacyDb = new DatabaseSync(legacyPath);
  legacyDb.exec(`
    CREATE TABLE accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, admin_role TEXT, admin_unit TEXT,
      department TEXT, matric_number TEXT, salt TEXT NOT NULL, password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1,
      staff_id TEXT NOT NULL DEFAULT '', faculty TEXT NOT NULL DEFAULT '', campus TEXT NOT NULL DEFAULT '',
      academic_level TEXT NOT NULL DEFAULT '', position TEXT NOT NULL DEFAULT '', unit TEXT NOT NULL DEFAULT '',
      identity_verified INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE students (
      id INTEGER PRIMARY KEY AUTOINCREMENT, matric_number TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      email TEXT NOT NULL, department_id INTEGER, campus_id INTEGER, academic_level TEXT NOT NULL DEFAULT '',
      activation_salt TEXT NOT NULL, activation_hash TEXT NOT NULL, account_id INTEGER UNIQUE,
      is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
    );
    CREATE TABLE teaching_staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      email TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', department_id INTEGER, campus_id INTEGER,
      activation_salt TEXT NOT NULL, activation_hash TEXT NOT NULL, account_id INTEGER UNIQUE,
      is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
    );
    CREATE TABLE non_teaching_staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      email TEXT NOT NULL, department_id INTEGER, campus_id INTEGER, unit TEXT NOT NULL DEFAULT '',
      activation_salt TEXT NOT NULL, activation_hash TEXT NOT NULL, account_id INTEGER UNIQUE,
      is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
    );
  `);
  legacyDb.prepare(`
    INSERT INTO accounts (name, email, type, department, matric_number, salt, password_hash, created_at)
    VALUES ('Existing Student', 'existing@example.test', 'Student', 'Computer Science', 'GVU-OLD-1', ?, ?, ?)
  `).run(crypto.randomBytes(16).toString("hex"), crypto.randomBytes(32).toString("hex"), new Date().toISOString());
  legacyDb.prepare(`
    INSERT INTO students (matric_number, name, email, academic_level, activation_salt, activation_hash, created_at)
    VALUES ('GVU-OLD-1', 'Existing Student', 'existing@example.test', '300 Level', ?, ?, ?)
  `).run(crypto.randomBytes(16).toString("hex"), crypto.randomBytes(32).toString("hex"), new Date().toISOString());
  legacyDb.close();

  const migrationPort = await freePort();
  const migrationOrigin = `http://127.0.0.1:${migrationPort}`;
  const migrationServer = spawn(process.execPath, [path.join(repositoryRoot, "server.js")], {
    cwd: repositoryRoot,
    env: { ...process.env, PORT: String(migrationPort), MEMOFLOW_DB_FILE: legacyPath, MEMOFLOW_ADMIN_PEPPER: testPepper },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let migrationOutput = "";
  migrationServer.stdout.on("data", (chunk) => { migrationOutput += chunk.toString(); });
  migrationServer.stderr.on("data", (chunk) => { migrationOutput += chunk.toString(); });
  try {
    const deadline = Date.now() + 12000;
    let ready = false;
    while (Date.now() < deadline) {
      try {
        const response = await fetch(`${migrationOrigin}/api/health`);
        if (response.ok) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(ready, true, `Migration server did not start: ${migrationOutput}`);
    const migratedDb = new DatabaseSync(legacyPath, { readOnly: true });
    try {
      const account = migratedDb.prepare("SELECT name, email, type FROM accounts WHERE email = ?").get("existing@example.test");
      const student = migratedDb.prepare("SELECT name, matric_number FROM students WHERE matric_number = ?").get("GVU-OLD-1");
      assert.deepEqual({ ...account }, { name: "Existing Student", email: "existing@example.test", type: "Student" });
      assert.deepEqual({ ...student }, { name: "Existing Student", matric_number: "GVU-OLD-1" });
      assert.equal(migratedDb.prepare("PRAGMA table_info(accounts)").all().some((column) => column.name === "identity_verified"), false);
      for (const table of ["students", "teaching_staff", "non_teaching_staff"]) {
        const columns = migratedDb.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
        assert.equal(columns.includes("activation_salt"), false);
        assert.equal(columns.includes("activation_hash"), false);
      }
    } finally {
      migratedDb.close();
    }
  } finally {
    if (migrationServer.exitCode === null) {
      migrationServer.kill();
      await new Promise((resolve) => migrationServer.once("exit", resolve));
    }
  }
});
