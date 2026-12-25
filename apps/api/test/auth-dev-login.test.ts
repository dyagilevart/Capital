import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgresql://postgres:postgres@127.0.0.1:5432/family_capital_test";
process.env.SESSION_SECRET = "test-session-secret-value-32chars";
process.env.WEB_ORIGIN = "http://localhost:5173";
process.env.UPLOAD_DIR = "./data/test-uploads";
process.env.AUTHENTIK_ISSUER = "";
process.env.AUTHENTIK_CLIENT_ID = "";
process.env.AUTHENTIK_CLIENT_SECRET = "";
process.env.AUTH_DEV_LOGIN = "true";
process.env.AUTH_DEV_USERNAME = "local-dev";
process.env.AUTH_DEV_PASSWORD = "local-dev-password";

const { buildApp } = await import("../src/app.js");
const { prisma } = await import("../src/db.js");

let app: FastifyInstance;

function cookieHeader(raw: string | string[] | undefined): string {
  const values = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return values.map((item) => item.split(";")[0]).join("; ");
}

beforeAll(async () => {
  app = await buildApp();
  await app.ready();
});

beforeEach(async () => {
  await prisma.session.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.user.deleteMany();
});

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
  process.env.AUTH_DEV_LOGIN = "false";
  delete process.env.AUTH_DEV_USERNAME;
  delete process.env.AUTH_DEV_PASSWORD;
});

describe("local technical login", () => {
  it("accepts the env account, creates a session, and keeps CSRF", async () => {
    const statusBefore = await app.inject({ method: "GET", url: "/api/v1/auth/status" });
    expect(statusBefore.json()).toMatchObject({ authenticated: false, devLoginEnabled: true });

    const rejected = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: "local-dev", password: "wrong-password" },
    });
    expect(rejected.statusCode).toBe(401);

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: "local-dev", password: "local-dev-password" },
    });
    expect(login.statusCode).toBe(200);
    expect(login.json().username).toBe("local-dev");
    expect(login.json().csrfToken).toBeTruthy();

    const sessionCookie = cookieHeader(login.headers["set-cookie"]);
    expect(sessionCookie).toContain("fc_session=");

    const status = await app.inject({
      method: "GET",
      url: "/api/v1/auth/status",
      headers: { cookie: sessionCookie },
    });
    expect(status.json()).toMatchObject({ authenticated: true, devLoginEnabled: true });

    const members = await app.inject({
      method: "GET",
      url: "/api/v1/members",
      headers: { cookie: sessionCookie },
    });
    expect(members.statusCode).toBe(200);

    const missingCsrf = await app.inject({
      method: "POST",
      url: "/api/v1/members",
      headers: { cookie: sessionCookie, "content-type": "application/json" },
      payload: { name: "Алексей", color: "#2563eb" },
    });
    expect(missingCsrf.statusCode).toBe(403);

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/members",
      headers: {
        cookie: sessionCookie,
        "content-type": "application/json",
        "x-csrf-token": status.json().csrfToken as string,
      },
      payload: { name: "Алексей", color: "#2563eb" },
    });
    expect(created.statusCode).toBe(200);
  });
});
