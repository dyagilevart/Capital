import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { Button, Card } from "../ui";

export function AiPage() {
  const context = useQuery({ queryKey: ["ai"], queryFn: () => api<Record<string, unknown>>("/api/v1/ai-context") });
  const [copied, setCopied] = useState(false);

  async function download(path: string, filename: string) {
    const response = await fetch(path, { credentials: "include" });
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">AI-контекст</h1>
      <p className="muted text-sm">
        Экспорт текущих данных для ChatGPT. Платный API не используется. Секреты, номера карт и пароли не выгружаются.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          onClick={async () => {
            const markdown = await fetch("/api/v1/ai-context/markdown", { credentials: "include" }).then((r) => r.text());
            await navigator.clipboard.writeText(markdown);
            setCopied(true);
          }}
        >
          Скопировать контекст для ChatGPT
        </Button>
        <Button type="button" variant="ghost" onClick={() => download("/api/v1/ai-context", "family-capital-context.json")}>
          Скачать JSON
        </Button>
        <Button type="button" variant="ghost" onClick={() => download("/api/v1/ai-context/markdown", "family-capital-context.md")}>
          Скачать Markdown
        </Button>
        <Button type="button" variant="ghost" onClick={() => download("/api/v1/ai-context/csv", "family-capital-context.csv")}>
          Скачать CSV
        </Button>
      </div>
      {copied ? <p className="text-sm">Контекст скопирован.</p> : null}
      <Card className="overflow-auto p-4">
        <pre className="text-xs">{JSON.stringify(context.data ?? {}, null, 2)}</pre>
      </Card>
    </div>
  );
}
