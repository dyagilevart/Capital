import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, setCsrf } from "../api";
import { Button, Card, ErrorText, Field, Input } from "../ui";

export function LoginPage({ setupRequired }: { setupRequired: boolean }) {
  const client = useQueryClient();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <Card className="w-full max-w-md">
        <form
          className="space-y-4 p-6"
          onSubmit={async (event) => {
            event.preventDefault();
            setPending(true);
            setError(null);
            try {
              const result = await api<{ csrfToken: string }>(
                setupRequired ? "/api/v1/auth/setup" : "/api/v1/auth/login",
                { method: "POST", body: JSON.stringify({ username, password }) },
              );
              setCsrf(result.csrfToken);
              await client.invalidateQueries({ queryKey: ["auth"] });
            } catch (err) {
              setError(err);
            } finally {
              setPending(false);
            }
          }}
        >
          <div>
            <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Family Capital</div>
            <h1 className="mt-2 text-2xl font-semibold">{setupRequired ? "Первичная настройка" : "Вход"}</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {setupRequired
                ? "Создайте пароль администратора. Минимум 10 символов."
                : "Войдите, чтобы открыть учёт семейного капитала."}
            </p>
          </div>
          <Field label="Имя пользователя">
            <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
          </Field>
          <Field label="Пароль">
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={setupRequired ? "new-password" : "current-password"}
              required
              minLength={setupRequired ? 10 : 1}
            />
          </Field>
          <ErrorText error={error} />
          <Button type="submit" disabled={pending} className="w-full">
            {setupRequired ? "Создать доступ" : "Войти"}
          </Button>
        </form>
      </Card>
    </div>
  );
}
