import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { Button, ErrorText, Field, Input } from "../ui";

export function SettingsPage() {
  const client = useQueryClient();
  const members = useQuery({
    queryKey: ["members"],
    queryFn: () => api<{ id: string; name: string; color: string; isActive: boolean }[]>("/api/v1/members"),
  });
  const cashAccounts = useQuery({
    queryKey: ["accounts"],
    queryFn: () => api<{ id: string; name: string; type: string; balanceMinor: string }[]>("/api/v1/accounts"),
  });
  const [name, setName] = useState("");
  const [color, setColor] = useState("#2563eb");
  const [cashName, setCashName] = useState("Наличные");
  const [cashOwner, setCashOwner] = useState("");
  const [preview, setPreview] = useState<string>("");
  const [backupText, setBackupText] = useState("");
  const [message, setMessage] = useState("");

  const addMember = useMutation({
    mutationFn: () => api("/api/v1/members", { method: "POST", body: JSON.stringify({ name, color }) }),
    onSuccess: async () => {
      setName("");
      await client.invalidateQueries({ queryKey: ["members"] });
    },
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Настройки</h1>
      <section className="card space-y-3 p-4">
        <h2 className="font-semibold">Участники семьи</h2>
        <ul className="space-y-1 text-sm">
          {members.data?.map((member) => (
            <li key={member.id} className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-full" style={{ background: member.color }} />
              {member.name}
            </li>
          ))}
        </ul>
        <form
          className="grid gap-3 sm:grid-cols-3"
          onSubmit={(event) => {
            event.preventDefault();
            addMember.mutate();
          }}
        >
          <Field label="Имя">
            <Input value={name} onChange={(e) => setName(e.target.value)} required />
          </Field>
          <Field label="Цвет">
            <Input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
          </Field>
          <div className="flex items-end">
            <Button type="submit">Добавить</Button>
          </div>
        </form>
        <ErrorText error={addMember.error} />
      </section>

      <section className="card space-y-3 p-4">
        <h2 className="font-semibold">Наличные без банка</h2>
        <form
          className="grid gap-3 sm:grid-cols-3"
          onSubmit={async (event) => {
            event.preventDefault();
            await api("/api/v1/accounts", {
              method: "POST",
              body: JSON.stringify({
                ownerId: cashOwner,
                name: cashName,
                type: "CASH",
                currency: "RUB",
                depositInsurance: false,
              }),
            });
            await client.invalidateQueries({ queryKey: ["accounts"] });
          }}
        >
          <Field label="Название">
            <Input value={cashName} onChange={(e) => setCashName(e.target.value)} />
          </Field>
          <Field label="Владелец">
            <select
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2.5"
              value={cashOwner}
              onChange={(e) => setCashOwner(e.target.value)}
              required
            >
              <option value="">Выберите</option>
              {members.data?.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
            </select>
          </Field>
          <div className="flex items-end">
            <Button type="submit">Создать</Button>
          </div>
        </form>
        <ul className="text-sm muted">
          {cashAccounts.data
            ?.filter((account) => account.type === "CASH")
            .map((account) => (
              <li key={account.id}>{account.name}</li>
            ))}
        </ul>
      </section>

      <section className="card space-y-3 p-4">
        <h2 className="font-semibold">Резервная копия JSON</h2>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            onClick={async () => {
              const backup = await api<unknown>("/api/v1/backup");
              const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
              const url = URL.createObjectURL(blob);
              const link = document.createElement("a");
              link.href = url;
              link.download = "family-capital-backup.json";
              link.click();
              URL.revokeObjectURL(url);
            }}
          >
            Скачать копию
          </Button>
        </div>
        <Field label="Файл для восстановления">
          <Input
            type="file"
            accept="application/json"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              setBackupText(await file.text());
              setPreview("");
              setMessage("");
            }}
          />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={!backupText}
            onClick={async () => {
              const result = await api<unknown>("/api/v1/backup/preview", {
                method: "POST",
                body: backupText,
              });
              setPreview(JSON.stringify(result, null, 2));
            }}
          >
            Проверить и показать предпросмотр
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={!preview}
            onClick={async () => {
              if (!window.confirm("Восстановление заменит текущие финансовые данные. Продолжить?")) return;
              await api("/api/v1/backup/restore", { method: "POST", body: backupText });
              setMessage("Финансовое состояние восстановлено.");
              await client.invalidateQueries();
            }}
          >
            Восстановить
          </Button>
        </div>
        {preview ? <pre className="overflow-auto text-xs">{preview}</pre> : null}
        {message ? <p className="text-sm">{message}</p> : null}
      </section>

      <Button
        type="button"
        variant="ghost"
        onClick={async () => {
          await api("/api/v1/auth/logout", { method: "POST", body: "{}" });
          await client.invalidateQueries({ queryKey: ["auth"] });
        }}
      >
        Выйти
      </Button>
    </div>
  );
}
