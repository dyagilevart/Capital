import {
  calculateInsuranceGroups,
  monthlyIncomeMinor,
  weightedRateBps,
  type InsurableSlice,
} from "@family-capital/shared";
import { prisma } from "./db.js";
import { balancesByAccount } from "./balances.js";
import { formatDateOnly, startOfMonth, todayUtc } from "./dates.js";
import { env } from "./env.js";

const LIQUID = new Set(["SAVINGS", "CARD", "CURRENT", "CASH"]);

export async function loadPortfolio() {
  const [members, banks, accounts, balances] = await Promise.all([
    prisma.familyMember.findMany(),
    prisma.bank.findMany(),
    prisma.account.findMany(),
    balancesByAccount(),
  ]);
  return { members, banks, accounts, balances };
}

export async function dashboard() {
  const { members, banks, accounts, balances } = await loadPortfolio();
  const today = todayUtc();
  const monthStart = startOfMonth(today);
  const bankById = new Map(banks.map((bank) => [bank.id, bank]));
  const memberById = new Map(members.map((member) => [member.id, member]));

  const openAccounts = accounts.filter(
    (account) => account.status !== "CLOSED" && account.status !== "ARCHIVED" && account.status !== "PLANNED",
  );

  const capitalByCurrency = new Map<string, bigint>();
  const freeByCurrency = new Map<string, bigint>();
  const depositsByCurrency = new Map<string, bigint>();
  const byBank = new Map<string, bigint>();
  const byOwner = new Map<string, bigint>();
  const byType = new Map<string, bigint>();
  const rateItems: { balanceMinor: bigint; rateBps: number }[] = [];
  let forecastMonthly = 0n;

  for (const account of openAccounts) {
    const balance = balances.get(account.id) ?? 0n;
    capitalByCurrency.set(account.currency, (capitalByCurrency.get(account.currency) ?? 0n) + balance);
    if (LIQUID.has(account.type)) {
      freeByCurrency.set(account.currency, (freeByCurrency.get(account.currency) ?? 0n) + balance);
    }
    if (account.type === "TERM_DEPOSIT") {
      depositsByCurrency.set(
        account.currency,
        (depositsByCurrency.get(account.currency) ?? 0n) + balance,
      );
    }
    if (account.bankId) byBank.set(account.bankId, (byBank.get(account.bankId) ?? 0n) + balance);
    byOwner.set(account.ownerId, (byOwner.get(account.ownerId) ?? 0n) + balance);
    byType.set(account.type, (byType.get(account.type) ?? 0n) + balance);
    if (account.nominalRateBps && balance > 0n) {
      rateItems.push({ balanceMinor: balance, rateBps: account.nominalRateBps });
      forecastMonthly += monthlyIncomeMinor(balance, account.nominalRateBps);
    }
  }

  const monthStartDate = new Date(`${monthStart}T00:00:00.000Z`);
  const prevBalances = await balancesByAccount(prisma, new Date(monthStartDate.getTime() - 86_400_000));
  const capitalPrevByCurrency = new Map<string, bigint>();
  for (const account of accounts) {
    if (account.status === "PLANNED") continue;
    const balance = prevBalances.get(account.id) ?? 0n;
    capitalPrevByCurrency.set(
      account.currency,
      (capitalPrevByCurrency.get(account.currency) ?? 0n) + balance,
    );
  }

  const interest = await prisma.journalEntry.findMany({
    where: {
      type: "INTEREST_PAYOUT",
      status: "CONFIRMED",
      occurredOn: { gte: monthStartDate },
    },
  });
  const incomeByCurrency = new Map<string, bigint>();
  for (const entry of interest) {
    incomeByCurrency.set(entry.currency, (incomeByCurrency.get(entry.currency) ?? 0n) + entry.amountMinor);
  }

  const insurance = insuranceFrom(accounts, banks, balances);
  const excessByCurrency = new Map<string, bigint>();
  for (const group of insurance) {
    excessByCurrency.set(
      group.currency,
      (excessByCurrency.get(group.currency) ?? 0n) + group.currentExcessMinor,
    );
  }

  const staleBefore = new Date(Date.now() - env.staleDays * 86_400_000);
  const needsReconciliation = openAccounts
    .filter((account) => !account.lastBalanceConfirmedAt || account.lastBalanceConfirmedAt < staleBefore)
    .map((account) => ({
      id: account.id,
      name: account.name,
      bankId: account.bankId,
      balanceMinor: (balances.get(account.id) ?? 0n).toString(),
      lastBalanceConfirmedAt: account.lastBalanceConfirmedAt?.toISOString() ?? null,
    }));

  const lastFull = await prisma.appSetting.findUnique({ where: { key: "lastFullReconciliationOn" } });

  const upcoming = await calendarItems(today, addMonths(today, 2));

  const release = fundsRelease(openAccounts, balances);

  const capitalDynamics = await capitalDynamicsSeries(accounts);
  const interestDynamics = await interestDynamicsSeries();

  return {
    asOf: today,
    capitalByCurrency: mapToAmountList(capitalByCurrency),
    capitalChangeByCurrency: diffMaps(capitalByCurrency, capitalPrevByCurrency),
    incomeThisMonthByCurrency: mapToAmountList(incomeByCurrency),
    forecastMonthlyIncomeMinor: forecastMonthly.toString(),
    weightedAverageRateBps: weightedRateBps(rateItems),
    freeFundsByCurrency: mapToAmountList(freeByCurrency),
    termDepositsByCurrency: mapToAmountList(depositsByCurrency),
    insuranceExcessByCurrency: mapToAmountList(excessByCurrency),
    lastFullReconciliationOn: lastFull?.value ?? null,
    allocationByBank: [...byBank.entries()].map(([bankId, amount]) => ({
      bankId,
      name: bankById.get(bankId)?.name ?? "Без банка",
      color: bankById.get(bankId)?.brandColor ?? "#64748b",
      amountMinor: amount.toString(),
    })),
    allocationByOwner: [...byOwner.entries()].map(([ownerId, amount]) => ({
      ownerId,
      name: memberById.get(ownerId)?.name ?? "Владелец",
      color: memberById.get(ownerId)?.color ?? "#64748b",
      amountMinor: amount.toString(),
    })),
    allocationByType: [...byType.entries()].map(([type, amount]) => ({
      type,
      amountMinor: amount.toString(),
    })),
    fundsReleaseByMonth: release,
    upcomingEvents: upcoming.slice(0, 8),
    needsReconciliation,
    insuranceWarnings: insurance
      .filter((group) => group.currentExcessMinor > 0n || group.forecastExcessMinor > 0n)
      .map(serializeGroup),
    capitalDynamics,
    interestDynamics,
    banksWithoutFreshData: banks
      .filter((bank) => bank.status !== "ARCHIVED")
      .filter((bank) => {
        const bankAccounts = openAccounts.filter((account) => account.bankId === bank.id);
        if (bankAccounts.length === 0) return false;
        return bankAccounts.every(
          (account) => !account.lastBalanceConfirmedAt || account.lastBalanceConfirmedAt < staleBefore,
        );
      })
      .map((bank) => bank.id),
  };
}

export function insuranceFrom(
  accounts: Awaited<ReturnType<typeof prisma.account.findMany>>,
  banks: Awaited<ReturnType<typeof prisma.bank.findMany>>,
  balances: Map<string, bigint>,
) {
  const bankById = new Map(banks.map((bank) => [bank.id, bank]));
  const slices: InsurableSlice[] = [];
  for (const account of accounts) {
    if (account.status === "CLOSED" || account.status === "ARCHIVED" || account.status === "PLANNED") {
      continue;
    }
    if (!account.bankId) continue;
    const bank = bankById.get(account.bankId);
    if (!bank) continue;
    slices.push({
      ownerId: account.ownerId,
      legalEntityId: bank.legalEntityId,
      bankId: bank.id,
      accountId: account.id,
      currency: account.currency,
      balanceMinor: balances.get(account.id) ?? 0n,
      accruedInterestMinor: account.accruedInterestMinor,
      expectedIncomeMinor: account.expectedIncomeMinor,
      insuranceLimitMinor: bank.insuranceLimitMinor,
      depositInsurance: account.depositInsurance,
    });
  }
  return calculateInsuranceGroups(slices);
}

export function serializeGroup(group: ReturnType<typeof calculateInsuranceGroups>[number]) {
  return {
    ownerId: group.ownerId,
    legalEntityId: group.legalEntityId,
    currency: group.currency,
    limitMinor: group.limitMinor.toString(),
    currentBaseMinor: group.currentBaseMinor.toString(),
    forecastBaseMinor: group.forecastBaseMinor.toString(),
    currentExcessMinor: group.currentExcessMinor.toString(),
    forecastExcessMinor: group.forecastExcessMinor.toString(),
    accountIds: group.accountIds,
    bankIds: group.bankIds,
    limitConflict: group.limitConflict,
  };
}

export async function calendarItems(from: string, to: string) {
  const [accounts, banks, planned, userEvents] = await Promise.all([
    prisma.account.findMany({ where: { status: { notIn: ["CLOSED", "ARCHIVED"] } } }),
    prisma.bank.findMany(),
    prisma.journalEntry.findMany({ where: { status: "PLANNED" } }),
    prisma.financialEvent.findMany(),
  ]);
  const bankName = new Map(banks.map((bank) => [bank.id, bank.name]));
  const items: {
    id: string;
    type: string;
    title: string;
    occursOn: string;
    accountId: string | null;
    bankId: string | null;
    origin: string;
  }[] = [];

  for (const account of accounts) {
    const end = formatDateOnly(account.endDate);
    if (end) {
      items.push({
        id: `maturity-${account.id}`,
        type: "DEPOSIT_MATURITY",
        title: `Окончание: ${account.name}`,
        occursOn: end,
        accountId: account.id,
        bankId: account.bankId,
        origin: "SYSTEM",
      });
    }
    const payout = formatDateOnly(account.nextPayoutDate);
    if (payout) {
      items.push({
        id: `payout-${account.id}`,
        type: "INTEREST_PAYOUT",
        title: `Выплата процентов: ${account.name}`,
        occursOn: payout,
        accountId: account.id,
        bankId: account.bankId,
        origin: "SYSTEM",
      });
    }
    const bonus = formatDateOnly(account.bonusRateEndsOn);
    if (bonus) {
      items.push({
        id: `bonus-${account.id}`,
        type: "BONUS_RATE_END",
        title: `Конец бонусной ставки: ${account.name}`,
        occursOn: bonus,
        accountId: account.id,
        bankId: account.bankId,
        origin: "SYSTEM",
      });
    }
    const topUp = formatDateOnly(account.topUpUntil);
    if (topUp) {
      items.push({
        id: `topup-${account.id}`,
        type: "TOP_UP_WINDOW_END",
        title: `Конец пополнения: ${account.name}`,
        occursOn: topUp,
        accountId: account.id,
        bankId: account.bankId,
        origin: "SYSTEM",
      });
    }
    const confirmed = account.lastBalanceConfirmedAt?.toISOString().slice(0, 10);
    if (!confirmed || confirmed < addDaysSafe(todayUtc(), -env.staleDays)) {
      items.push({
        id: `recon-${account.id}`,
        type: "BALANCE_CHECK",
        title: `Сверить остаток: ${account.name}`,
        occursOn: todayUtc(),
        accountId: account.id,
        bankId: account.bankId,
        origin: "SYSTEM",
      });
    }
    void bankName;
  }

  for (const entry of planned) {
    const occursOn = formatDateOnly(entry.occurredOn);
    if (!occursOn) continue;
    items.push({
      id: `planned-${entry.id}`,
      type: entry.type === "INTERNAL_TRANSFER" ? "PLANNED_TRANSFER" : "PLANNED_DEPOSIT_OPENING",
      title: entry.comment || "Плановая операция",
      occursOn,
      accountId: entry.destinationAccountId ?? entry.sourceAccountId,
      bankId: null,
      origin: "SYSTEM",
    });
  }

  for (const event of userEvents) {
    const occursOn = formatDateOnly(event.occursOn);
    if (!occursOn) continue;
    items.push({
      id: event.id,
      type: event.type,
      title: event.title,
      occursOn,
      accountId: event.accountId,
      bankId: event.bankId,
      origin: event.origin,
    });
  }

  return items
    .filter((item) => item.occursOn >= from && item.occursOn <= to)
    .sort((a, b) => a.occursOn.localeCompare(b.occursOn) || a.title.localeCompare(b.title));
}

function fundsRelease(
  accounts: Awaited<ReturnType<typeof prisma.account.findMany>>,
  balances: Map<string, bigint>,
) {
  const map = new Map<string, bigint>();
  for (const account of accounts) {
    const end = formatDateOnly(account.endDate);
    if (!end || account.type !== "TERM_DEPOSIT") continue;
    const month = end.slice(0, 7);
    map.set(month, (map.get(month) ?? 0n) + (balances.get(account.id) ?? 0n));
  }
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, amountMinor]) => ({ month, amountMinor: amountMinor.toString() }));
}

async function interestDynamicsSeries() {
  const today = todayUtc();
  const points: { month: string; amountMinor: string }[] = [];
  for (let i = 11; i >= 0; i -= 1) {
    const month = shiftMonth(today, -i);
    const from = new Date(`${month}-01T00:00:00.000Z`);
    const to = new Date(`${endOfMonth(month)}T00:00:00.000Z`);
    const rows = await prisma.journalEntry.findMany({
      where: {
        type: "INTEREST_PAYOUT",
        status: "CONFIRMED",
        currency: "RUB",
        occurredOn: { gte: from, lte: to },
      },
    });
    const total = rows.reduce((acc, row) => acc + row.amountMinor, 0n);
    points.push({ month, amountMinor: total.toString() });
  }
  return points;
}

async function capitalDynamicsSeries(
  accounts: Awaited<ReturnType<typeof prisma.account.findMany>>,
) {
  const today = todayUtc();
  const points: { month: string; amountMinor: string }[] = [];
  for (let i = 11; i >= 0; i -= 1) {
    const month = shiftMonth(today, -i);
    const end = i === 0 ? today : endOfMonth(month);
    const balances = await balancesByAccount(prisma, new Date(`${end}T00:00:00.000Z`));
    let total = 0n;
    for (const account of accounts) {
      if (account.currency !== "RUB") continue;
      if (account.status === "PLANNED") continue;
      total += balances.get(account.id) ?? 0n;
    }
    points.push({ month, amountMinor: total.toString() });
  }
  return points;
}

function mapToAmountList(map: Map<string, bigint>) {
  return [...map.entries()].map(([currency, amountMinor]) => ({
    currency,
    amountMinor: amountMinor.toString(),
  }));
}

function diffMaps(current: Map<string, bigint>, previous: Map<string, bigint>) {
  const currencies = new Set([...current.keys(), ...previous.keys()]);
  return [...currencies].map((currency) => ({
    currency,
    amountMinor: ((current.get(currency) ?? 0n) - (previous.get(currency) ?? 0n)).toString(),
  }));
}

function addMonths(iso: string, months: number): string {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

function shiftMonth(iso: string, delta: number): string {
  const date = new Date(`${iso.slice(0, 7)}-01T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 7);
}

function endOfMonth(month: string): string {
  const date = new Date(`${month}-01T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  date.setUTCDate(0);
  return date.toISOString().slice(0, 10);
}

function addDaysSafe(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
