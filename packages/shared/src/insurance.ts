export interface InsurableSlice {
  ownerId: string;
  legalEntityId: string;
  bankId: string;
  accountId: string;
  currency: string;
  balanceMinor: bigint;
  accruedInterestMinor: bigint;
  expectedIncomeMinor: bigint;
  insuranceLimitMinor: bigint;
  depositInsurance: boolean;
}

export interface InsuranceGroup {
  ownerId: string;
  legalEntityId: string;
  currency: string;
  limitMinor: bigint;
  currentBaseMinor: bigint;
  forecastBaseMinor: bigint;
  currentExcessMinor: bigint;
  forecastExcessMinor: bigint;
  accountIds: string[];
  bankIds: string[];
  limitConflict: boolean;
}

export function insuranceBase(slice: InsurableSlice, forecast: boolean): bigint {
  if (!slice.depositInsurance) return 0n;
  const accrued = slice.accruedInterestMinor;
  if (!forecast) return slice.balanceMinor + accrued;
  return slice.balanceMinor + accrued + slice.expectedIncomeMinor;
}

export function calculateInsuranceGroups(slices: readonly InsurableSlice[]): InsuranceGroup[] {
  const groups = new Map<string, InsurableSlice[]>();
  for (const slice of slices) {
    if (!slice.depositInsurance) continue;
    const key = `${slice.ownerId}|${slice.legalEntityId}|${slice.currency}`;
    const list = groups.get(key) ?? [];
    list.push(slice);
    groups.set(key, list);
  }

  const result: InsuranceGroup[] = [];
  for (const list of groups.values()) {
    const first = list[0];
    if (!first) continue;
    const limits = new Set(list.map((item) => item.insuranceLimitMinor.toString()));
    const limitMinor = list.reduce(
      (min, item) => (item.insuranceLimitMinor < min ? item.insuranceLimitMinor : min),
      first.insuranceLimitMinor,
    );
    const currentBaseMinor = list.reduce((acc, item) => acc + insuranceBase(item, false), 0n);
    const forecastBaseMinor = list.reduce((acc, item) => acc + insuranceBase(item, true), 0n);
    result.push({
      ownerId: first.ownerId,
      legalEntityId: first.legalEntityId,
      currency: first.currency,
      limitMinor,
      currentBaseMinor,
      forecastBaseMinor,
      currentExcessMinor: currentBaseMinor > limitMinor ? currentBaseMinor - limitMinor : 0n,
      forecastExcessMinor: forecastBaseMinor > limitMinor ? forecastBaseMinor - limitMinor : 0n,
      accountIds: list.map((item) => item.accountId),
      bankIds: [...new Set(list.map((item) => item.bankId))],
      limitConflict: limits.size > 1,
    });
  }
  return result;
}
