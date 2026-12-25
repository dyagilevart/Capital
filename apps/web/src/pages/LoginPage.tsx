import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, setCsrf } from "../api";
import { Button, Card, ErrorText, Field, Input } from "../ui";

const ERRORS: Record<string, string> = {
  "not-configured": "Вход через Authentik ещё не настроен. Нужны issuer, client id, client secret и redirect URI.",
  state: "Сессия входа устарела. Начните вход снова.",
  token: "Authentik не вернул данные пользователя.",
  callback: "Не удалось завершить вход через Authentik.",
};

export function LoginPage({
  oidcConfigured,
  devLoginEnabled,
}: {
  oidcConfigured: boolean;
  devLoginEnabled: boolean;
}) {
  const client = useQueryClient();
  const errorCode = new URLSearchParams(window.location.search).get("authError");
  const error = errorCode ? (ERRORS[errorCode] ?? "Не удалось войти.") : null;
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [formError, setFormError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <Card className="w-full max-w-md">
        <div className="space-y-4 p-6">
          <div>
            <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Family Capital</div>
            <h1 className="mt-2 text-2xl font-semibold">Вход</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {devLoginEnabled
                ? "Для локальной разработки можно войти технической учётной записью или через Authentik."
                : "Вход только через Authentik. Пароль приложения больше не используется."}
            </p>
          </div>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          {!oidcConfigured ? (
            <p className="text-sm text-muted-foreground">
              Оператор должен задать AUTHENTIK_ISSUER, AUTHENTIK_CLIENT_ID, AUTHENTIK_CLIENT_SECRET и AUTHENTIK_REDIRECT_URI.
            </p>
          ) : null}
          <Button
            type="button"
            className="w-full"
            disabled={!oidcConfigured}
            onClick={() => {
              window.location.href = "/api/v1/auth/login";
            }}
          >
            Войти через Authentik
          </Button>
          {devLoginEnabled ? (
            <form
              className="space-y-4 border-t border-[var(--line)] pt-4"
              onSubmit={async (event) => {
                event.preventDefault();
                setPending(true);
                setFormError(null);
                try {
                  const result = await api<{ csrfToken: string }>("/api/v1/auth/login", {
                    method: "POST",
                    body: JSON.stringify({ username, password }),
                  });
                  setCsrf(result.csrfToken);
                  await client.invalidateQueries({ queryKey: ["auth"] });
                } catch (err) {
                  setFormError(err);
                } finally {
                  setPending(false);
                }
              }}
            >
              <p className="text-sm text-muted-foreground">Технический вход только для локальной разработки.</p>
              <Field label="Имя пользователя">
                <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
              </Field>
              <Field label="Пароль">
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </Field>
              <ErrorText error={formError} />
              <Button type="submit" disabled={pending} className="w-full">
                Войти
              </Button>
            </form>
          ) : null}
        </div>
      </Card>
    </div>
  );
}
