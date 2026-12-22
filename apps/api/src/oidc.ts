import * as client from "openid-client";
import { env } from "./env.js";
import { HttpError } from "./http.js";

const AUTHENTIK_HOST = "auth.dyagilev.moscow";

let cached: client.Configuration | null = null;

export function oidcConfigured(): boolean {
  return Boolean(
    env.authentikIssuer && env.authentikClientId && env.authentikClientSecret && env.authentikRedirectUri,
  );
}

export async function getOidcConfig(): Promise<client.Configuration> {
  if (!oidcConfigured()) {
    throw new HttpError(503, "OIDC_NOT_CONFIGURED", "Вход через Authentik ещё не настроен");
  }
  if (cached) return cached;

  const issuer = new URL(env.authentikIssuer);
  const discoveryOptions =
    issuer.protocol === "http:" ? { execute: [client.allowInsecureRequests] } : undefined;

  try {
    cached = await client.discovery(
      issuer,
      env.authentikClientId,
      env.authentikClientSecret,
      undefined,
      discoveryOptions,
    );
  } catch (error) {
    if (issuer.hostname !== AUTHENTIK_HOST) throw error;
    cached = fallbackAuthentikConfig(issuer);
  }

  if (issuer.protocol === "http:") client.allowInsecureRequests(cached);
  return cached;
}

function fallbackAuthentikConfig(issuer: URL): client.Configuration {
  const issuerHref = issuer.href.endsWith("/") ? issuer.href : `${issuer.href}/`;
  return new client.Configuration(
    {
      issuer: issuerHref,
      authorization_endpoint: `https://${AUTHENTIK_HOST}/application/o/authorize/`,
      token_endpoint: `https://${AUTHENTIK_HOST}/application/o/token/`,
      userinfo_endpoint: `https://${AUTHENTIK_HOST}/application/o/userinfo/`,
      jwks_uri: new URL("jwks/", issuerHref).href,
    },
    env.authentikClientId,
    env.authentikClientSecret,
  );
}

export function resetOidcConfig(): void {
  cached = null;
}
