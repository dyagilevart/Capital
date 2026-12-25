import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash, createSign, generateKeyPairSync, randomBytes } from "node:crypto";

export interface MockOidc {
  issuer: string;
  clientId: string;
  clientSecret: string;
  close: () => Promise<void>;
}

interface PendingCode {
  nonce: string;
  challenge: string;
  redirectUri: string;
  sub: string;
  username: string;
}

export async function startMockOidc(port = 0): Promise<MockOidc> {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" });
  const clientId = "family-capital-test";
  const clientSecret = "family-capital-test-secret";
  const codes = new Map<string, PendingCode>();

  const server = createServer(async (req, res) => {
    try {
      const issuer = `http://127.0.0.1:${addressPort(server)}`;
      const url = new URL(req.url ?? "/", issuer);
      if (req.method === "GET" && url.pathname === "/.well-known/openid-configuration") {
        return json(res, {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          userinfo_endpoint: `${issuer}/userinfo`,
          jwks_uri: `${issuer}/jwks`,
          response_types_supported: ["code"],
          subject_types_supported: ["public"],
          id_token_signing_alg_values_supported: ["RS256"],
          code_challenge_methods_supported: ["S256"],
        });
      }
      if (req.method === "GET" && url.pathname === "/jwks") {
        return json(res, { keys: [{ ...jwk, kid: "mock", use: "sig", alg: "RS256" }] });
      }
      if (req.method === "GET" && url.pathname === "/authorize") {
        const redirectUri = url.searchParams.get("redirect_uri") ?? "";
        const state = url.searchParams.get("state") ?? "";
        const nonce = url.searchParams.get("nonce") ?? "";
        const challenge = url.searchParams.get("code_challenge") ?? "";
        if (url.searchParams.get("client_id") !== clientId || !redirectUri || !state || !nonce || !challenge) {
          res.statusCode = 400;
          res.end("invalid authorize request");
          return;
        }
        const code = randomBytes(16).toString("hex");
        codes.set(code, {
          nonce,
          challenge,
          redirectUri,
          sub: "authentik-user-1",
          username: "walter",
        });
        const next = new URL(redirectUri);
        next.searchParams.set("code", code);
        next.searchParams.set("state", state);
        res.statusCode = 302;
        res.setHeader("location", next.href);
        res.end();
        return;
      }
      if (req.method === "POST" && url.pathname === "/token") {
        const body = new URLSearchParams(await readBody(req));
        const pending = codes.get(body.get("code") ?? "");
        const secret = body.get("client_secret") || basicSecret(req);
        const verifier = body.get("code_verifier") ?? "";
        const challenge = createHash("sha256").update(verifier).digest("base64url");
        if (
          !pending ||
          body.get("client_id") !== clientId ||
          secret !== clientSecret ||
          body.get("redirect_uri") !== pending.redirectUri ||
          challenge !== pending.challenge
        ) {
          res.statusCode = 400;
          return json(res, { error: "invalid_grant" });
        }
        codes.delete(body.get("code") ?? "");
        const now = Math.floor(Date.now() / 1000);
        const idToken = signJwt(privateKey, {
          iss: issuer,
          aud: clientId,
          sub: pending.sub,
          nonce: pending.nonce,
          iat: now,
          exp: now + 300,
          preferred_username: pending.username,
        });
        return json(res, {
          access_token: `access-${pending.sub}`,
          token_type: "Bearer",
          expires_in: 300,
          id_token: idToken,
        });
      }
      if (req.method === "GET" && url.pathname === "/userinfo") {
        const auth = req.headers.authorization ?? "";
        if (auth !== "Bearer access-authentik-user-1") {
          res.statusCode = 401;
          res.end();
          return;
        }
        return json(res, {
          sub: "authentik-user-1",
          preferred_username: "walter",
          name: "Walter",
        });
      }
      res.statusCode = 404;
      res.end();
    } catch (error) {
      res.statusCode = 500;
      res.end(error instanceof Error ? error.message : "mock error");
    }
  });

  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const issuer = `http://127.0.0.1:${addressPort(server)}`;
  return {
    issuer,
    clientId,
    clientSecret,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

function addressPort(server: ReturnType<typeof createServer>): number {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("mock oidc is not listening");
  return address.port;
}

function json(res: ServerResponse, body: unknown): void {
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function basicSecret(req: IncomingMessage): string {
  const header = req.headers.authorization ?? "";
  if (!header.startsWith("Basic ")) return "";
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  return decoded.split(":")[1] ?? "";
}

function signJwt(privateKey: ReturnType<typeof generateKeyPairSync>["privateKey"], claims: object): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "mock" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${signer.sign(privateKey).toString("base64url")}`;
}
