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

## Ядро учёта (шаг 2)

Ключом организации (`tb_t_…`):

- `GET/POST /v1/assets` — монеты организации (код `BTC`, `USDT.ETH`, сеть, контракт, знаки). Фиат не заводится.
- `GET/POST /v1/accounts`, `PATCH /v1/accounts/:code`, `POST /v1/accounts/template` — план счетов (дерево, данные организации).
- `GET/POST /v1/dimensions`, `PATCH /v1/dimensions/:id` — филиал → точка → касса/склад, проекты, места затрат.
- `GET/POST /v1/money-accounts`, `PATCH …/:id` — касса, банк, эквайринг, криптокошелёк, биржа; свой счёт плана заводится сам.
- `PUT/GET /v1/rates` — курсы на дату (не старше 10 дней к дате проводки).
- `GET/POST /v1/counterparties`, `GET/POST /v1/items` — контрагенты и номенклатура с кодами паспорта.
- `POST/GET /v1/entries`, `GET /v1/entries/:id`, `POST /v1/entries/:id/reverse` — журнал; `externalId` — ключ идемпотентности.
- `GET /v1/periods`, `GET /v1/periods/:month/checklist`, `POST /v1/periods/:month/close` (`{force?, by?}`) и `/reopen` (`{reason}`) — закрытие месяца. Открытые пункты листа (смены, выписки, черновики, амортизация, результат по монетам) держат закрытие (`409 checklist_open` с `open_items`), пока не передан `force: true`; тогда они записываются в месяц.
- `GET /v1/reports/cash-flow?from&to` — движение денег прямым методом по счетам той стороны проводки, что не деньги.
- `GET /v1/reports/trial-balance?from&to&dimension` — оборотно-сальдовая ведомость в валюте учёта.

Снос организации — `npx tsx scripts/purge-tenant.ts <id>` (строки проводок держат счета ссылкой NO ACTION).

## Кассы и смены (шаг 5)

Ключом организации: `GET/POST /v1/cash-desks` (касса = аналитика CASH_DESK + счёт наличных под «Кассой»),
`POST /v1/cash-desks/:id/shifts` (открыть смену пересчётом), `GET /v1/shifts`, `GET /v1/shifts/:id` (Z-отчёт),
`POST /v1/shifts/:id/moves` (внесение `CASH_IN` / инкассация `CASH_OUT`, вторая сторона — денежный счёт той же
валюты или «деньги в пути»), `POST /v1/shifts/:id/close` (наличная выручка по Z-отчёту гасит расчёты с покупателями,
расхождение пересчёта — недостача или излишек). Панель: `/panel/cash` (роль EDIT ведёт кассы, формы с токеном сеанса).
Ведомость принимает `?source=hj` — только проводки, присланные платформой (для её сверки).

## Счета: продажа и покупка (шаг 5, слайс KI)

Ключом организации: `POST /v1/invoices` (`kind` SALE|PURCHASE, `counterparty`, строки `description/qty/price/taxPercent/account`,
`pricesIncludeTax`, `supplierRef` у счёта поставщика, `issue: true` — выставить сразу; `externalId` — идемпотентность),
`GET /v1/invoices?kind&filter=open|overdue|draft|all`, `GET/DELETE /v1/invoices/:id` (удаляется только черновик),
`POST /v1/invoices/:id/issue` (номер и проводка долга), `POST …/payments` (деньги той же валюты; больше долга — отказ;
у валютного счёта — курсовая разница), `POST …/payments/:pid/reverse`, `POST …/cancel` (сторно, только без живых оплат),
`GET /v1/reports/aging?kind` — старение долгов по контрагентам и валютам. Все тела несут `by` — кто действовал.
Панель: `/panel/invoices` (роль EDIT ведёт счета).

## Электронный счёт EN 16931 (слайс LG)

- `GET /v1/invoices/:id/einvoice?profile=xrechnung|peppol` — файл UBL 2.1 выставленного счёта
  покупателю или кредитового счёта (`Invoice` 380 / `CreditNote` 381). Чего не хватает —
  `409 einvoice_incomplete` со списком `blocks` (`seller_contact`, `buyer_endpoint`,
  `buyer_reference`, `zero_category`, `seller_endpoint_peppol`…).
- `GET|PUT /v1/me/einvoice` — контакт продавца, электронный адрес (`endpoint`: почта или
  `схема:номер`, EAS), `moneyAccountId` — денежный счёт с IBAN для платёжных реквизитов.
  Адрес и налоговый номер продавца — реквизиты (`PUT /v1/me/requisites`).
- `PUT /v1/counterparties/:id/einvoice` — адрес покупателя, страна, номер НДС, электронный
  адрес, обычный номер покупателя (BT-10, Leitweg-ID).
- `PUT /v1/invoices/:id/einvoice` — номер покупателя этого счёта и категория строк 0 %
  (`Z`, `E` с `zeroReason`, `AE`, `K`, `G`).
- Файл не отправляется — его загружают в портал или сеть получателя. Проверка:
  `scripts/einvoice-validate.sh <файлы>` (KoSIT + XRechnung 3.0.2, схематрон OpenPEPPOL;
  инструменты — `$EINVOICE_TOOLS`, по умолчанию `/home/dv/trientes-artifacts/einvoice`).
  Панель: блок «Электронный счёт» в карточке счёта.
- `?profile=zugferd` (слайс LH) — ZUGFeRD 2.3 / Factur-X, профиль EN 16931: PDF/A-3b со
  страницей счёта (немецкий и английский) и вложением `factur-x.xml` в синтаксисе CII,
  `application/pdf`. Требует меньше, чем UBL: электронные адреса и номер покупателя не нужны,
  нужны реквизиты продавца и страна покупателя. Даты поставки у счёта нет — пишется дата
  счёта. Шрифт DejaVu Sans и профиль sRGB лежат в `assets/` со своими лицензиями. Проверка
  того же скрипта — Mustang (veraPDF + правила EN 16931 и ZUGFeRD), печатает
  `PDFA=valid XML=valid`.

## Банк: выписки и сверка (шаг 5, слайс KJ)

- `GET|POST /v1/bank-accounts` — банковские счета (`name`, `unit`, `iban`, `bankName`).
- `POST /v1/bank-accounts/:id/statements` — выписка `{ file }` текстом или `{ file_base64 }`,
  `format` (`CAMT053`, `MT940`) по желанию — узнаётся по содержимому; до 2 МБ. Тот же файл
  второй раз — `409 already_imported` (в `detail` номер выписки); строки, уже загруженные из
  перекрывающейся выписки, пропускаются и считаются в `duplicates`. IBAN и валюта сверяются
  со счётом (`statement_iban_mismatch`, `statement_unit_mismatch`).
- `GET /v1/bank-statements[?bank_account=]`, `GET /v1/bank-statements/:id` — строки и сверка
  (`book_balance` на дату остатка выписки, `difference`, `open_sum`, `unexplained`,
  `gap_with_previous`); `DELETE` — пока ничего не разнесено.
- `GET /v1/bank-lines/:id/candidates`; `POST /v1/bank-lines/:id/match {invoice}` — оплата
  счёта той же дверью, что ручная; `/post {account, counterparty?, memo?}` — проводка на счёт
  плана; `/ignore {reason}`; `/undo` — сторно датой строки, строка снова открыта.
- `POST /v1/bank-statements/:id/auto-match` — только уверенные: единственный счёт с полной
  суммой и номером в назначении (или полной суммой и именем плательщика, если такая сумма
  одна).

Загрузка в журнал ничего не пишет. Панель — `/panel/bank`.

## Криптоучёт: партии, результат, метод (шаг 6, слайс KK)

Партии монет не хранятся — выводятся из проводок по кошелькам (`CRYPTO_WALLET`, `EXCHANGE`)
на дату: поступление — партия с ценой оценки, выбытие берёт партии методом организации
(`FIFO` или `AVERAGE`). Пул — монета по организации целиком: перевод между своими кошельками
партий не трогает, выбывает только комиссия сети. Сторно уходит вместе с исходной проводкой.

- `GET /v1/crypto/book?date=` — по монете: остаток, себестоимость партий, книга (кошельки +
  поправки), `to_post`, реализованный результат, рыночная оценка и нереализованная разница
  (по курсу не старше 10 дней), партии и выбытия; `short` — продано сверх купленного.
- `POST /v1/crypto/results {date, by?}` — по проводке на монету: счёт `149`
  «поправка до себестоимости» (пометка строки — код монеты) против `45` дохода или `59` убытка.
  Монета с недостачей партий не проводится (`short`). Повтор — `posted: []`.
- `PUT /v1/crypto/method {method}` — пока нет ни одной поправки; после — `method_locked`.

Нереализованная разница только показывается: правила переоценки — страновой пакет.

## Сверка кошельков с блокчейном (слайс KL)

Остаток по адресу криптокошелька в его сети против книги этого кошелька (сальдо его счёта
в монете по сегодняшний день). Книгу сверка не правит — расхождение значит «что-то не
проведено». Каждое чтение — строка `ChainCheck` (MATCH/DIFF/ERROR, остаток в сети, книга,
разница, блок).

- **Сети** (`src/chain/networks.ts`): Bitcoin (Esplora), Litecoin, Dogecoin, Dash
  (BlockCypher); EVM — ethereum, bsc, polygon, arbitrum, optimism, base, avalanche, cronos,
  sonic, mantle, celo, монета сети и токены ERC-20 по контракту монеты; Cosmos — cosmoshub,
  osmosis, akash, axelar, celestia, injective, dydx (деном сети или контракт монеты как
  деном); Substrate — taler, polkadot и kusama (с Asset Hub), `free + reserved`
  финализированного блока. Узел переопределяется `BOOKS_CHAIN_<KEY>`; привычные имена
  (`BTC`, `BNB Chain`, `DOT`) понимаются.
- **Сеть** — у кошелька, иначе у монеты; контракт и знаки — у монеты.
- **Расписание:** процесс раз в час сверяет кошельки, сверенные раньше шести часов назад
  (`BOOKS_CHAIN_SWEEP=off` выключает); руками — не чаще раза в 10 минут на кошелёк;
  `npx tsx scripts/chain-sweep.ts`. Строки старше 180 дней удаляются прогоном.

API ключом организации:

- `GET /v1/crypto/chain` — кошельки, можно ли сверять (`skip`: no_address, network_unknown,
  address_invalid, token_unsupported, asset_missing, exchange_account) и последняя сверка.
- `PUT /v1/crypto/wallets/:id/chain` `{ network?, address, by? }` — адрес проверяется по форме
  сети; пустой выключает сверку.
- `POST /v1/crypto/wallets/:id/check` `{ by? }` → 201 со сверкой; `too_soon` 429.

Сопоставления отдельных транзакций по хэшу нет: у проводки нет поля хэша, а историю адреса
публичные узлы EVM, Cosmos и Substrate не отдают.

## Правила страны (слайс KM)

Страновой пакет — подсказки по параметрам (реестр `src/country/params.ts`: ставки НДС с
датами, порог малого предприятия, период и сроки декларации, обязательные поля счёта,
электронные счета, метод монет, касса, срок хранения…) с источником у каждой. Пакет
«не проверен», пока его не подписал консультант страны. Организация любое значение
заменяет своим — дальше действует её.

- `GET /v1/country-rules` — подсказка, своё, действующее по каждому параметру.
- `PUT /v1/country-rules/:key` `{ text, note?, by? }` — своё значение (синтаксис формы:
  ставки — по строке «4.9 from 2026-07-01 to 2026-12-31 # пояснение»); `DELETE` — вернуть подсказку.
  `crypto_method` пишется той же дверью, что `/v1/crypto/method`.
- Админ: `GET /admin/country-packs[/:country]`, `PUT /admin/country-packs/:country/:key`
  `{ text|null, source?, note?, note_locale?, currency? }` (правка снимает подпись),
  `POST /admin/country-packs/:country/verify` `{ verified_by|null }`, `POST /admin/country-packs/seed`.
- Посев: `npx tsx scripts/country-packs.ts seed` (правленое руками и подписанное не трогает), `dump [XX]`.

## Основные средства и амортизация (шаг 7, слайс KN)

Ключом организации: `GET/POST /v1/fixed-assets` (реестр и сверка с книгой `book_check`),
`GET /v1/fixed-assets/:id`, `POST /v1/fixed-assets/:id/dispose` (`date`, `note`),
`POST /v1/depreciation` (`month: "YYYY-MM"`). Метод — линейный, помесячно, с месяца после
ввода; начисление нарастающим итогом, пропуск досчитывается, повтор месяца ничего не
добавляет. Поступление проводится только с `creditAccount` (иначе стоимость уже в книге —
счёт поставщика на «Основные средства»); перенос старого средства — `priorDepreciation`
плюс `bookedOn` против «Вводных остатков». Выбытие досчитывает амортизацию до месяца
выбытия, остаточная стоимость — в прочие расходы. Счета плана `189` «Накопленная
амортизация» и `50` «Амортизация» заводятся сами. Панель — `/books/panel/assets`.

## Люди и роли панели (слайс KQ)

`POST /v1/tenants/:id/panel-links` принимает `manager: true` — человек, который управляет
доступом других (у Trientes — владелец предприятия). Права называет источник; организация
в панели `/panel/users` может их только сузить: ограничить просмотром (`roleCap = VIEW`),
закрыть доступ с причиной, вернуть, завершить сеансы. Себе и другому управляющему — нельзя.
Сужение и закрытие гасят живые сеансы сразу. Закрытому ссылка не выдаётся
(`403 user_blocked`), место в тарифе занимает вошедший и не закрытый человек
(`402 users_limit`).

## Налоговые коды (слайс KZ)

Код говорит, что это за оборот (основная/пониженная/нулевая ставка, освобождение, вывоз,
поставка и приобретение в ЕС, обратное начисление). Коды страны — `CountryPack.taxCodes`
(посев AT и DE с источниками); у страны без кодов набор выводится из её `vat_rates`.
Свои коды организации — `TenantTaxCode` (сильнее кода страны; код страны можно отключить).

- `GET /v1/tax-codes`, `PUT /v1/tax-codes/:code` (`{kind, direction?, rate?, from?, to?, name?}`),
  `POST /v1/tax-codes/:code/disable|enable`, `DELETE /v1/tax-codes/:code` (свой);
  `PUT /admin/country-packs/:country/tax-codes` (`{codes: [...]}`, снимает подпись консультанта).
- Строка проводки принимает `taxCode`. У строки налога код несёт ставку (хватает `taxBase`),
  у строки выручки/расхода — только код без налога (`EX`, `IG`, `EXP`). Строка налога без кода
  получает код по ставке, если код внутреннего оборота с такой ставкой единственный.
- Отказы: `tax_code_unknown`, `tax_code_disabled`, `tax_code_inactive`, `tax_code_no_rate`,
  `tax_code_rate_mismatch`, `tax_code_needs_tax_line`.
- Сводка НДС отдаёт `codes` (база и налог по коду и направлению) и `uncoded_tax_lines`.
  Панель: `/books/panel/tax-codes`.

### Декларация НДС по форме страны (слайс LA)

- `GET /v1/reports/vat-return?period=2026-12|2026-Q4&locale=` — графы формы страны (у Австрии —
  U 30, бланк BMF 2026) с базой и налогом из сводки по кодам; `result` — итог формы (графа 095),
  `summary_payable` и `gap` — сверка со сводкой, `unmapped` — обороты кодов без графы,
  `uncoded_tax_lines`, `missing_codes`. Графа без правила — `from_books: false`, её вносит человек.
  Формы у страны нет — `404 return_form_missing`.
- `PUT /admin/country-packs/:country/return-form` (`{form}` или `{form: null}`) — шаблон формы:
  `{key, version, source?, ignore?, sections: [{name, boxes: [{id, kz?, line?, name, base?, tax?, result?}]}]}`,
  слагаемые `{code, dir: output|input, part: base|tax, sign?: -1}` или `{box, col, sign?: -1}`.
  Отказы: `form_box_duplicate`, `form_ref_unknown`, `form_cycle`, `form_result_invalid`,
  `form_term_invalid`, `form_ignore_invalid` (с `at`). Правка снимает подпись консультанта.
- Панель: `/books/panel/reports/vat-return?p=`. Декларацию сервис не подаёт.
