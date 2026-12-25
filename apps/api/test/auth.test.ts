import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgresql://postgres:postgres@127.0.0.1:5432/family_capital_test";
process.env.SESSION_SECRET = "test-session-secret-value-32chars";
process.env.WEB_ORIGIN = "http://localhost:5173";
process.env.UPLOAD_DIR = "./data/test-uploads";

const { startMockOidc } = await import("./mock-oidc.js");
const mockOidc = await startMockOidc();
process.env.AUTHENTIK_ISSUER = mockOidc.issuer;
process.env.AUTHENTIK_CLIENT_ID = mockOidc.clientId;
process.env.AUTHENTIK_CLIENT_SECRET = mockOidc.clientSecret;
process.env.AUTHENTIK_REDIRECT_URI = "http://localhost:5173/api/v1/auth/callback";
process.env.AUTH_DEV_LOGIN = "false";
delete process.env.AUTH_DEV_USERNAME;
delete process.env.AUTH_DEV_PASSWORD;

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
  await mockOidc.close();
});

describe("authentik auth", () => {
  it("rejects unauthenticated API calls and removes password login", async () => {
    const members = await app.inject({ method: "GET", url: "/api/v1/members" });
    expect(members.statusCode).toBe(401);

    const status = await app.inject({ method: "GET", url: "/api/v1/auth/status" });
    expect(status.json()).toMatchObject({ authenticated: false, devLoginEnabled: false });

    const passwordLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: "admin", password: "correct-horse" },
    });
    expect(passwordLogin.statusCode).toBe(404);

    const setup = await app.inject({
      method: "POST",
      url: "/api/v1/auth/setup",
      payload: { username: "admin", password: "correct-horse" },
    });
    expect(setup.statusCode).toBe(404);
  });

  it("maps the Authentik user, keeps CSRF, and rejects a bad callback state", async () => {
    const start = await app.inject({ method: "GET", url: "/api/v1/auth/login" });
    expect(start.statusCode).toBe(302);
    expect(String(start.headers.location)).toContain("/authorize");

    const authorize = await fetch(String(start.headers.location), { redirect: "manual" });
    const callback = new URL(String(authorize.headers.get("location")));
    const finished = await app.inject({
      method: "GET",
      url: `${callback.pathname}${callback.search}`,
      headers: { cookie: cookieHeader(start.headers["set-cookie"]) },
    });
    expect(finished.statusCode).toBe(302);
    expect(finished.headers.location).toBe("/");

    const sessionCookie = cookieHeader(finished.headers["set-cookie"]);
    const status = await app.inject({
      method: "GET",
      url: "/api/v1/auth/status",
      headers: { cookie: sessionCookie },
    });
    expect(status.json()).toMatchObject({ authenticated: true, oidcConfigured: true });

    const user = await prisma.user.findUnique({ where: { authentikSubject: "authentik-user-1" } });
    expect(user?.username).toBe("walter");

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

    const badState = await app.inject({
      method: "GET",
      url: "/api/v1/auth/callback?code=nope&state=wrong",
      headers: { cookie: cookieHeader(start.headers["set-cookie"]) },
    });
    expect(badState.statusCode).toBe(302);
    expect(String(badState.headers.location)).toContain("authError=");
  });
});
