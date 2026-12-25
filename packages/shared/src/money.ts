/** Денежная сумма в минорных единицах. JSON всегда строка целого числа. */

export type MinorUnits = bigint;

const MINOR_RE = /^-?\d+$/;

export function parseMinor(value: string): MinorUnits {
  if (!MINOR_RE.test(value)) {
    throw new Error("Сумма должна быть целым числом минорных единиц");
  }
  return BigInt(value);
}

export function minorToJson(value: MinorUnits): string {
  return value.toString();
}

export function assertPositiveMinor(value: MinorUnits): void {
  if (value <= 0n) {
    throw new Error("Сумма операции должна быть больше нуля");
  }
}

/** Отображение: 140000050 -> "1 400 000,50" для валют с 2 знаками. */
export function formatMinor(value: MinorUnits, fractionDigits = 2): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** BigInt(fractionDigits);
  const whole = abs / base;
  const frac = abs % base;
  const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const fracStr = frac.toString().padStart(fractionDigits, "0");
  const sign = negative ? "−" : "";
  return fractionDigits === 0 ? `${sign}${wholeStr}` : `${sign}${wholeStr},${fracStr}`;
}

/** Разбор пользовательского ввода «1 400 000,50» или «1400000.50» в минорные единицы. */
export function parseMajorInput(input: string, fractionDigits = 2): MinorUnits {
  const normalized = input.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) {
    throw new Error("Некорректная сумма");
  }
  const negative = normalized.startsWith("-");
  const unsigned = negative ? normalized.slice(1) : normalized;
  const [wholeRaw, fracRaw = ""] = unsigned.split(".");
  if (fracRaw.length > fractionDigits) {
    throw new Error("Слишком много знаков после запятой");
  }
  const frac = fracRaw.padEnd(fractionDigits, "0");
  const minor = BigInt(wholeRaw ?? "0") * 10n ** BigInt(fractionDigits) + BigInt(frac || "0");
  return negative ? -minor : minor;
}

export function addMinor(a: MinorUnits, b: MinorUnits): MinorUnits {
  return a + b;
}

export function sumMinor(values: readonly MinorUnits[]): MinorUnits {
  return values.reduce((acc, item) => acc + item, 0n);
}
