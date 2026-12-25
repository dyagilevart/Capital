import { BACKUP_SCHEMA_VERSION } from "@family-capital/shared";
import type { Prisma } from "@prisma/client";
import { prisma } from "./db.js";
import { canonicalJson, sha256 } from "./crypto.js";
import { HttpError } from "./http.js";
import { balancesByAccount } from "./balances.js";

export async function exportBackup() {
  const data = await collectFinancialState();
  const exportedAt = new Date().toISOString();
  const body = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt,
    data,
  };
  const checksum = sha256(canonicalJson(body));
  return { ...body, checksum };
}

export function verifyBackup(payload: unknown): {
  schemaVersion: string;
  exportedAt: string;
  checksum: string;
  data: FinancialState;
} {
  if (!payload || typeof payload !== "object") {
    throw new HttpError(400, "BACKUP_INVALID", "Файл резервной копии повреждён");
  }
  const record = payload as Record<string, unknown>;
  if (record.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw new HttpError(400, "BACKUP_VERSION", "Версия резервной копии не поддерживается");
  }
  if (typeof record.checksum !== "string" || typeof record.exportedAt !== "string") {
    throw new HttpError(400, "BACKUP_INVALID", "В копии нет контрольной суммы");
  }
  const body = {
    schemaVersion: record.schemaVersion,
    exportedAt: record.exportedAt,
    data: record.data,
  };
  const checksum = sha256(canonicalJson(body));
  if (checksum !== record.checksum) {
    throw new HttpError(400, "BACKUP_CHECKSUM", "Контрольная сумма резервной копии не совпала");
  }
  return {
    schemaVersion: record.schemaVersion,
    exportedAt: record.exportedAt,
    checksum,
    data: record.data as FinancialState,
  };
}

export async function previewBackup(payload: unknown) {
  const verified = verifyBackup(payload);
  const balances = summarizeBalances(verified.data);
  return {
    schemaVersion: verified.schemaVersion,
    exportedAt: verified.exportedAt,
    checksum: verified.checksum,
    counts: {
      familyMembers: verified.data.familyMembers.length,
      banks: verified.data.banks.length,
      accounts: verified.data.accounts.length,
      operations: verified.data.journalEntries.length,
      postings: verified.data.postings.length,
      reconciliations: verified.data.reconciliations.length,
    },
    capitalByCurrency: balances,
  };
}

export async function restoreBackup(payload: unknown) {
  const verified = verifyBackup(payload);
  const data = verified.data;
  await prisma.$transaction(async (tx) => {
    await tx.reconciliation.deleteMany();
    await tx.posting.deleteMany();
    await tx.journalEntry.deleteMany();
    await tx.financialEvent.deleteMany();
    await tx.balanceSnapshot.deleteMany();
    await tx.account.deleteMany();
    await tx.bank.deleteMany();
    await tx.familyMember.deleteMany();
    await tx.attachment.deleteMany();

    if (data.familyMembers.length) {
      await tx.familyMember.createMany({ data: data.familyMembers });
    }
    if (data.banks.length) {
      await tx.bank.createMany({
        data: data.banks.map((bank) => ({
          ...bank,
          insuranceLimitMinor: BigInt(bank.insuranceLimitMinor),
        })),
      });
    }
    if (data.accounts.length) {
      await tx.account.createMany({
        data: data.accounts.map((account) => ({
          ...(account as unknown as Prisma.AccountCreateManyInput),
          accruedInterestMinor: BigInt(account.accruedInterestMinor),
          expectedIncomeMinor: BigInt(account.expectedIncomeMinor),
          lastBalanceConfirmedAt: account.lastBalanceConfirmedAt
            ? new Date(account.lastBalanceConfirmedAt)
            : null,
          openDate: account.openDate ? new Date(account.openDate) : null,
          endDate: account.endDate ? new Date(account.endDate) : null,
          nextPayoutDate: account.nextPayoutDate ? new Date(account.nextPayoutDate) : null,
          topUpUntil: account.topUpUntil ? new Date(account.topUpUntil) : null,
          bonusRateEndsOn: account.bonusRateEndsOn ? new Date(account.bonusRateEndsOn) : null,
        })),
      });
    }
    if (data.attachments.length) {
      await tx.attachment.createMany({ data: data.attachments });
    }
    if (data.journalEntries.length) {
      await tx.journalEntry.createMany({
        data: data.journalEntries.map((entry) => ({
          ...(entry as unknown as Prisma.JournalEntryCreateManyInput),
          amountMinor: BigInt(entry.amountMinor),
          occurredOn: new Date(entry.occurredOn),
          createdAt: new Date(entry.createdAt),
          reversalOfId: null,
        })),
      });
      for (const entry of data.journalEntries) {
        if (!entry.reversalOfId) continue;
        await tx.journalEntry.update({
          where: { id: entry.id },
          data: { reversalOfId: entry.reversalOfId },
        });
      }
    }
    if (data.postings.length) {
      await tx.posting.createMany({
        data: data.postings.map((posting) => ({
          ...posting,
          amountMinor: BigInt(posting.amountMinor),
        })),
      });
    }
    if (data.reconciliations.length) {
      await tx.reconciliation.createMany({
        data: data.reconciliations.map((row) => ({
          ...row,
          calculatedMinor: BigInt(row.calculatedMinor),
          actualMinor: BigInt(row.actualMinor),
          discrepancyMinor: BigInt(row.discrepancyMinor),
          createdAt: new Date(row.createdAt),
        })),
      });
    }
    if (data.events.length) {
      await tx.financialEvent.createMany({
        data: data.events.map((event) => ({
          ...(event as unknown as Prisma.FinancialEventCreateManyInput),
          occursOn: new Date(event.occursOn),
          createdAt: new Date(event.createdAt),
        })),
      });
    }
    if (data.settings.length) {
      for (const setting of data.settings) {
        await tx.appSetting.upsert({
          where: { key: setting.key },
          create: setting,
          update: { value: setting.value },
        });
      }
    }
  });

  const live = await balancesByAccount();
  const expected = new Map<string, bigint>();
  for (const posting of data.postings) {
    const entry = data.journalEntries.find((item) => item.id === posting.journalEntryId);
    if (entry?.status !== "CONFIRMED") continue;
    expected.set(posting.accountId, (expected.get(posting.accountId) ?? 0n) + BigInt(posting.amountMinor));
  }
  for (const [accountId, amount] of expected) {
    if ((live.get(accountId) ?? 0n) !== amount) {
      throw new HttpError(500, "RESTORE_MISMATCH", "После восстановления остатки не совпали с копией");
    }
  }
  return { restored: true, checksum: verified.checksum };
}

interface FinancialState {
  familyMembers: Array<{
    id: string;
    name: string;
    color: string;
    avatar: string | null;
    isActive: boolean;
    createdAt: string;
  }>;
  banks: Array<{
    id: string;
    name: string;
    logo: string | null;
    brandColor: string;
    insuranceLimitMinor: string;
    legalEntityId: string;
    website: string | null;
    comment: string | null;
    status: "ACTIVE" | "PENDING" | "ARCHIVED";
    createdAt: string;
  }>;
  accounts: Array<Record<string, unknown> & {
    id: string;
    accruedInterestMinor: string;
    expectedIncomeMinor: string;
    lastBalanceConfirmedAt: string | null;
    openDate: string | null;
    endDate: string | null;
    nextPayoutDate: string | null;
    topUpUntil: string | null;
    bonusRateEndsOn: string | null;
  }>;
  journalEntries: Array<{
    id: string;
    type: string;
    sourceAccountId: string | null;
    destinationAccountId: string | null;
    amountMinor: string;
    currency: string;
    occurredOn: string;
    createdAt: string;
    status: string;
    comment: string | null;
    informationSource: string | null;
    attachmentId: string | null;
    idempotencyKey: string;
    reversalOfId: string | null;
    reversedById: string | null;
  }>;
  postings: Array<{
    id: string;
    journalEntryId: string;
    accountId: string;
    amountMinor: string;
    currency: string;
  }>;
  reconciliations: Array<{
    id: string;
    accountId: string;
    calculatedMinor: string;
    actualMinor: string;
    discrepancyMinor: string;
    reason: string | null;
    adjustmentEntryId: string | null;
    createdAt: string;
  }>;
  events: Array<{
    id: string;
    type: string;
    title: string;
    occursOn: string;
    accountId: string | null;
    bankId: string | null;
    comment: string | null;
    origin: string;
    createdAt: string;
  }>;
  attachments: Array<{
    id: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
    storageKey: string;
    createdAt: string;
  }>;
  settings: Array<{ key: string; value: string }>;
}

async function collectFinancialState(): Promise<FinancialState> {
  const [familyMembers, banks, accounts, journalEntries, postings, reconciliations, events, attachments, settings] =
    await Promise.all([
      prisma.familyMember.findMany({ orderBy: { id: "asc" } }),
      prisma.bank.findMany({ orderBy: { id: "asc" } }),
      prisma.account.findMany({ orderBy: { id: "asc" } }),
      prisma.journalEntry.findMany({ orderBy: { id: "asc" } }),
      prisma.posting.findMany({ orderBy: { id: "asc" } }),
      prisma.reconciliation.findMany({ orderBy: { id: "asc" } }),
      prisma.financialEvent.findMany({ orderBy: { id: "asc" } }),
      prisma.attachment.findMany({ orderBy: { id: "asc" } }),
      prisma.appSetting.findMany({ orderBy: { key: "asc" } }),
    ]);

  return {
    familyMembers: familyMembers.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
    })),
    banks: banks.map((row) => ({
      ...row,
      insuranceLimitMinor: row.insuranceLimitMinor.toString(),
      createdAt: row.createdAt.toISOString(),
    })),
    accounts: accounts.map((row) => ({
      id: row.id,
      bankId: row.bankId,
      ownerId: row.ownerId,
      name: row.name,
      type: row.type,
      currency: row.currency,
      lastBalanceConfirmedAt: row.lastBalanceConfirmedAt?.toISOString() ?? null,
      openDate: row.openDate?.toISOString() ?? null,
      endDate: row.endDate?.toISOString() ?? null,
      nominalRateBps: row.nominalRateBps,
      effectiveYieldBps: row.effectiveYieldBps,
      interestAccrual: row.interestAccrual,
      interestPayoutFrequency: row.interestPayoutFrequency,
      nextPayoutDate: row.nextPayoutDate?.toISOString() ?? null,
      topUpUntil: row.topUpUntil?.toISOString() ?? null,
      partialWithdrawalAllowed: row.partialWithdrawalAllowed,
      earlyClosureTerms: row.earlyClosureTerms,
      bonusRateConditions: row.bonusRateConditions,
      bonusRateEndsOn: row.bonusRateEndsOn?.toISOString() ?? null,
      autoRenewal: row.autoRenewal,
      accruedInterestMinor: row.accruedInterestMinor.toString(),
      expectedIncomeMinor: row.expectedIncomeMinor.toString(),
      depositInsurance: row.depositInsurance,
      comment: row.comment,
      status: row.status,
      topUpAllowed: row.topUpAllowed,
      createdAt: row.createdAt.toISOString(),
    })),
    journalEntries: journalEntries.map((row) => ({
      id: row.id,
      type: row.type,
      sourceAccountId: row.sourceAccountId,
      destinationAccountId: row.destinationAccountId,
      amountMinor: row.amountMinor.toString(),
      currency: row.currency,
      occurredOn: row.occurredOn.toISOString(),
      createdAt: row.createdAt.toISOString(),
      status: row.status,
      comment: row.comment,
      informationSource: row.informationSource,
      attachmentId: row.attachmentId,
      idempotencyKey: row.idempotencyKey,
      reversalOfId: row.reversalOfId,
      reversedById: row.reversedById,
    })),
    postings: postings.map((row) => ({
      id: row.id,
      journalEntryId: row.journalEntryId,
      accountId: row.accountId,
      amountMinor: row.amountMinor.toString(),
      currency: row.currency,
    })),
    reconciliations: reconciliations.map((row) => ({
      id: row.id,
      accountId: row.accountId,
      calculatedMinor: row.calculatedMinor.toString(),
      actualMinor: row.actualMinor.toString(),
      discrepancyMinor: row.discrepancyMinor.toString(),
      reason: row.reason,
      adjustmentEntryId: row.adjustmentEntryId,
      createdAt: row.createdAt.toISOString(),
    })),
    events: events.map((row) => ({
      id: row.id,
      type: row.type,
      title: row.title,
      occursOn: row.occursOn.toISOString(),
      accountId: row.accountId,
      bankId: row.bankId,
      comment: row.comment,
      origin: row.origin,
      createdAt: row.createdAt.toISOString(),
    })),
    attachments: attachments.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
    })),
    settings,
  };
}

function summarizeBalances(data: FinancialState) {
  const confirmed = new Set(
    data.journalEntries.filter((entry) => entry.status === "CONFIRMED").map((entry) => entry.id),
  );
  const byAccount = new Map<string, bigint>();
  for (const posting of data.postings) {
    if (!confirmed.has(posting.journalEntryId)) continue;
    byAccount.set(
      posting.accountId,
      (byAccount.get(posting.accountId) ?? 0n) + BigInt(posting.amountMinor),
    );
  }
  const byCurrency = new Map<string, bigint>();
  for (const account of data.accounts) {
    const currency = String(account.currency);
    byCurrency.set(currency, (byCurrency.get(currency) ?? 0n) + (byAccount.get(account.id) ?? 0n));
  }
  return [...byCurrency.entries()].map(([currency, amountMinor]) => ({
    currency,
    amountMinor: amountMinor.toString(),
  }));
}
