import type { OperationStatus, OperationType, Prisma } from "@prisma/client";
import {
  buildPostings,
  parseMinor,
  type OperationType as SharedOperationType,
} from "@family-capital/shared";
import { prisma } from "./db.js";
import { HttpError } from "./http.js";
import { accountBalanceMinor, lockAccounts } from "./balances.js";
import { parseDateOnly } from "./dates.js";

export interface CreateOperationInput {
  type: OperationType;
  sourceAccountId?: string | null;
  destinationAccountId?: string | null;
  amountMinor?: string;
  signedAdjustmentMinor?: string;
  currency: string;
  occurredOn: string;
  status: OperationStatus;
  comment?: string | null;
  informationSource?: string | null;
  attachmentId?: string | null;
  idempotencyKey: string;
  reversalOfId?: string | null;
}

const CAPITAL_OUT: OperationType[] = ["EXTERNAL_OUTFLOW", "FEE", "TAX"];
const NEEDS_FUNDS: OperationType[] = [
  "EXTERNAL_OUTFLOW",
  "FEE",
  "TAX",
  "INTERNAL_TRANSFER",
  "DEPOSIT_OPENING",
  "DEPOSIT_CLOSING",
];

export async function createOperation(input: CreateOperationInput) {
  const existing = await prisma.journalEntry.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    include: { postings: true },
  });
  if (existing) return existing;

  return prisma.$transaction(async (tx) => {
    const raced = await tx.journalEntry.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: { postings: true },
    });
    if (raced) return raced;

    const amountMinor =
      input.type === "BALANCE_ADJUSTMENT"
        ? absBig(parseMinor(input.signedAdjustmentMinor ?? "0"))
        : parseMinor(input.amountMinor ?? "");

    const postings = buildPostings({
      type: input.type as SharedOperationType,
      sourceAccountId: input.sourceAccountId,
      destinationAccountId: input.destinationAccountId,
      amountMinor: input.type === "BALANCE_ADJUSTMENT" ? 1n : amountMinor,
      currency: input.currency,
      signedAdjustmentMinor:
        input.type === "BALANCE_ADJUSTMENT"
          ? parseMinor(input.signedAdjustmentMinor ?? "")
          : undefined,
    });

    const accountIds = postings.map((posting) => posting.accountId);
    await lockAccounts(tx, accountIds);
    const accounts = await tx.account.findMany({ where: { id: { in: accountIds } } });
    if (accounts.length !== new Set(accountIds).size) {
      throw new HttpError(400, "ACCOUNT_NOT_FOUND", "Счёт операции не найден");
    }
    for (const account of accounts) {
      if (account.currency !== input.currency) {
        throw new HttpError(400, "CURRENCY_MISMATCH", "Валюта операции не совпадает с валютой счёта");
      }
      if (account.status === "CLOSED" || account.status === "ARCHIVED") {
        throw new HttpError(400, "ACCOUNT_CLOSED", "Нельзя проводить операции по закрытому счёту");
      }
    }

    if (input.status === "CONFIRMED" && NEEDS_FUNDS.includes(input.type) && input.sourceAccountId) {
      const balance = await accountBalanceMinor(input.sourceAccountId, tx);
      if (balance < amountMinor) {
        throw new HttpError(409, "INSUFFICIENT_FUNDS", "Недостаточно средств на счёте списания");
      }
    }

    if (input.type === "OPENING_BALANCE" && input.destinationAccountId && input.status === "CONFIRMED") {
      const balance = await accountBalanceMinor(input.destinationAccountId, tx);
      const count = await tx.posting.count({
        where: { accountId: input.destinationAccountId, journalEntry: { status: "CONFIRMED" } },
      });
      if (count > 0 || balance !== 0n) {
        throw new HttpError(
          409,
          "OPENING_EXISTS",
          "Начальный остаток можно внести только на счёт без подтверждённых проводок",
        );
      }
    }

    const entry = await tx.journalEntry.create({
      data: {
        type: input.type,
        sourceAccountId: input.sourceAccountId ?? null,
        destinationAccountId: input.destinationAccountId ?? null,
        amountMinor,
        currency: input.currency,
        occurredOn: parseDateOnly(input.occurredOn),
        status: input.status,
        comment: input.comment ?? null,
        informationSource: input.informationSource ?? null,
        attachmentId: input.attachmentId ?? null,
        idempotencyKey: input.idempotencyKey,
        reversalOfId: input.reversalOfId ?? null,
        postings: {
          create: postings.map((posting) => ({
            accountId: posting.accountId,
            amountMinor: posting.amountMinor,
            currency: posting.currency,
          })),
        },
      },
      include: { postings: true },
    });

    if (input.status === "CONFIRMED") {
      const touched = CAPITAL_OUT.includes(input.type)
        ? [input.sourceAccountId]
        : accountIds;
      for (const accountId of touched) {
        if (!accountId) continue;
        await tx.account.update({
          where: { id: accountId },
          data: { lastBalanceConfirmedAt: new Date() },
        });
      }
    }

    return entry;
  });
}

export async function reverseOperation(entryId: string, idempotencyKey: string, occurredOn: string) {
  const original = await prisma.journalEntry.findUnique({
    where: { id: entryId },
    include: { postings: true },
  });
  if (!original) throw new HttpError(404, "NOT_FOUND", "Операция не найдена");
  if (original.status !== "CONFIRMED") {
    throw new HttpError(409, "NOT_CONFIRMED", "Сторнировать можно только подтверждённую операцию");
  }
  if (original.reversedById) {
    throw new HttpError(409, "ALREADY_REVERSED", "Операция уже сторнирована");
  }

  const existing = await prisma.journalEntry.findUnique({ where: { idempotencyKey } });
  if (existing) return existing;

  return prisma.$transaction(async (tx) => {
    await lockAccounts(
      tx,
      original.postings.map((posting) => posting.accountId),
    );
    const reversal = await tx.journalEntry.create({
      data: {
        type: original.type,
        sourceAccountId: original.destinationAccountId,
        destinationAccountId: original.sourceAccountId,
        amountMinor: original.amountMinor,
        currency: original.currency,
        occurredOn: parseDateOnly(occurredOn),
        status: "CONFIRMED",
        comment: `Сторно операции ${original.id}`,
        informationSource: "reversal",
        idempotencyKey,
        reversalOfId: original.id,
        postings: {
          create: original.postings.map((posting) => ({
            accountId: posting.accountId,
            amountMinor: -posting.amountMinor,
            currency: posting.currency,
          })),
        },
      },
      include: { postings: true },
    });
    await tx.journalEntry.update({
      where: { id: original.id },
      data: { reversedById: reversal.id },
    });
    return reversal;
  });
}

export async function confirmPlanned(entryId: string) {
  return prisma.$transaction(async (tx) => {
    const entry = await tx.journalEntry.findUnique({
      where: { id: entryId },
      include: { postings: true },
    });
    if (!entry) throw new HttpError(404, "NOT_FOUND", "Операция не найдена");
    if (entry.status === "CONFIRMED") return entry;
    if (entry.status !== "PLANNED" && entry.status !== "DRAFT") {
      throw new HttpError(409, "BAD_STATUS", "Подтвердить можно только черновик или план");
    }
    await lockAccounts(
      tx,
      entry.postings.map((posting) => posting.accountId),
    );
    if (entry.sourceAccountId && NEEDS_FUNDS.includes(entry.type)) {
      const balance = await accountBalanceMinor(entry.sourceAccountId, tx);
      if (balance < entry.amountMinor) {
        throw new HttpError(409, "INSUFFICIENT_FUNDS", "Недостаточно средств на счёте списания");
      }
    }
    return tx.journalEntry.update({
      where: { id: entry.id },
      data: { status: "CONFIRMED" },
      include: { postings: true },
    });
  });
}

function absBig(value: bigint): bigint {
  return value < 0n ? -value : value;
}

export type { Prisma };
