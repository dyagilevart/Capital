import { describe, expect, it } from "vitest";

process.env.DATABASE_URL ??= "postgresql://postgres:postgres@127.0.0.1:5432/family_capital_test";
process.env.SESSION_SECRET ??= "test-session-secret-value-32chars";

const { authentikFallbackMetadata } = await import("../src/oidc.js");

describe("authentik fallback metadata", () => {
  it("builds endpoints from the public Authentik issuer", () => {
    const issuer = new URL("https://auth.dyagilev.moscow/application/o/family-capital/");
    expect(authentikFallbackMetadata(issuer)).toEqual({
      issuer: "https://auth.dyagilev.moscow/application/o/family-capital/",
      authorization_endpoint: "https://auth.dyagilev.moscow/application/o/authorize/",
      token_endpoint: "https://auth.dyagilev.moscow/application/o/token/",
      userinfo_endpoint: "https://auth.dyagilev.moscow/application/o/userinfo/",
      jwks_uri: "https://auth.dyagilev.moscow/application/o/family-capital/jwks/",
    });
  });
});
