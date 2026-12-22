import { z } from "zod";
import {
  ACCOUNT_STATUSES,
  ACCOUNT_TYPES,
  BANK_STATUSES,
  EVENT_TYPES,
  OPERATION_STATUSES,
  OPERATION_TYPES,
} from "./enums.js";

export const minorStringSchema = z
  .string()
  .regex(/^-?\d+$/, "Сумма должна быть строкой целых минорных единиц");

export const positiveMinorStringSchema = z
  .string()
  .regex(/^[1-9]\d*$/, "Сумма должна быть положительным целым числом минорных единиц");

export const setupSchema = z.object({
  username: z.string().trim().min(3).max(64),
  password: z.string().min(10).max(200),
});

export const loginSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
});

export const familyMemberSchema = z.object({
  name: z.string().trim().min(1).max(120),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  avatar: z.string().max(16).optional().nullable(),
  isActive: z.boolean().optional(),
});

export const bankSchema = z.object({
  name: z.string().trim().min(1).max(160),
  logo: z.string().max(500).optional().nullable(),
  brandColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  insuranceLimitMinor: minorStringSchema,
  legalEntityId: z.string().trim().min(1).max(120),
  website: z.string().url().optional().nullable().or(z.literal("")),
  comment: z.string().max(2000).optional().nullable(),
  status: z.enum(BANK_STATUSES).optional(),
});

export const accountSchema = z.object({
  bankId: z.string().uuid().optional().nullable(),
  ownerId: z.string().uuid(),
  name: z.string().trim().min(1).max(160),
  type: z.enum(ACCOUNT_TYPES),
  currency: z.string().trim().length(3),
  openDate: z.string().optional().nullable(),
  endDate: z.string().optional().nullable(),
  nominalRateBps: z.number().int().min(0).max(100_000).optional().nullable(),
  effectiveYieldBps: z.number().int().min(0).max(100_000).optional().nullable(),
  interestAccrual: z.string().max(80).optional().nullable(),
  interestPayoutFrequency: z.string().max(80).optional().nullable(),
  nextPayoutDate: z.string().optional().nullable(),
  topUpAllowed: z.boolean().optional(),
  topUpUntil: z.string().optional().nullable(),
  partialWithdrawalAllowed: z.boolean().optional(),
  earlyClosureTerms: z.string().max(2000).optional().nullable(),
  bonusRateConditions: z.string().max(2000).optional().nullable(),
  bonusRateEndsOn: z.string().optional().nullable(),
  autoRenewal: z.boolean().optional(),
  accruedInterestMinor: minorStringSchema.optional(),
  expectedIncomeMinor: minorStringSchema.optional(),
  depositInsurance: z.boolean().optional(),
  comment: z.string().max(2000).optional().nullable(),
  status: z.enum(ACCOUNT_STATUSES).optional(),
});

export const operationCreateSchema = z.object({
  type: z.enum(OPERATION_TYPES),
  sourceAccountId: z.string().uuid().optional().nullable(),
  destinationAccountId: z.string().uuid().optional().nullable(),
  amountMinor: positiveMinorStringSchema.optional(),
  signedAdjustmentMinor: minorStringSchema.optional(),
  currency: z.string().trim().length(3),
  occurredOn: z.string().min(8),
  status: z.enum(OPERATION_STATUSES).default("CONFIRMED"),
  comment: z.string().max(2000).optional().nullable(),
  informationSource: z.string().max(200).optional().nullable(),
  attachmentId: z.string().uuid().optional().nullable(),
  idempotencyKey: z.string().trim().min(8).max(120),
});

export const reconciliationSchema = z.object({
  accountId: z.string().uuid(),
  actualBalanceMinor: minorStringSchema,
  reason: z.string().trim().min(1).max(2000).optional(),
  createAdjustment: z.boolean().default(false),
  idempotencyKey: z.string().trim().min(8).max(120),
  occurredOn: z.string().min(8),
});

export const eventSchema = z.object({
  type: z.enum(EVENT_TYPES),
  title: z.string().trim().min(1).max(200),
  occursOn: z.string().min(8),
  accountId: z.string().uuid().optional().nullable(),
  bankId: z.string().uuid().optional().nullable(),
  comment: z.string().max(2000).optional().nullable(),
});

export const closeAccountSchema = z.object({
  withdrawalOperationId: z.string().uuid().optional(),
});
