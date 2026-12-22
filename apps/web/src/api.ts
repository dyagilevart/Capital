export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

let csrfToken = "";

export function setCsrf(token: string) {
  csrfToken = token;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (csrfToken && init.method && init.method !== "GET") {
    headers.set("X-CSRF-Token", csrfToken);
  }
  const response = await fetch(path, { ...init, headers, credentials: "include" });
  const text = await response.text();
  const data = text ? (JSON.parse(text) as unknown) : null;
  if (!response.ok) {
    const message =
      data && typeof data === "object" && "error" in data
        ? String((data as { error: { message: string } }).error.message)
        : "Ошибка запроса";
    throw new ApiError(response.status, message);
  }
  return data as T;
}

export function money(minor: string | undefined, currency = "RUB"): string {
  if (!minor) return "—";
  const value = BigInt(minor);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, "0");
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const symbol = currency === "RUB" ? "₽" : currency;
  return `${negative ? "−" : ""}${grouped},${frac} ${symbol}`;
}

export function newKey(): string {
  return crypto.randomUUID();
}

export const ACCOUNT_TYPE_LABEL: Record<string, string> = {
  TERM_DEPOSIT: "Вклад",
  SAVINGS: "Накопительный",
  CARD: "Карта",
  CURRENT: "Текущий счёт",
  CASH: "Наличные",
  BROKERAGE: "Брокерский",
  BONDS: "Облигации",
  FX: "Валютный",
  OTHER: "Другое",
};

export const STATUS_LABEL: Record<string, string> = {
  PLANNED: "Запланирован",
  ACTIVE: "Активен",
  ENDING_SOON: "Скоро окончание",
  AWAITING_CONFIRMATION: "Ждёт подтверждения",
  CLOSED: "Закрыт",
  ARCHIVED: "В архиве",
  PENDING: "На подключении",
  DRAFT: "Черновик",
  CONFIRMED: "Подтверждена",
  CANCELLED: "Отменена",
};

export const OP_LABEL: Record<string, string> = {
  EXTERNAL_INFLOW: "Внешнее поступление",
  EXTERNAL_OUTFLOW: "Внешний вывод",
  INTERNAL_TRANSFER: "Перевод между своими счетами",
  INTEREST_PAYOUT: "Выплата процентов",
  FEE: "Комиссия",
  TAX: "Налог",
  BALANCE_ADJUSTMENT: "Корректировка остатка",
  DEPOSIT_OPENING: "Открытие вклада",
  DEPOSIT_CLOSING: "Закрытие вклада",
  OPENING_BALANCE: "Начальный остаток",
};
