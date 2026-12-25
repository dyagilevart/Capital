/** Ставка в базисных пунктах: 1600 = 16,00% годовых. */

export function formatRateBps(bps: number): string {
  const sign = bps < 0 ? "−" : "";
  const abs = Math.abs(bps);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  return `${sign}${whole},${frac}%`;
}

export function parseRatePercent(input: string): number {
  const normalized = input.trim().replace(",", ".").replace("%", "");
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    throw new Error("Некорректная ставка");
  }
  const [whole, frac = ""] = normalized.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

/**
 * Прогноз дохода за год в минорных единицах.
 * Считается целочисленно: balance * bps / 10000.
 * Это прогноз, он не увеличивает фактический остаток.
 */
export function annualIncomeMinor(balanceMinor: bigint, rateBps: number): bigint {
  if (rateBps === 0 || balanceMinor === 0n) return 0n;
  return (balanceMinor * BigInt(rateBps)) / 10000n;
}

export function monthlyIncomeMinor(balanceMinor: bigint, rateBps: number): bigint {
  return annualIncomeMinor(balanceMinor, rateBps) / 12n;
}

/** Взвешенная ставка в базисных пунктах. Пустой вес даёт 0. */
export function weightedRateBps(
  items: readonly { balanceMinor: bigint; rateBps: number }[],
): number {
  let weight = 0n;
  let acc = 0n;
  for (const item of items) {
    if (item.balanceMinor <= 0n) continue;
    weight += item.balanceMinor;
    acc += item.balanceMinor * BigInt(item.rateBps);
  }
  if (weight === 0n) return 0;
  return Number(acc / weight);
}
