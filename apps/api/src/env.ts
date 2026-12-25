import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function loadDotEnv(): void {
  const candidates = [
    resolve(process.cwd(), ".env"),
    resolve(process.cwd(), "../../.env"),
  ];
  for (const file of candidates) {
    try {
      const text = readFileSync(file, "utf8");
      for (const line of text.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eq = trimmed.indexOf("=");
        if (eq < 1) continue;
        const key = trimmed.slice(0, eq).trim();
        const value = trimmed.slice(eq + 1).trim();
        if (process.env[key] === undefined) process.env[key] = value;
      }
      return;
    } catch {
      // файл необязателен, если переменные уже заданы
    }
  }
}

loadDotEnv();

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Не задана переменная окружения ${name}`);
  return value;
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  host: process.env.HOST ?? "0.0.0.0",
  port: Number(process.env.API_PORT ?? "3001"),
  webOrigin: process.env.WEB_ORIGIN ?? "http://localhost:5173",
  databaseUrl: required("DATABASE_URL"),
  sessionSecret: required("SESSION_SECRET"),
  uploadDir: process.env.UPLOAD_DIR ?? "./data/uploads",
  cookieSecure: process.env.COOKIE_SECURE === "true",
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS ?? "168"),
  staleDays: Number(process.env.RECONCILIATION_STALE_DAYS ?? "14"),
  authentikIssuer: process.env.AUTHENTIK_ISSUER ?? "",
  authentikClientId: process.env.AUTHENTIK_CLIENT_ID ?? "",
  authentikClientSecret: process.env.AUTHENTIK_CLIENT_SECRET ?? "",
  authentikRedirectUri:
    process.env.AUTHENTIK_REDIRECT_URI ??
    `${process.env.WEB_ORIGIN ?? "http://localhost:5173"}/api/v1/auth/callback`,
  authentikTlsInsecure: process.env.AUTHENTIK_TLS_INSECURE === "true",
  authentikCaFile: process.env.AUTHENTIK_CA_FILE ?? "",
};
