import { assertPositiveMinor, type MinorUnits } from "./money.js";
import type { OperationType } from "./enums.js";

export interface PostingDraft {
  accountId: string;
  amountMinor: MinorUnits;
  currency: string;
}

export interface OperationDraft {
  type: OperationType;
  sourceAccountId?: string | null;
  destinationAccountId?: string | null;
  amountMinor: MinorUnits;
  currency: string;
  /** Только для BALANCE_ADJUSTMENT: знаковая сумма корректировки. */
  signedAdjustmentMinor?: MinorUnits;
}

export function buildPostings(draft: OperationDraft): PostingDraft[] {
  const { type, currency } = draft;

  if (type === "BALANCE_ADJUSTMENT") {
    const accountId = draft.destinationAccountId ?? draft.sourceAccountId;
    const signed = draft.signedAdjustmentMinor;
    if (!accountId || signed === undefined || signed === 0n) {
      throw new Error("Корректировка требует счёт и ненулевую сумму расхождения");
    }
    return [{ accountId, amountMinor: signed, currency }];
  }

  assertPositiveMinor(draft.amountMinor);

  switch (type) {
    case "EXTERNAL_INFLOW":
    case "INTEREST_PAYOUT":
    case "OPENING_BALANCE": {
      if (!draft.destinationAccountId) {
        throw new Error("Нужен счёт зачисления");
      }
      return [{ accountId: draft.destinationAccountId, amountMinor: draft.amountMinor, currency }];
    }
    case "EXTERNAL_OUTFLOW":
    case "FEE":
    case "TAX": {
      if (!draft.sourceAccountId) {
        throw new Error("Нужен счёт списания");
      }
      return [{ accountId: draft.sourceAccountId, amountMinor: -draft.amountMinor, currency }];
    }
    case "INTERNAL_TRANSFER":
    case "DEPOSIT_OPENING":
    case "DEPOSIT_CLOSING": {
      if (!draft.sourceAccountId || !draft.destinationAccountId) {
        throw new Error("Перевод требует счёт списания и счёт зачисления");
      }
      if (draft.sourceAccountId === draft.destinationAccountId) {
        throw new Error("Нельзя перевести средства на тот же счёт");
      }
      return [
        { accountId: draft.sourceAccountId, amountMinor: -draft.amountMinor, currency },
        { accountId: draft.destinationAccountId, amountMinor: draft.amountMinor, currency },
      ];
    }
    default: {
      const exhaustive: never = type;
      throw new Error(`Неизвестный тип операции: ${exhaustive}`);
    }
  }
}

export function postingsNetMinor(postings: readonly PostingDraft[]): MinorUnits {
  return postings.reduce((acc, posting) => acc + posting.amountMinor, 0n);
}

export function transferPreservesCapital(postings: readonly PostingDraft[]): boolean {
  return postings.length === 2 && postingsNetMinor(postings) === 0n;
}

export function reversePostings(postings: readonly PostingDraft[]): PostingDraft[] {
  return postings.map((posting) => ({
    ...posting,
    amountMinor: -posting.amountMinor,
  }));
}

/** Фактический остаток меняют только подтверждённые операции. */
export function affectsActualBalance(status: string): boolean {
  return status === "CONFIRMED";
}
