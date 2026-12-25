import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, money, ACCOUNT_TYPE_LABEL } from "../api";
import { Button, Card, Empty } from "../ui";

interface Amount {
  currency: string;
  amountMinor: string;
}

interface Dashboard {
  capitalByCurrency: Amount[];
  capitalChangeByCurrency: Amount[];
  incomeThisMonthByCurrency: Amount[];
  forecastMonthlyIncomeMinor: string;
  weightedAverageRateBps: number;
  freeFundsByCurrency: Amount[];
  termDepositsByCurrency: Amount[];
  insuranceExcessByCurrency: Amount[];
  lastFullReconciliationOn: string | null;
  allocationByBank: { name: string; color: string; amountMinor: string }[];
  allocationByOwner: { name: string; color: string; amountMinor: string }[];
  allocationByType: { type: string; amountMinor: string }[];
  fundsReleaseByMonth: { month: string; amountMinor: string }[];
  upcomingEvents: { id: string; title: string; occursOn: string }[];
  needsReconciliation: { id: string; name: string; balanceMinor: string }[];
  insuranceWarnings: { ownerName?: string; legalEntityId: string; currentExcessMinor: string; currency: string }[];
  capitalDynamics: { month: string; amountMinor: string }[];
  interestDynamics: { month: string; amountMinor: string }[];
}

function rub(list: Amount[]): string {
  return list.find((item) => item.currency === "RUB")?.amountMinor ?? "0";
}

export function DashboardPage() {
  const query = useQuery({ queryKey: ["dashboard"], queryFn: () => api<Dashboard>("/api/v1/dashboard") });
  if (query.isLoading) return <Card className="h-40 animate-pulse" />;
  if (query.isError || !query.data) return <Empty title="Обзор недоступен" text="Не удалось загрузить сводку." />;
  const data = query.data;
  const empty = data.capitalByCurrency.length === 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">Обзор</h1>
          <p className="muted text-sm">Фактический капитал считается только по подтверждённым проводкам.</p>
        </div>
        <Button
          type="button"
          variant="ghost"
          onClick={async () => {
            await api("/api/v1/reconciliations/full", { method: "POST", body: "{}" });
            await query.refetch();
          }}
        >
          Зафиксировать полную сверку
        </Button>
      </div>

      {empty ? (
        <Empty title="Пока нет капитала" text="Добавьте банк, счёт и начальный остаток в разделах Банки и Операции." />
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Metric label="Общий капитал" value={money(rub(data.capitalByCurrency))} testId="total-capital" />
        <Metric label="Изменение за месяц" value={money(rub(data.capitalChangeByCurrency))} />
        <Metric label="Фактический доход за месяц" value={money(rub(data.incomeThisMonthByCurrency))} />
        <Metric label="Прогноз среднего дохода в месяц" value={money(data.forecastMonthlyIncomeMinor)} hint="Не смешивается с фактическими выплатами" />
        <Metric label="Средневзвешенная ставка" value={`${(data.weightedAverageRateBps / 100).toFixed(2).replace(".", ",")}%`} />
        <Metric label="Свободные средства" value={money(rub(data.freeFundsByCurrency))} />
        <Metric label="Во вкладах" value={money(rub(data.termDepositsByCurrency))} />
        <Metric label="Сверх страховых лимитов" value={money(rub(data.insuranceExcessByCurrency))} />
        <Metric label="Последняя полная сверка" value={data.lastFullReconciliationOn ?? "ещё не было"} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Динамика капитала">
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={data.capitalDynamics.map((row) => ({ ...row, value: Number(row.amountMinor) / 100 }))} margin={{ left: 8, right: 8 }}>
              <CartesianGrid stroke="var(--line)" />
              <XAxis dataKey="month" />
              <YAxis width={72} tickFormatter={compactRub} />
              <Tooltip formatter={(value) => money(String(Math.round(Number(value) * 100)))} />
              <Line type="monotone" dataKey="value" stroke="var(--accent)" dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="Динамика процентного дохода">
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={(data.interestDynamics ?? []).map((row) => ({ ...row, value: Number(row.amountMinor) / 100 }))} margin={{ left: 8, right: 8 }}>
              <CartesianGrid stroke="var(--line)" />
              <XAxis dataKey="month" />
              <YAxis width={72} tickFormatter={compactRub} />
              <Tooltip formatter={(value) => money(String(Math.round(Number(value) * 100)))} />
              <Bar dataKey="value" fill="#2563eb" radius={8} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="Высвобождение средств по месяцам">
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={data.fundsReleaseByMonth.map((row) => ({ ...row, value: Number(row.amountMinor) / 100 }))} margin={{ left: 8, right: 8 }}>
              <CartesianGrid stroke="var(--line)" />
              <XAxis dataKey="month" />
              <YAxis width={72} tickFormatter={compactRub} />
              <Tooltip formatter={(value) => money(String(Math.round(Number(value) * 100)))} />
              <Bar dataKey="value" fill="var(--accent)" radius={8} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <PieCard title="По банкам" rows={data.allocationByBank.map((row) => ({ name: row.name, value: Number(row.amountMinor) / 100, color: row.color }))} />
        <PieCard title="По владельцам" rows={data.allocationByOwner.map((row) => ({ name: row.name, value: Number(row.amountMinor) / 100, color: row.color }))} />
        <PieCard
          title="По типам активов"
          rows={data.allocationByType.map((row, index) => ({
            name: ACCOUNT_TYPE_LABEL[row.type] ?? row.type,
            value: Number(row.amountMinor) / 100,
            color: ["#0f766e", "#2563eb", "#7c3aed", "#b45309", "#db2777"][index % 5]!,
          }))}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="font-semibold">Ближайшие события</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {data.upcomingEvents.length === 0 ? <li className="muted">Нет ближайших событий</li> : null}
            {data.upcomingEvents.map((event) => (
              <li key={event.id} className="flex justify-between gap-3">
                <span>{event.title}</span>
                <span className="muted">{event.occursOn}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-5">
          <h2 className="font-semibold">Нужна сверка</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {data.needsReconciliation.length === 0 ? <li className="muted">Все счета сверены недавно</li> : null}
            {data.needsReconciliation.map((account) => (
              <li key={account.id} className="flex justify-between gap-3">
                <Link to="/operations" className="underline-offset-2 hover:underline">
                  {account.name}
                </Link>
                <span className="money">{money(account.balanceMinor)}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-5 lg:col-span-2">
          <h2 className="font-semibold">Страховые лимиты</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {data.insuranceWarnings.length === 0 ? <li className="muted">Превышений нет</li> : null}
            {data.insuranceWarnings.map((row) => (
              <li key={`${row.legalEntityId}-${row.currentExcessMinor}`}>
                Юрлицо {row.legalEntityId}: превышение {money(row.currentExcessMinor, row.currency)}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

function compactRub(value: number): string {
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(".", ",")} млн`;
  if (Math.abs(value) >= 1_000) return `${Math.round(value / 1_000)} тыс`;
  return String(Math.round(value));
}

function Metric({ label, value, hint, testId }: { label: string; value: string; hint?: string; testId?: string }) {
  return (
    <Card className="p-4">
      <div className="muted text-sm">{label}</div>
      <div className="money mt-2 text-2xl font-semibold" data-testid={testId}>{value}</div>
      {hint ? <div className="muted mt-1 text-xs">{hint}</div> : null}
    </Card>
  );
}

function ChartCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="p-4">
      <h2 className="mb-3 font-semibold">{title}</h2>
      {children}
    </Card>
  );
}

function PieCard({ title, rows }: { title: string; rows: { name: string; value: number; color: string }[] }) {
  return (
    <ChartCard title={title}>
      <ResponsiveContainer width="100%" height={240}>
        <PieChart>
          <Pie data={rows} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85}>
            {rows.map((row) => (
              <Cell key={row.name} fill={row.color} />
            ))}
          </Pie>
          <Tooltip />
        </PieChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}
