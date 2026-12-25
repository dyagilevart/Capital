# ADR 0003. Сессии, CSRF и раздельные права токенов

## Статус

Принято.

## Контекст

Приложение хранит чувствительные финансовые данные. Вход выполняет Authentik, а не локальный пароль.

## Решение

Браузер начинает Authorization Code + PKCE на issuer Authentik. После callback API создаёт серверную сессию в HttpOnly cookie. Изменяющие запросы с cookie требуют CSRF-токен. Пользователь Authentik сопоставляется с локальным `User` по `authentikSubject`. Для будущих клиентов выпускаются API-токены `read` и `write`; в базе хранится только хеш токена.

Публичный вход остаётся только через Authentik. Локальная форма пароля доступна лишь когда явно заданы `AUTH_DEV_LOGIN=true`, `AUTH_DEV_USERNAME` и `AUTH_DEV_PASSWORD`. По умолчанию флаг выключен. Первичная настройка пароля не используется.

## Последствия

Без настроенных `AUTHENTIK_ISSUER`, client id, client secret и redirect URI войти нельзя. Секрет клиента хранится только в окружении. Публичный issuer: `https://auth.dyagilev.moscow/application/o/<slug>/`.
