"use strict";

const crypto = require("node:crypto");

function createAdminWorkspaceRouter({
  db,
  requireAdmin,
  sendJson,
  readJson,
  errorResponse,
  now,
  logAdminAction,
  hashPassword,
  dashboardData,
  listVisibleMemos,
  canViewMemo,
  memoForAction,
  applyMemoAction,
  withTransaction,
  createMemo,
  archiveMemo
}) {
  async function handle(request, response, url) {
    const { pathname } = url;
    if (pathname === "/api/admin/dashboard" && request.method === "GET") {
      sendJson(response, 200, dashboardData(requireAdmin(request)));
      return true;
    }

    if (pathname === "/api/admin/memos" && request.method === "GET") {
      sendJson(response, 200, listVisibleMemos(requireAdmin(request)));
      return true;
    }

    if (pathname === "/api/admin/memos" && request.method === "POST") {
      const admin = requireAdmin(request);
      await createMemo(request, response, admin, url);
      return true;
    }

    const actionMatch = pathname.match(/^\/api\/admin\/memos\/([^/]+)\/actions$/);
    if (request.method === "POST" && actionMatch) {
      const admin = requireAdmin(request);
      const input = await readJson(request);
      const id = decodeURIComponent(actionMatch[1]);
      if (input.action === "archive") {
        sendJson(response, 200, withTransaction(() => archiveMemo(id, admin)));
        return true;
      }
      const memo = memoForAction(id, admin, String(input.action || ""));
      sendJson(response, 200, withTransaction(() => applyMemoAction(admin, memo, input)));
      return true;
    }

    const memoMatch = pathname.match(/^\/api\/admin\/memos\/([^/]+)$/);
    if (request.method === "GET" && memoMatch) {
      const admin = requireAdmin(request);
      const row = db.prepare("SELECT data FROM memos WHERE id = ?").get(decodeURIComponent(memoMatch[1]));
      if (!row) throw errorResponse(404, "Memo not found.");
      const memo = JSON.parse(row.data);
      if (!canViewMemo(memo, admin)) {
        throw errorResponse(403, "Your administrator role cannot view this memo.");
      }
      sendJson(response, 200, memo);
      return true;
    }

    if (pathname === "/api/admin/users" && request.method === "GET") {
      requireAdmin(request, ["Vice Chancellor", "Registrar"]);
      const users = db.prepare(`
        SELECT id, name, email, type, department, matric_number, staff_id, is_active, created_at
        FROM accounts WHERE type IN ('Student', 'Staff', 'Non-staff') ORDER BY created_at DESC
      `).all().map((user) => ({
        id: user.id,
        name: user.name,
        email: user.email,
        type: user.type,
        department: user.department || "",
        matricNumber: user.matric_number || "",
        staffId: user.staff_id || "",
        isActive: Boolean(user.is_active),
        createdAt: user.created_at
      }));
      sendJson(response, 200, users);
      return true;
    }

    const passwordResetMatch = pathname.match(/^\/api\/admin\/users\/(\d+)\/password$/);
    if (request.method === "POST" && passwordResetMatch) {
      const admin = requireAdmin(request, ["Vice Chancellor", "Registrar"]);
      const user = db.prepare(`
        SELECT id, name, email FROM accounts
        WHERE id = ? AND type IN ('Student', 'Staff', 'Non-staff')
      `).get(Number(passwordResetMatch[1]));
      if (!user) throw errorResponse(404, "User account not found.");
      const temporaryPassword = crypto.randomBytes(9).toString("base64url");
      const { salt, hash } = await hashPassword(temporaryPassword);
      withTransaction(() => {
        db.prepare("UPDATE accounts SET salt = ?, password_hash = ? WHERE id = ?")
          .run(salt, `scrypt$${hash}`, user.id);
        db.prepare("DELETE FROM user_sessions WHERE account_id = ?").run(user.id);
        logAdminAction(admin, "Reset user password", null, { targetId: user.id, email: user.email });
      });
      sendJson(response, 200, { id: user.id, temporaryPassword });
      return true;
    }

    const userUpdateMatch = pathname.match(/^\/api\/admin\/users\/(\d+)$/);
    if (request.method === "PUT" && userUpdateMatch) {
      const admin = requireAdmin(request, ["Vice Chancellor", "Registrar"]);
      const input = await readJson(request);
      if (typeof input.isActive !== "boolean") {
        throw errorResponse(400, "Provide the account's active status.");
      }
      const user = db.prepare(`
        SELECT id, name, email, type FROM accounts
        WHERE id = ? AND type IN ('Student', 'Staff', 'Non-staff')
      `).get(Number(userUpdateMatch[1]));
      if (!user) throw errorResponse(404, "User account not found.");
      withTransaction(() => {
        db.prepare("UPDATE accounts SET is_active = ? WHERE id = ?").run(Number(input.isActive), user.id);
        if (!input.isActive) db.prepare("DELETE FROM user_sessions WHERE account_id = ?").run(user.id);
        logAdminAction(admin, input.isActive ? "Activated user account" : "Deactivated user account", null, {
          targetId: user.id,
          email: user.email
        });
      });
      sendJson(response, 200, { id: user.id, isActive: input.isActive });
      return true;
    }

    return false;
  }

  return { handle };
}

module.exports = createAdminWorkspaceRouter;
