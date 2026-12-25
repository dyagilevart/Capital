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

Для локальной разработки можно включить технический вход. В `.env` задайте `AUTH_DEV_LOGIN=true`, `AUTH_DEV_USERNAME` и `AUTH_DEV_PASSWORD`, затем перезапустите API. Пароль берите из окружения, не из репозитория. Пока флаг выключен или не задан, экран входа остаётся только с Authentik, а `POST /api/v1/auth/login` отвечает 404. Публичный сайт и Arcane этот флаг не включают.

## Authentik

Публичный Authentik: `https://auth.dyagilev.moscow`.

Для Family Capital нужен OAuth2/OpenID Provider и приложение, не proxy/forward-auth.

Подтверждённые endpoints:
- authorization: `https://auth.dyagilev.moscow/application/o/authorize/`
- token: `https://auth.dyagilev.moscow/application/o/token/`
- userinfo: `https://auth.dyagilev.moscow/application/o/userinfo/`

Issuer приложения: `https://auth.dyagilev.moscow/application/o/family-capital/`.  
Discovery: `https://auth.dyagilev.moscow/application/o/family-capital/.well-known/openid-configuration`.  
JWKS: `https://auth.dyagilev.moscow/application/o/family-capital/jwks/`.

Задайте в `.env`:
- `AUTHENTIK_ISSUER`
- `AUTHENTIK_CLIENT_ID`
- `AUTHENTIK_CLIENT_SECRET`
- `AUTHENTIK_REDIRECT_URI` — тот же URI, что зарегистрирован в Authentik

Для `pnpm dev` redirect URI: `http://localhost:5173/api/v1/auth/callback`.
Для Docker Compose: `http://localhost:8080/api/v1/auth/callback`.

Секрет клиента храните только в окружении, не в репозитории.

Технический вход `AUTH_DEV_LOGIN` предназначен только для локальной разработки. На `https://capital.dyagilev.moscow` он должен оставаться выключенным.

## Arcane (Umbrel)

Публикация идёт через Arcane на Umbrel (`http://umbrel-1.tail923158.ts.net:3552`). Источник кода — GitHub `https://github.com/dyagilevart/Capital.git`. Origin (`origin.cursor.com`) для этого репозитория не используется.

После пуша в `main` контейнер обновляет Arcane Git Sync. GitHub-hosted Actions проверяют тесты и сборку образов, но не деплоят на Umbrel: раннер GitHub не проходит Tailscale и пароль Umbrel перед Arcane. Входящий webhook Arcane с GitHub по той же причине недоступен.

1. Git Syncs → Git Repositories: `https://github.com/dyagilevart/Capital.git`, Authentication Type **None**.
2. Projects → From Git Repo → Pull, либо Add Sync и привязка к существующему проекту `family-capital`:
   - Branch: `main`
   - Compose path: `compose.yaml`
   - Sync Files: on
   - Auto Sync: on, интервал 5 минут
   - Redeploy Policy: **Always**
3. В `.env` проекта Arcane (не в git) скопируйте ключи из `compose.arcane.env.example`. Секреты только там.
4. Публичный сайт: `https://capital.dyagilev.moscow`. OpenResty Manager на Umbrel (`:34567`) проксирует этот хост на контейнер `:8092`. Пока DNS или сайт OpenResty не готовы, проверка: `http://umbrel-1.tail923158.ts.net:8092`.
5. В Authentik redirect URI: `https://capital.dyagilev.moscow/api/v1/auth/callback`. Issuer остаётся `https://auth.dyagilev.moscow/application/o/family-capital/`.

Первый sync сработает только когда `compose.yaml`, Dockerfiles и исходники уже есть в `main`. Пока Git Sync не включён, текущий проект Arcane собирает образы с ветки `cursor/family-capital-mvp-2829`. Локальные правки в рабочем дереве на Umbrel сами не уезжают.

CI на пуш в `main`: `.github/workflows/ci.yml`.

## OpenResty

OpenResty Manager: `http://umbrel-1.tail923158.ts.net:34567`. Схема как у `auth` / `immich` / `cloud`: отдельный хост, не путь на `dyagilev.moscow`.

1. Дождитесь, пока `capital.dyagilev.moscow` начнёт резолвиться в `95.165.148.75`.
2. Certificates → Let's Encrypt для `capital.dyagilev.moscow` (HTTP-01, порт 80 уже смотрит на OpenResty).
3. Upstreams → `family-capital` → `192.168.1.17:8092` (или `127.0.0.1:8092`, если OpenResty ходит на хост Umbrel).
4. Sites → новый сайт:
   - Domain: `capital.dyagilev.moscow`
   - Upstream: `family-capital`
   - SSL: сертификат из шага 2, HTTP → HTTPS
   - Proxy `/` и `/api/` на тот же upstream; callback Authentik: `/api/v1/auth/callback`
5. После публикации сайта в Arcane `.env` задайте `WEB_ORIGIN=https://capital.dyagilev.moscow`, `AUTHENTIK_REDIRECT_URI=https://capital.dyagilev.moscow/api/v1/auth/callback`, `COOKIE_SECURE=true` и перезапустите проект.

Эквивалентный фрагмент, если править nginx вручную:

```nginx
server {
  listen 80;
  server_name capital.dyagilev.moscow;
  return 301 https://$host$request_uri;
}

server {
  listen 443 ssl;
  http2 on;
  server_name capital.dyagilev.moscow;
  # ssl_certificate / ssl_certificate_key — сертификат OpenResty для этого хоста

  location / {
    proxy_pass http://192.168.1.17:8092;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Cookie $http_cookie;
    proxy_pass_header Set-Cookie;
  }
}
```

OpenResty Manager применяет конфиг сам после сохранения сайта. Отдельный `nginx -s reload` не нужен.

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
