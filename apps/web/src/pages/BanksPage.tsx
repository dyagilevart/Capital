import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, money } from "../api";
import { Button, Card, Empty, ErrorText, Field, Input } from "../ui";

interface BankRow {
  id: string;
  name: string;
  brandColor: string;
  status: string;
  totalMinor: string;
  activeAccountCount: number;
  weightedAverageRateBps: number;
  expectedIncomeMinor: string;
  insuranceLimitMinor: string;
  insuranceExcessMinor: string;
  lastReconciliationAt: string | null;
  legalEntityId: string;
}

export function BanksPage() {
  const client = useQueryClient();
  const banks = useQuery({ queryKey: ["banks"], queryFn: () => api<BankRow[]>("/api/v1/banks") });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [legalEntityId, setLegalEntityId] = useState("");
  const [brandColor, setBrandColor] = useState("#0f766e");
  const create = useMutation({
    mutationFn: () =>
      api("/api/v1/banks", {
        method: "POST",
        body: JSON.stringify({
          name,
          legalEntityId: legalEntityId || name,
          brandColor,
          insuranceLimitMinor: "140000000",
        }),
      }),
    onSuccess: async () => {
      setOpen(false);
      setName("");
      await client.invalidateQueries({ queryKey: ["banks"] });
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Банки</h1>
        <Button type="button" onClick={() => setOpen((value) => !value)}>
          Добавить банк
        </Button>
      </div>
      {open ? (
        <Card>
        <form
          className="grid gap-3 p-4 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          <Field label="Название">
            <Input value={name} onChange={(e) => setName(e.target.value)} required />
          </Field>
          <Field label="Юридическое лицо">
            <Input value={legalEntityId} onChange={(e) => setLegalEntityId(e.target.value)} placeholder="Если пусто, совпадёт с названием" />
          </Field>
          <Field label="Цвет">
            <Input type="color" value={brandColor} onChange={(e) => setBrandColor(e.target.value)} />
          </Field>
          <div className="flex items-end">
            <Button type="submit">Сохранить</Button>
          </div>
          <ErrorText error={create.error} />
        </form>
        </Card>
      ) : null}
      {banks.data?.length === 0 ? <Empty title="Банков пока нет" text="Добавьте банк. Он останется в реестре даже без счетов." /> : null}
      <div className="grid gap-3">
        {banks.data?.map((bank) => (
          <Link key={bank.id} to={`/banks/${bank.id}`} className="block">
            <Card className="p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="h-10 w-10 rounded-2xl" style={{ background: bank.brandColor }} />
                <div>
                  <div className="font-semibold">{bank.name}</div>
                  <div className="muted text-sm">
                    {bank.status === "PENDING" ? "На подключении" : bank.status === "ARCHIVED" ? "Архив" : "Активен"} · счетов {bank.activeAccountCount}
                  </div>
                </div>
              </div>
              <div className="money text-xl font-semibold">{money(bank.totalMinor)}</div>
            </div>
            <div className="muted mt-3 grid gap-1 text-sm sm:grid-cols-3">
              <span>Ставка {(bank.weightedAverageRateBps / 100).toFixed(2).replace(".", ",")}%</span>
              <span>Ожидаемый доход {money(bank.expectedIncomeMinor)}</span>
              <span>Сверх лимита {money(bank.insuranceExcessMinor)}</span>
              <span>Лимит {money(bank.insuranceLimitMinor)}</span>
              <span>Юрлицо {bank.legalEntityId}</span>
              <span>Сверка {bank.lastReconciliationAt ? bank.lastReconciliationAt.slice(0, 10) : "нет данных"}</span>
            </div>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
