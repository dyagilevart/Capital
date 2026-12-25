import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { parseMajorInput } from "@family-capital/shared";
import { api, money, newKey, OP_LABEL, STATUS_LABEL } from "../api";
import { Button, Card, Choice, ErrorText, Field, Input, Textarea } from "../ui";

interface Account {
  id: string;
  name: string;
  currency: string;
  balanceMinor: string;
  status: string;
}

interface Operation {
  id: string;
  type: string;
  amountMinor: string;
  currency: string;
  occurredOn: string;
  status: string;
  comment: string | null;
  sourceAccountId: string | null;
  destinationAccountId: string | null;
}

export function OperationsPage() {
  const client = useQueryClient();
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: () => api<Account[]>("/api/v1/accounts") });
  const operations = useQuery({ queryKey: ["operations"], queryFn: () => api<Operation[]>("/api/v1/operations") });
  const history = useQuery({
    queryKey: ["reconciliations"],
    queryFn: () =>
      api<{ id: string; accountId: string; discrepancyMinor: string; reason: string | null; createdAt: string }[]>(
        "/api/v1/reconciliations",
      ),
  });

  const openAccounts = (accounts.data ?? []).filter((account) => account.status !== "CLOSED" && account.status !== "ARCHIVED");
  const names = useMemo(() => new Map((accounts.data ?? []).map((account) => [account.id, account.name])), [accounts.data]);

  const [type, setType] = useState("INTERNAL_TRANSFER");
  const [sourceAccountId, setSource] = useState("");
  const [destinationAccountId, setDest] = useState("");
  const [amount, setAmount] = useState("");
  const [occurredOn, setOccurredOn] = useState(new Date().toISOString().slice(0, 10));
  const [status, setStatus] = useState("CONFIRMED");
  const [comment, setComment] = useState("");
  const [file, setFile] = useState<File | null>(null);

  const create = useMutation({
    mutationFn: async () => {
      let attachmentId: string | undefined;
      if (file) {
        const form = new FormData();
        form.append("file", file);
        const uploaded = await api<{ id: string }>("/api/v1/attachments", { method: "POST", body: form });
        attachmentId = uploaded.id;
      }
      const minor = parseMajorInput(amount).toString();
      return api("/api/v1/operations", {
        method: "POST",
        body: JSON.stringify({
          type,
          sourceAccountId: sourceAccountId || null,
          destinationAccountId: destinationAccountId || null,
          amountMinor: minor,
          currency: "RUB",
          occurredOn,
          status,
          comment: comment || null,
          informationSource: attachmentId ? "screenshot" : "manual",
          attachmentId: attachmentId ?? null,
          idempotencyKey: newKey(),
        }),
      });
    },
    onSuccess: async () => {
      setAmount("");
      setComment("");
      await client.invalidateQueries();
    },
  });

  const [reconAccount, setReconAccount] = useState("");
  const [actual, setActual] = useState("");
  const [reason, setReason] = useState("");
  const [discrepancy, setDiscrepancy] = useState<{ calculatedMinor: string; actualMinor: string; discrepancyMinor: string } | null>(null);

  const reconcile = useMutation({
    mutationFn: async (createAdjustment: boolean) => {
      const actualBalanceMinor = parseMajorInput(actual).toString();
      return api<{
        matched?: boolean;
        needsReason?: boolean;
        calculatedMinor?: string;
        actualMinor?: string;
        discrepancyMinor?: string;
      }>("/api/v1/reconciliations", {
        method: "POST",
        body: JSON.stringify({
          accountId: reconAccount,
          actualBalanceMinor,
          reason: reason || undefined,
          createAdjustment,
          idempotencyKey: newKey(),
          occurredOn,
        }),
      });
    },
    onSuccess: async (result) => {
      if (result.needsReason) {
        setDiscrepancy({
          calculatedMinor: result.calculatedMinor ?? "0",
          actualMinor: result.actualMinor ?? "0",
          discrepancyMinor: result.discrepancyMinor ?? "0",
        });
        return;
      }
      setDiscrepancy(null);
      setActual("");
      setReason("");
      await client.invalidateQueries();
    },
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Операции</h1>
      <Card>
      <form
        className="grid gap-3 p-4 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate();
        }}
      >
        <Field label="Тип">
          <Choice
            testId="operation-type"
            value={type}
            onValueChange={setType}
            options={Object.entries(OP_LABEL).map(([value, label]) => ({ value, label }))}
          />
        </Field>
        <Field label="Статус">
          <Choice
            value={status}
            onValueChange={setStatus}
            options={[
              { value: "CONFIRMED", label: "Подтверждена" },
              { value: "PLANNED", label: "План, остаток не меняет" },
            ]}
          />
        </Field>
        <Field label="Счёт списания">
          <Choice
            testId="source-account"
            value={sourceAccountId}
            onValueChange={setSource}
            allowEmpty
            emptyLabel="Не нужен"
            options={openAccounts.map((account) => ({
              value: account.id,
              label: `${account.name} · ${money(account.balanceMinor)}`,
            }))}
          />
        </Field>
        <Field label="Счёт зачисления">
          <Choice
            testId="destination-account"
            value={destinationAccountId}
            onValueChange={setDest}
            allowEmpty
            emptyLabel="Не нужен"
            options={openAccounts.map((account) => ({
              value: account.id,
              label: `${account.name} · ${money(account.balanceMinor)}`,
            }))}
          />
        </Field>
        <Field label="Сумма, ₽">
          <Input data-testid="operation-amount" value={amount} onChange={(e) => setAmount(e.target.value)} required placeholder="1000000,00" />
        </Field>
        <Field label="Дата">
          <Input type="date" value={occurredOn} onChange={(e) => setOccurredOn(e.target.value)} required />
        </Field>
        <Field label="Комментарий">
          <Textarea value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
        <Field label="Скриншот или документ">
          <Input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <div className="sm:col-span-2">
          <ErrorText error={create.error} />
          <Button type="submit" className="mt-2">
            Провести операцию
          </Button>
        </div>
      </form>
      </Card>

      <Card className="space-y-3 p-4">
        <h2 className="font-semibold">Сверка остатка</h2>
        <p className="muted text-sm">Введите фактический остаток из банковского приложения. Расхождение не записывается молча.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Счёт">
            <Choice
              testId="recon-account"
              value={reconAccount}
              onValueChange={setReconAccount}
              allowEmpty
              emptyLabel="Выберите счёт"
              options={openAccounts.map((account) => ({
                value: account.id,
                label: `${account.name} · расчёт ${money(account.balanceMinor)}`,
              }))}
            />
          </Field>
          <Field label="Фактический остаток, ₽">
            <Input data-testid="recon-actual" value={actual} onChange={(e) => setActual(e.target.value)} />
          </Field>
        </div>
        {discrepancy ? (
          <div className="rounded-xl border border-[var(--line)] p-3 text-sm">
            <p>Расчётный остаток: {money(discrepancy.calculatedMinor)}</p>
            <p>Фактический остаток: {money(discrepancy.actualMinor)}</p>
            <p>Расхождение: {money(discrepancy.discrepancyMinor)}</p>
            <Field label="Причина">
              <Textarea data-testid="recon-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <Button
              type="button"
              className="mt-3"
              disabled={!reason.trim()}
              onClick={() => reconcile.mutate(true)}
            >
              Создать корректирующую операцию
            </Button>
          </div>
        ) : (
          <Button type="button" onClick={() => reconcile.mutate(false)}>
            Сверить
          </Button>
        )}
        <ErrorText error={reconcile.error} />
        <div>
          <h3 className="text-sm font-medium">История сверок</h3>
          <ul className="mt-2 space-y-1 text-sm">
            {history.data?.map((row) => (
              <li key={row.id}>
                {names.get(row.accountId) ?? row.accountId}: расхождение {money(row.discrepancyMinor)}
                {row.reason ? ` · ${row.reason}` : ""}
              </li>
            ))}
          </ul>
        </div>
      </Card>

      <section className="space-y-2">
        <h2 className="font-semibold">Журнал</h2>
        {operations.data?.map((operation) => (
          <Card key={operation.id} className="flex flex-col gap-1 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="font-medium">{OP_LABEL[operation.type] ?? operation.type}</div>
              <div className="muted text-sm">
                {operation.occurredOn} · {STATUS_LABEL[operation.status]}
                {operation.sourceAccountId ? ` · ${names.get(operation.sourceAccountId)}` : ""}
                {operation.destinationAccountId ? ` → ${names.get(operation.destinationAccountId)}` : ""}
              </div>
              {operation.comment ? <div className="text-sm">{operation.comment}</div> : null}
            </div>
            <div className="flex items-center gap-3">
              <div className="money font-semibold">{money(operation.amountMinor, operation.currency)}</div>
              {operation.status === "PLANNED" ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={async () => {
                    await api(`/api/v1/operations/${operation.id}/confirm`, { method: "POST", body: "{}" });
                    await client.invalidateQueries();
                  }}
                >
                  Подтвердить
                </Button>
              ) : null}
              {operation.status === "CONFIRMED" ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={async () => {
                    if (!window.confirm("Сторнировать операцию? Исходная запись останется в истории.")) return;
                    await api(`/api/v1/operations/${operation.id}/reverse`, {
                      method: "POST",
                      body: JSON.stringify({ idempotencyKey: newKey(), occurredOn }),
                    });
                    await client.invalidateQueries();
                  }}
                >
                  Сторно
                </Button>
              ) : null}
            </div>
          </Card>
        ))}
      </section>
    </div>
  );
}
