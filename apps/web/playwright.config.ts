import { defineConfig } from "@playwright/test";

const webPort = 5174;
const apiPort = 3011;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: `http://127.0.0.1:${webPort}`,
    permissions: ["clipboard-read", "clipboard-write"],
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "pnpm --filter @family-capital/api exec tsx ../web/e2e/mock-oidc.ts",
      url: "http://127.0.0.1:9020/.well-known/openid-configuration",
      reuseExistingServer: false,
      timeout: 30_000,
      cwd: "../..",
      env: {
        ...process.env,
        MOCK_OIDC_PORT: "9020",
      },
    },
    {
      command: "bash apps/web/e2e/prepare-db.sh && pnpm --filter @family-capital/api exec tsx src/index.ts",
      url: `http://127.0.0.1:${apiPort}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      cwd: "../..",
      env: {
        ...process.env,
        NODE_ENV: "test",
        HOST: "127.0.0.1",
        API_PORT: String(apiPort),
        WEB_ORIGIN: `http://127.0.0.1:${webPort}`,
        DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:5432/family_capital_e2e",
        SESSION_SECRET: "e2e-session-secret-value-32chars",
        UPLOAD_DIR: "./data/e2e-uploads",
        COOKIE_SECURE: "false",
        AUTHENTIK_ISSUER: "http://127.0.0.1:9020",
        AUTHENTIK_CLIENT_ID: "family-capital-test",
        AUTHENTIK_CLIENT_SECRET: "family-capital-test-secret",
        AUTHENTIK_REDIRECT_URI: `http://127.0.0.1:${webPort}/api/v1/auth/callback`,
        AUTH_DEV_LOGIN: "false",
      },
    },
    {
      command: "pnpm --filter @family-capital/web exec vite --host 127.0.0.1 --port 5174",
      url: `http://127.0.0.1:${webPort}`,
      reuseExistingServer: false,
      timeout: 60_000,
      cwd: "../..",
      env: {
        ...process.env,
        WEB_PORT: String(webPort),
        API_PROXY: `http://127.0.0.1:${apiPort}`,
      },
    },
  ],
});
