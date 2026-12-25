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

const { buildApp } = await import("../src/app.js");
const { prisma } = await import("../src/db.js");
const { accountBalanceMinor, balancesByAccount } = await import("../src/balances.js");

let app: FastifyInstance;
let cookie = "";
let csrf = "";

async function resetDb() {
  await prisma.reconciliation.deleteMany();
  await prisma.posting.deleteMany();
  await prisma.journalEntry.deleteMany();
  await prisma.financialEvent.deleteMany();
  await prisma.balanceSnapshot.deleteMany();
  await prisma.account.deleteMany();
  await prisma.bank.deleteMany();
  await prisma.familyMember.deleteMany();
  await prisma.attachment.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.session.deleteMany();
  await prisma.apiToken.deleteMany();
  await prisma.user.deleteMany();
  await prisma.appSetting.deleteMany();
}

async function api(method: string, url: string, body?: unknown) {
  const response = await app.inject({
    method,
    url,
    headers: {
      cookie,
      "x-csrf-token": csrf,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    payload: body,
  });
  const json = response.body ? JSON.parse(response.body) : null;
  return { status: response.statusCode, json, headers: response.headers };
}

function cookieHeader(raw: string | string[] | undefined): string {
  const values = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return values.map((item) => item.split(";")[0]).join("; ");
}

async function setupAuth() {
  const start = await app.inject({ method: "GET", url: "/api/v1/auth/login" });
  const oidcCookie = cookieHeader(start.headers["set-cookie"]);
  const authorize = await fetch(String(start.headers.location), { redirect: "manual" });
  const callback = new URL(String(authorize.headers.get("location")));
  const finished = await app.inject({
    method: "GET",
    url: `${callback.pathname}${callback.search}`,
    headers: { cookie: oidcCookie },
  });
  cookie = cookieHeader(finished.headers["set-cookie"]);
  const status = await app.inject({ method: "GET", url: "/api/v1/auth/status", headers: { cookie } });
  csrf = status.json().csrfToken as string;
}

async function seedBase() {
  const owner = (await api("POST", "/api/v1/members", { name: "Алексей", color: "#2563eb" })).json;
  const bankA = (
    await api("POST", "/api/v1/banks", {
      name: "Северный банк",
      brandColor: "#0f766e",
      insuranceLimitMinor: "140000000",
      legalEntityId: "north",
    })
  ).json;
  const bankB = (
    await api("POST", "/api/v1/banks", {
      name: "Городской банк",
      brandColor: "#7c3aed",
      insuranceLimitMinor: "140000000",
      legalEntityId: "city",
    })
  ).json;
  const source = (
    await api("POST", "/api/v1/accounts", {
      bankId: bankA.id,
      ownerId: owner.id,
      name: "Счёт А",
      type: "SAVINGS",
      currency: "RUB",
      nominalRateBps: 1200,
      expectedIncomeMinor: "5000000",
      accruedInterestMinor: "100000",
    })
  ).json;
  const dest = (
    await api("POST", "/api/v1/accounts", {
      bankId: bankB.id,
      ownerId: owner.id,
      name: "Счёт Б",
      type: "CURRENT",
      currency: "RUB",
    })
  ).json;
  return { owner, bankA, bankB, source, dest };
}

async function capital(): Promise<bigint> {
  const accounts = await prisma.account.findMany();
  const balances = await balancesByAccount();
  return accounts.reduce((acc, account) => acc + (balances.get(account.id) ?? 0n), 0n);
}

beforeAll(async () => {
  app = await buildApp();
  await app.ready();
});

beforeEach(async () => {
  await resetDb();
  cookie = "";
  csrf = "";
  await setupAuth();
});

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
  await mockOidc.close();
});

describe("financial journal", () => {
  it("internal transfer does not change total capital", async () => {
    const { source, dest } = await seedBase();
    await api("POST", "/api/v1/operations", {
      type: "OPENING_BALANCE",
      destinationAccountId: source.id,
      amountMinor: "200000000",
      currency: "RUB",
      occurredOn: "2026-12-01",
      status: "CONFIRMED",
      idempotencyKey: "open-source-1",
    });
    const before = await capital();
    const transfer = await api("POST", "/api/v1/operations", {
      type: "INTERNAL_TRANSFER",
      sourceAccountId: source.id,
      destinationAccountId: dest.id,
      amountMinor: "100000000",
      currency: "RUB",
      occurredOn: "2026-12-02",
      status: "CONFIRMED",
      idempotencyKey: "transfer-1",
    });
    expect(transfer.status).toBe(200);
    expect(await accountBalanceMinor(source.id)).toBe(100000000n);
    expect(await accountBalanceMinor(dest.id)).toBe(100000000n);
    expect(await capital()).toBe(before);
    expect(transfer.json.postings).toHaveLength(2);
  });

  it("external inflow increases capital", async () => {
    const { source } = await seedBase();
    const before = await capital();
    await api("POST", "/api/v1/operations", {
      type: "EXTERNAL_INFLOW",
      destinationAccountId: source.id,
      amountMinor: "5000000",
      currency: "RUB",
      occurredOn: "2026-12-03",
      status: "CONFIRMED",
      idempotencyKey: "inflow-1",
    });
    expect(await capital()).toBe(before + 5000000n);
  });

  it("external outflow decreases capital", async () => {
    const { source } = await seedBase();
    await api("POST", "/api/v1/operations", {
      type: "OPENING_BALANCE",
      destinationAccountId: source.id,
      amountMinor: "5000000",
      currency: "RUB",
      occurredOn: "2026-12-01",
      status: "CONFIRMED",
      idempotencyKey: "open-out",
    });
    const before = await capital();
    await api("POST", "/api/v1/operations", {
      type: "EXTERNAL_OUTFLOW",
      sourceAccountId: source.id,
      amountMinor: "2000000",
      currency: "RUB",
      occurredOn: "2026-12-04",
      status: "CONFIRMED",
      idempotencyKey: "outflow-1",
    });
    expect(await capital()).toBe(before - 2000000n);
  });

  it("interest payout increases capital", async () => {
    const { source } = await seedBase();
    const before = await capital();
    await api("POST", "/api/v1/operations", {
      type: "INTEREST_PAYOUT",
      destinationAccountId: source.id,
      amountMinor: "150000",
      currency: "RUB",
      occurredOn: "2026-12-05",
      status: "CONFIRMED",
      idempotencyKey: "interest-1",
    });
    expect(await capital()).toBe(before + 150000n);
  });

  it("expected interest does not increase actual capital", async () => {
    const { source } = await seedBase();
    await api("POST", "/api/v1/operations", {
      type: "OPENING_BALANCE",
      destinationAccountId: source.id,
      amountMinor: "10000000",
      currency: "RUB",
      occurredOn: "2026-12-01",
      status: "CONFIRMED",
      idempotencyKey: "open-expected",
    });
    const before = await capital();
    await api("PATCH", `/api/v1/accounts/${source.id}`, { expectedIncomeMinor: "9000000" });
    expect(await capital()).toBe(before);
    expect(await accountBalanceMinor(source.id)).toBe(10000000n);
  });

  it("planned operation does not change balance", async () => {
    const { source, dest } = await seedBase();
    await api("POST", "/api/v1/operations", {
      type: "OPENING_BALANCE",
      destinationAccountId: source.id,
      amountMinor: "8000000",
      currency: "RUB",
      occurredOn: "2026-12-01",
      status: "CONFIRMED",
      idempotencyKey: "open-planned",
    });
    await api("POST", "/api/v1/operations", {
      type: "INTERNAL_TRANSFER",
      sourceAccountId: source.id,
      destinationAccountId: dest.id,
      amountMinor: "3000000",
      currency: "RUB",
      occurredOn: "2026-12-10",
      status: "PLANNED",
      idempotencyKey: "planned-1",
    });
    expect(await accountBalanceMinor(source.id)).toBe(8000000n);
    expect(await accountBalanceMinor(dest.id)).toBe(0n);
  });

  it("repeated request does not duplicate an operation", async () => {
    const { source } = await seedBase();
    const payload = {
      type: "EXTERNAL_INFLOW",
      destinationAccountId: source.id,
      amountMinor: "1000",
      currency: "RUB",
      occurredOn: "2026-12-06",
      status: "CONFIRMED",
      idempotencyKey: "same-key-1",
    };
    const first = await api("POST", "/api/v1/operations", payload);
    const second = await api("POST", "/api/v1/operations", payload);
    expect(second.json.id).toBe(first.json.id);
    expect(await prisma.journalEntry.count()).toBe(1);
    expect(await accountBalanceMinor(source.id)).toBe(1000n);
  });

  it("closing an account keeps history", async () => {
    const { source } = await seedBase();
    await api("POST", "/api/v1/operations", {
      type: "OPENING_BALANCE",
      destinationAccountId: source.id,
      amountMinor: "4000",
      currency: "RUB",
      occurredOn: "2026-12-01",
      status: "CONFIRMED",
      idempotencyKey: "open-close",
    });
    const blocked = await api("POST", `/api/v1/accounts/${source.id}/close`, {});
    expect(blocked.status).toBe(409);
    await api("POST", "/api/v1/operations", {
      type: "EXTERNAL_OUTFLOW",
      sourceAccountId: source.id,
      amountMinor: "4000",
      currency: "RUB",
      occurredOn: "2026-12-07",
      status: "CONFIRMED",
      idempotencyKey: "close-withdraw",
    });
    const closed = await api("POST", `/api/v1/accounts/${source.id}/close`, {});
    expect(closed.status).toBe(200);
    expect(await prisma.journalEntry.count()).toBe(2);
    expect(await prisma.account.findUnique({ where: { id: source.id } })).not.toBeNull();
  });

  it("bank with stale data does not disappear from the summary", async () => {
    const { bankA, source } = await seedBase();
    await api("POST", "/api/v1/operations", {
      type: "OPENING_BALANCE",
      destinationAccountId: source.id,
      amountMinor: "7000",
      currency: "RUB",
      occurredOn: "2026-11-01",
      status: "CONFIRMED",
      idempotencyKey: "open-stale",
    });
    await prisma.account.update({
      where: { id: source.id },
      data: { lastBalanceConfirmedAt: new Date("2026-01-01T00:00:00.000Z") },
    });
    const banks = await api("GET", "/api/v1/banks");
    const found = banks.json.find((bank: { id: string }) => bank.id === bankA.id);
    expect(found).toBeTruthy();
    expect(found.totalMinor).toBe("7000");
    const dash = await api("GET", "/api/v1/dashboard");
    expect(dash.json.needsReconciliation.some((row: { id: string }) => row.id === source.id)).toBe(true);
  });

  it("insurance limit is calculated per owner and legal entity", async () => {
    const owner1 = (await api("POST", "/api/v1/members", { name: "Алексей", color: "#2563eb" })).json;
    const owner2 = (await api("POST", "/api/v1/members", { name: "Мария", color: "#db2777" })).json;
    const bank = (
      await api("POST", "/api/v1/banks", {
        name: "Северный банк",
        brandColor: "#0f766e",
        insuranceLimitMinor: "140000000",
        legalEntityId: "north-legal",
      })
    ).json;
    const a1 = (
      await api("POST", "/api/v1/accounts", {
        bankId: bank.id,
        ownerId: owner1.id,
        name: "Вклад 1",
        type: "TERM_DEPOSIT",
        currency: "RUB",
        accruedInterestMinor: "0",
      })
    ).json;
    const a2 = (
      await api("POST", "/api/v1/accounts", {
        bankId: bank.id,
        ownerId: owner1.id,
        name: "Накопительный",
        type: "SAVINGS",
        currency: "RUB",
      })
    ).json;
    const a3 = (
      await api("POST", "/api/v1/accounts", {
        bankId: bank.id,
        ownerId: owner2.id,
        name: "Счёт Марии",
        type: "SAVINGS",
        currency: "RUB",
      })
    ).json;
    await api("POST", "/api/v1/operations", {
      type: "OPENING_BALANCE",
      destinationAccountId: a1.id,
      amountMinor: "100000000",
      currency: "RUB",
      occurredOn: "2026-12-01",
      status: "CONFIRMED",
      idempotencyKey: "ins-open-1",
    });
    await api("POST", "/api/v1/operations", {
      type: "OPENING_BALANCE",
      destinationAccountId: a2.id,
      amountMinor: "50000000",
      currency: "RUB",
      occurredOn: "2026-12-01",
      status: "CONFIRMED",
      idempotencyKey: "ins-open-2",
    });
    await api("POST", "/api/v1/operations", {
      type: "OPENING_BALANCE",
      destinationAccountId: a3.id,
      amountMinor: "50000000",
      currency: "RUB",
      occurredOn: "2026-12-01",
      status: "CONFIRMED",
      idempotencyKey: "ins-open-3",
    });
    const insurance = await api("GET", "/api/v1/insurance");
    const g1 = insurance.json.find((row: { ownerId: string }) => row.ownerId === owner1.id);
    const g2 = insurance.json.find((row: { ownerId: string }) => row.ownerId === owner2.id);
    expect(g1.currentBaseMinor).toBe("150000000");
    expect(g1.currentExcessMinor).toBe("10000000");
    expect(g2.currentExcessMinor).toBe("0");
  });

  it("balance reconciliation keeps correction history", async () => {
    const { source } = await seedBase();
    await api("POST", "/api/v1/operations", {
      type: "OPENING_BALANCE",
      destinationAccountId: source.id,
      amountMinor: "10000",
      currency: "RUB",
      occurredOn: "2026-12-01",
      status: "CONFIRMED",
      idempotencyKey: "open-recon",
    });
    const preview = await api("POST", "/api/v1/reconciliations", {
      accountId: source.id,
      actualBalanceMinor: "12000",
      createAdjustment: false,
      idempotencyKey: "recon-preview",
      occurredOn: "2026-12-08",
    });
    expect(preview.json.needsReason).toBe(true);
    expect(await accountBalanceMinor(source.id)).toBe(10000n);

    const saved = await api("POST", "/api/v1/reconciliations", {
      accountId: source.id,
      actualBalanceMinor: "12000",
      reason: "Банк начислил проценты",
      createAdjustment: true,
      idempotencyKey: "recon-fix",
      occurredOn: "2026-12-08",
    });
    expect(saved.status).toBe(200);
    expect(await accountBalanceMinor(source.id)).toBe(12000n);
    const history = await api("GET", "/api/v1/reconciliations");
    expect(history.json).toHaveLength(1);
    expect(history.json[0].discrepancyMinor).toBe("2000");
    expect(history.json[0].reason).toBe("Банк начислил проценты");
    expect(history.json[0].adjustmentEntryId).toBeTruthy();
  });

  it("parallel transfers do not break balance integrity", async () => {
    const { source, dest } = await seedBase();
    await api("POST", "/api/v1/operations", {
      type: "OPENING_BALANCE",
      destinationAccountId: source.id,
      amountMinor: "100000",
      currency: "RUB",
      occurredOn: "2026-12-01",
      status: "CONFIRMED",
      idempotencyKey: "open-parallel",
    });
    const jobs = Array.from({ length: 8 }, (_, index) =>
      api("POST", "/api/v1/operations", {
        type: "INTERNAL_TRANSFER",
        sourceAccountId: source.id,
        destinationAccountId: dest.id,
        amountMinor: "10000",
        currency: "RUB",
        occurredOn: "2026-12-09",
        status: "CONFIRMED",
        idempotencyKey: `parallel-${index}`,
      }),
    );
    const results = await Promise.all(jobs);
    const ok = results.filter((row) => row.status === 200);
    const rejected = results.filter((row) => row.status === 409);
    expect(ok.length + rejected.length).toBe(8);
    const sourceBalance = await accountBalanceMinor(source.id);
    const destBalance = await accountBalanceMinor(dest.id);
    expect(sourceBalance + destBalance).toBe(100000n);
    expect(sourceBalance >= 0n).toBe(true);
    expect(destBalance).toBe(BigInt(ok.length) * 10000n);
  });

  it("export and restore of a backup preserve financial state", async () => {
    const { source, dest } = await seedBase();
    await api("POST", "/api/v1/operations", {
      type: "OPENING_BALANCE",
      destinationAccountId: source.id,
      amountMinor: "200000000",
      currency: "RUB",
      occurredOn: "2026-12-01",
      status: "CONFIRMED",
      idempotencyKey: "bak-open",
    });
    await api("POST", "/api/v1/operations", {
      type: "INTERNAL_TRANSFER",
      sourceAccountId: source.id,
      destinationAccountId: dest.id,
      amountMinor: "40000000",
      currency: "RUB",
      occurredOn: "2026-12-02",
      status: "CONFIRMED",
      idempotencyKey: "bak-transfer",
    });
    const beforeSource = await accountBalanceMinor(source.id);
    const beforeDest = await accountBalanceMinor(dest.id);
    const backup = await api("GET", "/api/v1/backup");
    expect(backup.json.checksum).toBeTruthy();

    await prisma.posting.deleteMany();
    await prisma.journalEntry.deleteMany();
    expect(await accountBalanceMinor(source.id)).toBe(0n);

    const preview = await api("POST", "/api/v1/backup/preview", backup.json);
    expect(preview.status).toBe(200);
    const restored = await api("POST", "/api/v1/backup/restore", backup.json);
    expect(restored.status).toBe(200);
    expect(await accountBalanceMinor(source.id)).toBe(beforeSource);
    expect(await accountBalanceMinor(dest.id)).toBe(beforeDest);

    const tampered = { ...backup.json, checksum: "00" };
    const bad = await api("POST", "/api/v1/backup/restore", tampered);
    expect(bad.status).toBe(400);
  });
});
