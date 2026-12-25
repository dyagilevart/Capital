import { AI_CONTEXT_SCHEMA_VERSION } from "@family-capital/shared";
import { prisma } from "./db.js";
import { balancesByAccount } from "./balances.js";
import { calendarItems, dashboard, insuranceFrom, serializeGroup } from "./analytics.js";
import { formatDateOnly, todayUtc } from "./dates.js";
import { env } from "./env.js";
import { accountDto, bankDto, memberDto } from "./serialize.js";

export async function buildAiContext() {
  const [members, banks, accounts, balances, planned, reconciliations] = await Promise.all([
    prisma.familyMember.findMany(),
    prisma.bank.findMany(),
    prisma.account.findMany(),
    balancesByAccount(),
    prisma.journalEntry.findMany({ where: { status: "PLANNED" }, orderBy: { occurredOn: "asc" } }),
    prisma.reconciliation.findMany({
      where: { discrepancyMinor: { not: 0 } },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);
  const dash = await dashboard();
  const today = todayUtc();
  const events = await calendarItems(today, addYear(today));
  const staleBefore = Date.now() - env.staleDays * 86_400_000;

  const activeAccounts = accounts.filter(
    (account) => account.status !== "CLOSED" && account.status !== "ARCHIVED",
  );

  return {
    schemaVersion: AI_CONTEXT_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    totalCapital: dash.capitalByCurrency,
    banks: banks.map(bankDto),
    familyMembers: members.map(memberDto),
    activeAccounts: activeAccounts.map((account) => ({
      ...accountDto(account, balances.get(account.id) ?? 0n),
      bankName: banks.find((bank) => bank.id === account.bankId)?.name ?? null,
      ownerName: members.find((member) => member.id === account.ownerId)?.name ?? null,
    })),
    insurance: insuranceFrom(accounts, banks, balances).map(serializeGroup),
    upcomingEvents: events,
    plannedOperations: planned.map((entry) => ({
      id: entry.id,
      type: entry.type,
      amountMinor: entry.amountMinor.toString(),
      currency: entry.currency,
      occurredOn: formatDateOnly(entry.occurredOn),
      comment: entry.comment,
    })),
    financialGoals: [],
    financialGoalsNote: "Модуль целей появится на следующем этапе и в этот экспорт не входит.",
    discrepancies: reconciliations.map((row) => ({
      accountId: row.accountId,
      calculatedMinor: row.calculatedMinor.toString(),
      actualMinor: row.actualMinor.toString(),
      discrepancyMinor: row.discrepancyMinor.toString(),
      reason: row.reason,
      createdAt: row.createdAt.toISOString(),
    })),
    staleData: activeAccounts
      .filter(
        (account) =>
          !account.lastBalanceConfirmedAt || account.lastBalanceConfirmedAt.getTime() < staleBefore,
      )
      .map((account) => ({
        accountId: account.id,
        name: account.name,
        lastBalanceConfirmedAt: account.lastBalanceConfirmedAt?.toISOString() ?? null,
        balanceMinor: (balances.get(account.id) ?? 0n).toString(),
      })),
  };
}

export function contextToMarkdown(context: Awaited<ReturnType<typeof buildAiContext>>): string {
  const lines = [
    `# Family Capital — контекст`,
    ``,
    `Версия схемы: ${context.schemaVersion}`,
    `Сформировано: ${context.generatedAt}`,
    ``,
    `## Капитал`,
    ...context.totalCapital.map((row) => `- ${row.currency}: ${row.amountMinor} минорных единиц`),
    ``,
    `## Банки`,
    ...context.banks.map(
      (bank) =>
        `- ${bank.name} (${bank.status}), юрлицо ${bank.legalEntityId}, лимит ${bank.insuranceLimitMinor}`,
    ),
    ``,
    `## Счета`,
    ...context.activeAccounts.map(
      (account) =>
        `- ${account.name}: ${account.balanceMinor} ${account.currency}, ставка ${account.nominalRateBps ?? "—"} б.п., окончание ${account.endDate ?? "—"}, сверка ${account.lastBalanceConfirmedAt ?? "нет"}`,
    ),
    ``,
    `## Страхование`,
    ...context.insurance.map(
      (group) =>
        `- владелец ${group.ownerId}, юрлицо ${group.legalEntityId}: база ${group.currentBaseMinor}, превышение ${group.currentExcessMinor}, прогноз превышения ${group.forecastExcessMinor}`,
    ),
    ``,
    `## События`,
    ...context.upcomingEvents.map((event) => `- ${event.occursOn}: ${event.title}`),
    ``,
    `## Расхождения`,
    ...(context.discrepancies.length
      ? context.discrepancies.map(
          (row) =>
            `- счёт ${row.accountId}: расчёт ${row.calculatedMinor}, факт ${row.actualMinor}, разница ${row.discrepancyMinor}`,
        )
      : ["- нет"]),
    ``,
    `## Устаревшие данные`,
    ...(context.staleData.length
      ? context.staleData.map((row) => `- ${row.name}: остаток ${row.balanceMinor}, сверка ${row.lastBalanceConfirmedAt ?? "нет"}`)
      : ["- нет"]),
  ];
  return lines.join("\n");
}

export function contextToCsv(context: Awaited<ReturnType<typeof buildAiContext>>): string {
  const header = [
    "accountId",
    "name",
    "bankName",
    "ownerName",
    "type",
    "currency",
    "balanceMinor",
    "nominalRateBps",
    "endDate",
    "accruedInterestMinor",
    "expectedIncomeMinor",
    "lastBalanceConfirmedAt",
  ];
  const rows = context.activeAccounts.map((account) =>
    [
      account.id,
      csv(account.name),
      csv(account.bankName ?? ""),
      csv(account.ownerName ?? ""),
      account.type,
      account.currency,
      account.balanceMinor,
      account.nominalRateBps ?? "",
      account.endDate ?? "",
      account.accruedInterestMinor,
      account.expectedIncomeMinor,
      account.lastBalanceConfirmedAt ?? "",
    ].join(","),
  );
  return [header.join(","), ...rows].join("\n");
}

function csv(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}

function addYear(iso: string): string {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCFullYear(date.getUTCFullYear() + 1);
  return date.toISOString().slice(0, 10);
}
