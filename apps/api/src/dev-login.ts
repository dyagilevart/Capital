import { createHash, timingSafeEqual } from "node:crypto";

export function devLoginEnabled(): boolean {
  return (
    process.env.AUTH_DEV_LOGIN === "true" &&
    Boolean(process.env.AUTH_DEV_USERNAME?.trim()) &&
    Boolean(process.env.AUTH_DEV_PASSWORD)
  );
}

export function devLoginMatches(username: string, password: string): boolean {
  const expectedUsername = process.env.AUTH_DEV_USERNAME?.trim() ?? "";
  const expectedPassword = process.env.AUTH_DEV_PASSWORD ?? "";
  if (!devLoginEnabled()) return false;
  return secretEqual(username, expectedUsername) && secretEqual(password, expectedPassword);
}

function secretEqual(left: string, right: string): boolean {
  const leftHash = createHash("sha256").update(left).digest();
  const rightHash = createHash("sha256").update(right).digest();
  return timingSafeEqual(leftHash, rightHash);
}
