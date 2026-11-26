"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { promisify } = require("node:util");
const { DatabaseSync } = require("node:sqlite");
const createAdminWorkspaceRouter = require("./admin-api");

const scrypt = promisify(crypto.scrypt);
const root = __dirname;
const port = Number(process.env.PORT || 3000);
const dbPath = process.env.MEMOFLOW_DB_FILE || path.join(root, "memoflow.db");
const productionMode = process.env.NODE_ENV === "production" || process.env.RENDER === "true";
// Set DEMO_MODE=false on Render after your presentation; demo mode defaults off in production.
const demoModeConfigured = process.env.DEMO_MODE === undefined
  ? !productionMode
  : process.env.DEMO_MODE.toLowerCase() === "true";
const db = new DatabaseSync(dbPath);
const sessionHours = 8;
const rememberSessionHours = 24 * 30;
const userTypes = ["Student", "Staff", "Non-staff"];
const adminRoles = [
  "Vice Chancellor", "Registrar", "Bursar", "Head of Campus", "Dean", "Head of Department"
];
const memoCategories = [
  "academic", "administrative", "finance", "welfare", "general",
  "financial", "campus", "faculty", "departmental"
];
const formMemoCategories = ["general", "academic", "finance", "administrative", "welfare"];
const officeRoles = ["Registrar", "Head of Campus", "Vice Chancellor"];
const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};
const failedAdminLogins = new Map();
const failedUserLogins = new Map();
let adminMutationQueue = Promise.resolve();
let demoAccountReady = false;
const dummySalt = Buffer.alloc(16, 7);

db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    is_demo INTEGER NOT NULL DEFAULT 0,
    admin_role TEXT,
    admin_unit TEXT,
    department TEXT,
    matric_number TEXT,
    salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS memos (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS administrators (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL COLLATE NOCASE UNIQUE,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN (
      'Vice Chancellor', 'Registrar', 'Bursar', 'Head of Campus', 'Dean', 'Head of Department'
    )),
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
  CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash TEXT PRIMARY KEY,
    admin_id INTEGER NOT NULL REFERENCES administrators(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    active_role TEXT
  );
  CREATE TABLE IF NOT EXISTS user_sessions (
    token_hash TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS campuses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE
  );
  CREATE TABLE IF NOT EXISTS faculties (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE
  );
  CREATE TABLE IF NOT EXISTS departments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL COLLATE NOCASE,
    faculty_id INTEGER NOT NULL REFERENCES faculties(id),
    UNIQUE(name, faculty_id)
  );
  CREATE TABLE IF NOT EXISTS students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    matric_number TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE,
    department_id INTEGER REFERENCES departments(id),
    campus_id INTEGER REFERENCES campuses(id),
    academic_level TEXT NOT NULL DEFAULT '',
    account_id INTEGER UNIQUE REFERENCES accounts(id),
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS teaching_staff (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    staff_id TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE,
    title TEXT NOT NULL DEFAULT '',
    department_id INTEGER REFERENCES departments(id),
    campus_id INTEGER REFERENCES campuses(id),
    account_id INTEGER UNIQUE REFERENCES accounts(id),
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS non_teaching_staff (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    staff_id TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE,
    department_id INTEGER REFERENCES departments(id),
    campus_id INTEGER REFERENCES campuses(id),
    unit TEXT NOT NULL DEFAULT '',
    account_id INTEGER UNIQUE REFERENCES accounts(id),
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS memo_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    memo_id TEXT NOT NULL REFERENCES memos(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_data BLOB NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS profile_pictures (
    account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    mime_type TEXT NOT NULL,
    file_data BLOB NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'memo',
    memo_id TEXT,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS announcements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    scope TEXT NOT NULL CHECK (scope IN ('university', 'faculty', 'department', 'staff', 'students')),
    faculty TEXT NOT NULL DEFAULT '',
    department TEXT NOT NULL DEFAULT '',
    published_by INTEGER NOT NULL REFERENCES administrators(id),
    published_at TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS user_activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    account_name TEXT NOT NULL,
    action TEXT NOT NULL,
    memo_id TEXT,
    details TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admin_activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_admin_id INTEGER REFERENCES administrators(id),
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    memo_id TEXT,
    details TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS system_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS admin_sessions_expiry ON admin_sessions(expires_at);
  CREATE INDEX IF NOT EXISTS user_sessions_expiry ON user_sessions(expires_at);
  CREATE INDEX IF NOT EXISTS admin_activity_created ON admin_activity(created_at DESC);
  CREATE INDEX IF NOT EXISTS notifications_account_created ON notifications(account_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS memo_attachments_memo ON memo_attachments(memo_id);
  CREATE INDEX IF NOT EXISTS user_activity_created ON user_activity(created_at DESC);
`);
const administratorColumns = new Set(db.prepare("PRAGMA table_info(administrators)").all().map((column) => column.name));
if (!administratorColumns.has("password_fingerprint")) {
  db.exec("ALTER TABLE administrators ADD COLUMN password_fingerprint TEXT NOT NULL DEFAULT ''");
}
if (!administratorColumns.has("is_demo")) {
  db.exec("ALTER TABLE administrators ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0");
}
const adminSessionColumns = new Set(db.prepare("PRAGMA table_info(admin_sessions)").all().map((column) => column.name));
if (!adminSessionColumns.has("active_role")) {
  db.exec("ALTER TABLE admin_sessions ADD COLUMN active_role TEXT");
}
const accountColumns = new Set(db.prepare("PRAGMA table_info(accounts)").all().map((column) => column.name));
if (!accountColumns.has("is_active")) {
  db.exec("ALTER TABLE accounts ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1");
}
if (!accountColumns.has("is_demo")) {
  db.exec("ALTER TABLE accounts ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0");
}
for (const [column, definition] of [
  ["staff_id", "TEXT NOT NULL DEFAULT ''"],
  ["faculty", "TEXT NOT NULL DEFAULT ''"],
  ["campus", "TEXT NOT NULL DEFAULT ''"],
  ["academic_level", "TEXT NOT NULL DEFAULT ''"],
  ["position", "TEXT NOT NULL DEFAULT ''"],
  ["unit", "TEXT NOT NULL DEFAULT ''"]
]) {
  if (!accountColumns.has(column)) db.exec(`ALTER TABLE accounts ADD COLUMN ${column} ${definition}`);
}
for (const [table, column] of [
  ["accounts", "identity_verified"],
  ["students", "activation_salt"],
  ["students", "activation_hash"],
  ["teaching_staff", "activation_salt"],
  ["teaching_staff", "activation_hash"],
  ["non_teaching_staff", "activation_salt"],
  ["non_teaching_staff", "activation_hash"]
]) {
  const columns = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((item) => item.name));
  if (columns.has(column)) db.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
}
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS accounts_email_nocase ON accounts(email COLLATE NOCASE)");
db.prepare(`
  INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('finalApprovalCategories', '[]', ?)
`).run(now());

function finalApprovalCategories() {
  const row = db.prepare("SELECT value FROM system_settings WHERE key = 'finalApprovalCategories'").get();
  const value = JSON.parse(row ? row.value : "[]");
  if (!Array.isArray(value) || value.some((category) => !memoCategories.includes(category))) {
    throw new Error("Stored final-approval settings have an invalid format.");
  }
  return value;
}

function now() {
  return new Date().toISOString();
}

function sendJson(response, status, value, extraHeaders = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders
  });
  response.end(JSON.stringify(value));
}

function errorResponse(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 2_000_000) {
        reject(errorResponse(413, "Request body is too large."));
        request.destroy();
      }
    });
    request.on("end", () => {
      try {
        const value = body ? JSON.parse(body) : {};
        if (!value || Array.isArray(value) || typeof value !== "object") {
          throw new Error("Expected a JSON object.");
        }
        resolve(value);
      } catch {
        reject(errorResponse(400, "Invalid JSON."));
      }
    });
    request.on("error", reject);
  });
}

function assertSameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) throw errorResponse(403, "A same-origin request is required.");
  let originHost;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw errorResponse(403, "A same-origin request is required.");
  }
  if (originHost !== request.headers.host && !isLocalDevelopmentOrigin(origin)) {
    throw errorResponse(403, "Cross-origin requests are not allowed.");
  }
}

function isLocalDevelopmentOrigin(origin) {
  if (productionMode || !origin) return false;
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

function cookies(request) {
  return Object.fromEntries(String(request.headers.cookie || "").split(";").map((part) => {
    const separator = part.indexOf("=");
    if (separator < 0) return ["", ""];
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    try {
      return [key, decodeURIComponent(value)];
    } catch {
      return [key, ""];
    }
  }).filter(([key]) => key));
}

function cookieOptions(request, maxAgeSeconds = sessionHours * 60 * 60) {
  const secure = process.env.COOKIE_SECURE === "1" || Boolean(request.socket.encrypted);
  return `Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`;
}

function makeSessionCookie(request, name, token, maxAgeSeconds = sessionHours * 60 * 60) {
  return `${name}=${encodeURIComponent(token)}; ${cookieOptions(request, maxAgeSeconds)}`;
}

function clearSessionCookie(request, name) {
  return `${name}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${process.env.COOKIE_SECURE === "1" || request.socket.encrypted ? "; Secure" : ""}`;
}

function tokenDigest(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return { salt: salt.toString("hex"), hash: hash.toString("hex") };
}

async function verifyScryptPassword(password, saltHex, hashHex) {
  if (!/^[\da-f]{32}$/i.test(saltHex) || !/^[\da-f]{128}$/i.test(hashHex)) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

function passwordFingerprint(password) {
  const pepper = process.env.MEMOFLOW_ADMIN_PEPPER || "";
  if (Buffer.byteLength(pepper, "utf8") < 32) {
    throw new Error("Set MEMOFLOW_ADMIN_PEPPER to a stable secret of at least 32 characters before managing administrator accounts.");
  }
  return crypto.createHmac("sha256", pepper).update(password, "utf8").digest("hex");
}

async function seedDemoAdministrator() {
  const username = "demo-admin";
  const email = "admin@demo.gvu.edu";
  const password = "Demo1234";
  const existing = db.prepare(`
    SELECT id, email, username, is_demo FROM administrators
    WHERE email = ? COLLATE NOCASE OR username = ? COLLATE NOCASE
  `).get(email, username);
  if (existing && !existing.is_demo) {
    console.warn(`Demo administrator was not created because ${email} or ${username} is already in use.`);
    return false;
  }

  const { salt, hash } = await hashPassword(password);
  const pepper = process.env.MEMOFLOW_ADMIN_PEPPER || "";
  const fingerprint = Buffer.byteLength(pepper, "utf8") >= 32 ? passwordFingerprint(password) : "";
  const timestamp = now();
  if (existing) {
    db.prepare(`
      UPDATE administrators
      SET password_salt = ?, password_hash = ?, password_fingerprint = ?,
        role = 'Registrar', is_active = 1, updated_at = ?
      WHERE id = ? AND is_demo = 1
    `).run(salt, hash, fingerprint, timestamp, existing.id);
  } else {
    db.prepare(`
      INSERT OR IGNORE INTO administrators (
        username, email, name, role, faculty, department, campus,
        password_salt, password_hash, password_fingerprint, is_demo, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, 'Registrar', '', '', '', ?, ?, ?, 1, 1, ?, ?)
    `).run(username, email, "Demo Administrator", salt, hash, fingerprint, timestamp, timestamp);
  }

  const created = db.prepare("SELECT email, is_demo FROM administrators WHERE email = ? COLLATE NOCASE").get(email);
  if (created && created.is_demo) return true;
  console.warn(`Demo administrator was not created because ${email} or ${username} is already in use.`);
  return false;
}

async function seedDemoStaffAccounts() {
  const demoUsers = [
    {
      name: "Demo Teaching Staff",
      email: "teaching.staff@demo.gvu.edu",
      type: "Staff",
      staffId: "GVU/DEMO/TCH/001",
      faculty: "Faculty of Science",
      department: "Computer Science",
      position: "Lecturer",
      unit: ""
    },
    {
      name: "Demo Non-Teaching Staff",
      email: "nonteaching.staff@demo.gvu.edu",
      type: "Non-staff",
      staffId: "GVU/DEMO/NTS/001",
      faculty: "",
      department: "Registry",
      position: "Administrative Officer",
      unit: "Academic Affairs"
    }
  ];
  const insertAccount = db.prepare(`
    INSERT OR IGNORE INTO accounts (
      name, email, type, is_admin, is_demo, department, matric_number, staff_id,
      faculty, campus, academic_level, position, unit, salt, password_hash, created_at
    ) VALUES (?, ?, ?, 0, 1, ?, '', ?, ?, '', '', ?, ?, ?, ?, ?)
  `);
  for (const user of demoUsers) {
    const existing = db.prepare(`
      SELECT id, is_demo FROM accounts
      WHERE email = ? COLLATE NOCASE OR staff_id = ? COLLATE NOCASE
    `).get(user.email, user.staffId);
    if (existing) {
      if (!existing.is_demo) {
        console.warn(`Demo staff account was not created because ${user.email} or ${user.staffId} is already in use.`);
      }
      continue;
    }
    const { salt, hash } = await hashPassword("Demo1234");
    const result = insertAccount.run(
      user.name, user.email, user.type, user.department, user.staffId,
      user.faculty, user.position, user.unit, salt, `scrypt$${hash}`, now()
    );
    if (!result.changes) {
      console.warn(`Demo staff account was not created because ${user.email} or ${user.staffId} is already in use.`);
    }
  }
}

function seedDemoMemos() {
  if (db.prepare("SELECT COUNT(*) AS count FROM memos").get().count !== 0) return 0;
  const samples = [
    { role: "Vice Chancellor", category: "administrative", title: "Campus development brief", status: "Pending Approval" },
    { role: "Vice Chancellor", category: "academic", title: "Annual academic calendar", status: "Approved" },
    { role: "Registrar", category: "academic", title: "Examination timetable adjustment", status: "Pending Approval" },
    { role: "Registrar", category: "administrative", title: "Transcript processing request", status: "Rejected" },
    { role: "Bursar", category: "finance", title: "Laboratory equipment budget", status: "Pending Approval" },
    { role: "Bursar", category: "finance", title: "Student fee reconciliation", status: "Approved" },
    { role: "Head of Campus", category: "welfare", title: "Campus accessibility repairs", status: "Pending Approval" },
    { role: "Head of Campus", category: "administrative", title: "Main campus water supply", status: "Rejected" },
    { role: "Dean", category: "academic", title: "Faculty research seminar", status: "Pending Approval", faculty: "Faculty of Science" },
    { role: "Dean", category: "welfare", title: "Faculty student mentoring", status: "Approved", faculty: "Faculty of Science" },
    { role: "Head of Department", category: "finance", title: "Computer Science lab requisition", status: "Pending Approval", faculty: "Faculty of Science", department: "Computer Science" },
    { role: "Head of Department", category: "administrative", title: "Department staffing request", status: "Forwarded", faculty: "Faculty of Science", department: "Computer Science" }
  ];
  const timestamp = Date.now();
  const records = samples.map((sample, index) => {
    const createdAt = new Date(timestamp - (index + 1) * 86_400_000).toISOString();
    const assignedRole = sample.role;
    const actor = `Demo Sender ${index + 1}`;
    const history = [{
      action: "Submitted for approval",
      actor,
      role: "Staff",
      at: createdAt
    }];
    if (sample.status === "Forwarded") {
      history.push({
        action: "Forwarded to Head of Department",
        actor: "Demo Dean",
        role: "Dean",
        at: new Date(timestamp - 3_600_000).toISOString(),
        comment: "Please review this departmental request.",
        note: "Please review this departmental request."
      });
    } else if (sample.status === "Approved") {
      history.push({
        action: "Forwarded to " + sample.role,
        actor: "Demo Registrar",
        role: "Registrar",
        at: new Date(timestamp - 2_700_000).toISOString()
      });
      history.push({
        action: "Approved",
        actor: `Demo ${sample.role}`,
        role: sample.role,
        at: new Date(timestamp - 1_800_000).toISOString(),
        comment: "Reviewed and approved.",
        note: "Reviewed and approved."
      });
    } else if (sample.status === "Rejected") {
      history.push({
        action: "Rejected",
        actor: `Demo ${sample.role}`,
        role: sample.role,
        at: new Date(timestamp - 1_800_000).toISOString(),
        comment: "Please provide the missing supporting information.",
        note: "Please provide the missing supporting information."
      });
    } else {
      history.push({
        action: "Pending Review",
        actor: sample.role,
        role: sample.role,
        at: createdAt
      });
    }
    return {
      id: `GVU-${new Date(timestamp).getFullYear()}-DEMO-${String(index + 1).padStart(3, "0")}`,
      title: sample.title,
      body: `Demo correspondence for the ${sample.role} office. This sample includes the information needed to review "${sample.title}".`,
      author: actor,
      authorEmail: `demo.sender${index + 1}@gvu.edu`,
      senderType: "Staff",
      faculty: sample.faculty || "",
      department: sample.department || "",
      campus: "Main Campus",
      recipient: assignedRole,
      recipientEmail: "",
      approver: assignedRole,
      assignedRole,
      delivery: "office",
      category: sample.category,
      priority: index % 4 === 0 ? "High" : "Normal",
      status: sample.status,
      createdAt,
      updatedAt: history[history.length - 1].at,
      history
    };
  });
  withTransaction(() => records.forEach(saveMemoRecord));
  return records.length;
}

function serializeAdminMutation(callback) {
  const result = adminMutationQueue.then(callback, callback);
  adminMutationQueue = result.then(() => undefined, () => undefined);
  return result;
}

function verifyLegacyUserPassword(password, saltHex, hashHex) {
  if (!/^(?:[\da-f]{2})+$/i.test(saltHex) || !/^[\da-f]{64}$/i.test(hashHex)) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = crypto.pbkdf2Sync(password, Buffer.from(saltHex, "hex"), 120000, 32, "sha256");
  return crypto.timingSafeEqual(actual, expected);
}

function publicAccount(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    type: row.type,
    department: row.department || "",
    faculty: row.faculty || "",
    campus: row.campus || "",
    academicLevel: row.academic_level || "",
    position: row.position || "",
    staffId: row.staff_id || "",
    unit: row.unit || "",
    matricNumber: row.matric_number || "",
    hasProfilePicture: Boolean(db.prepare("SELECT 1 FROM profile_pictures WHERE account_id = ?").get(row.id))
  };
}

function publicAdmin(row) {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    name: row.name,
    role: row.role,
    faculty: row.faculty,
    department: row.department,
    campus: row.campus,
    isActive: Boolean(row.is_active),
    isDemo: Boolean(row.is_demo),
    createdAt: row.created_at
  };
}

function getToken(request, cookieName) {
  const token = cookies(request)[cookieName];
  return token && /^[\da-f]{64}$/i.test(token) ? token : "";
}

function getUser(request) {
  const token = getToken(request, "memoflow_user_session");
  if (!token) return null;
  const row = db.prepare(`
    SELECT a.* FROM user_sessions s
    JOIN accounts a ON a.id = s.account_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND a.is_active = 1
  `).get(tokenDigest(token), now());
  return row && userTypes.includes(row.type) ? row : null;
}

function getAdmin(request) {
  const token = getToken(request, "memoflow_admin_session");
  if (!token) return null;
  const admin = db.prepare(`
    SELECT a.*, s.active_role AS session_role FROM admin_sessions s
    JOIN administrators a ON a.id = s.admin_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND a.is_active = 1
  `).get(tokenDigest(token), now()) || null;
  if (admin && admin.is_demo && !(demoModeConfigured && demoAccountReady)) return null;
  if (admin && admin.is_demo && adminRoles.includes(admin.session_role)) admin.role = admin.session_role;
  return admin;
}

function requireUser(request) {
  const user = getUser(request);
  if (!user) throw errorResponse(401, "Please sign in to continue.");
  return user;
}

function requireAdmin(request, roles = []) {
  const admin = getAdmin(request);
  if (!admin) throw errorResponse(401, "Administrator sign-in is required.");
  if (roles.length && !roles.includes(admin.role)) throw errorResponse(403, "Your administrator role cannot perform this action.");
  return admin;
}

function insertSession(table, foreignKey, id, durationHours = sessionHours) {
  const token = crypto.randomBytes(32).toString("hex");
  const createdAt = now();
  const expiresAt = new Date(Date.now() + durationHours * 60 * 60 * 1000).toISOString();
  db.prepare(`INSERT INTO ${table} (token_hash, ${foreignKey}, created_at, expires_at) VALUES (?, ?, ?, ?)`)
    .run(tokenDigest(token), id, createdAt, expiresAt);
  return token;
}

function insertAdminSession(adminId, activeRole = null) {
  const token = crypto.randomBytes(32).toString("hex");
  const createdAt = now();
  const expiresAt = new Date(Date.now() + sessionHours * 60 * 60 * 1000).toISOString();
  db.prepare(`
    INSERT INTO admin_sessions (token_hash, admin_id, created_at, expires_at, active_role)
    VALUES (?, ?, ?, ?, ?)
  `).run(tokenDigest(token), adminId, createdAt, expiresAt, activeRole);
  return token;
}

function logAdminAction(admin, action, memoId = null, details = {}) {
  db.prepare(`
    INSERT INTO admin_activity (actor_admin_id, actor_name, actor_role, action, memo_id, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(admin.id, admin.name, admin.role, action, memoId, JSON.stringify(details), now());
}

function withTransaction(callback) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = callback();
    db.exec("COMMIT");
    return value;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function accountByEmail(email) {
  return db.prepare("SELECT * FROM accounts WHERE email = ? COLLATE NOCASE").get(email);
}

function validEmail(value) {
  return typeof value === "string" && value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function insertUserNotification(accountId, title, message, kind = "memo", memoId = null) {
  db.prepare(`
    INSERT INTO notifications (account_id, title, message, kind, memo_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(accountId, title, message, kind, memoId, now());
}

function notifyMemoAuthor(memo, title, message) {
  if (!memo.authorEmail) return;
  const account = accountByEmail(memo.authorEmail);
  if (account) insertUserNotification(account.id, title, message, "memo", memo.id);
}

function logUserActivity(user, action, memoId = null, details = {}) {
  db.prepare(`
    INSERT INTO user_activity (account_id, account_name, action, memo_id, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(user.id, user.name, action, memoId, JSON.stringify(details), now());
}

function matchesAudience(user, scope, faculty = "", department = "") {
  if (scope === "university") return true;
  if (scope === "students") return user.type === "Student";
  if (scope === "staff") return user.type !== "Student";
  const same = (left, right) => String(left || "").toLocaleLowerCase() === String(right || "").toLocaleLowerCase();
  if (scope === "faculty") return Boolean(faculty && same(user.faculty, faculty));
  if (scope === "department") return Boolean(
    department && same(user.department, department) && (!faculty || same(user.faculty, faculty))
  );
  return false;
}

function createAnnouncementNotifications(title, body, scope, faculty, department, kind = "announcement") {
  const users = db.prepare(`
    SELECT id, type, faculty, department FROM accounts
    WHERE is_active = 1
  `).all();
  const statement = db.prepare(`
    INSERT INTO notifications (account_id, title, message, kind, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  const timestamp = now();
  for (const user of users) {
    if (matchesAudience(user, scope, faculty, department)) {
      statement.run(user.id, title, body.slice(0, 500), kind, timestamp);
    }
  }
}

function officialMemoVisibleToUser(memo, user) {
  return memo.isOfficial === true && memo.status === "Approved" &&
    matchesAudience(user, memo.audience || "university", memo.faculty || "", memo.department || "");
}

function memoVisibleToUser(memo, user) {
  return memo.authorEmail === user.email ||
    (memo.status !== "Draft" && memo.recipientEmail === user.email) ||
    officialMemoVisibleToUser(memo, user);
}

function memoAttachments(memoId) {
  return db.prepare(`
    SELECT id, filename, mime_type AS mimeType, created_at AS createdAt
    FROM memo_attachments WHERE memo_id = ? ORDER BY id
  `).all(memoId);
}

function officialAnnouncementsFor(user) {
  return db.prepare(`
    SELECT id, title, body, scope, faculty, department, published_at AS publishedAt
    FROM announcements WHERE is_active = 1 ORDER BY published_at DESC
  `).all().filter((item) => matchesAudience(user, item.scope, item.faculty, item.department));
}

function validateAdminInput(input, { passwordRequired }) {
  const username = String(input.username || "").trim();
  const email = String(input.email || "").trim().toLowerCase();
  const name = String(input.name || "").trim();
  const role = String(input.role || "");
  const faculty = String(input.faculty || "").trim();
  const department = String(input.department || "").trim();
  const campus = String(input.campus || "").trim();
  const password = String(input.password || "");
  if (!username || username.length > 50 || !/^[\w.-]+$/.test(username)) {
    throw errorResponse(400, "Username must be 1–50 letters, numbers, dots, underscores or hyphens.");
  }
  if (!validEmail(email)) throw errorResponse(400, "Enter a valid administrator email address.");
  if (!name || name.length > 100) throw errorResponse(400, "Enter the administrator's name (up to 100 characters).");
  if (!adminRoles.includes(role)) throw errorResponse(400, "Choose one of the six authorized administrator roles.");
  if (role === "Dean" && !faculty) throw errorResponse(400, "Assign a faculty to the Dean account.");
  if (role === "Head of Department" && (!department || !faculty)) {
    throw errorResponse(400, "Assign a faculty and department to the HOD account.");
  }
  if (role === "Head of Campus" && !campus) throw errorResponse(400, "Assign a campus to the Head of Campus account.");
  if (passwordRequired && (password.length < 12 || password.length > 128)) {
    throw errorResponse(400, "Administrator passwords must be 12–128 characters.");
  }
  return { username, email, name, role, faculty, department, campus, password };
}

function normalizeMemo(data, user, existing) {
  const timestamp = now();
  const department = String(user.department || "").trim();
  const isDirect = data.delivery === "direct" || data.deliveryMode !== "approval";
  const defaultOffice = user.type === "Non-staff" || !department
    ? "Registrar"
    : memoRole("Head of Department", department);
  const targetRole = String(data.targetRole || "").trim();
  if (targetRole && !adminRoles.includes(targetRole)) {
    throw errorResponse(400, "Choose one of the listed administrative positions.");
  }
  const office = targetRole === "Dean"
    ? memoRole(targetRole, String(user.faculty || "").trim())
    : targetRole === "Head of Department"
      ? memoRole(targetRole, department)
      : targetRole || existing?.assignedRole || defaultOffice;
  const defaultCategory = user.type === "Non-staff" ? "administrative" : "academic";
  const category = String(data.category ?? (existing && existing.category) ?? defaultCategory).toLowerCase();
  if (!formMemoCategories.includes(category) && !(existing && memoCategories.includes(category))) {
    throw errorResponse(400, "Choose a valid memo category.");
  }
  const memo = {
    ...(existing || {}),
    id: existing ? existing.id : String(data.id || `GVU-${new Date().getFullYear()}-${crypto.randomBytes(5).toString("hex").toUpperCase()}`),
    title: String(data.title || "").trim(),
    senderType: user.type,
    department,
    faculty: String(user.faculty || "").trim(),
    campus: String(user.campus || "").trim(),
    requestType: ["Student request", "Complaint", "Application", "Academic correspondence",
      "Official request", "Academic report", "Administrative request",
      "Official correspondence", "Administrative report"].includes(data.requestType)
      ? String(data.requestType) : "",
    author: existing ? existing.author : user.name,
    authorEmail: user.email,
    recipientEmail: String(data.recipientEmail || "").trim().toLowerCase(),
    recipient: isDirect ? String(data.recipient || "").trim() : office,
    priority: ["Normal", "High", "Urgent"].includes(data.priority) ? data.priority : "Normal",
    category,
    approver: isDirect ? "" : office,
    assignedRole: isDirect ? "" : office,
    delivery: isDirect ? "direct" : "office",
    status: String(data.status || ""),
    body: String(data.body || "").trim(),
    createdAt: existing ? existing.createdAt : timestamp,
    updatedAt: timestamp,
    history: Array.isArray(existing && existing.history) ? [...existing.history] : []
  };
  if (!memo.id || memo.id.length > 100 || !memo.title || memo.title.length > 120 || memo.body.length > 5000 ||
      memo.status !== "Draft" && !memo.body) {
    throw errorResponse(400, "A subject (up to 120 characters) and memo details (up to 5,000 characters) are required.");
  }
  if (!["Draft", "Pending Approval", "Sent"].includes(memo.status)) {
    throw errorResponse(400, "Invalid memo status.");
  }
  if (memo.delivery === "direct" && memo.status !== "Draft" && !validEmail(memo.recipientEmail)) {
    throw errorResponse(400, "Enter a valid recipient email address.");
  }
  if (memo.delivery === "direct" && memo.status !== "Draft" &&
      !accountByEmail(memo.recipientEmail)) {
    throw errorResponse(400, "The recipient must have a MemoFlow account.");
  }
  if (memo.status === "Pending Approval" && (!existing || existing.status !== "Pending Approval")) {
    memo.history.push({ action: "Submitted for approval", actor: user.name, at: timestamp });
    memo.history.push({ action: "Pending Review", actor: office, at: timestamp });
    memo.referenceNumber = memo.id;
  } else if (memo.status === "Sent" && (!existing || existing.status !== "Sent")) {
    memo.history.push({ action: "Sent", actor: user.name, at: timestamp });
  }
  return memo;
}

function memoRows() {
  return db.prepare("SELECT id, data FROM memos ORDER BY updated_at DESC").all()
    .map((row) => JSON.parse(row.data));
}

function memoRole(role, unit = "") {
  return unit ? `${role}|${unit}` : role;
}

function memoIsPending(memo) {
  return memo.status === "Pending Approval" || memo.status === "Forwarded";
}

function isMemoAssignedToAdmin(memo, admin) {
  if (admin.role === "Vice Chancellor") return true;
  const assignedRole = String(memo.assignedRole || memo.approver || "");
  const unit = admin.role === "Dean" ? admin.faculty
    : admin.role === "Head of Department" ? admin.department
      : admin.role === "Head of Campus" ? admin.campus : "";
  const exactRole = memoRole(admin.role, unit);
  return assignedRole === exactRole ||
    assignedRole === admin.role && (!unit || (
      admin.role === "Dean" ? memo.faculty === unit
        :         admin.role === "Head of Department" ? memo.department === unit
          : admin.role === "Head of Campus" ? memo.campus === unit : true
    ));
}

function isMemoVisibleToAdmin(memo, admin) {
  if (!admin || memo.status === "Draft") return false;
  if (admin.role === "Vice Chancellor" || admin.role === "Registrar") return true;
  const assignedRole = String(memo.assignedRole || memo.approver || "");
  const category = String(memo.category || "").toLowerCase();
  if (admin.role === "Bursar") return ["finance", "financial"].includes(category) || assignedRole === "Bursar" ||
    assignedRole.startsWith("Bursar|");
  if (admin.role === "Head of Campus") return assignedRole === memoRole("Head of Campus", admin.campus) ||
    assignedRole === "Head of Campus" && (!admin.campus || memo.campus === admin.campus) ||
    Boolean(admin.campus && memo.campus === admin.campus);
  if (admin.role === "Dean") return assignedRole === memoRole("Dean", admin.faculty) ||
    assignedRole === "Dean" && (!admin.faculty || memo.faculty === admin.faculty) ||
    Boolean(admin.faculty && memo.faculty === admin.faculty);
  if (admin.role === "Head of Department") return assignedRole === memoRole("Head of Department", admin.department) ||
    assignedRole === "Head of Department" && (!admin.department || memo.department === admin.department) ||
    Boolean(admin.department && memo.department === admin.department);
  return false;
}

function canAdminActOnMemo(memo, admin) {
  if (!isMemoVisibleToAdmin(memo, admin)) return false;
  if (admin.role === "Vice Chancellor" || admin.role === "Registrar") return true;
  const category = String(memo.category || "").toLowerCase();
  if (admin.role === "Bursar" && ["finance", "financial"].includes(category)) return true;
  if (admin.role === "Head of Campus" && admin.campus && memo.campus === admin.campus) return true;
  return isMemoAssignedToAdmin(memo, admin);
}

function saveMemoRecord(memo) {
  db.prepare(`
    INSERT INTO memos (id, data, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
  `).run(memo.id, JSON.stringify(memo), memo.updatedAt || now());
}

function memoForAction(id, admin, action) {
  const row = db.prepare("SELECT data FROM memos WHERE id = ?").get(id);
  if (!row) throw errorResponse(404, "Memo not found.");
  const memo = JSON.parse(row.data);
  if (!isMemoVisibleToAdmin(memo, admin)) {
    throw errorResponse(403, "Your administrator role cannot view this memo.");
  }
  if (action === "comment") {
    if (memo.status === "Draft") throw errorResponse(409, "Draft memos cannot be reviewed.");
  } else {
    if (!memoIsPending(memo)) throw errorResponse(409, "This memo is no longer pending review.");
    if (!canAdminActOnMemo(memo, admin)) {
      throw errorResponse(403, "This memo is not assigned to your office.");
    }
  }
  return memo;
}

function requireMemoComment(value) {
  const comment = String(value || "").trim();
  if (comment.length > 1000) throw errorResponse(400, "Comments must be no more than 1,000 characters.");
  return comment;
}

function applyMemoAction(admin, memo, input) {
  const action = String(input.action || "");
  const comment = requireMemoComment(input.comment);
  const timestamp = now();
  const actor = admin.name;
  const event = (name, note = comment) => ({
    action: name,
    actor,
    role: admin.role,
    at: timestamp,
    ...(note ? { comment: note, note } : {})
  });

  if (action === "forward") {
    const targetRole = String(input.targetRole || "");
    const allowedTargets = {
      "Vice Chancellor": [],
      Registrar: ["Bursar", "Head of Campus", "Vice Chancellor"],
      Bursar: ["Registrar", "Head of Campus", "Vice Chancellor"],
      "Head of Campus": ["Registrar", "Vice Chancellor"],
      Dean: ["Head of Campus", "Registrar", "Vice Chancellor"],
      "Head of Department": ["Dean"]
    }[admin.role] || [];
    if (!allowedTargets.includes(targetRole)) {
      throw errorResponse(403, "Your role cannot forward this memo to that position.");
    }
    const target = targetRole === "Dean"
      ? memoRole("Dean", memo.faculty || admin.faculty)
      : targetRole === "Head of Department"
        ? memoRole("Head of Department", memo.department || admin.department)
        : targetRole;
    memo.assignedRole = target;
    memo.approver = target;
    memo.recipient = target;
    memo.status = "Pending Approval";
    memo.history.push(event("Forwarded to " + target));
    logAdminAction(admin, "Forwarded memo", memo.id, { targetRole: target, comment, category: memo.category || "general" });
  } else if (action === "approve") {
    if ((memo.requiresFinalApproval || finalApprovalCategories().includes(memo.category || "general")) &&
        admin.role !== "Vice Chancellor") {
      memo.assignedRole = "Vice Chancellor";
      memo.approver = "Vice Chancellor";
      memo.recipient = "Vice Chancellor";
      memo.status = "Pending Approval";
      memo.history.push(event("Approved by " + admin.role + "; forwarded for final approval"));
      logAdminAction(admin, "Approved and forwarded for final approval", memo.id, { comment });
    } else {
      memo.status = "Approved";
      memo.history.push(event("Approved"));
      logAdminAction(admin, "Approved memo", memo.id, { comment });
    }
  } else if (action === "reject") {
    if (!comment) throw errorResponse(400, "A comment is required when rejecting a memo.");
    memo.status = "Rejected";
    memo.history.push(event("Rejected"));
    logAdminAction(admin, "Rejected memo", memo.id, { comment });
  } else if (action === "comment") {
    if (!comment) throw errorResponse(400, "Enter a comment before adding it to the memo history.");
    memo.history.push(event("Comment added"));
    logAdminAction(admin, "Commented on memo", memo.id, { comment });
  } else if (action === "return") {
    memo.status = "Returned for Correction";
    memo.history.push(event("Returned for correction"));
    logAdminAction(admin, "Returned memo for correction", memo.id, { comment });
  } else {
    throw errorResponse(400, "Choose forward, approve, reject, or return.");
  }
  memo.updatedAt = timestamp;
  saveMemoRecord(memo);
  if (action === "forward") {
    notifyMemoAuthor(memo, "Memo forwarded", `Your submission ${memo.id} was forwarded to ${memo.assignedRole}.`);
  } else if (action === "approve" && memo.status === "Approved") {
    notifyMemoAuthor(memo, "Memo approved", `Your submission ${memo.id} has been approved.`);
    if (memo.isOfficial) {
      createAnnouncementNotifications(
        "New official memo", memo.title, memo.audience || "university",
        memo.faculty || "", memo.department || "", "memo"
      );
    }
  } else if (action === "reject") {
    notifyMemoAuthor(memo, "Memo rejected", `Your submission ${memo.id} was rejected. Review its approval history for the decision note.`);
  } else if (action === "return") {
    notifyMemoAuthor(memo, "Correction requested", `Your submission ${memo.id} was returned for correction. Review its approval history and update it.`);
  }
  return memo;
}

function dashboardData(admin) {
  const visible = memoRows().filter((memo) => isMemoVisibleToAdmin(memo, admin));
  const assigned = visible.filter((memo) => memoIsPending(memo) && canAdminActOnMemo(memo, admin));
  const counts = {
    pending: assigned.length,
    pendingFinance: visible.filter((memo) => memoIsPending(memo) &&
      ["finance", "financial"].includes(String(memo.category || "").toLowerCase())).length,
    approved: visible.filter((memo) => memo.status === "Approved").length,
    rejected: visible.filter((memo) => memo.status === "Rejected").length,
    total: visible.length
  };
  if (["Vice Chancellor", "Registrar"].includes(admin.role)) {
    counts.activeUsers = db.prepare(`
      SELECT COUNT(*) AS count FROM accounts
      WHERE type IN ('Student', 'Staff', 'Non-staff') AND is_active = 1
    `).get().count;
  }
  const recentActivities = db.prepare(`
    SELECT * FROM admin_activity ORDER BY id DESC LIMIT 100
  `).all().filter((activity) =>
    admin.role === "Vice Chancellor" ||
    activity.actor_admin_id === admin.id ||
    (activity.memo_id && visible.some((memo) => memo.id === activity.memo_id)))
    .slice(0, 20).map((activity) => ({
      id: activity.id,
      actor: activity.actor_name,
      role: activity.actor_role,
      action: activity.action,
      memoId: activity.memo_id,
      details: JSON.parse(activity.details),
      at: activity.created_at
    }));
  return {
    administrator: publicAdmin(admin),
    counts,
    memos: visible.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))),
    inbox: visible.filter((memo) => isMemoAssignedToAdmin(memo, admin)),
    pendingMemos: assigned,
    recentActivities,
    notifications: assigned.slice(0, 5).map((memo) => ({
      id: memo.id, title: memo.title, category: memo.category || "general",
      updatedAt: memo.updatedAt, status: memo.status
    }))
  };
}

async function createAdminMemo(request, response, admin) {
  if (!["Head of Department", "Dean", "Vice Chancellor"].includes(admin.role)) {
    throw errorResponse(403, "Your role cannot create a memo.");
  }
  const input = await readJson(request);
  const title = String(input.title || "").trim();
  const body = String(input.body || "").trim();
  const category = String(input.category || "general");
  if (!title || title.length > 120 || !body || body.length > 5000) {
    throw errorResponse(400, "A subject (up to 120 characters) and memo details (up to 5,000 characters) are required.");
  }
  if (!memoCategories.includes(category)) throw errorResponse(400, "Choose a valid memo category.");
  const publishToUsers = admin.role === "Vice Chancellor" && input.publishToUsers === true;
  const audience = ["university", "faculty", "department", "staff", "students"].includes(input.audience)
    ? input.audience : "university";
  const audienceFaculty = String(input.faculty || admin.faculty || "").trim();
  const audienceDepartment = String(input.department || admin.department || "").trim();
  if (publishToUsers && audience === "faculty" &&
      !db.prepare("SELECT 1 FROM faculties WHERE name = ? COLLATE NOCASE").get(audienceFaculty)) {
    throw errorResponse(400, "Choose a faculty from the university directory for this official memo.");
  }
  if (publishToUsers && audience === "department" && !db.prepare(`
    SELECT 1 FROM departments d JOIN faculties f ON f.id = d.faculty_id
    WHERE d.name = ? COLLATE NOCASE AND f.name = ? COLLATE NOCASE
  `).get(audienceDepartment, audienceFaculty)) {
    throw errorResponse(400, "Choose a department and faculty from the university directory for this official memo.");
  }
  const timestamp = now();
  let target = "Vice Chancellor";
  if (admin.role === "Head of Department") {
    target = memoRole("Dean", admin.faculty);
  } else if (admin.role === "Dean") {
    const targetRole = String(input.targetRole || "");
    if (!officeRoles.includes(targetRole)) throw errorResponse(400, "A Dean must choose an appropriate administrative office.");
    target = targetRole;
  } else if (admin.role === "Vice Chancellor" && input.targetRole) {
    const targetRole = String(input.targetRole);
    if (!["Registrar", "Bursar", "Head of Campus", "Dean", "Head of Department"].includes(targetRole)) {
      throw errorResponse(400, "Choose an appropriate office for the memo.");
    }
    if (targetRole === "Dean" && !String(input.faculty || admin.faculty || "").trim()) {
      throw errorResponse(400, "Choose the faculty that should receive this memo.");
    }
    target = targetRole === "Dean"
      ? memoRole("Dean", String(input.faculty || admin.faculty).trim())
      : targetRole === "Head of Department"
        ? memoRole("Head of Department", String(input.department || "").trim())
        : targetRole;
  }
  const memo = {
    id: `GVU-${new Date().getFullYear()}-${crypto.randomBytes(5).toString("hex").toUpperCase()}`,
    title,
    body,
    author: admin.name,
    authorEmail: admin.email,
    senderType: "Staff",
    department: String(input.department || admin.department || "").trim(),
    faculty: String(input.faculty || admin.faculty || "").trim(),
    campus: String(input.campus || admin.campus || "").trim(),
    recipient: target,
    recipientEmail: "",
    approver: target,
    assignedRole: target,
    delivery: "office",
    category,
    isOfficial: publishToUsers,
    audience,
    priority: ["Normal", "High", "Urgent"].includes(input.priority) ? input.priority : "Normal",
    requiresFinalApproval: Boolean(input.requiresFinalApproval) ||
      finalApprovalCategories().includes(category),
    status: "Pending Approval",
    createdAt: timestamp,
    updatedAt: timestamp,
    history: [{
      action: "Submitted for approval",
      actor: admin.name,
      role: admin.role,
      at: timestamp
    }]
  };
  withTransaction(() => {
    saveMemoRecord(memo);
    logAdminAction(admin, "Submitted memo", memo.id, { category, assignedRole: target });
  });
  sendJson(response, 201, memo);
}

function archiveAdminMemo(id, admin) {
  if (admin.role !== "Vice Chancellor") {
    throw errorResponse(403, "Only the Vice Chancellor can archive a memo.");
  }
  const row = db.prepare("SELECT data FROM memos WHERE id = ?").get(id);
  if (!row) throw errorResponse(404, "Memo not found.");
  const memo = JSON.parse(row.data);
  if (!isMemoVisibleToAdmin(memo, admin)) {
    throw errorResponse(403, "Your administrator role cannot view this memo.");
  }
  if (memo.status === "Draft") throw errorResponse(409, "Draft memos cannot be archived.");
  if (memo.status === "Archived") throw errorResponse(409, "This memo is already archived.");
  memo.status = "Archived";
  memo.updatedAt = now();
  memo.history.push({
    action: "Archived",
    actor: admin.name,
    role: admin.role,
    at: memo.updatedAt
  });
  saveMemoRecord(memo);
  logAdminAction(admin, "Archived memo", memo.id);
  notifyMemoAuthor(memo, "Memo archived", `Your submission ${memo.id} has been archived.`);
  return memo;
}

const adminWorkspaceRouter = createAdminWorkspaceRouter({
  db,
  requireAdmin,
  sendJson,
  readJson,
  errorResponse,
  now,
  logAdminAction,
  hashPassword,
  dashboardData,
  listVisibleMemos: (admin) => memoRows().filter((memo) => isMemoVisibleToAdmin(memo, admin)),
  canViewMemo: isMemoVisibleToAdmin,
  memoForAction,
  applyMemoAction,
  withTransaction,
  createMemo: createAdminMemo,
  archiveMemo: archiveAdminMemo
});

async function handleRequest(request, response) {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  const localApiSources = productionMode ? "" : " http://localhost:3000 http://127.0.0.1:3000";
  response.setHeader("Content-Security-Policy", `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'${localApiSources}; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`);
  try {
    const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
    const pathname = url.pathname;
    const localOrigin = isLocalDevelopmentOrigin(request.headers.origin);
    if (pathname.startsWith("/api/") && localOrigin) {
      response.setHeader("Access-Control-Allow-Origin", request.headers.origin);
      response.setHeader("Access-Control-Allow-Credentials", "true");
      response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      response.setHeader("Access-Control-Allow-Headers", "Content-Type");
      response.setHeader("Vary", "Origin");
    }
    if (request.method === "OPTIONS" && pathname.startsWith("/api/")) {
      if (!localOrigin) throw errorResponse(403, "Cross-origin requests are not allowed.");
      response.writeHead(204);
      response.end();
      return;
    }
    const mutation = ["POST", "PUT", "DELETE", "PATCH"].includes(request.method);
    if (mutation && pathname.startsWith("/api/")) assertSameOrigin(request);

    if (pathname === "/api/health" && request.method === "GET") {
      sendJson(response, 200, { ok: true, database: "SQLite" });
      return;
    }

    if (pathname === "/api/config" && request.method === "GET") {
      sendJson(response, 200, { demoMode: demoModeConfigured && demoAccountReady });
      return;
    }

    if (pathname === "/api/auth/register" && request.method === "POST") {
      const input = await readJson(request);
      const type = String(input.type || "");
      const name = String(input.name || "").trim();
      const identifier = String(input.identifier || "").trim();
      const email = String(input.email || "").trim().toLowerCase();
      const faculty = String(input.faculty || "").trim();
      const department = String(input.department || "").trim();
      const academicLevel = String(input.academicLevel || "").trim();
      const designation = String(input.designation || "").trim();
      const unit = String(input.unit || "").trim();
      const password = String(input.password || "");
      if (!userTypes.includes(type)) {
        throw errorResponse(400, "Choose Student, Teaching Staff, or Non-Teaching Staff.");
      }
      if (!name || name.length > 100) throw errorResponse(400, "Enter your full name (up to 100 characters).");
      if (!identifier || identifier.length > 50) throw errorResponse(400, "Enter a valid university ID (up to 50 characters).");
      if (!validEmail(email)) throw errorResponse(400, "Enter a valid email address.");
      if (!department || department.length > 100) throw errorResponse(400, "Enter your department (up to 100 characters).");
      if (type !== "Non-staff" && (!faculty || faculty.length > 100)) {
        throw errorResponse(400, "Enter your faculty (up to 100 characters).");
      }
      if (type === "Student" && (!academicLevel || academicLevel.length > 50)) {
        throw errorResponse(400, "Enter your academic level (up to 50 characters).");
      }
      if (type === "Staff" && (!designation || designation.length > 100)) {
        throw errorResponse(400, "Enter your designation (up to 100 characters).");
      }
      if (type === "Non-staff" && (!unit || unit.length > 100)) {
        throw errorResponse(400, "Enter your office or unit (up to 100 characters).");
      }
      if (password.length < 8 || password.length > 128) {
        throw errorResponse(400, "Choose a password between 8 and 128 characters.");
      }

      const { salt, hash } = await hashPassword(password);
      let token;
      try {
        const account = withTransaction(() => {
          if (accountByEmail(email) || db.prepare(`
            SELECT 1 FROM accounts
            WHERE matric_number = ? COLLATE NOCASE OR staff_id = ? COLLATE NOCASE
          `).get(identifier, identifier)) {
            throw errorResponse(409, "An account with this email or university ID already exists.");
          }
          const result = db.prepare(`
            INSERT INTO accounts (
              name, email, type, is_admin, department, matric_number, staff_id,
              faculty, campus, academic_level, position, unit, salt, password_hash, created_at
            ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?)
          `).run(name, email, type, department, type === "Student" ? identifier : "",
            type === "Student" ? "" : identifier, faculty, academicLevel, designation, unit,
            salt, `scrypt$${hash}`, now());
          const row = db.prepare("SELECT * FROM accounts WHERE id = ?").get(Number(result.lastInsertRowid));
          token = insertSession("user_sessions", "account_id", row.id);
          logUserActivity(row, "Registered account");
          return row;
        });
        sendJson(response, 201, { account: publicAccount(account) }, {
          "Set-Cookie": makeSessionCookie(request, "memoflow_user_session", token)
        });
      } catch (error) {
        if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
          throw errorResponse(409, "An account with this email or university ID already exists.");
        }
        throw error;
      }
      return;
    }

    if (pathname === "/api/auth/login" && request.method === "POST") {
      const input = await readJson(request);
      const identifier = String(input.identifier || input.email || "").trim();
      const type = String(input.type || "");
      const password = String(input.password || "");
      const rememberMe = input.rememberMe === true;
      const attemptKey = `${request.socket.remoteAddress || "unknown"}:${type}:${identifier.toLowerCase()}`;
      const priorAttempts = failedUserLogins.get(attemptKey);
      if (priorAttempts && priorAttempts.until > Date.now() && priorAttempts.count >= 8) {
        throw errorResponse(429, "Too many unsuccessful sign-in attempts. Try again in 15 minutes.");
      }
      const account = userTypes.includes(type) && identifier.length <= 254 && password.length <= 128
        ? db.prepare(`
          SELECT * FROM accounts
          WHERE type = ? AND (email = ? COLLATE NOCASE OR matric_number = ? COLLATE NOCASE OR staff_id = ? COLLATE NOCASE)
            AND is_active = 1 AND (is_demo = 0 OR ? = 1)
        `).get(type, identifier, identifier, identifier, Number(demoModeConfigured))
        : null;
      let valid = false;
      if (account && userTypes.includes(account.type)) {
        if (account.password_hash.startsWith("scrypt$")) {
          valid = await verifyScryptPassword(password, account.salt, account.password_hash.slice(7));
        } else {
          valid = verifyLegacyUserPassword(password, account.salt, account.password_hash);
          if (valid) {
            const replacement = await hashPassword(password);
            db.prepare("UPDATE accounts SET salt = ?, password_hash = ? WHERE id = ?")
              .run(replacement.salt, `scrypt$${replacement.hash}`, account.id);
          }
        }
      } else {
        await scrypt(password.length <= 128 ? password || "invalid" : "invalid", dummySalt, 64);
      }
      if (!valid) {
        const current = failedUserLogins.get(attemptKey);
        const until = current && current.until > Date.now() ? current.until : Date.now() + 15 * 60 * 1000;
        failedUserLogins.set(attemptKey, {
          count: current && current.until > Date.now() ? current.count + 1 : 1,
          until
        });
        throw errorResponse(401, "Account category or sign-in details are incorrect.");
      }
      failedUserLogins.delete(attemptKey);
      const sessionDuration = rememberMe ? rememberSessionHours : sessionHours;
      const token = insertSession("user_sessions", "account_id", account.id, sessionDuration);
      logUserActivity(account, "Signed in");
      sendJson(response, 200, { account: publicAccount(account) }, {
        "Set-Cookie": makeSessionCookie(request, "memoflow_user_session", token, sessionDuration * 60 * 60)
      });
      return;
    }

    if (pathname === "/api/auth/session" && request.method === "GET") {
      const user = getUser(request);
      if (!user) throw errorResponse(401, "Please sign in to continue.");
      sendJson(response, 200, { account: publicAccount(user) });
      return;
    }

    if (pathname === "/api/portal/dashboard" && request.method === "GET") {
      const user = requireUser(request);
      const authored = memoRows().filter((memo) => memo.authorEmail === user.email);
      const officialMemos = memoRows().filter((memo) => officialMemoVisibleToUser(memo, user))
        .slice(0, 8).map((memo) => ({ ...memo, attachments: memoAttachments(memo.id) }));
      const announcements = officialAnnouncementsFor(user);
      const unread = db.prepare(`
        SELECT COUNT(*) AS count FROM notifications WHERE account_id = ? AND is_read = 0
      `).get(user.id).count;
      sendJson(response, 200, {
        account: publicAccount(user),
        counts: {
          total: authored.filter((memo) => memo.status !== "Draft").length,
          pending: authored.filter((memo) => ["Pending Approval", "Submitted", "Pending Review", "Forwarded"].includes(memo.status)).length,
          approved: authored.filter((memo) => memo.status === "Approved").length,
          rejected: authored.filter((memo) => memo.status === "Rejected").length,
          unread
        },
        submissions: authored.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
          .slice(0, 6).map((memo) => ({ ...memo, attachments: memoAttachments(memo.id) })),
        officialMemos,
        announcements: announcements.slice(0, 8)
      });
      return;
    }

    if (pathname === "/api/portal/profile-picture" && request.method === "GET") {
      const user = requireUser(request);
      const picture = db.prepare("SELECT mime_type, file_data FROM profile_pictures WHERE account_id = ?").get(user.id);
      if (!picture) throw errorResponse(404, "No profile picture has been uploaded.");
      response.writeHead(200, {
        "Content-Type": picture.mime_type,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(picture.file_data);
      return;
    }

    if (pathname === "/api/portal/profile-picture" && request.method === "PUT") {
      const user = requireUser(request);
      const input = await readJson(request);
      const mimeType = String(input.mimeType || "");
      const encoded = String(input.contentBase64 || "");
      const fileData = Buffer.from(encoded, "base64");
      const validSignature = mimeType === "image/png"
        ? fileData.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : mimeType === "image/jpeg" && fileData[0] === 255 && fileData[1] === 216 && fileData[2] === 255;
      if (!fileData.length || fileData.length > 1024 * 1024 || encoded.length > 1_400_000 ||
          !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded) ||
          !validSignature) {
        throw errorResponse(400, "Upload a valid PNG or JPEG image no larger than 1 MB.");
      }
      db.prepare(`
        INSERT INTO profile_pictures (account_id, mime_type, file_data, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(account_id) DO UPDATE SET
          mime_type = excluded.mime_type, file_data = excluded.file_data, updated_at = excluded.updated_at
      `).run(user.id, mimeType, fileData, now());
      logUserActivity(user, "Updated profile picture");
      sendJson(response, 200, { updated: true });
      return;
    }

    if (pathname === "/api/announcements" && request.method === "GET") {
      const user = requireUser(request);
      sendJson(response, 200, officialAnnouncementsFor(user));
      return;
    }

    if (pathname === "/api/notifications" && request.method === "GET") {
      const user = requireUser(request);
      const notifications = db.prepare(`
        SELECT id, title, message, kind, memo_id AS memoId, is_read AS isRead, created_at AS createdAt
        FROM notifications WHERE account_id = ? ORDER BY created_at DESC LIMIT 100
      `).all(user.id).map((item) => ({ ...item, isRead: Boolean(item.isRead) }));
      sendJson(response, 200, notifications);
      return;
    }

    if (pathname === "/api/notifications/read-all" && request.method === "POST") {
      const user = requireUser(request);
      db.prepare("UPDATE notifications SET is_read = 1 WHERE account_id = ?").run(user.id);
      sendJson(response, 200, { updated: true });
      return;
    }

    const notificationMatch = pathname.match(/^\/api\/notifications\/(\d+)$/);
    if (notificationMatch && request.method === "PATCH") {
      const user = requireUser(request);
      const result = db.prepare("UPDATE notifications SET is_read = 1 WHERE id = ? AND account_id = ?")
        .run(Number(notificationMatch[1]), user.id);
      if (!result.changes) throw errorResponse(404, "Notification not found.");
      sendJson(response, 200, { updated: true });
      return;
    }

    if (pathname === "/api/auth/logout" && request.method === "POST") {
      const token = getToken(request, "memoflow_user_session");
      if (token) db.prepare("DELETE FROM user_sessions WHERE token_hash = ?").run(tokenDigest(token));
      sendJson(response, 200, { signedOut: true }, {
        "Set-Cookie": clearSessionCookie(request, "memoflow_user_session")
      });
      return;
    }

    if (pathname === "/api/memos" && request.method === "GET") {
      const user = requireUser(request);
      const memos = memoRows().filter((memo) => memoVisibleToUser(memo, user))
        .map((memo) => ({ ...memo, attachments: memoAttachments(memo.id) }));
      sendJson(response, 200, memos);
      return;
    }

    if (pathname === "/api/memos" && request.method === "PUT") {
      const user = requireUser(request);
      const input = await readJson(request);
      const id = String(input.id || "");
      const existingRow = id ? db.prepare("SELECT data FROM memos WHERE id = ?").get(id) : null;
      const existing = existingRow ? JSON.parse(existingRow.data) : null;
      if (existing && existing.authorEmail !== user.email) throw errorResponse(403, "You can only change memos you created.");
      if (existing && !["Draft", "Returned for Correction"].includes(existing.status)) {
        throw errorResponse(409, "Only drafts and submissions returned for correction can be edited.");
      }
      if (!existing && input.authorEmail && input.authorEmail !== user.email) throw errorResponse(403, "Memo sender does not match your account.");
      const memo = normalizeMemo(input, user, existing);
      saveMemoRecord(memo);
      if (memo.status === "Pending Approval" && (!existing || existing.status !== "Pending Approval")) {
        insertUserNotification(user.id, "Submission received", `${memo.referenceNumber || memo.id} is now in the review queue.`, "memo", memo.id);
        logUserActivity(user, "Submitted memo", memo.id, { status: memo.status });
      } else if (memo.status === "Draft" && !existing) {
        logUserActivity(user, "Saved memo draft", memo.id);
      }
      sendJson(response, 200, memo);
      return;
    }

    const memoAttachmentsMatch = pathname.match(/^\/api\/memos\/([^/]+)\/attachments$/);
    if (memoAttachmentsMatch) {
      const user = requireUser(request);
      const memoId = decodeURIComponent(memoAttachmentsMatch[1]);
      const row = db.prepare("SELECT data FROM memos WHERE id = ?").get(memoId);
      if (!row) throw errorResponse(404, "Memo not found.");
      const memo = JSON.parse(row.data);
      if (memo.authorEmail !== user.email ||
          !["Draft", "Pending Approval", "Returned for Correction"].includes(memo.status)) {
        throw errorResponse(403, "Attachments can only be managed on your draft or pending submissions.");
      }
      if (request.method === "GET") {
        sendJson(response, 200, memoAttachments(memoId));
        return;
      }
      if (request.method === "POST") {
        const input = await readJson(request);
        const filename = path.basename(String(input.filename || "").trim()).replace(/[^\w .()-]/g, "_").slice(0, 120);
        const mimeType = String(input.mimeType || "");
        const encoded = String(input.contentBase64 || "");
        const fileData = Buffer.from(encoded, "base64");
        const allowed = {
          ".pdf": "application/pdf",
          ".png": "image/png",
          ".jpg": "image/jpeg",
          ".jpeg": "image/jpeg",
          ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        };
        const extension = path.extname(filename).toLowerCase();
        const signatureValid = extension === ".pdf" ? fileData.subarray(0, 5).toString() === "%PDF-"
          : extension === ".png" ? fileData.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
            : extension === ".jpg" || extension === ".jpeg" ? fileData[0] === 255 && fileData[1] === 216 && fileData[2] === 255
              : extension === ".docx" ? fileData[0] === 80 && fileData[1] === 75
                : false;
        if (!filename || !fileData.length || fileData.length > 1024 * 1024 ||
            encoded.length > 1_400_000 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded) ||
            allowed[extension] !== mimeType || !signatureValid) {
          throw errorResponse(400, "Upload a valid PDF, PNG, JPEG, or DOCX file no larger than 1 MB.");
        }
        const result = db.prepare(`
          INSERT INTO memo_attachments (memo_id, account_id, filename, mime_type, file_data, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(memoId, user.id, filename, mimeType, fileData, now());
        logUserActivity(user, "Uploaded memo attachment", memoId, { filename });
        sendJson(response, 201, {
          id: Number(result.lastInsertRowid), filename, mimeType, createdAt: now()
        });
        return;
      }
    }

    const attachmentDownloadMatch = pathname.match(/^\/api\/attachments\/(\d+)$/);
    if (attachmentDownloadMatch && request.method === "GET") {
      const user = requireUser(request);
      const attachment = db.prepare(`
        SELECT a.*, m.data AS memo_data
        FROM memo_attachments a JOIN memos m ON m.id = a.memo_id
        WHERE a.id = ?
      `).get(Number(attachmentDownloadMatch[1]));
      if (!attachment || !memoVisibleToUser(JSON.parse(attachment.memo_data), user)) {
        throw errorResponse(404, "Document not found.");
      }
      const filename = attachment.filename.replace(/["\\\r\n]/g, "_");
      response.writeHead(200, {
        "Content-Type": attachment.mime_type,
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(attachment.file_data);
      return;
    }

    const memoDeleteMatch = pathname.match(/^\/api\/memos\/([^/]+)$/);
    if (memoDeleteMatch && request.method === "DELETE") {
      const user = requireUser(request);
      const id = decodeURIComponent(memoDeleteMatch[1]);
      const row = db.prepare("SELECT data FROM memos WHERE id = ?").get(id);
      if (!row) throw errorResponse(404, "Memo not found.");
      const memo = JSON.parse(row.data);
      if (memo.authorEmail !== user.email) throw errorResponse(403, "You can only delete memos you created.");
      if (memo.status !== "Draft" && !(memo.delivery === "direct" && memo.status === "Sent")) {
        throw errorResponse(409, "Submitted approval records cannot be deleted.");
      }
      db.prepare("DELETE FROM memos WHERE id = ?").run(id);
      sendJson(response, 200, { deleted: true });
      return;
    }

    if (pathname === "/api/admin/login" && request.method === "POST") {
      const input = await readJson(request);
      const usernameOrEmail = String(input.usernameOrEmail || "").trim();
      const password = String(input.password || "");
      const selectedRole = String(input.role || "");
      const credentialsInRange = usernameOrEmail.length <= 254 && password.length <= 128;
      const key = request.socket.remoteAddress || "unknown";
      if (failedAdminLogins.size > 5000) {
        for (const [address, entry] of failedAdminLogins) {
          if (entry.resetAt < Date.now()) failedAdminLogins.delete(address);
        }
        if (failedAdminLogins.size > 5000) failedAdminLogins.clear();
      }
      const limiter = failedAdminLogins.get(key) || { attempts: 0, resetAt: Date.now() + 15 * 60 * 1000 };
      if (limiter.resetAt < Date.now()) {
        limiter.attempts = 0;
        limiter.resetAt = Date.now() + 15 * 60 * 1000;
      }
      if (limiter.attempts >= 5) throw errorResponse(429, "Too many sign-in attempts. Try again in 15 minutes.");
      const admin = credentialsInRange ? db.prepare(`
        SELECT * FROM administrators
        WHERE (username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE) AND is_active = 1
      `).get(usernameOrEmail, usernameOrEmail) : null;
      const valid = admin
        ? credentialsInRange && await verifyScryptPassword(password, admin.password_salt, admin.password_hash)
        : (await scrypt(credentialsInRange ? password || "invalid" : "invalid", dummySalt, 64), false);
      const demoAdmin = Boolean(admin && admin.is_demo);
      const roleMatches = admin && (demoAdmin
        ? demoModeConfigured && demoAccountReady && adminRoles.includes(selectedRole)
        : admin.role === selectedRole);
      if (!valid || !admin || !roleMatches) {
        limiter.attempts += 1;
        failedAdminLogins.set(key, limiter);
        throw errorResponse(401, "The credentials or assigned administrative position are incorrect.");
      }
      failedAdminLogins.delete(key);
      const activeAdmin = demoAdmin ? { ...admin, role: selectedRole } : admin;
      const token = insertAdminSession(admin.id, demoAdmin ? selectedRole : null);
      logAdminAction(activeAdmin, "Signed in");
      sendJson(response, 200, { administrator: publicAdmin(activeAdmin) }, {
        "Set-Cookie": makeSessionCookie(request, "memoflow_admin_session", token)
      });
      return;
    }

    if (pathname === "/api/admin/session" && request.method === "GET") {
      const admin = requireAdmin(request);
      sendJson(response, 200, { administrator: publicAdmin(admin) });
      return;
    }

    if (pathname === "/api/admin/logout" && request.method === "POST") {
      const currentAdmin = requireAdmin(request);
      const token = getToken(request, "memoflow_admin_session");
      if (token) db.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").run(tokenDigest(token));
      logAdminAction(currentAdmin, "Signed out");
      sendJson(response, 200, { signedOut: true }, {
        "Set-Cookie": clearSessionCookie(request, "memoflow_admin_session")
      });
      return;
    }

    if (await adminWorkspaceRouter.handle(request, response, url)) return;

    if (pathname === "/api/admin/activity" && request.method === "GET") {
      const admin = requireAdmin(request);
      sendJson(response, 200, dashboardData(admin).recentActivities);
      return;
    }

    if (pathname === "/api/admin/admins" && request.method === "GET") {
      requireAdmin(request, ["Vice Chancellor"]);
      const rows = db.prepare(`
        SELECT * FROM administrators
        ORDER BY role, name
      `).all();
      sendJson(response, 200, rows.map(publicAdmin));
      return;
    }

    if (pathname === "/api/admin/admins" && request.method === "POST") {
      const actor = requireAdmin(request, ["Vice Chancellor"]);
      const input = validateAdminInput(await readJson(request), { passwordRequired: true });
      await serializeAdminMutation(async () => {
        const fingerprint = passwordFingerprint(input.password);
        if (db.prepare("SELECT id FROM administrators WHERE password_fingerprint = ?").get(fingerprint)) {
          throw errorResponse(409, "Each administrator must have a unique password.");
        }
        const { salt, hash } = await hashPassword(input.password);
        let created;
        try {
          created = withTransaction(() => {
            const result = db.prepare(`
              INSERT INTO administrators (
                username, email, name, role, faculty, department, campus,
                password_salt, password_hash, password_fingerprint, is_active, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
            `).run(input.username, input.email, input.name, input.role, input.faculty, input.department,
              input.campus, salt, hash, fingerprint, now(), now());
            const account = db.prepare("SELECT * FROM administrators WHERE id = ?").get(Number(result.lastInsertRowid));
            logAdminAction(actor, "Created administrator account", null, { targetId: account.id, role: account.role });
            return account;
          });
        } catch (error) {
          if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
            throw errorResponse(409, "An administrator with that username or email already exists.");
          }
          throw error;
        }
        sendJson(response, 201, { administrator: publicAdmin(created) });
      });
      return;
    }

    const adminUpdateMatch = pathname.match(/^\/api\/admin\/admins\/(\d+)$/);
    if (adminUpdateMatch && request.method === "PUT") {
      const actor = requireAdmin(request, ["Vice Chancellor"]);
      const input = await readJson(request);
      await serializeAdminMutation(async () => {
        const target = db.prepare("SELECT * FROM administrators WHERE id = ?").get(Number(adminUpdateMatch[1]));
        if (!target) throw errorResponse(404, "Administrator not found.");
        if (target.id === actor.id && (input.role && input.role !== target.role || input.isActive === false)) {
          throw errorResponse(400, "You cannot change your own role or deactivate your own account.");
        }
        const updatedInput = validateAdminInput({
          ...target,
          ...input,
          password: input.password || "not-used"
        }, { passwordRequired: false });
        const isActive = input.isActive === undefined ? Boolean(target.is_active) : input.isActive;
        if (typeof isActive !== "boolean") throw errorResponse(400, "Provide a valid administrator active status.");
        if (!isActive && target.role === "Vice Chancellor") {
          const activeVcs = db.prepare("SELECT COUNT(*) AS count FROM administrators WHERE role = 'Vice Chancellor' AND is_active = 1").get().count;
          if (activeVcs <= 1) throw errorResponse(400, "At least one active Vice Chancellor account must remain.");
        }
        let passwordFields = "";
        let values = [
          updatedInput.username, updatedInput.email, updatedInput.name, updatedInput.role,
          updatedInput.faculty, updatedInput.department, updatedInput.campus, Number(isActive), now()
        ];
        if (input.password) {
          if (String(input.password).length < 12 || String(input.password).length > 128) {
            throw errorResponse(400, "Administrator passwords must be 12–128 characters.");
          }
          const fingerprint = passwordFingerprint(String(input.password));
          if (db.prepare("SELECT id FROM administrators WHERE password_fingerprint = ? AND id != ?")
            .get(fingerprint, target.id)) {
            throw errorResponse(409, "Each administrator must have a unique password.");
          }
          const replacement = await hashPassword(String(input.password));
          passwordFields = ", password_salt = ?, password_hash = ?, password_fingerprint = ?";
          values.push(replacement.salt, replacement.hash, fingerprint);
        }
        values.push(target.id);
        let updated;
        try {
          updated = withTransaction(() => {
            db.prepare(`
              UPDATE administrators SET username = ?, email = ?, name = ?, role = ?,
                faculty = ?, department = ?, campus = ?, is_active = ?, updated_at = ?${passwordFields}
              WHERE id = ?
            `).run(...values);
            if (!isActive || input.password) {
              db.prepare("DELETE FROM admin_sessions WHERE admin_id = ?").run(target.id);
            }
            const account = db.prepare("SELECT * FROM administrators WHERE id = ?").get(target.id);
            logAdminAction(actor, "Updated administrator account or permissions", null, {
              targetId: target.id, role: account.role, isActive
            });
            return account;
          });
        } catch (error) {
          if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
            throw errorResponse(409, "An administrator with that username or email already exists.");
          }
          throw error;
        }
        sendJson(response, 200, { administrator: publicAdmin(updated) });
      });
      return;
    }

    if (pathname === "/api/admin/reports" && request.method === "GET") {
      const admin = requireAdmin(request, ["Vice Chancellor"]);
      const allMemos = memoRows();
      const byCategory = Object.fromEntries(memoCategories.map((category) => [
        category, allMemos.filter((memo) => (memo.category || "general") === category).length
      ]));
      sendJson(response, 200, {
        totalAdministrators: db.prepare("SELECT COUNT(*) AS count FROM administrators WHERE is_active = 1").get().count,
        memoCounts: {
          total: allMemos.length,
          pending: allMemos.filter((memo) => memo.status === "Pending Approval").length,
          approved: allMemos.filter((memo) => memo.status === "Approved").length,
          rejected: allMemos.filter((memo) => memo.status === "Rejected").length
        },
        byCategory,
        generatedAt: now(),
        generatedFor: admin.name
      });
      return;
    }

    if (pathname === "/api/admin/announcements" && request.method === "POST") {
      const actor = requireAdmin(request, ["Vice Chancellor"]);
      const input = await readJson(request);
      const title = String(input.title || "").trim();
      const body = String(input.body || "").trim();
      const scope = String(input.scope || "university");
      const faculty = String(input.faculty || "").trim();
      const department = String(input.department || "").trim();
      if (!title || title.length > 120 || !body || body.length > 5000) {
        throw errorResponse(400, "Provide an announcement title and details within the allowed limits.");
      }
      if (!["university", "faculty", "department", "staff", "students"].includes(scope) ||
          scope === "faculty" && !faculty || scope === "department" && (!department || !faculty)) {
        throw errorResponse(400, "Choose a valid announcement audience and provide its faculty or department.");
      }
      if (scope === "faculty" && !db.prepare("SELECT 1 FROM faculties WHERE name = ? COLLATE NOCASE").get(faculty)) {
        throw errorResponse(400, "The selected faculty is not in the university directory.");
      }
      if (scope === "department" && !db.prepare(`
        SELECT 1 FROM departments d JOIN faculties f ON f.id = d.faculty_id
        WHERE d.name = ? COLLATE NOCASE AND f.name = ? COLLATE NOCASE
      `).get(department, faculty)) {
        throw errorResponse(400, "The selected department is not in the university directory.");
      }
      const publishedAt = now();
      const result = withTransaction(() => {
        const inserted = db.prepare(`
          INSERT INTO announcements (title, body, scope, faculty, department, published_by, published_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(title, body, scope, faculty, department, actor.id, publishedAt);
        createAnnouncementNotifications(title, body, scope, faculty, department);
        logAdminAction(actor, "Published announcement", null, { scope, faculty, department });
        return Number(inserted.lastInsertRowid);
      });
      sendJson(response, 201, { id: result, title, body, scope, faculty, department, publishedAt });
      return;
    }

    if (pathname === "/api/admin/settings" && request.method === "GET") {
      requireAdmin(request, ["Vice Chancellor"]);
      sendJson(response, 200, { finalApprovalCategories: finalApprovalCategories() });
      return;
    }

    if (pathname === "/api/admin/settings" && request.method === "PUT") {
      const actor = requireAdmin(request, ["Vice Chancellor"]);
      const input = await readJson(request);
      if (!Array.isArray(input.finalApprovalCategories) ||
          input.finalApprovalCategories.some((category) => !memoCategories.includes(category))) {
        throw errorResponse(400, "Provide valid memo categories for final approval.");
      }
      const values = [...new Set(input.finalApprovalCategories)];
      withTransaction(() => {
        db.prepare(`
          INSERT INTO system_settings (key, value, updated_at) VALUES ('finalApprovalCategories', ?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
        `).run(JSON.stringify(values), now());
        logAdminAction(actor, "Updated system settings", null, { finalApprovalCategories: values });
      });
      sendJson(response, 200, { finalApprovalCategories: values });
      return;
    }

    const publicFile = ["/", "/index.html", "/project.css", "/project.js"].includes(pathname) ||
      ["/assets/", "/images/", "/admin/"].some((prefix) => pathname.startsWith(prefix));
    if (!publicFile) throw errorResponse(404, "Not found.");

    let filePath;
    try {
      filePath = path.resolve(root, "." + decodeURIComponent(pathname === "/" ? "/index.html" : pathname));
    } catch {
      throw errorResponse(400, "Invalid path.");
    }
    if (!filePath.startsWith(root + path.sep)) throw errorResponse(403, "Forbidden.");
    if (!fs.existsSync(filePath)) throw errorResponse(404, "Not found.");
    if (fs.statSync(filePath).isDirectory()) filePath = path.join(filePath, "index.html");
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) throw errorResponse(404, "Not found.");
    if (!mimeTypes[path.extname(filePath).toLowerCase()]) throw errorResponse(404, "Not found.");
    response.writeHead(200, {
      "Content-Type": mimeTypes[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-store"
    });
    fs.createReadStream(filePath).pipe(response);
  } catch (error) {
    if (!response.headersSent) sendJson(response, error.status || 500, {
      error: error.status ? error.message : "Internal server error."
    });
    if (!error.status) console.error(error);
  }
}

function createServer() {
  return http.createServer((request, response) => {
    handleRequest(request, response).catch((error) => {
      if (!response.headersSent) sendJson(response, error.status || 500, {
        error: error.status ? error.message : "Internal server error."
      });
      if (!error.status) console.error(error);
    });
  });
}

if (require.main === module) {
  (async () => {
    if (demoModeConfigured) {
      demoAccountReady = await seedDemoAdministrator();
      await seedDemoStaffAccounts();
      seedDemoMemos();
    }
    const server = createServer();
    server.listen(port, () => {
      console.log(`GVU MemoFlow is running at http://localhost:${port}`);
    });
  })().catch((error) => {
    console.error("Could not start GVU MemoFlow.", error);
    process.exitCode = 1;
  });
}

module.exports = {
  adminRoles,
  createServer,
  db,
  hashPassword,
  passwordFingerprint,
  publicAdmin,
  validateAdminInput
};
