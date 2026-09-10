import http from "node:http";
import { findActiveSession } from "./auth/sessions.mjs";

function sendJson(response, status, body) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function sessionToken(cookieHeader) {
  if (!cookieHeader) return null;
  const cookie = cookieHeader.split(";").find((part) => part.trim().startsWith("session="));
  return cookie ? decodeURIComponent(cookie.trim().slice("session=".length)) : null;
}

async function handleStaffList(request, response, client) {
  const session = await findActiveSession(client, sessionToken(request.headers.cookie));
  if (!session) {
    sendJson(response, 401, { error: { code: "unauthenticated" } });
    return;
  }
  if (session.role !== "admin") {
    sendJson(response, 403, { error: { code: "forbidden" } });
    return;
  }

  const { rows } = await client.query(
    "SELECT id, email, role, is_active FROM staff_account ORDER BY id",
  );
  sendJson(response, 200, {
    staff: rows.map((staff) => ({
      id: staff.id,
      email: staff.email,
      role: staff.role,
      isActive: staff.is_active,
    })),
  });
}

export function createServer({ client }) {
  return http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (request.method === "GET" && url.pathname === "/api/v1/admin/staff") {
      handleStaffList(request, response, client).catch(() => {
        if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } });
      });
      return;
    }
    sendJson(response, 404, { error: { code: "not_found" } });
  });
}
