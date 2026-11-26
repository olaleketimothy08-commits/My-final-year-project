"use strict";

const readline = require("node:readline");
const { db, hashPassword, passwordFingerprint, validateAdminInput } = require("../server");
const hasLegacyDemoFlag = db.prepare("PRAGMA table_info(administrators)").all()
  .some((column) => column.name === "is_demo");

function activeAdministratorCount() {
  return db.prepare(`
    SELECT COUNT(*) AS count FROM administrators
    WHERE is_active = 1 AND ${hasLegacyDemoFlag ? "is_demo = 0" : "1 = 1"}
  `).get().count;
}

function ask(question) {
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => prompt.question(question, (answer) => {
    prompt.close();
    resolve(answer.trim());
  }));
}

function askSecret(question) {
  if (!process.stdin.isTTY || !process.stdin.setRawMode) {
    return Promise.reject(new Error("Run this command in an interactive terminal to enter the initial password safely."));
  }
  return new Promise((resolve, reject) => {
    let value = "";
    process.stdout.write(question);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    const finish = (error) => {
      process.stdin.removeListener("data", onData);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (key) => {
      if (key === "\u0003") {
        finish(new Error("Account setup cancelled."));
      } else if (key === "\r" || key === "\n") {
        finish();
      } else if (key === "\u007f" || key === "\b") {
        value = value.slice(0, -1);
        process.stdout.write("\b \b");
      } else if (key >= " " && key !== "\u007f") {
        value += key;
        process.stdout.write("*");
      }
    };
    process.stdin.on("data", onData);
  });
}

async function main() {
  const count = activeAdministratorCount();
  if (count !== 0) {
    throw new Error("Initial setup is closed because an active administrator already exists. Ask the Vice Chancellor to create additional officials.");
  }
  console.log("Create the first official MemoFlow administrator. This setup runs only before any official administrator exists.");
  console.log("The first account is created as Vice Chancellor so it can provision the other roles.");
  const input = {
    name: await ask("Full name: "),
    username: await ask("Username: "),
    email: await ask("Official email: "),
    role: "Vice Chancellor",
    faculty: "",
    department: "",
    campus: "",
    password: await askSecret("Password (minimum 12 characters; input hidden): ")
  };
  const account = validateAdminInput(input, { passwordRequired: true });
  const fingerprint = passwordFingerprint(account.password);
  const { salt, hash } = await hashPassword(account.password);
  const timestamp = new Date().toISOString();
  db.exec("BEGIN IMMEDIATE");
  try {
    if (activeAdministratorCount() !== 0) {
      throw new Error("Another administrator was created while setup was in progress.");
    }
    const result = db.prepare(`
      INSERT INTO administrators (
        username, email, name, role, faculty, department, campus,
        password_salt, password_hash, password_fingerprint, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(account.username, account.email, account.name, account.role, account.faculty,
      account.department, account.campus, salt, hash, fingerprint, timestamp, timestamp);
    const id = Number(result.lastInsertRowid);
    db.prepare(`
      INSERT INTO admin_activity (actor_admin_id, actor_name, actor_role, action, details, created_at)
      VALUES (?, ?, ?, 'Created first administrator account', '{}', ?)
    `).run(id, account.name, account.role, timestamp);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  console.log(`Initial administrator created for ${account.role}. Sign in at /admin/login.html.`);
}

main().catch((error) => {
  console.error(error.message || "Could not create the first administrator.");
  process.exitCode = 1;
}).finally(() => db.close());
