# Umbrel

Манифест рассчитан на установку из своего репозитория приложений Umbrel.

1. Соберите образы API и веб из корня репозитория или укажите registry.
2. Скопируйте каталог `umbrel/family-capital` в репозиторий приложений.
3. Задайте `SESSION_SECRET` и пароль PostgreSQL в `docker-compose.yml` приложения.
4. В Authentik создайте OAuth2/OpenID Provider и приложение. Публичный issuer: `https://auth.dyagilev.moscow/application/o/<slug>/`.
5. Задайте переменные приложения, без записи секрета в git:
   - `APP_FAMILY_CAPITAL_AUTHENTIK_ISSUER` — issuer провайдера, вида `https://auth.dyagilev.moscow/application/o/<slug>/`
   - `APP_FAMILY_CAPITAL_AUTHENTIK_CLIENT_ID`
   - `APP_FAMILY_CAPITAL_AUTHENTIK_CLIENT_SECRET`
   - `APP_FAMILY_CAPITAL_AUTHENTIK_REDIRECT_URI` — точный redirect URI, зарегистрированный в Authentik, например `http://umbrel.local:8080/api/v1/auth/callback`
6. Откройте Family Capital и войдите через Authentik. Локальный пароль приложения на Umbrel не используется: `AUTH_DEV_LOGIN` остаётся `false`.

Данные хранятся в `${APP_DATA_DIR}/data`. Обновление приложения не должно удалять этот каталог.

Проверка манифеста на конкретной версии UmbrelOS выполняется на целевом устройстве: в этой среде Umbrel не запущен.
