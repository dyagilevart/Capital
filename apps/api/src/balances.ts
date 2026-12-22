import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "./db.js";

type Db = PrismaClient | Prisma.TransactionClient;

export async function accountBalanceMinor(
  accountId: string,
  db: Db = prisma,
  asOf?: Date,
): Promise<bigint> {
  const rows = await db.posting.findMany({
    where: {
      accountId,
      journalEntry: {
        status: "CONFIRMED",
        ...(asOf ? { occurredOn: { lte: asOf } } : {}),
      },
    },
    select: { amountMinor: true },
  });
  return rows.reduce((acc, row) => acc + row.amountMinor, 0n);
}

export async function balancesByAccount(
  db: Db = prisma,
  asOf?: Date,
): Promise<Map<string, bigint>> {
  const rows = await db.posting.findMany({
    where: {
      journalEntry: {
        status: "CONFIRMED",
        ...(asOf ? { occurredOn: { lte: asOf } } : {}),
      },
    },
    select: { accountId: true, amountMinor: true },
  });
  const map = new Map<string, bigint>();
  for (const row of rows) {
    map.set(row.accountId, (map.get(row.accountId) ?? 0n) + row.amountMinor);
  }
  return map;
}

export async function lockAccounts(db: Prisma.TransactionClient, accountIds: string[]): Promise<void> {
  const ids = [...new Set(accountIds)].sort();
  for (const id of ids) {
    await db.$queryRaw`SELECT id FROM "Account" WHERE id = ${id} FOR UPDATE`;
  }
}
