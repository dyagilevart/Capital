import type { FastifyReply, FastifyRequest } from "fastify";
import { prisma } from "./db.js";
import { env } from "./env.js";
import { HttpError } from "./http.js";
import { randomToken, safeEqual, sha256 } from "./crypto.js";

export const SESSION_COOKIE = "fc_session";

export interface AuthContext {
  userId: string;
  scope: "READ" | "WRITE";
  via: "session" | "token";
  csrfToken?: string;
  sessionId?: string;
}

declare module "fastify" {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

export async function createSession(userId: string): Promise<{ token: string; csrfToken: string }> {
  const token = randomToken();
  const csrfToken = randomToken();
  const expiresAt = new Date(Date.now() + env.sessionTtlHours * 3600_000);
  await prisma.session.create({
    data: {
      userId,
      tokenHash: sha256(token),
      csrfToken,
      expiresAt,
    },
  });
  return { token, csrfToken };
}

export function setSessionCookie(reply: FastifyReply, token: string): void {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.cookieSecure,
    path: "/",
    maxAge: env.sessionTtlHours * 3600,
  });
}

export async function resolveAuth(request: FastifyRequest): Promise<AuthContext | null> {
  const header = request.headers.authorization;
  if (header?.startsWith("Bearer ")) {
    const raw = header.slice("Bearer ".length).trim();
    const token = await prisma.apiToken.findUnique({ where: { tokenHash: sha256(raw) } });
    if (!token) return null;
    await prisma.apiToken.update({
      where: { id: token.id },
      data: { lastUsedAt: new Date() },
    });
    return { userId: token.userId, scope: token.scope, via: "token" };
  }

  const cookie = request.cookies[SESSION_COOKIE];
  if (!cookie) return null;
  const session = await prisma.session.findUnique({ where: { tokenHash: sha256(cookie) } });
  if (!session || session.expiresAt.getTime() < Date.now()) return null;
  return {
    userId: session.userId,
    scope: "WRITE",
    via: "session",
    csrfToken: session.csrfToken,
    sessionId: session.id,
  };
}

export async function requireAuth(request: FastifyRequest): Promise<AuthContext> {
  const auth = request.auth ?? (await resolveAuth(request));
  if (!auth) throw new HttpError(401, "UNAUTHENTICATED", "Нужно войти в систему");
  request.auth = auth;
  return auth;
}

export async function requireWrite(request: FastifyRequest): Promise<AuthContext> {
  const auth = await requireAuth(request);
  if (auth.scope !== "WRITE") {
    throw new HttpError(403, "READ_ONLY", "Токен разрешает только чтение");
  }
  if (auth.via === "session") {
    const method = request.method.toUpperCase();
    if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
      const header = request.headers["x-csrf-token"];
      const provided = Array.isArray(header) ? header[0] : header;
      if (!provided || !auth.csrfToken || !safeEqual(provided, auth.csrfToken)) {
        throw new HttpError(403, "CSRF", "Недействительный CSRF-токен");
      }
    }
  }
  return auth;
}

export async function audit(
  userId: string | null,
  action: string,
  entityType: string,
  entityId?: string,
  details?: unknown,
): Promise<void> {
  await prisma.auditLog.create({
    data: {
      userId,
      action,
      entityType,
      entityId,
      details: details === undefined ? undefined : (details as object),
    },
  });
}
