# Family Capital

Самостоятельно размещаемая система учёта семейного капитала: вклады, накопительные счета и страховые лимиты.

Интерфейс на русском. Stage 1 (MVP) описан в [ARCHITECTURE.md](ARCHITECTURE.md) и [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).

## Требования

- Node.js 22
- pnpm 10
- PostgreSQL 16
- Docker и Docker Compose для контейнерного запуска

## Локальный запуск

```bash
cp .env.example .env
pnpm install
pnpm --filter @family-capital/api prisma:migrate
pnpm dev
```

Веб: http://localhost:5173  
API: http://localhost:3001  
Документация API: http://localhost:3001/api/docs

Вход только через Authentik. Локальный пароль и первичная настройка пароля отключены. Демо-данные не загружаются сами.

## Authentik

Страница `https://auth.dyagilev.moscow/if/user/#/library` — библиотека пользователя Authentik, не OIDC endpoint.

С этого хоста подтверждены:
- authorization: `https://auth.dyagilev.moscow/application/o/authorize/`
- token: `https://auth.dyagilev.moscow/application/o/token/`
- userinfo: `https://auth.dyagilev.moscow/application/o/userinfo/`

Issuer зависит от slug приложения: `https://auth.dyagilev.moscow/application/o/<slug>/`. Discovery: `https://auth.dyagilev.moscow/application/o/<slug>/.well-known/openid-configuration`.

В Authentik создайте OAuth2/OpenID Provider и приложение, затем задайте в `.env`:
- `AUTHENTIK_ISSUER`
- `AUTHENTIK_CLIENT_ID`
- `AUTHENTIK_CLIENT_SECRET`
- `AUTHENTIK_REDIRECT_URI` — тот же URI, что зарегистрирован в Authentik

Для `pnpm dev` redirect URI: `http://localhost:5173/api/v1/auth/callback`.
Для Docker Compose: `http://localhost:8080/api/v1/auth/callback`.

Секрет клиента храните только в окружении, не в репозитории.

Синтетические демо-данные:

```bash
ENABLE_DEMO_SEED=true pnpm seed:demo
```

## Проверки

```bash
pnpm test
pnpm typecheck
pnpm lint
pnpm --filter @family-capital/web exec playwright install chromium
pnpm test:e2e
```

Playwright поднимает отдельную базу `family_capital_e2e` на локальном PostgreSQL.

## Docker Compose

```bash
cp .env.example .env
docker compose up --build
```

Данные PostgreSQL и вложения хранятся в томах и не пропадают при пересоздании контейнеров.

## Документы

- [ARCHITECTURE.md](ARCHITECTURE.md)
- [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md)
- [TASKS.md](TASKS.md)
- [docs/adr](docs/adr)
- [docs/BACKUP.md](docs/BACKUP.md)
- [umbrel/README.md](umbrel/README.md)
