import type { Account, Bank, FamilyMember, JournalEntry, Posting, Reconciliation } from "@prisma/client";
import { formatDateOnly } from "./dates.js";

export function memberDto(member: FamilyMember) {
  return {
    id: member.id,
    name: member.name,
    color: member.color,
    avatar: member.avatar,
    isActive: member.isActive,
  };
}

export function bankDto(bank: Bank) {
  return {
    id: bank.id,
    name: bank.name,
    logo: bank.logo,
    brandColor: bank.brandColor,
    insuranceLimitMinor: bank.insuranceLimitMinor.toString(),
    legalEntityId: bank.legalEntityId,
    website: bank.website,
    comment: bank.comment,
    status: bank.status,
  };
}

export function accountDto(account: Account, balanceMinor: bigint) {
  return {
    id: account.id,
    bankId: account.bankId,
    ownerId: account.ownerId,
    name: account.name,
    type: account.type,
    currency: account.currency,
    balanceMinor: balanceMinor.toString(),
    lastBalanceConfirmedAt: account.lastBalanceConfirmedAt?.toISOString() ?? null,
    openDate: formatDateOnly(account.openDate),
    endDate: formatDateOnly(account.endDate),
    nominalRateBps: account.nominalRateBps,
    effectiveYieldBps: account.effectiveYieldBps,
    interestAccrual: account.interestAccrual,
    interestPayoutFrequency: account.interestPayoutFrequency,
    nextPayoutDate: formatDateOnly(account.nextPayoutDate),
    topUpAllowed: account.topUpAllowed,
    topUpUntil: formatDateOnly(account.topUpUntil),
    partialWithdrawalAllowed: account.partialWithdrawalAllowed,
    earlyClosureTerms: account.earlyClosureTerms,
    bonusRateConditions: account.bonusRateConditions,
    bonusRateEndsOn: formatDateOnly(account.bonusRateEndsOn),
    autoRenewal: account.autoRenewal,
    accruedInterestMinor: account.accruedInterestMinor.toString(),
    expectedIncomeMinor: account.expectedIncomeMinor.toString(),
    depositInsurance: account.depositInsurance,
    comment: account.comment,
    status: account.status,
  };
}

export function operationDto(entry: JournalEntry & { postings?: Posting[] }) {
  return {
    id: entry.id,
    type: entry.type,
    sourceAccountId: entry.sourceAccountId,
    destinationAccountId: entry.destinationAccountId,
    amountMinor: entry.amountMinor.toString(),
    currency: entry.currency,
    occurredOn: formatDateOnly(entry.occurredOn),
    createdAt: entry.createdAt.toISOString(),
    status: entry.status,
    comment: entry.comment,
    informationSource: entry.informationSource,
    attachmentId: entry.attachmentId,
    idempotencyKey: entry.idempotencyKey,
    reversalOfId: entry.reversalOfId,
    reversedById: entry.reversedById,
    postings: entry.postings?.map((posting) => ({
      id: posting.id,
      accountId: posting.accountId,
      amountMinor: posting.amountMinor.toString(),
      currency: posting.currency,
    })),
  };
}

export function reconciliationDto(row: Reconciliation) {
  return {
    id: row.id,
    accountId: row.accountId,
    calculatedMinor: row.calculatedMinor.toString(),
    actualMinor: row.actualMinor.toString(),
    discrepancyMinor: row.discrepancyMinor.toString(),
    reason: row.reason,
    adjustmentEntryId: row.adjustmentEntryId,
    createdAt: row.createdAt.toISOString(),
  };
}
