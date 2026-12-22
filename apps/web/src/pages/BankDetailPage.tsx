import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ACCOUNT_TYPE_LABEL, STATUS_LABEL, api, money } from "../api";
import { Button, ErrorText, Field, Input, Select } from "../ui";

interface Account {
  id: string;
  name: string;
  type: string;
  status: string;
  currency: string;
  ownerId: string;
  balanceMinor: string;
  nominalRateBps: number | null;
  endDate: string | null;
}

export function BankDetailPage() {
  const { id } = useParams();
  const client = useQueryClient();
  const detail = useQuery({
    queryKey: ["bank", id],
    queryFn: () => api<{ bank: { name: string; status: string }; accounts: Account[] }>(`/api/v1/banks/${id}`),
  });
  const members = useQuery({
    queryKey: ["members"],
    queryFn: () => api<{ id: string; name: string }[]>("/api/v1/members"),
  });
  const [ownerId, setOwnerId] = useState("");
  const [type, setType] = useState("");
  const [status, setStatus] = useState("");
  const [currency, setCurrency] = useState("");
  const [maturity, setMaturity] = useState("");
  const [name, setName] = useState("");
  const [accountType, setAccountType] = useState("SAVINGS");
  const [rate, setRate] = useState("16");
  const [endDate, setEndDate] = useState("");
  const [newOwner, setNewOwner] = useState("");
  const [actionError, setActionError] = useState<unknown>(null);

  const accounts = useMemo(() => {
    return (detail.data?.accounts ?? []).filter((account) => {
      if (ownerId && account.ownerId !== ownerId) return false;
      if (type && account.type !== type) return false;
      if (status && account.status !== status) return false;
      if (currency && account.currency !== currency) return false;
      if (maturity && account.endDate !== maturity) return false;
      return true;
    });
  }, [detail.data, ownerId, type, status, currency, maturity]);

  const createAccount = useMutation({
    mutationFn: () =>
      api("/api/v1/accounts", {
        method: "POST",
        body: JSON.stringify({
          bankId: id,
          ownerId: newOwner,
          name,
          type: accountType,
          currency: "RUB",
          nominalRateBps: Math.round(Number(rate.replace(",", ".")) * 100),
          endDate: endDate || null,
          depositInsurance: accountType !== "BROKERAGE" && accountType !== "CASH",
        }),
      }),
    onSuccess: async () => {
      setName("");
      await client.invalidateQueries({ queryKey: ["bank", id] });
    },
  });

  const archive = useMutation({
    mutationFn: () => api(`/api/v1/banks/${id}`, { method: "PATCH", body: JSON.stringify({ status: "ARCHIVED" }) }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["bank", id] });
    },
  });

  if (!detail.data) return <div className="muted">Загрузка банка…</div>;

  return (
    <div className="space-y-4">
      <Link to="/banks" className="muted text-sm">
        ← Все банки
      </Link>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{detail.data.bank.name}</h1>
        <Button type="button" variant="ghost" onClick={() => archive.mutate()}>
          В архив
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <Select value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
          <option value="">Все владельцы</option>
          {members.data?.map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
            </option>
          ))}
        </Select>
        <Select value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">Все типы</option>
          {Object.entries(ACCOUNT_TYPE_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        <Select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Все статусы</option>
          {Object.entries(STATUS_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        <Input placeholder="Валюта" value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
        <Input type="date" value={maturity} onChange={(e) => setMaturity(e.target.value)} aria-label="Срок окончания" />
      </div>
      <ErrorText error={actionError} />
      <div className="grid gap-3">
        {accounts.map((account) => (
          <div key={account.id} className="card flex items-center justify-between gap-3 p-4">
            <div>
              <div className="font-medium">{account.name}</div>
              <div className="muted text-sm">
                {ACCOUNT_TYPE_LABEL[account.type]} · {STATUS_LABEL[account.status]} · {account.endDate ?? "без срока"}
              </div>
            </div>
            <div className="text-right">
              <div className="money text-lg font-semibold">{money(account.balanceMinor, account.currency)}</div>
              <div className="muted text-sm">
                {account.nominalRateBps != null ? `${(account.nominalRateBps / 100).toFixed(2).replace(".", ",")}%` : "без ставки"}
              </div>
              {account.status !== "CLOSED" && account.status !== "ARCHIVED" ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="mt-2"
                  onClick={async () => {
                    setActionError(null);
                    try {
                      await api(`/api/v1/accounts/${account.id}/close`, { method: "POST", body: "{}" });
                      await client.invalidateQueries({ queryKey: ["bank", id] });
                    } catch (error) {
                      setActionError(error);
                    }
                  }}
                >
                  Закрыть
                </Button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      <form
        className="card grid gap-3 p-4 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          createAccount.mutate();
        }}
      >
        <h2 className="font-semibold sm:col-span-2">Новый счёт</h2>
        <Field label="Название">
          <Input value={name} onChange={(e) => setName(e.target.value)} required />
        </Field>
        <Field label="Владелец">
          <Select value={newOwner} onChange={(e) => setNewOwner(e.target.value)} required>
            <option value="">Выберите</option>
            {members.data?.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Тип">
          <Select value={accountType} onChange={(e) => setAccountType(e.target.value)}>
            {Object.entries(ACCOUNT_TYPE_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Ставка, %">
          <Input value={rate} onChange={(e) => setRate(e.target.value)} />
        </Field>
        <Field label="Дата окончания">
          <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </Field>
        <div className="flex items-end">
          <Button type="submit">Создать счёт</Button>
        </div>
        <ErrorText error={createAccount.error} />
        {members.data?.length === 0 ? (
          <p className="muted text-sm sm:col-span-2">Сначала добавьте участника семьи в настройках.</p>
        ) : null}
        <p className="muted text-xs sm:col-span-2">Начальный остаток вносится операцией в журнале, поле баланса отдельно не редактируется.</p>
      </form>
    </div>
  );
}
