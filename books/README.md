# Trientes Books — сервис учёта

Отдельный продукт: свой процесс (`trientes-books`, 127.0.0.1:3300), своя база
`trientes_books` и своя роль `books_app` (к базе сайта доступа нет). Снаружи —
`https://trientes.org/books/` (временно, до записи DNS `books.trientes.org`);
`/books/admin/` наружу закрыт. Архитектура —
`docs/superpowers/specs/2026-12-31-accounting-product-architecture-design.md`.

- Установка: `NODE_ENV=development npm install --include=dev --legacy-peer-deps`
- Миграции: `npx tsx` не нужен — `set -a; . ./.env; set +a; npx prisma migrate deploy`
  (только `deploy`; никаких `migrate dev`/`reset`, теневых баз нет).
- Тесты: `set -a; . ./.env; set +a; npx vitest run` (тестовая база `trientes_books_test`).
- Запуск: `env -u max_memory_restart pm2 start ecosystem.config.cjs`.
- `.env` сервиса сильнее окружения процесса, и сервис не стартует с чужой базой
  (`src/env.ts`).

## API (шаг 1)

Платформа (`Bearer tb_p_…`, ключ привязан к источнику): `POST /v1/tenants`
(идемпотентно по `externalId`), `GET /v1/tenants/:id`, `POST /v1/tenants/:id/keys`.
Организация (`Bearer tb_t_…`): `GET /v1/me`, `PATCH /v1/me/settings`.
Админка (`Bearer BOOKS_ADMIN_KEY`, только с машины): `/admin/platform-keys`,
`/admin/keys/:id/revoke`, `/admin/tenants`, `/admin/plans`,
`/admin/tenants/:id/{suspend,resume,plan}`. Ошибка — `{ ok: false, code }`.
