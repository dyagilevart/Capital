export const BANK_STATUSES = ["ACTIVE", "PENDING", "ARCHIVED"] as const;
export type BankStatus = (typeof BANK_STATUSES)[number];

export const ACCOUNT_TYPES = [
  "TERM_DEPOSIT",
  "SAVINGS",
  "CARD",
  "CURRENT",
  "CASH",
  "BROKERAGE",
  "BONDS",
  "FX",
  "OTHER",
] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const ACCOUNT_STATUSES = [
  "PLANNED",
  "ACTIVE",
  "ENDING_SOON",
  "AWAITING_CONFIRMATION",
  "CLOSED",
  "ARCHIVED",
] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const OPERATION_TYPES = [
  "EXTERNAL_INFLOW",
  "EXTERNAL_OUTFLOW",
  "INTERNAL_TRANSFER",
  "INTEREST_PAYOUT",
  "FEE",
  "TAX",
  "BALANCE_ADJUSTMENT",
  "DEPOSIT_OPENING",
  "DEPOSIT_CLOSING",
  "OPENING_BALANCE",
] as const;
export type OperationType = (typeof OPERATION_TYPES)[number];

export const OPERATION_STATUSES = ["DRAFT", "PLANNED", "CONFIRMED", "CANCELLED"] as const;
export type OperationStatus = (typeof OPERATION_STATUSES)[number];

export const EVENT_TYPES = [
  "DEPOSIT_MATURITY",
  "INTEREST_PAYOUT",
  "BONUS_RATE_END",
  "TOP_UP_WINDOW_END",
  "PLANNED_DEPOSIT_OPENING",
  "CARD_RECEIPT",
  "BALANCE_CHECK",
  "PLANNED_TRANSFER",
  "USER",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const DEFAULT_INSURANCE_LIMIT_MINOR = 140_000_000n; // 1 400 000,00 RUB
export const AI_CONTEXT_SCHEMA_VERSION = "1.0";
export const BACKUP_SCHEMA_VERSION = "1.0";
