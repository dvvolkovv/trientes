# Картинки товара с ИИ — план постройки (слайс GL)

> **Для исполнителя:** спека — `docs/superpowers/specs/2026-12-15-product-image-ai-design.md`.
> Шаги в чекбоксах; порядок задач не переставлять — каждая следующая опирается на
> предыдущую.

**Цель:** продавец правит своё фото и создаёт картинку с нуля голосом или текстом;
результат помечен «ИИ», расход считается в Postgres, ключ — только в заголовке.

**Устройство:** `POST` заводит задание (транзакция: лок → счёт суток → счёт месяца →
`PENDING`) и отвечает сразу; работа идёт фоном в том же процессе; экран опрашивает
статус. Файл результата лежит в приватном корне и становится публичным только по
нажатию «Добавить»/«Заменить».

**Технологии:** Prisma/Postgres, Next 16 route handlers, Gemini (`x-goog-api-key`),
vitest, Playwright.

---

### Задача 1: схема, миграция, реестр личных данных

**Файлы:** `prisma/schema.prisma`, `prisma/migrations/20261215<hhmm>_product_image_jobs/migration.sql`,
`src/lib/account/surface.ts`, тест `tests/account-data.test.ts` (уже есть).

- [ ] **Шаг 1.** Дописать в схему три enum и модель `ProductImageJob` по разделу 3
      спеки; связи: `company` Cascade, `product` SetNull, `actor` SetNull,
      `parent`/`children` SetNull. У `Product` — связь `imageJobs`.
- [ ] **Шаг 2.** Написать миграцию руками (чекаут — прод, `migrate dev` умеет
      предлагать сброс базы): три `CREATE TYPE`, `CREATE TABLE`, три индекса, четыре
      `ALTER TABLE … ADD CONSTRAINT … ON DELETE SET NULL/CASCADE`.
- [ ] **Шаг 3.** `npx prisma migrate deploy && npx prisma generate`.
- [ ] **Шаг 4.** Добавить `ProductImageJob: { included: false, why: "journal" }` в
      `PERSONAL_SURFACE` с объяснением в комментарии.
- [ ] **Шаг 5.** `npx vitest run tests/account-data.test.ts` — зелёный.
- [ ] **Шаг 6.** Коммит.

---

### Задача 2: чистые правила

**Файлы:** создать `src/lib/products/image-rules.ts`, тест
`tests/product-image.test.ts`.

- [ ] **Шаг 1. Тест (сперва падает).** Проверить: `isOwnCompanyPhoto` принимает
      `/uploads/products/<companyId>/<32 hex>.png|jpg|webp` своего предприятия и
      отвергает чужой каталог, имя не из 32 hex, `..`, `.svg`, адрес с хостом;
      `chainDepthOk`; `priceOf` (резерв = разбор + кадр + сверка; отказ = один разбор);
      `jobStuck` (PENDING старше 10 минут — да, свежая — нет);
      `parsePlan` (годный JSON; `action` вне списка; пустой промпт; промпт не на
      латинице → отказ; `changesProduct` не bool → false; лишние поля игнорируются;
      текст в ```json-заборе```); `parseVerify` (годный; `verdict` вне списка; `issues`
      не массив → пустой; больше 6 строк — обрезаем и говорим это числом).
- [ ] **Шаг 2.** `npx vitest run tests/product-image.test.ts` — FAIL (модуля нет).
- [ ] **Шаг 3.** Написать модуль: константы (`IMAGE_PER_DAY = 10`,
      `IMAGE_MONTH_BUDGET_USD = 100`, `IMAGE_PRICE_USD = 0.0336`,
      `IMAGE_TEXT_PRICE_USD = 0.0008`, `IMAGE_CHAIN_MAX = 5`,
      `IMAGE_INSTRUCTION_MAX = 600`, `IMAGE_JOB_STUCK_MS = 10 * 60_000`,
      `IMAGE_ISSUES_MAX = 6`), типы `PlanAction`/`Verdict`, функции из шага 1.
- [ ] **Шаг 4.** `npx vitest run tests/product-image.test.ts` — PASS.
- [ ] **Шаг 5.** Коммит.

---

### Задача 3: вызовы Gemini

**Файлы:** создать `src/lib/products/image-ai.ts`, тест — дописать в
`tests/product-image.test.ts` (разбор уже накрыт; здесь — сроки и заголовок).

- [ ] **Шаг 1.** Написать модуль: `imageAiEnabled()` (есть ли
      `GEMINI_IMAGE_API_KEY`), `planImageTask()` (шаг 1), `drawImage()` (шаг 2),
      `verifyImage()` (шаг 3). Все три зовут `generateContent` с
      `x-goog-api-key`, сроки 30/120/30 с через `AbortSignal.timeout`, ответ
      разбирают функциями задачи 2. Никаких `console.*` с URL и заголовками —
      только `console.error("product_image_upstream", status, code)`.
- [ ] **Шаг 2.** Системные подсказки: шаг 1 — «верни строго JSON
      `{action, prompt, changesProduct, note}`; `prompt` **по-английски**; `refuse`,
      если задание просит подделать документ, чужой знак, лицо человека или
      запрещённое; `changesProduct: true`, если правка меняет **сам товар** (цвет,
      форму, состав, надписи на упаковке), а не фон, свет или кадрирование»; шаг 3 —
      «сравни две картинки одного товара и ответь `{verdict, issues}`:
      `intact` — товар тот же, изменились фон/свет/кадр; `changed` — изменился сам
      товар; `unclear` — не разобрать».
- [ ] **Шаг 3.** Проверка байтов результата: PNG/JPEG/WebP по первым байтам
      (переиспользовать `imageSize`/свой `sniff`), иначе отказ `bad_result`.
- [ ] **Шаг 4.** `npx vitest run tests/outbound-timeouts.test.ts` — зелёный (у модуля
      есть срок).
- [ ] **Шаг 5.** Коммит.

---

### Задача 4: счёт и заведение задания

**Файлы:** создать `src/lib/products/image-jobs.ts`.

- [ ] **Шаг 1.** `imageUsage(companyId)` → `{ usedToday, remainingToday, monthUsd,
      budgetLeftUsd }` (двумя запросами: `count` суток предприятия со статусом не в
      `REFUSED/FAILED`, `aggregate sum(priceUsd)` за календарный месяц UTC).
- [ ] **Шаг 2.** `createImageJob(input)` — транзакция:
      `SELECT pg_advisory_xact_lock(7242001)` → счёт суток → счёт месяца → `create`
      `PENDING` с резервом `priceOf("reserve")`. Отказы:
      `image_daily_limit`, `image_budget_limit`, `chain_too_long`.
- [ ] **Шаг 3.** `finishImageJob` / `failImageJob` — записывают статус, цену по факту
      шагов, `finishedAt`.
- [ ] **Шаг 4.** Коммит.

---

### Задача 5: исполнитель задания

**Файлы:** создать `src/lib/products/image-run.ts`.

- [ ] **Шаг 1.** `runImageJob(jobId)`: читает строку, читает исходник с диска
      (`PRODUCT_MEDIA_ROOT`) или черновик родителя, зовёт шаг 1 → (`REFUSED` /
      `NEEDS_CONFIRM` / дальше), шаг 2 → пишет файл в
      `PRODUCT_IMAGE_DRAFT_ROOT/<jobId>/<32 hex>.png`, шаг 3 (только у правки) →
      `DONE`. Любая осечка — `failImageJob` с кодом, а не исключение наружу.
- [ ] **Шаг 2.** `logCompanyAction("PRODUCT_IMAGE_GENERATED")` при `DONE`.
- [ ] **Шаг 3.** Коммит.

---

### Задача 6: маршруты

**Файлы:** создать `src/app/api/products/image/route.ts` (POST — завести),
`src/app/api/products/image/[jobId]/route.ts` (GET — статус),
`src/app/api/products/image/[jobId]/confirm/route.ts`,
`src/app/api/products/image/[jobId]/save/route.ts`,
`src/app/api/product-image/[jobId]/[name]/route.ts` (приватная отдача).

- [ ] **Шаг 1.** Общая калитка — вынести `imageGate(companyId, productId, userId)` в
      `image-jobs.ts` по образцу `gateFor` из `src/app/actions/product-audio.ts`
      (черновик работает, участнику нужен блок `media`).
- [ ] **Шаг 2.** POST: тело `{companyId, productId, photoIndex?, parentId?,
      instruction, spokenLanguage?}`; **адрес источника берётся из базы**; завести
      задание, вернуть `{jobId, remainingToday}`, запустить `void runImageJob(id)`.
- [ ] **Шаг 3.** GET статус: отдаёт состояние, вердикт, `issues`, `note`, адрес
      черновика (`/api/product-image/<jobId>/<name>`), остаток суток; повисшее задание
      отдаёт как `failed` с кодом `stuck`.
- [ ] **Шаг 4.** confirm: ставит `confirmedAt` условным `updateMany` по
      `status: NEEDS_CONFIRM` и запускает работу дальше.
- [ ] **Шаг 5.** save: `rightsConfirmed` → копирует файл в
      `PRODUCT_MEDIA_ROOT/<companyId>/<32 hex>.png`, `registerMediaAsset`,
      пишет `savedUrl/savedAt`, журнал `PRODUCT_IMAGE_SAVED`, отдаёт
      `{url, w, h}` — клиент кладёт в `photos` и сохраняет форму как обычно.
- [ ] **Шаг 6.** Приватная отдача: имя `<32 hex>.png`, калитка «член предприятия с
      правом на паспорта», `cache-control: private, no-store`.
- [ ] **Шаг 7.** Дописать дверь сохранения в `DOORS` теста
      `tests/media-consent-doors.test.ts`, прогнать.
- [ ] **Шаг 8.** Коммит.

---

### Задача 7: метка «ИИ»

**Файлы:** `src/lib/products/apply-fields.ts`, `src/lib/products/validate.ts`
(тип `ProductPhoto`), `src/app/[locale]/product/[slug]/page.tsx` (`photosOf`),
`src/components/product/passport-screen.tsx`.

- [ ] **Шаг 1. Тест:** `markAiPhotos` ставит `ai: true` только адресам из таблицы
      заданий и **стирает** клиентский `ai` у остальных.
- [ ] **Шаг 2.** Реализовать `markAiPhotos` в `image-jobs.ts` и позвать из
      `applyProductFields` перед записью, когда среди изменений есть `photos`.
- [ ] **Шаг 3.** `ProductPhoto` получает `ai?: true`; валидатор клиентский `ai` не
      читает.
- [ ] **Шаг 4.** `photosOf` пробрасывает `ai`, `ScreenPhoto` получает поле, в кадре
      появляется значок «ИИ» (угол, `products.aiPhoto`).
- [ ] **Шаг 5.** Прогнать тесты, коммит.

---

### Задача 8: экран

**Файлы:** создать `src/components/product/image-studio.tsx`,
изменить `src/components/product/sections.tsx` (кнопки у кадра и под лентой),
`src/components/product/product-form.tsx` и `wizard.tsx` (пробросить признак ключа),
страницы кабинета паспорта (`imageAiEnabled()` на сервере).

- [ ] **Шаг 1.** Студия: поле задания, 🎙 (готовый `DictateButton`/запись через
      `/api/voice/transcribe` без правки), счётчик остатка, «до/после», вердикт,
      `changesProduct` + «Всё равно сделать», «Ещё правка», «Добавить», «Заменить».
      Опрос статуса раз в 2 с; `router.refresh()` в опросе **запрещён** (граница GA).
- [ ] **Шаг 2.** Кнопки только при `imageAiEnabled()`; все — `ADMIN_BUTTON`.
- [ ] **Шаг 3.** `npx vitest run tests/ui-buttons.test.ts tests/rtl.test.ts` — зелёные.
- [ ] **Шаг 4.** Коммит.

---

### Задача 9: слова

**Файлы:** `messages/en.json`, `scripts/translate-messages.ts` (глоссарий ru),
`src/lib/company-team/journal.ts` (два кода).

- [ ] **Шаг 1.** Ключи `cabinetProducts.image.*`, `products.aiPhoto`,
      `cabinetJournal.actions.PRODUCT_IMAGE_GENERATED/SAVED`.
- [ ] **Шаг 2.** Глоссарий: «правка», «задание», «черновик», «картинка, созданная ИИ».
- [ ] **Шаг 3.** `npm run i18n` (все 13 локалей), затем
      `npx vitest run tests/messages-parity.test.ts tests/merchant-labels.test.ts`.
- [ ] **Шаг 4.** Коммит.

---

### Задача 10: воркер и отчёт

**Файлы:** создать `src/lib/products/image-sweep.ts`, изменить `worker/index.ts`,
`src/lib/health-report.ts`.

- [ ] **Шаг 1.** `runImageDraftSweep()`: удаляет каталоги черновиков старше суток и
      помечает повисшие задания `FAILED` с кодом `stuck`; молчит, когда делать нечего
      (правило AA).
- [ ] **Шаг 2.** Прогон в воркере `40 3 * * *`.
- [ ] **Шаг 3.** Строка в ночной отчёт: расход месяца — **только** при >50 % потолка
      или прогнозе выше него.
- [ ] **Шаг 4.** Коммит.

---

### Задача 11: границы и сборка

- [ ] **Шаг 1.** Тест по исходникам: в `image-ai.ts` ключ только в заголовке
      (`x-goog-api-key`), в адресе его нет (`?key=` запрещён), и ни один `console.*`
      не печатает URL/заголовки.
- [ ] **Шаг 2.** `npx tsc --noEmit`, затем весь `npx vitest run`.
- [ ] **Шаг 3.** `NODE_OPTIONS=--max-old-space-size=6144 scripts/deploy.sh` (воркер —
      `scripts/deploy.sh trientes-worker`, он импортирует новый прогон).
- [ ] **Шаг 4.** Проверить снаружи без ключа: кнопок нет, `POST /api/products/image`
      отвечает `503 not_configured`, приватная отдача — `401` анониму.
- [ ] **Шаг 5.** Написать владельцу «готов к ключу» + IP сервера.
- [ ] **Шаг 6.** Коммит и `git push`.

---

### Задача 12: живой прогон (по «да» владельца — он платный)

- [ ] **Шаг 1.** `scripts/gl-live-seed.ts` — своё предприятие, точка, паспорт с фото.
- [ ] **Шаг 2.** Настоящим браузером: правка «убери фон» → вердикт; повтор над
      результатом; создание с нуля; «Всё равно сделать» на `changesProduct`;
      сохранение с галочкой прав; значок «ИИ» на публичной карточке; попытка снять
      флаг подменой тела запроса — флаг остаётся.
- [ ] **Шаг 3.** Отказы: 11-я картинка за сутки (`image_daily_limit`), потолок месяца
      (подстановкой расхода в базу), чужое предприятие — `403/404` на статус,
      черновик и сохранение.
- [ ] **Шаг 4.** `scripts/gl-live-clean.ts` — убрать за собой.
- [ ] **Шаг 5.** `npx vitest run tests/e2e/cabinet-no-hscroll.spec.ts` на 280/320/390.
- [ ] **Шаг 6.** Записать слайс в `CLAUDE.md`, коммит, push.
