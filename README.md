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

При первом открытии создайте пароль администратора. Демо-данные не загружаются сами.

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
