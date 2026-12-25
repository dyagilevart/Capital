import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { Button, Card, Field, Input } from "../ui";

type View = "week" | "month" | "quarter" | "year";

interface Item {
  id: string;
  title: string;
  occursOn: string;
  type: string;
}

function range(view: View, anchor: string): { from: string; to: string } {
  const date = new Date(`${anchor}T00:00:00.000Z`);
  if (view === "week") {
    const day = date.getUTCDay() || 7;
    const from = new Date(date);
    from.setUTCDate(date.getUTCDate() - day + 1);
    const to = new Date(from);
    to.setUTCDate(from.getUTCDate() + 6);
    return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
  }
  if (view === "month") {
    const from = `${anchor.slice(0, 7)}-01`;
    const end = new Date(`${from}T00:00:00.000Z`);
    end.setUTCMonth(end.getUTCMonth() + 1);
    end.setUTCDate(0);
    return { from, to: end.toISOString().slice(0, 10) };
  }
  if (view === "quarter") {
    const month = date.getUTCMonth();
    const startMonth = Math.floor(month / 3) * 3;
    const from = new Date(Date.UTC(date.getUTCFullYear(), startMonth, 1));
    const to = new Date(Date.UTC(date.getUTCFullYear(), startMonth + 3, 0));
    return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
  }
  return { from: `${anchor.slice(0, 4)}-01-01`, to: `${anchor.slice(0, 4)}-12-31` };
}

export function CalendarPage() {
  const [view, setView] = useState<View>("month");
  const [anchor, setAnchor] = useState(new Date().toISOString().slice(0, 10));
  const [title, setTitle] = useState("");
  const bounds = useMemo(() => range(view, anchor), [view, anchor]);
  const events = useQuery({
    queryKey: ["calendar", bounds.from, bounds.to],
    queryFn: () => api<Item[]>(`/api/v1/calendar?from=${bounds.from}&to=${bounds.to}`),
  });

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Календарь</h1>
      <div className="flex flex-wrap gap-2">
        {(["week", "month", "quarter", "year"] as View[]).map((item) => (
          <Button key={item} type="button" variant={view === item ? "default" : "ghost"} onClick={() => setView(item)}>
            {item === "week" ? "Неделя" : item === "month" ? "Месяц" : item === "quarter" ? "Квартал" : "Год"}
          </Button>
        ))}
        <Input type="date" value={anchor} onChange={(e) => setAnchor(e.target.value)} className="w-auto" />
      </div>
      <p className="muted text-sm">
        {bounds.from} — {bounds.to}
      </p>
      <Card className="p-4">
        <h2 className="font-semibold">Хронология</h2>
        <ul className="mt-3 space-y-2">
          {events.data?.length === 0 ? <li className="muted">В этом периоде событий нет</li> : null}
          {events.data?.map((event) => (
            <li key={event.id} className="flex justify-between gap-3 border-b border-[var(--line)] py-2 text-sm">
              <span>{event.title}</span>
              <span className="muted">{event.occursOn}</span>
            </li>
          ))}
        </ul>
      </Card>
      <Card>
      <form
        className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end"
        onSubmit={async (event) => {
          event.preventDefault();
          await api("/api/v1/events", {
            method: "POST",
            body: JSON.stringify({ type: "USER", title, occursOn: anchor }),
          });
          setTitle("");
          await events.refetch();
        }}
      >
        <Field label="Своё событие">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} required />
        </Field>
        <Button type="submit">Добавить</Button>
      </form>
      </Card>
    </div>
  );
}
