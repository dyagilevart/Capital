import { prisma } from "./db.js";
import { createOperation } from "./journal-service.js";

async function main() {
  if (process.env.ENABLE_DEMO_SEED !== "true") {
    throw new Error("Демо-данные включаются только при ENABLE_DEMO_SEED=true");
  }

  const memberCount = await prisma.familyMember.count();
  if (memberCount > 0) {
    throw new Error("База уже содержит данные. Демо-seed не перезаписывает учёт.");
  }

  const alex = await prisma.familyMember.create({
    data: { name: "Алексей", color: "#2563eb", avatar: "А" },
  });
  const maria = await prisma.familyMember.create({
    data: { name: "Мария", color: "#db2777", avatar: "М" },
  });

  const north = await prisma.bank.create({
    data: {
      name: "Северный банк",
      brandColor: "#0f766e",
      insuranceLimitMinor: 140_000_000n,
      legalEntityId: "north-bank",
      website: "https://example.invalid/north",
      comment: "Синтетический банк для демонстрации",
      status: "ACTIVE",
    },
  });
  const city = await prisma.bank.create({
    data: {
      name: "Городской банк",
      brandColor: "#7c3aed",
      insuranceLimitMinor: 140_000_000n,
      legalEntityId: "city-bank",
      status: "ACTIVE",
    },
  });
  await prisma.bank.create({
    data: {
      name: "Банк на подключении",
      brandColor: "#b45309",
      insuranceLimitMinor: 140_000_000n,
      legalEntityId: "pending-bank",
      status: "PENDING",
      comment: "Счетов пока нет, банк остаётся в реестре",
    },
  });

  const northSave = await prisma.account.create({
    data: {
      bankId: north.id,
      ownerId: alex.id,
      name: "Накопительный Северный",
      type: "SAVINGS",
      currency: "RUB",
      nominalRateBps: 1600,
      depositInsurance: true,
      status: "ACTIVE",
    },
  });
  const northDeposit = await prisma.account.create({
    data: {
      bankId: north.id,
      ownerId: alex.id,
      name: "Вклад 3 месяца",
      type: "TERM_DEPOSIT",
      currency: "RUB",
      nominalRateBps: 1800,
      openDate: new Date("2026-11-01"),
      endDate: new Date("2027-02-01"),
      nextPayoutDate: new Date("2027-02-01"),
      expectedIncomeMinor: 4_500_000n,
      accruedInterestMinor: 1_200_000n,
      depositInsurance: true,
      status: "ACTIVE",
    },
  });
  const citySave = await prisma.account.create({
    data: {
      bankId: city.id,
      ownerId: maria.id,
      name: "Накопительный Марии",
      type: "SAVINGS",
      currency: "RUB",
      nominalRateBps: 1500,
      depositInsurance: true,
      status: "ACTIVE",
    },
  });
  const cash = await prisma.account.create({
    data: {
      ownerId: alex.id,
      name: "Наличные",
      type: "CASH",
      currency: "RUB",
      depositInsurance: false,
      status: "ACTIVE",
    },
  });

  await createOperation({
    type: "OPENING_BALANCE",
    destinationAccountId: northSave.id,
    amountMinor: "200000000",
    currency: "RUB",
    occurredOn: "2026-12-01",
    status: "CONFIRMED",
    comment: "Синтетический начальный остаток",
    informationSource: "demo",
    idempotencyKey: "demo-open-north-save",
  });
  await createOperation({
    type: "INTERNAL_TRANSFER",
    sourceAccountId: northSave.id,
    destinationAccountId: northDeposit.id,
    amountMinor: "100000000",
    currency: "RUB",
    occurredOn: "2026-12-02",
    status: "CONFIRMED",
    comment: "Размещение во вклад",
    informationSource: "demo",
    idempotencyKey: "demo-transfer-deposit",
  });
  await createOperation({
    type: "OPENING_BALANCE",
    destinationAccountId: citySave.id,
    amountMinor: "80000000",
    currency: "RUB",
    occurredOn: "2026-12-01",
    status: "CONFIRMED",
    informationSource: "demo",
    idempotencyKey: "demo-open-city",
  });
  await createOperation({
    type: "OPENING_BALANCE",
    destinationAccountId: cash.id,
    amountMinor: "15000000",
    currency: "RUB",
    occurredOn: "2026-12-01",
    status: "CONFIRMED",
    informationSource: "demo",
    idempotencyKey: "demo-open-cash",
  });
  await createOperation({
    type: "INTEREST_PAYOUT",
    destinationAccountId: citySave.id,
    amountMinor: "1000000",
    currency: "RUB",
    occurredOn: "2026-12-15",
    status: "CONFIRMED",
    comment: "Синтетическая выплата процентов",
    informationSource: "demo",
    idempotencyKey: "demo-interest-city",
  });
  await createOperation({
    type: "INTERNAL_TRANSFER",
    sourceAccountId: northSave.id,
    destinationAccountId: citySave.id,
    amountMinor: "10000000",
    currency: "RUB",
    occurredOn: "2026-12-20",
    status: "PLANNED",
    comment: "Плановый перевод",
    informationSource: "demo",
    idempotencyKey: "demo-planned-transfer",
  });

  console.log("Синтетические демо-данные загружены");
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
