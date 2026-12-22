import { startMockOidc } from "../../api/test/mock-oidc.js";

const mock = await startMockOidc(Number(process.env.MOCK_OIDC_PORT ?? "9020"));
console.log(`mock oidc ${mock.issuer}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void mock.close().then(() => process.exit(0));
  });
}
