import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { readFileSync } from "node:fs";
import * as client from "openid-client";
import { env } from "./env.js";
import { HttpError } from "./http.js";

let cached: client.Configuration | null = null;
let caCert: Buffer | undefined;

export function oidcConfigured(): boolean {
  return Boolean(
    env.authentikIssuer && env.authentikClientId && env.authentikClientSecret && env.authentikRedirectUri,
  );
}

export function authentikFallbackMetadata(issuer: URL): {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint: string;
  jwks_uri: string;
} {
  const issuerHref = issuer.href.endsWith("/") ? issuer.href : `${issuer.href}/`;
  const origin = issuer.origin;
  return {
    issuer: issuerHref,
    authorization_endpoint: `${origin}/application/o/authorize/`,
    token_endpoint: `${origin}/application/o/token/`,
    userinfo_endpoint: `${origin}/application/o/userinfo/`,
    jwks_uri: new URL("jwks/", issuerHref).href,
  };
}

export async function getOidcConfig(): Promise<client.Configuration> {
  if (!oidcConfigured()) {
    throw new HttpError(503, "OIDC_NOT_CONFIGURED", "Вход через Authentik ещё не настроен");
  }
  if (cached) return cached;

  const issuer = new URL(env.authentikIssuer);
  const discoveryOptions: client.DiscoveryRequestOptions = {};
  if (issuer.protocol === "http:") discoveryOptions.execute = [client.allowInsecureRequests];
  const customFetch = oidcCustomFetch();
  if (customFetch) discoveryOptions[client.customFetch] = customFetch;

  try {
    cached = await client.discovery(
      issuer,
      env.authentikClientId,
      env.authentikClientSecret,
      undefined,
      discoveryOptions,
    );
  } catch (error) {
    if (!isAuthentikIssuer(issuer)) throw error;
    cached = fallbackAuthentikConfig(issuer);
    if (customFetch) cached[client.customFetch] = customFetch;
  }

  if (issuer.protocol === "http:") client.allowInsecureRequests(cached);
  return cached;
}

function fallbackAuthentikConfig(issuer: URL): client.Configuration {
  return new client.Configuration(
    authentikFallbackMetadata(issuer),
    env.authentikClientId,
    env.authentikClientSecret,
  );
}

function isAuthentikIssuer(issuer: URL): boolean {
  return /\/application\/o\/[^/]+\/?$/.test(issuer.pathname);
}

function oidcCustomFetch(): client.CustomFetch | undefined {
  if (!env.authentikTlsInsecure && !env.authentikCaFile) return undefined;
  return (url, options) => authentikFetch(url, options);
}

async function authentikFetch(url: string, options: client.CustomFetchOptions): Promise<Response> {
  const target = new URL(url);
  const body = await bodyToBuffer(options.body);
  const tlsOptions =
    target.protocol === "https:"
      ? {
          ca: tlsCa(),
          rejectUnauthorized: env.authentikTlsInsecure ? false : undefined,
        }
      : {};

  return await new Promise<Response>((resolve, reject) => {
    const req = (target.protocol === "http:" ? httpRequest : httpsRequest)(
      target,
      {
        method: options.method,
        headers: options.headers,
        ...tlsOptions,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const headers = new Headers();
          for (const [key, value] of Object.entries(res.headers)) {
            if (value === undefined) continue;
            if (Array.isArray(value)) {
              for (const item of value) headers.append(key, item);
            } else {
              headers.set(key, value);
            }
          }
          resolve(
            new Response(Buffer.concat(chunks), {
              status: res.statusCode ?? 0,
              headers,
            }),
          );
        });
      },
    );
    req.on("error", reject);
    if (options.signal) {
      const abort = () => req.destroy(options.signal?.reason instanceof Error ? options.signal.reason : undefined);
      if (options.signal.aborted) abort();
      else options.signal.addEventListener("abort", abort, { once: true });
    }
    if (body) req.write(body);
    req.end();
  });
}

function tlsCa(): Buffer | undefined {
  if (!env.authentikCaFile) return undefined;
  if (!caCert) caCert = readFileSync(env.authentikCaFile);
  return caCert;
}

async function bodyToBuffer(body: client.CustomFetchOptions["body"]): Promise<Buffer | undefined> {
  if (body == null) return undefined;
  if (typeof body === "string") return Buffer.from(body);
  if (body instanceof URLSearchParams) return Buffer.from(body.toString());
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  const chunks: Buffer[] = [];
  for await (const chunk of body) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export function resetOidcConfig(): void {
  cached = null;
  caCert = undefined;
}
