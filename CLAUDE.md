@AGENTS.md

# Always-on behaviors

- **Audio reply every turn.** Generate a Russian voice summary (OpenAI TTS → mp3) and emit `📎 attach: <abs-path>` in the reply (write the mp3 to `/home/dv/trientes-artifacts/audio/`, not the repo root) so the Telegram bot sends it. No exceptions, even for short answers or errors — the user reads with difficulty and voice is the primary channel ([[feedback_audio_summaries]]). **Длинный отчёт передавай файлом — `node scripts/tts.mjs --file /tmp/report.txt <out.mp3>`, а не путём на месте текста:** 22.11.2026 вызовы шли как `tts.mjs /tmp/bw-report.txt out.mp3`, и скрипт четыре секунды произносил по-английски «tmp bw report dot txt» вместо отчёта. Теперь путь на месте текста либо читается как файл, либо отвергается вслух, а текст длиннее 3500 знаков режется и склеивается (потолок модели — 4096). Запасной путь при отказе OpenAI — `scripts/tts-gemini.mjs` (wav, голос Charon).
- **Persist the session across bot restarts.** Whenever `trientes-bot` is restarted (manually or after a 143/SIGTERM timeout), the next invocation must resume the prior Claude Code session (`claude --resume` / saved session id) instead of starting fresh — never lose conversation state on restart.
- **Фронт DEX (/exchange) — отдельный репозиторий `/home/dv/trientes-dex-ui`** (GitHub `dvvolkovv/trientes-dex-ui`). Перед любой правкой страницы обмена прочитай его `CLAUDE.md`. Файлы в `/var/www/trientes-exchange` руками не править никогда — только `npm run deploy -- org` из `/home/dv/trientes-dex-ui/dex-ui`.

# Project history (server only)

If the file `~/.claude/projects/-home-dv-trientes/memory/project_trientes_phase1.md` exists, read it — it documents phases 1-9 of the build (stack, deployed URLs, design language, worker cadences, server addresses, and known gotchas). On laptop checkouts the path won't exist; that's fine, skip silently.

# Phase 10 — Business cabinet (slice 1: legal entities)

Shipped 2026-05-24. Lets COMPANY-type accounts register a profile and submit crypto-accepting locations (shops, ATMs, POS, sales offices) that, once an admin approves them, are merged into the Crypto Navigator POI feed.

- **Spec:** `docs/superpowers/specs/2026-05-23-business-cabinet-map-points-design.md`
- **Plan:** `docs/superpowers/plans/2026-05-23-business-cabinet-map-points.md`
- **Live URLs:**
  - `/{locale}/business` — company cabinet (auth-gated → /login when signed out; renders register form when no Company; profile + points list + add-point form once registered).
  - `/{locale}/admin/business` — moderation queue (ADMIN-gated via `admin/layout.tsx`); Approve / Reject + reason; writes `APPROVE_POINT`/`REJECT_POINT` to `AdminAuditLog`.
- **Data:** `User.accountType` (INDIVIDUAL | COMPANY); `Company` (1:1 with owner User); `CompanyPoint` (status reuses `RequestStatus` PENDING/APPROVED/REJECTED). Migration `20260523180000_business_cabinet`. Only APPROVED points are public.
- **Navigator merge:** `/api/crypto-map/poi` queries approved points fresh on every request (no cache) and merges them company-first with the OSM result, so admin approvals are visible immediately. Since 2026-11-06 the OSM half is a **local mirror of BTC Map** (`OsmCryptoPoi`, synced nightly at 02:40 by the worker — `src/lib/btcmap.ts` + `src/lib/osm-poi-store.ts`), not a live Overpass query: the public Overpass instances have been saturated for months and were silently returning nothing. Basemap tiles come from **OpenFreeMap** (key-less) — CARTO's keyless endpoint now watermarks every tile. The mapper sanitizes `socials` URLs to http(s) only — defense-in-depth against `javascript:` XSS in popups.
- **Limits / guards:** ≤20 PENDING points per company; ownerUserId @unique with P2002 caught → `already_company`; coord nullish-check rejects `(0,0)` Null Island; reject reason ≥3 chars; `socials` JSONB validated at mapper, not at write (issue worth revisiting if abuse surfaces).
- **Scope deliberately not in this slice (separate slices later):** kabinet физлица (individual cabinet + preferences + alerts) — slice #4; token listing — #3; price/geo alerts — #5/#6; online services without coords; team accounts; KYB verification; email notifications.
- **i18n:** `common.business`, `admin.tabs.business`, `admin.business.{title,subtitle,empty}`, and the full `business.*` namespace across all supported locales (список один — `SUPPORTED_LOCALES` в `src/lib/locales.ts`).

# Phase 10 — Individual cabinet (slice 4а)

Shipped 2026-05-24. Lets INDIVIDUAL users register with username + password, manage profile/preferences in a single `/cabinet` page, and consolidates the old `/settings` form into a section there.

- **Spec:** `docs/superpowers/specs/2026-05-24-individual-cabinet-design.md`
- **Plan:** `docs/superpowers/plans/2026-05-24-individual-cabinet.md`
- **Live URLs:**
  - `/{locale}/register` — username + password + optional email; redirects to `/cabinet` on success; logged-in users bounced to `/cabinet`.
  - `/{locale}/login` — credentials form on top, Google/GitHub/Telegram below; honors `?next=` for post-login redirect.
  - `/{locale}/cabinet` — auth-gated; three sections (`#profile`, `#settings`, `#alerts`); COMPANY-type accounts redirected to `/business`.
  - `/{locale}/settings` — 30x → `/cabinet#settings` (legacy URL kept working).
- **Auth routes (custom, not Credentials provider):** `POST /api/auth/password/{register,login}` mirror `/api/auth/telegram/callback` — verify input → upsert `User` + `Account{provider:"credentials"}` → `createDatabaseSession()` → set Auth.js cookie. Database session strategy unchanged; no JWT migration. Session creation extracted into `src/lib/session.ts` and reused by telegram-callback (DRY refactor).
- **Data:** `User.{username @unique, passwordHash, firstName, lastName, phone}`; `LoginAttempt` audit table (ip, identifier, success, userId?, createdAt; indexed on `(ip, createdAt)` and `(identifier, createdAt)`). Migration `20260524180000_individual_cabinet`.
- **Password security:** `bcryptjs` cost 12. `verifyPassword` always pays bcrypt cost (uses `DUMMY_HASH` when user not found) to prevent timing-based account enumeration.
- **Rate limits (DB-backed, sliding window via `LoginAttempt`):** login = ≥10 failures per IP **or** ≥5 per (IP, identifier) in 15 min → 429; register = ≥5 registrations per IP per hour → 429 (uses identifier=`__register__` row). Recorded **before** the actual write so duplicate-username probes still tick the counter.
- **OAuth users without a username:** `ensureUsername(userId)` lazily assigns one on first `/cabinet` visit from `User.name` (stripped to `[a-z0-9_]`, fallback `"user"`); retries up to 5 times with `${base}${random4}` on P2002.
- **Вход через Taler ID** (2026-11-19, `src/lib/taler-id.ts`, кнопка `src/components/taler-id-button.tsx` на `/login` и `/register`): OIDC-провайдер `talerid`, издатель `https://api.talerid.io/oauth`, PKCE S256 + state + nonce, scope строго `openid profile email` (самозаведённый клиент Taler ID других не получает). Профиль — из `/oauth/me` (`idToken: false`): в id_token у Taler ID один `sub`. Почта берётся **только при `email_verified: true`** — тогда вход привязывается к существующей записи с тем же адресом (`allowDangerousEmailAccountLinking`) и срабатывает `ADMIN_WHITELIST` в `linkAccount`; неподтверждённая почта не сохраняется вовсе. Включается парой `TALERID_CLIENT_ID` / `TALERID_CLIENT_SECRET` в `.env` (без них провайдера и кнопки нет), redirect URI клиента — `https://trientes.org/api/auth/callback/talerid`. Своей ссылки «создать аккаунт» у страницы входа Taler ID нет: Taler ID заводится в его приложении. Тесты — блок «Taler ID sign-in» в `tests/auth-nextauth-regression.test.ts`. **nginx:** в `location /` сайта (`/etc/nginx/sites-available/trientes`) стоят `proxy_buffer_size 16k`, `proxy_buffers 8 16k`, `proxy_busy_buffers_size 32k` — ответ server action на кнопку несёт cookie PKCE/state/nonce и адрес Taler ID, при буфере 4k по умолчанию nginx отдавал 502 «upstream sent too big header» (2026-11-19). Не убирать; копия конфига до правки — `/etc/nginx/trientes.site.bak-20261119`.
- **Navbar:** for logged-in users the Business link is replaced by **Cabinet** (INDIVIDUAL) or **Business** (COMPANY) based on `accountType`; logged-out users still see the generic Business link.
- **i18n:** `common.cabinet`, full `cabinet.*` and `register.*` namespaces across all supported locales.
- **Worker:** not touched — none of the new files under `src/lib` (`username`, `password`, `rate-limit`, `session`, `client-ip`, `ensure-username`) are imported by `trientes-worker`. Web-only restart sufficed.
- **Вход в админку из кабинета** (2026-11-17): у записи с ролью `ADMIN` в `/{locale}/cabinet` появился раздел «Панель администратора» (`src/components/cabinet/admin-section.tsx`, ключи `cabinet.admin.*`) — ссылки на те же девять очередей, что в полосе закладок `/admin`. Ссылка в шапке была только в бургер-меню, и с телефона админ её не находил. Заодно `/{locale}/admin` перестал отправлять вошедшего не-админа на `/login` (оттуда его возвращало обратно) — теперь в `/cabinet`, а не вошедшего на `/login?next=`. Роль читается из базы при каждом запросе (`callbacks.session` в `src/auth.ts`), так что повышение видно сразу после перезахода. Живая причина жалобы оказалась не в правах: `biotecbank@me.com` уже был `ADMIN`, а в браузере владелец сидел под другой своей записью (`poolwatt`, вход на шесть минут позже) — прежде чем править права, надо смотреть **последний сеанс по IP**, а не только роль. Почта владельца добавлена в `ADMIN_WHITELIST` — повышение выживет, если он когда-нибудь войдёт через Google и строка `Account` создастся заново.
- **Сброс забытого пароля по письму** (2026-11-17): `/{locale}/forgot-password` → письмо со ссылкой → `/{locale}/reset-password/[token]` → новый пароль и сразу вход. Маршруты `POST /api/auth/password/{forgot,reset}`, чистая часть в `src/lib/password-reset.ts`, таблица `PasswordResetToken` (миграция `20261117060000_password_reset`). Решения, которые стоит помнить: в базе лежит **только sha256 токена** (дамп таблицы не должен давать вход), ссылка живёт час и срабатывает один раз (гасится условным `updateMany` с `usedAt: null` — два одновременных перехода не сменят пароль дважды), просьба о сбросе всегда отвечает `{ ok: true }` (иначе ответ выдавал бы список наших пользователей — сбой отправки письма только в лог), новая просьба гасит прежние невостребованные ссылки, после смены пароля **все прежние сеансы удаляются** (сброс затем и нужен, чтобы выгнать чужого), а пришедшему через Google заводится строка `Account{provider:"credentials"}` — без неё новый пароль был бы записан впустую. Ограничитель на тех же строках `LoginAttempt` с приставкой `__reset__`: 10 просьб с адреса и **3 на один ящик** в час (ящик чужой, засыпать его письмами нельзя), запись до работы. Язык письма — язык кабинета (`preferredLocale`), а не страницы: человек мог открыть сайт на чужом языке с чужого устройства. Живой случай в тот же день показал цену молчаливого ответа: владелец набрал `bioteccbank@me.com` вместо `biotecbank@me.com`, получил «посмотрите почту» и ждал письма, которого никто не писал. Поэтому форма принимает **имя входа наравне с адресом** (`parseResetIdentifier`; страница входа принимает оба — просьба о сбросе обязана принимать столько же), а экран «письмо ушло» **показывает набранное обратно** отдельной строкой моноширинным — опечатку должно быть видно глазом. Сломанный адрес и негодное имя отвергаются вслух (`identifier_invalid`): это ничего не говорит о том, есть ли такой кабинет. Строка ограничителя пишется на **найденный ящик**, а не на набранное, иначе один ящик можно было бы засыпать письмами, называя его то адресом, то именем; порог на сам ящик молчаливый (громкий отказ выдавал бы, что ящик наш).

# Phase 10 — остальные слайсы (кратко)

Всё ниже уже в проде; подробности — в спеках и планах под `docs/superpowers/`.

- **Unified cabinet + exchange foundation** (слайс 2) — plan `2026-05-25-unified-cabinet-and-exchange-foundation.md`.
- **Карточка биржи + синк CoinPaprika** (слайс 3) — `/{locale}/exchanges/[slug]`, plan `2026-05-26-exchange-card-and-cp-sync.md`.
- **Алерты по цене и гео** (слайсы 5/6) — `worker/index.ts` гоняет `runAlerts()` каждую минуту (`cron.schedule("* * * * *")`), логика в `src/lib/alerts-eval.ts`; каналы Telegram → email → web-push (`src/lib/notify.ts`).
- **Фин-тех каталог** (слайс 7) — `/{locale}/fintech`, spec+plan `2026-05-30-fintech-directory*`; HQ-пины домешиваются в POI-фид навигатора.
- **Нативные Substrate-монеты** (слайс S, 2026-11-07) — spec+plan `2026-11-07-coin-card-substrate*`. У монеты, которая является нативной единицей своей сети (Taler), контракта нет, поэтому слайсы B и E её не видели. Привязка — поле `CoinCard.nativeChain` (ключ из реестра `src/lib/substrate-chains.ts`: taler, polkadot, kusama; узел переопределяется через `SUBSTRATE_RPC_<KEY>`). Читаем по обычному HTTP JSON-RPC: `Balances.TotalIssuance` → проверенный выпуск, `System.Account` → балансы адресов исключений (SS58 с проверкой префикса), `system_properties` → тикер и знаки, `Timestamp.Now` на двух блоках → измеренное время блока, разница лучшей и финализированной голов → финальность. Ключи хранилища выводятся в коде (`src/lib/substrate-codec.ts`, свой xxhash64/twox128 + blake2_128concat), а не вставлены хексом. Прогоны в воркере: факты сети `35 * * * *`, выпуск `45 * * * *` (`CoinCardSupply.method = "SUBSTRATE_V1"`, `address` = хэш генезиса). Заявление проекта в `payments` не затирается: рендер предпочитает факт и показывает заявление рядом при расхождении >10%. Комиссия перевода читается слайсом T (ниже).
- **Проверенная комиссия перевода** (слайс T, 2026-11-07) — spec+plan `2026-11-07-coin-card-transfer-fee*`. Комиссию считает сам узел: собираем экстринсик `Balances.transfer_keep_alive` одной монеты с подписью-пустышкой и спрашиваем `payment_queryInfo`. Неподписанный экстринсик бесплатен (узел отвечает `partialFee: "0"`), поэтому подпись обязательна, хотя и фиктивная; набор подписанных расширений у сетей разный (`CheckMetadataHash` есть у Polkadot и Kusama, нет у Taler), поэтому вариант подбирается попыткой. Индекс палеты балансов (taler 6, polkadot 5, kusama 4) пришпилен в `src/lib/substrate-chains.ts` и охраняется `transactionVersion`: разошлась — комиссия становится `runtime_changed`, а не показывается устаревшей. Факт живёт в `CoinCardChainFacts.transferFee*`, читается тем же прогоном `35 * * * *`. USD **не хранится** (цена меняется каждые 10 минут) — считается в рендере из `CoinCardPriceIndex`; у монеты без рынков видна только комиссия в монетах. Расхождение с заявленным `payments.feeUsdTypical` — код `FEE_USD` в `mismatches`, значимым считается разница больше и 10 %, и цента. Живые числа 7 ноября: Taler 0,00000263 TAL, Polkadot 0,0159 DOT, Kusama 0,000533 KSM. Декодера метаданных рантайма в проекте по-прежнему нет, экстринсики никуда не отправляются.
- **Карточки, проверенные в сети, на 21 монете** (слайс V, 2026-11-09) — spec+plan `2026-11-09-coin-card-verified-rollout*`. Карточки заводим мы, а не проект: таблица посева — код (`src/lib/coin-card-seed.ts`), скрипт `scripts/seed-chain-cards.ts` (без флага — посев в PENDING идемпотентно, `--fill` — прочитать сеть, `--dump` — таблица для сверки глазами, `--publish` — открыть только те, где факты сошлись; фильтр `--family=SUBSTRATE|COSMOS`). Куратора и компании у такой карточки нет — плашка `SEEDED` говорит это прямо и ведёт на claim. Одиннадцать сетей Substrate (polkadot, kusama, bittensor, astar, hydradx, peaq, creditcoin, enjin, polymesh, moonbeam, moonriver) читаются кодом слайсов S и T; выпуск Polkadot и Kusama берётся с Asset Hub (`SUBSTRATE_ISSUANCE_RPC_<KEY>`). Polkadot и Kusama в первом прогоне посева не участвовали по неочевидной причине: каталог монет наполняется категорией **layer-1** в CoinGecko (`fetchTop100L1`), а DOT и KSM у них лежат не в ней, поэтому строк `Coin` просто не было — монеты добавлены вручную как `ADMIN_ADDED` (`scripts/add-coin.ts`), и только после этого посев их увидел. Комиссия перевода не читается у трёх сетей Substrate и это честный `fee_unsupported`: у hydradx не совпал набор подписанных расширений, у moonbeam и moonriver адреса 20-байтные и `MultiAddress` в вызове перевода не применяется. Вторая семья — **Cosmos SDK** (`src/lib/cosmos-chains.ts` + `src/lib/cosmos-rest.ts`, обычный REST, переопределение `COSMOS_REST_<KEY>`): celestia, injective, dydx, kava, atomone, provenance, initia, saga, secret. Идентичность сети у Cosmos — **chain-id**, а не хэш генезиса (`CoinCardChainFacts.family/chainId/minGasPrice`, миграция `20261109060000_chain_facts_cosmos`, `genesisHash` стал nullable); финальность достигается в том же блоке; комиссию перевода этой семье никто не считает — узел сообщает только минимальную цену газа, она показывается с базовым деномом. Тикер и знаки Cosmos берутся из реестра денома узла, и у injective, kava, secret его нет — тогда поля просто не проверены (подставлять своё значение нельзя). Выпуск Cosmos — `method = "COSMOS_V1"`, `address = chainId`; охранник доли (`supply_share`) не даёт выдать выпуск одной сети за весь выпуск монеты, такая карточка показывает строку «выпуск в этой сети». Монета без рыночного снимка (Secret, AtomOne, Saga) отдаёт страницу «только карточка» — раньше это был 404. Отставание финализации больше `FINALITY_LAG_MAX = 600` блоков в секунды не превращается: живой прогон поймал у публичного узла Astar отставание 9810 блоков, то есть застрявшую финализацию, а не скорость сети.
- **Конвейер листинга** (слайс W, 2026-11-09) — spec+plan `2026-11-09-coin-card-listing-conveyor*`. Карточек, проверенных в сети, стало **37**: добавлены одиннадцать сетей Cosmos (cosmoshub, osmosis, akash, juno, axelar, neutron, stride, dymension, persistence, agoric, band) и пять Substrate (acala, darwinia, vara, unique, avail), все значения сняты живым запросом. Ключ Cosmos Hub — `cosmoshub`, а не `cosmos`: родовое слово семьи сетью не считается (охранник в `resolveCosmosChain`). Главное в слайсе не сети, а **прогон `runListingSweep()`** (`src/lib/coin-card-listing-sweep.ts`, воркер `25 4 * * *`): он сам заводит монету для строки посева (`ADMIN_ADDED`, тикер и название — из реестра сети, потому что каталог наполняется категорией layer-1 CoinGecko и она неполна), сам заводит карточку в PENDING и сам публикует её, но только если карточке больше суток, факты и выпуск прочитаны без ошибок, расхождений нет и чтение свежее трёх часов; иначе карточка ждёт человека, а причина отказа пишется в лог (`publishBlocker`). Лимиты часовых прогонов фактов и выпуска поднялись с 50 до 100 карточек. Префикс SS58 теперь читается при любом написании ключа (`ss58Format`, `SS58Prefix`, `ss58format`) — Moonbeam, Moonriver и Vara впервые реально сверяются, а не молчат. Живой прогон вскрыл три дефекта, и все починены: у Neutron CoinGecko отдаёт `total_supply` 6,2e27 (база в поле монет) и охранник доли прятал верный выпуск — опорное число выбирает `pickAggregated`; узел Neutron не реализует `base/node/v1beta1/config` (501) и из-за необязательной цены газа падало всё чтение фактов; карточка, у которой первое чтение сорвалось, застревала в `genesis_mismatch` навсегда, потому что пустая записанная идентичность сравнивалась как «узел переехал». Комиссия перевода читается только у avail (палета 6); у acala и unique перевод не декодируется ни при одном индексе, у vara подтверждение слабое (комиссии двух вызовов расходятся в 1,56 раза), у darwinia адреса 20-байтные — везде честный `fee_unsupported`. Отвергнуты в этом слайсе: centrifuge (у CoinGecko запись CFG с нулевым оборотом), sei/evmos/kujira/stargaze/thorchain (нет публичного REST нужного вида), mantra (на своей сети 210 696 OM из ~1,8 млрд), bifrost (узел публикует префикс 0 вместо 6).
- **Посев рынков карточек** (слайс X, 2026-11-09) — spec+plan `2026-11-09-coin-card-market-seed*`. Слайс C (восемь коннекторов к биржам и взвешенная медиана) в проде не считал ничего: рынок заявляет проект, а у 36 карточек, посеянных нами, проекта нет — `CoinCardMarket`, `CoinCardPriceIndex` и `CoinCardPricePoint` были пусты, и вместе с ними молчали комиссия перевода в долларах, капитализация и график. Теперь рынок заявляем мы: `src/lib/coin-card-market-seed.ts` ищет пары монеты в тех же снимках бирж и пишет `CoinCardMarket` **без цены** — цену ставит сверка слайса C, автор значения один. Главная опасность — тикер-двойник (`SAGA`, `BAND`, `UNQ` на биржах носят и другие активы, а охранник `base_mismatch` тут бессилен): найденная цена сверяется с опорной из последнего `CoinSnapshot` (CoinGecko как **проверка порядка величины**, в карточку это число не попадает), допуск 25 %, опора старше 48 часов не защищает (`no_reference`). Второй охранник родился из живого прогона: спор сначала считался по объёму, и застрявшая `BUSD`-пара (`POLYX/BUSD` — цена вчетверо выше стейбл-пар, объём 548 тыс., ровно 4000 сделок) убивала карточку с четырьмя здоровыми рынками; теперь спор считается **по биржам** — биржа, не согласная с опорой ни одной парой, считается несогласной, и если таких не меньше, чем согласных, карточка не сеется (`reference_conflict`). Крипто-котировки (`BTC`, `ETH`) от себя не сеем: цена такой пары приходит через два наших числа, и `KSM/BTC` с `POLYX/BTC` разошлись со стейбл-парами на 55–60 %. Итог живого прогона: 171 рынок на 22 карточках, индекс каждой сошёлся с ценой монеты в пределах 0,84 %; не сеются 6 монет без свежей опоры (Moonbeam, Moonriver, Secret, AtomOne, Saga, Initia), 4 без пар (Provenance, Juno, Stride, Unique) и 4 со спором (Acala, HydraDX, Neutron, Persistence — у Acala и Neutron Binance с настоящим объёмом расходится с CoinGecko в 6–8 раз, это вопрос к данным). Прогон в воркере — `40 4 * * *`, сразу после конвейера листинга, и он сам зовёт сверку слайса C. Скрипт `scripts/seed-card-markets.ts` (`--dump`, `--card=`).
- **Семья Bitcoin** (слайс Y, 2026-11-09) — spec+plan `2026-11-09-coin-card-bitcoin-family*`. Третья семья сетей: `src/lib/bitcoin-chains.ts` + `src/lib/bitcoin-rest.ts`, карточки у bitcoin, litecoin, dogecoin, dash, digibyte. Слайс не про ещё один ридер, а про решение по каждому факту: **выпуск в UTXO-цепи мы не показываем**. Его доказывает только `gettxoutsetinfo` (сумма всего UTXO-множества), и публичный узел его не выполняет — живой запрос к `bitcoin-rpc.publicnode.com` (полная нода, 891 ГБ) обрывается через 30 с ошибкой брокера. Расписание эмиссии отвергнуто: это наше вычисление, а не факт сети, и у Dogecoin оно просто неверно (до блока 600 000 награда была случайной). Поэтому в `CoinCardSupply` пишется `method = "BITCOIN_V1"`, `checkError = "supply_unsupported"`, у `SupplySyncStats` появилось поле `unsupported` (не `failed`: это свойство семьи, а не сбой), а `publishBlocker` и `--publish` этот код пропускают — иначе карточка Bitcoin ждала бы человека вечно. **Идентичность — хэш блока 0 и контрольный блок:** генезис у форков общий (BCH, BSV, BTG родились из блока 0 Bitcoin), поэтому у bitcoin в реестре пришпилен блок 800 000, и подмена узла на форк даёт `genesis_mismatch`. **Финализации нет:** числа остаются `null`, в карточке стоит «вероятностная» — соглашение о шести подтверждениях принадлежит получателю, а не сети. **Комиссия — модель с названными слагаемыми:** цену за байт оценивает узел, размер эталонного перевода (1 вход, 2 выхода: 141 vB segwit, 226 Б legacy) задан реестром. Два транспорта, один набор фактов: ESPLORA (`mempool.space`, `litecoinspace.org`, `digiexplorer.info`) и BLOCKCYPHER (dogecoin, dash — Esplora для них не нашлось). Классификация сбоя своя и важная: **4xx — ответ узла** (`rpc_error`, повтора нет), **5xx и 429 — связь** (`rpc_unreachable`, один повтор); без этого отсутствующий у Litecoin `/fee-estimates` ронял бы все факты цепи. Тикер и знаки из этих API не читаются и не подставляются из реестра (тот же случай, что injective/kava/secret). Живые числа 9 ноября: BTC блок 727 с (замер по 100 блокам — цепь шла медленнее десяти минут, по 1000 блокам 663 с), комиссия 141 сатоши ≈ $0,105; LTC 175,6 с; DOGE 66,3 с, 0,1506 DOGE; DASH 153,9 с; DGB 13 с. Отвергнуты: bitcoin-cash (генезис общий с BTC плюс нет публичного API нужной формы — Trezor Blockbook отдаёт серверу 403 Cloudflare), zcash, bitcoin-gold, ravencoin, vertcoin, monacoin, namecoin, syscoin — живого адреса не нашлось. Адрес узла переопределяется `BITCOIN_API_<KEY>`.
- **Нативные монеты EVM** (слайс Z, 2026-11-09) — spec+plan `2026-11-09-coin-card-evm-native*`. Четвёртая семья и первая, у которой **финализация настоящая**: тег `finalized` отдаёт блок, который сеть считает необратимым. Код EVM в проекте был с слайса B, но он читает контракты токенов, а у нативной монеты контракта нет — поэтому ETH, BNB, AVAX, POL и прочие для карточек не существовали. Теперь 14 карточек: ethereum, bsc, polygon, avalanche, cronos, sonic, berachain, sei, hyperliquid, mantle, celo, flare, ronin, kaia (всего сетевых карточек **56**). Ридер — `src/lib/evm-chain-read.ts` (головы, замер времени блока, цена газа), реестр остался **один** (`evm-chains.ts`): это тот же протокол, что сверяет контракты, и второй реестр для тех же адресов разошёлся бы — у сети просто появились закреплённые `chainId`, `genesisHash?`, `symbol`, `decimals`, `transferGas`. **Идентичность — `chainId`, и проверка жёсткая:** он закреплён консенсусом (входит в подпись как защита от повтора), поэтому несовпадение — подмена адреса, а не переезд сети, и числа не пишутся вовсе; в Cosmos то же поле читается из заголовка блока как самоназвание узла и там это мягкое расхождение. Хэш генезиса — дополнительная проверка там, где узел отдаёт блок 0 (Cronos и Hyperliquid не отдают, и это не сбой); сравнение без учёта регистра — узел Sei отвечает заглавными. **Комиссия самая чистая из четырёх семей:** цену газа оценивает узел, а 21 000 газа за перевод без данных — константа протокола, а не выбранный нами размер, как в Bitcoin. **Выпуска нет** (`EVM_NATIVE_V1` / `supply_unsupported`): у нативной монеты нет `totalSupply()`, сумму балансов не считает никто. **Порог застрявшей финализации переехал из блоков в секунды** (`FINALITY_SECONDS_MAX = 2 ч` вместо `FINALITY_LAG_MAX = 600`) — это касается всех семей: у цепи с блоком 0,25 с шестьсот блоков это две минуты, то есть прежний порог отрезал бы настоящую финальность, а живые Mantle (612 блоков = 20 мин) и Ronin (611 = 20 мин) теперь показываются, тогда как Astar (16,4 ч) и Celo в сорванном чтении (519 512 блоков) по-прежнему нет. Отрицательное отставание (финализированная голова впереди лучшей — живой случай Sei и Hyperliquid, головы читаются двумя запросами) приводится к нулю. Живые числа: ETH блок 12 с, финализация 1020 с, комиссия 0,0000141 ETH ≈ $0,03; BNB 0,45 с и финализация 0,9 с; у Cronos, Sonic, Sei, Hyperliquid, Flare, Kaia финализация в том же блоке. Не входят **L2 на чужой монете** (Arbitrum, Optimism, Base — их нативная монета тот же ETH, карточка одна на монету; в посеве их нет, и это закреплено тестом), **Gnosis** (нативная единица — стейблкоин xDAI) и **Tron**: у него есть `/jsonrpc` с методами `eth_*`, но публичный TronGrid без ключа отвечает 429 на второй запрос подряд. Адрес узла переопределяется `EVM_RPC_<KEY>`; `bsc-rpc.publicnode.com` повторяемо отдаёт нашему серверу 403, поэтому в реестре `bsc-dataseed.bnbchain.org`.
- **Ночной отчёт здоровья** (слайс AA, 2026-11-09) — spec `2026-11-09-health-report-design.md`. Воркер в `0 6 * * *` (09:00 МСК) присылает владельцу в Telegram одно сообщение: замолчавшие прогоны (возраст того, что каждый пишет — строка в базе или **остаток TTL** ключа Redis; журнала запусков в проекте нет), коды ошибок чтения сетей и выпуска по 56 карточкам, доли `5xx`/`429`/`404` в `/var/log/nginx/access.log` за окно, которое лог реально покрывает (после ротации это не сутки — отчёт говорит сколько), и живой `GET` трёх страниц снаружи. Свежий прогон и живая страница в отчёте **не упоминаются** — отчёт на двадцать одинаковых строк перестают читать. Шлём не через `notifyUser`: у обоих админов сайта Telegram не привязан, почта выключена — адресаты в `HEALTH_REPORT_CHAT_IDS` (по умолчанию `BOT_ALLOWED_USER_IDS`), то есть тот же бот и чат, где владелец говорит с ассистентом. Право на лог дано ACL (`setfacl` на `/var/log/nginx` + default-ACL, чтобы ротация его не теряла), а не группой `adm`: группы берутся процессом при старте, а бота посреди сессии перезапускать нельзя. Нет прав — отчёт выходит без раздела nginx, а не падает. Руками: `npx tsx scripts/health-report.ts [--send]`.
- **Цена Taler с нашего обмена и оборот за вычетом заморозки** (слайсы AB и AC, 2026-11-11) — spec `2026-11-11-own-dex-market-design.md` и `2026-11-11-taler-circulating-vesting-design.md`. У Taler нет ни одной биржи: монета торгуется только на нашем обмене, и сверка слайса C (она считает цену по снимкам бирж) оставляла карточку без цены, индекса и графика. Пятый источник — **сам обмен**: он стоит в отдельной сети Trientes (`rpc1/rpc2`, монета TRI), читается через `state_call` теми же приёмами, что слайсы S и T (`SwapApi_tickers/_coins/_pairs/_quote`); запись монеты переменной длины разбирается **с хвоста** и принимается, только когда знаки сошлись с реестром тикеров. Цена — **середина двух направлений** (маркет-мейкер держит разные спрос и предложение; шире 10 % — отказ), размер пробной заявки подбирается, крипто-котировки не берём. Объём сеть не публикует вовсе — поле пустое, а не нулевое. Автор значения один: рынок помечен биржей `Trientes DEX` (`isOwnDexMarket`), сверка слайса C его не трогает, в индекс он идёт своей ценой, пока свежее трёх часов. Прогон `50 * * * *`, и он же разносит обмен по всем карточкам: монета, которой обмен торгует только к BTC или ETH (живой случай — Litecoin), получает строку рынка **без цены** — «этой монетой торгуют у нас» утверждение само по себе, а доллар через второе наше же число не считается; сбой чтения стейбловой пары остаётся сбоем и прежнюю цену не стирает. В разделе «Рынки» свой обмен идёт первой строкой, с логотипом. **Капитализация считается по обороту, и оборот — факт сети:** заморозка у Taler сделана палетой `vesting` (восемь счетов, 136 111 109,75 TAL каждый, срок на блоке 52 560 000 — десять лет при шести секундах на блок), и `src/lib/substrate-vesting.ts` обходит всю карту расписаний **на одном блоке** (ключи и значения — с одним `at`, иначе сумма относилась бы к двум состояниям сети). Ключ без значения — отказ, а не ноль: ноль занизил бы заморозку и завысил оборот. Сбой заморозки срывает чтение выпуска целиком (`vesting_unreadable`), прежние числа карточки остаются: выпуск без вычета хуже, чем вчерашний верный. Включено **только у taler** (`SubstrateChain.vestingLocked`) — у чужой сети карта может быть на тысячи счетов, и оборванный обход занизит заморозку молча. **FDV теперь считается только по заявленному `tokenomics.max`**: прежний запасной вариант (текущий выпуск) у монеты без потолка возвращал в карточку замороженную часть, а у монеты без исключений дословно повторял капитализацию. Живые числа 11 ноября: цена 11 985,30 $, выпуск 1 435 891 583,42 TAL, заморожено 1 088 888 878, оборот 347 002 705,42, капитализация ≈ 4,16 трлн $ — она целиком следует из цены маркет-мейкера, и это вопрос к цене, а не к расчёту.
- **Логотипы бирж в рынках и монеты на карточке биржи** (слайс AD, 2026-11-12) — spec `2026-11-12-exchange-logos-and-coins-design.md`. Две дыры, видные глазом. Первая: в разделе «Рынки» логотип был у одной строки из девяти — у нашего обмена, а имя биржи становилось ссылкой только при `tradeUrl`, который заполнен у 5 рынков из 406. Теперь у каждой строки логотип из каталога бирж и **внутренняя** ссылка на карточку биржи; связь «коннектор → строка каталога» пришпилена в реестре (`directoryId` в `src/lib/cex-registry.ts`), потому что id расходятся у половины бирж (`coinbase` → `gdax`, `bybit` → `bybit_spot`, `mexc` → `mxc`, `okx` → `okex`) и из данных не выводятся. Вторая: карточка биржи не показывала ни одной монеты — раздел пар читает `ExchangeMarket`, а эта таблица **пуста по всем биржам** (её наполняли детальные вызовы CoinPaprika, 60 запросов в час на весь мир). Список монет считается из **снимка тикеров биржи** (`src/lib/exchange-coins.ts` + `src/components/exchange-card/coins.tsx`), и идём от монеты к снимку, а не наоборот: символ пары у каждой биржи свой, разбирать его на базу и котировку — гадание, зато коннектор умеет собрать кандидатов символа. Отсюда честная формулировка «монеты нашего каталога, которые биржа торгует»: 64–109 монет на биржу живым прогоном. Охранник тикера-двойника тот же, что в слайсе X (цена сверяется с последним `CoinSnapshot`, допуск 25 %, опора старше 48 ч не защищает), монета без свежей опоры в список не идёт и считается вслух строкой под таблицей. Котировки только стейбловые. Живой прогон вскрыл дефект производительности: `coin.findMany` со связью `snapshots: { take: 1 }` по 201 монете на 450 тыс. снимков — 6,2 с и 355 МБ, pm2 убивал веб по памяти и страницы отдавали 502; `LEFT JOIN LATERAL` (`src/lib/coin-reference.ts`, тот же приём, что в `readTop100`) — 92 мс и 18 МБ. Там же нашлось, что у запущенного процесса `max_memory_restart` отстал от `ecosystem.config.js` (300 МБ вместо 768 МБ) — веб перезапущен из файла.
- **Свой обмен в карточке: ссылка на пару, суточный объём, «Топ бирж»** (слайс AE, 2026-11-12) — spec `2026-11-12-own-dex-pair-link-volume-design.md`. Четыре дыры, замеченные глазом. Знак валюты в рельсе своего листинга стоял дважды (`${formatPrice(...)}` при том, что форматтер сам ставит `$`) и не слушался выбранной валюты — рельс получил валюту и курсы со страницы. Ссылка рынка нашего обмена вела на `/exchange/` без пары, то есть на биткойн; теперь это хеш-путь `#/swap/<отдаёте>-<получаете>` с монетой карточки на принимающей стороне (`TAL/USDT` → `#/swap/USDT-TAL`), и он пишется каждым прогоном, а не только при создании строки. Суточный объём, который слайс AB объявил непубликуемым, на самом деле есть — но не в реестре сети, а в **ряде свечей службы заявок** (`/exchange-api/candles/<пара>/1h`): доллар считается по цене закрытия каждой свечи, пустой ряд даёт `null`, а не ноль, сбой чтения прежнее число не стирает; живое число 12 ноября — **$195,95** у `TAL/USDT`, а у рынков обмена для BTC, ETH, DOT и LTC ряда нет и объём остаётся пустым. Раздел «Топ бирж» появился у монеты без рыночного фида: `cardTopExchanges()` строит те же строки из рынков карточки, `TopExchange.volumeUsd` стал nullable и таблица показывает «—» вместо `$0.00`. Перевод локалей — одной командой `npm run i18n` (`--all` по `SUPPORTED_LOCALES`), прогон идемпотентный. **Taler в основном списке монет не появился намеренно:** строку `Coin` завести несложно, но рейтинг по капитализации ставит его первым (≈4 163 млрд $ против 1 489 млрд $ у Bitcoin при суточном объёме сделок в 196 $) — это вопрос к цене маркетмейкера, а не к расчёту, и решение за владельцем.
- **Оборот без стейкинга и знаки бирж в «Топ бирж»** (слайс AF, 2026-11-12) — spec `2026-11-12-locked-supply-and-exchange-marks-design.md`. Просьба была вычесть из оборота стейкинг, а не только вестинг. Живой обход показал, что **вычитать сложением нельзя**: сеть не суммирует блокировки, а берёт наибольшую, и у Taler вестинг (1 088 888 878 TAL) и стейкинг (1 088 963 410 TAL) — это одни и те же монеты, заложенные теми же восемью счетами. Поэтому исключением стал не вид заморозки, а то, что сеть считает неподвижным: **сумма максимумов по счетам карты `Balances.Locks`** (`src/lib/substrate-locks.ts`, флаг `locksExcluded` в реестре сетей; читатель расписаний `substrate-vesting.ts` удалён вместе с кодом ошибки `vesting_unreadable` → `locks_unreadable`). Имя блокировки добито **пробелами** (`staking `), а не нулями — иначе хвост уезжает в подпись строки расчёта. Итог живого прогона: 284 счёта, неподвижно 1 088 963 410 из 1 435 891 583, оборот **346 928 172,74 TAL** вместо 347 002 705,42 — разница 0,02 %, капитализация 4,1620 вместо 4,1629 трлн $. **То есть исключение стейкинга проблему огромной капитализации не решает и решить не может:** она следует из цены маркетмейкера (11 997 $ за монету при суточном объёме сделок 196 $), а не из учёта оборота. Вторая половина слайса: в таблице «Топ бирж» у каждой строки появился логотип и внутренняя ссылка на карточку биржи — связь «имя из фида → каталог» по **имени** (`exchangeDirectoryByName`), поэтому логотипы есть у всех бирж фида (BTCC, CoinUp.io, BloFin, Pionex…), а не только у восьми наших коннекторов; наш обмен написан оранжевым со своим логотипом.
- **Языки интерфейса** (2026-11-11) — одиннадцатая локаль **hr** (хорватский); двенадцатая **sk** — см. уборку AU ниже. Переводы заводит скрипт `scripts/translate-messages.ts <locale>` (`--force`, `--dump`, `--restyle`): форму файла задаёт `messages/en.json`, поэтому расхождение по ключам невозможно по построению, а глоссарий в системном сообщении держит термин одним словом во всём интерфейсе. Граница файлов — `tests/messages-parity.test.ts`: загрузчик подмешивает английский как базу, так что пропущенный ключ не падает, а тихо выходит на сайт по-английски; тест требует повтор формы en, сохранность плейсхолдеров и долю совпадений с английским ниже 25 %. Список локалей один — `SUPPORTED_LOCALES`; своя копия в коде уже однажды отставала на язык.
- **Карточка точки на весь экран и ведение с телефона** (слайс AI, 2026-11-15) — spec `2026-11-15-poi-sheet-fullscreen-navigation-design.md`. Карточка точки была попапом MapLibre шириной 240 px внутри окна карты: на телефоне в неё не попадал палец, а управление маршрутом было размазано по трём местам страницы (режим — над картой, сводка и «Вести» — под ней, «проложить сюда» — в попапе). Теперь это React-лист (`src/components/coin-detail/poi-sheet.tsx`): на телефоне он открывается **на весь экран устройства**, на десктопе — панель слева внутри карты (справа стоят кнопки масштаба и «моё положение»). Управление маршрутом живёт только в нём: таблетки «пешком / авто / транспорт» (56 px) пересчитывают маршрут **к точке карточки**, под ними сводка и пошаговые подсказки, в липком подвале — «Маршрут сюда» и «Поехали». Подписи кнопок не повторяются ни в одном состоянии (`footerActions`, юнит-тест) — иначе клик по имени был бы неоднозначен и для человека, и для e2e. Как только линия нарисована, лист **стыкуется** к низу (55vh), а карта на телефоне разворачивается `fixed inset-0`, иначе над листом видна не карта, а кусок страницы; маршрут вписывается в видимую часть — `fitRoute()` меряет высоту самой карточки и отдаёт её в `padding.bottom`. Ведение включается во всех трёх режимах (требование `route.mode === "walk"` снято; у транспорта манёвров нет, поэтому голос молчит, но остаток, ETA и «вы приехали» работают) и идёт во весь экран: баннер манёвра сверху, снизу полоса с остатком, ETA, 🔊, «Пересчитать» и «Стоп» с учётом `env(safe-area-inset-bottom)`. Побочно: панель «Доступно в CC» на телефоне начинается свёрнутой — раскрытая она занимала 256 px из ~320 и закрывала карту. Попапный HTML (`buildCard`/`hydratePhoto` и `.cmap-*` стили) удалён, в навигаторе осталась одна сборка сырого HTML — логотип куратской точки.
- **Плитка кредиткой, логотип в шапке и память страницы** (слайс AJ, 2026-11-15) — spec `2026-11-15-poi-card-tile-and-route-memory-design.md`. Три жалобы глазом. Первая — настоящая ошибка: страницу листалки выбирал не человек, а сетевой ответ. `buildRoute().then` и `routeTo()` насильно ставили страницу «Карта», и человек, успевший уйти на «Место», через секунду возвращался обратно — то же самое при каждом пересчёте (фикс GPS, перетаскивание булавки, смена режима). Маршрут при этом всегда жил отдельно от страницы (`route` + `destKey` + `routePoi`), так что «помнить маршрут» ничего не стоило: страницу просто перестали трогать, и её меняют только закладка, жест и открытие карточки (всегда на «Месте», в том числе из кнопки «Открыть карточку» под картой). Вторая: баннер на «Месте» был лентой `h-40` (на 390 px это 2,24 : 1) — теперь плитка в пропорции ISO 7810 ID-1 (`aspect-[856/540]`, одна константа `TILE_CLASS` в `src/lib/poi-tile.ts` на оба места), во всю ширину, с раскрытием снимка на весь экран. Третья: окно карты занимало всю карточку, а кнопки висели полосой поверх — теперь окно это та же плитка, а управление маршрутом стоит **под ней** на непрозрачном фоне. Свёрнутая плитка карты **берёт нажатие на себя** (нажатие на пустое место карты означает «поставь сюда мою булавку», и в окошке с кредитку это была бы ловушка), раскрытая палец отдаёт карте и сворачивается ручкой сверху; жест разбирает чистая `settleTile()` — вертикаль принадлежит плитке, горизонталь листалке. `fitRoute()` больше не меряет полосу управления, а мерит **саму плитку** (`tilePadding`) — одно правило на оба состояния, у раскрытой прямоугольник просто больше; пока маршрута нет, точка ставится в середину окна (`tileOffset` → `map.easeTo({ offset })`). В шапке появился логотип заведения: `Poi.logoUrl` — логотип точки, иначе компании (финтех и куратские точки свой уже имели), у точки зеркала BTC Map его нет и остаётся кружок слоя. Ведение не трогали: во время движения карточка по-прежнему прячется.
- **Компас по движению, непрозрачная страница заведения и подсказка над картой** (слайс AL, 2026-11-15) — spec `2026-11-15-compass-heading-and-sheet-surface-design.md`. Три жалобы глазом. Первая: компаса телефона в навигаторе не было нигде, кнопка под картой умела только «север вверх», и едущий на юг видел свою дорогу сверху вниз, то есть «назад». Теперь у синей точки есть **луч курса** (своя метка `src/lib/heading-beam.ts` — опции `showUserHeading` в MapLibre 6 больше нет; `rotationAlignment: "map"`, собирается узлами, а не строкой разметки), а кнопка стала переключателем с тремя действиями (`src/lib/compass-mode.ts`): повёрнутую пальцами карту первое нажатие выпрямляет, второе включает слежение за курсом, следующее выключает — середина не лишняя, кнопка одна и без неё из повёрнутой карты нет выхода. Курс выбирается по скорости (`src/lib/heading.ts`): едешь — GPS, стоишь — компас телефона (граница та же `MOVING_MPS` = 0,6 м/с; неизвестная скорость — это не «стоит»; поворот меньше 3° — дрожание датчика). Компас слушается обоими событиями (`deviceorientationabsolute` и `deviceorientation` с `webkitCompassHeading`), относительная ориентация отбрасывается — её ноль не север, а разрешение на iOS спрашивается **из нажатия**, из эффекта нельзя. Во время ведения слежение молчит, пока человек едет: карту там крутит курс маршрута. Живой прогон поймал две ошибки — метка добавлялась на карту до появления координаты (`undefined.lng`) и градиент луча светил из нижнего края метки, где конуса нет. Вторая жалоба: **карта просвечивала сквозь страницу заведения** — фон листа зависел от страницы, а страница меняется только в конце жеста, поэтому «Место» ехало поверх живой карты без подложки; фон переехал с корня на сами страницы (`bg-card` у каждой, кроме карты), шапка полупрозрачна только у отстоявшейся карты. Третья: **подсказка манёвра наезжала на карту** и закрывала тот перекрёсток, к которому вела — теперь это строка над картой (в полном экране своя полоса с `env(safe-area-inset-top)`, карта занимает остаток). Попутно: полотно MapLibre позиционировано абсолютно, а контейнер был `static` — без своего начала отсчёта карта растягивалась на весь `fixed`-экран и накрывала строку собой.
- **Жест с любого места, баннер во весь экран и логотип на точке** (слайс AK, 2026-11-15) — spec `2026-11-15-poi-swipe-banner-logo-design.md`. Листалка карточки точки заедала по двум разным причинам, и обе чинятся разным: браузер забирал начавшийся наискось жест себе (лечится `touch-action: pan-y` на корне листа), а сама карточка слушала жест только с дорожки страниц и только от края экрана на странице «Карта». Теперь обработчики на корне (шапка и закладки листают тоже), а край нужен **только раскрытому** окну карты — у свёрнутой плитки перетаскивать нечего; пороги опущены под живой палец (8 px, перевес оси 1,2, переворот на пятой части ширины). Попутно вскрылось, что **раскрытая карта пальца не получала вовсе**: лист во весь экран ловит нажатия и с прозрачным фоном, поэтому на странице карты корень стал `pointer-events: none`, а события берут только непрозрачные части; раскрытой карте оставлены две полоски по 24 px у краёв как поле жеста. Плитка (и баннер, и окно карты) получила закруглённые углы одной строкой `TILE_SHELL`; окно карты — дыра, и рамку вокруг него красит тень самой плитки (`box-shadow: 0 0 0 100vmax`), из-за чего понадобился явный порядок рисования: шапка и закладки `relative z-10`, полоса управления `relative`. Нажатие на баннер раскрывает его **на весь экран** (`poi-banner-overlay.tsx`), ручка поднимает его вверх и открывает под ним витрину заведения с кнопкой «это моё предприятие» у незанятой точки; оверлей живёт **порталом в `document.body`** — дорожка страниц сдвигается `transform`, а трансформированный предок делает `position: fixed` отсчётом от себя, и «во весь экран» получалось шириной в три страницы (поймано живым прогоном). На точке со знаком заведения теперь виден **логотип** (белый кружок 28 px с кольцом цвета слоя): это элемент DOM, а не значок слоя карты, потому что значку нужен растр с заголовком CORS, а половина знаков — svg и чужие хосты; цена — фильтры слоёв применяются к метке руками (`showsLogoMarker`, накрыто тестом), адрес проверяется как ссылки витрины, битый знак снимает метку и оставляет круг слоя.
- **Ведение общественным транспортом за руку** (слайс AM, 2026-11-15) — spec `2026-11-15-transit-hand-guidance-design.md`. Режим «транспорт» рисовал линию и молчал: подсказки собираются из манёвров OSRM, а составной маршрут приходит от MOTIS и манёвров не содержит. Теперь ответ MOTIS разбирается целиком (`TransitLeg`: остановки посадки и выхода с координатами, платформа, `headsign`, расписание ноги, `realTime`, промежуточные остановки, длина геометрии), и у маршрута появилось время прибытия. **Турн-бай-турн внутри пешей ноги мы не изобретаем:** живой ответ отдаёт двадцать девять шагов `CONTINUE` на триста метров с пустыми улицами — настоящая в них только смена уровня (лестница из вестибюля метро), поэтому поворот произносится, только если маршрутизатор его назвал. Подсказка считается **по ногам и по остановкам** (`src/lib/transit-guidance.ts`): идёшь — «идите 320 м до Staroměstská», дошёл — «садитесь на метро A в сторону Nemocnice Motol, платформа 2», едешь — «выходите на Dejvická, 3 остановки», осталась одна — «следующая остановка ваша», приехал — «выходите здесь». Полосы объявлений у рейса не метровые, а по остановкам: «через четыреста метров выходите» в метро не значит ничего. До поездки то же самое видно ниткой (`transit-itinerary.tsx`), и она раскрыта сразу. **ETA в транспорте — по расписанию**, а не «остаток линии ÷ темп хода»: темп измерен пешком, а до выхода тридцать километров. **Перестройки на ходу в транспорте нет** (`AUTO_REROUTE.transit = false`): GPS в тоннеле уходит на сотни метров, и человек в едущем вагоне получал бы новый маршрут с другой пересадкой каждые пятнадцать секунд; кнопка «Пересчитать» остаётся. Живой прогон в Праге прошёл всю цепочку фраз по одному разу и вскрыл два дефекта (часы в формате браузера вместо языка страницы; одна фраза дважды на ноге в шестнадцать метров — `SpokenPhrases`). Ключ кэша маршрутов стал `cmap:route:v2:…`: записи прежней формы ведение считать не умеет.
- **Главная:** бегущая строка под шапкой + зверь настроения рынка (бык/медведь, обводка по фото). **`/{locale}/compare`** — сравнение монет, ссылка есть в бургер- и десктоп-меню и в `sitemap.xml`.

**Известные дыры (нужно решение владельца, не код):**
- **Рынки держатся на неофициальном фиде CNBC** (`quote.cnbc.com`, без ключа) — см. обновление от 2026-11-06 в `docs/superpowers/specs/2026-05-23-markets-stooq-design.md`. Stooq и Yahoo блокируют IP сервера, CME банит за автоматический доступ (их ToS). Ключ **Twelve Data** получен 2026-11-09 и лежит в `.env` как `TWELVE_DATA_API_KEY`, но код его не читает: тариф Basic (8 запросов/мин, 800/сутки) из 10 инструментов табло отдаёт только XAU/USD, остальные на нём недоступны (ETF доступны). Решение владельца — остаться на CNBC, ключ держать в резерве. Ещё вариант — **FRED** (официально, но только дневное закрытие).

# Phase 11 — Админка как управление делами (слайс AN)

Шипнуто 2026-11-17. Спека `docs/superpowers/specs/2026-11-17-compliance-case-management-design.md`,
план `docs/superpowers/plans/2026-11-17-compliance-cases-foundation.md`.

Админка была девятью закладками с таблицами, непригодными для телефона, и в ней нельзя
было ни ответить заявителю, ни увидеть, кто что сверил, ни померить труд. Взята мировая
модель комплайнса — **управление делами** (Sumsub, Alloy, Persona): заявка это не строка
в таблице, а дело с очередью, сроком, листом проверок, перепиской, двумя подписями и
неизменяемым журналом. **Главное решение: один слой дела поверх всех типов заявок**, а не
шесть почти одинаковых реализаций в девяти таблицах.

- **Живые адреса:** `/{locale}/admin/queues` (плитки очередей, вход в админку теперь сюда),
  `/{locale}/admin/queues/[queue]` (список дел), `/{locale}/admin/cases/[id]` (раскрытие).
- **Данные:** `ComplianceCase` (@@unique subjectType+subjectId — у объекта ровно одно дело),
  `CaseEvent` (только вставка), `CaseTimeEntry`; миграция `20261117120000_compliance_cases`.
  Статус самого объекта (`CoinCard.status`, `Company.status`…) остаётся источником правды
  для публикации — дело ведёт процесс, а не заменяет его.
- **Два разных числа времени, и путать их нельзя.** *Срок перед заявителем* (`dueAt`,
  `slaSeconds`) — часы **останавливаются** на `WAITING_APPLICANT` (`pausePatch`/`resumePatch`
  сдвигают `dueAt` ровно на простой), иначе молчание заявителя съедало бы срок проверяющего.
  *Время в руках* (`handledSeconds`) — сумма сеансов: страница бьёт раз в минуту, нет биения
  5 минут → сеанс закрывается **последним биением, а не «сейчас»**, простой работой не
  считается. Измерение честно приблизительное (меряет время с открытым делом, а не
  размышление), поэтому правка руками разрешена только с причиной и ложится в журнал.
- **Сбой заведения дела не роняет подачу заявки** (`ensureCase` ловит и пишет в лог):
  заявка человека дороже строки в очереди, осиротевшую подберёт идемпотентный
  `scripts/backfill-cases.ts`. Живой посев 17 ноября завёл 33 дела.
- **Правила вида в одном месте** (`src/lib/admin-ui.ts`, накрыто тестом): действие — всегда
  кнопка высотой 48 px во всю ширину, а не подчёркнутое слово (пальцем в слово не попасть);
  содержимое — колонка по центру, на компьютере та же колонка шире.
- **Срок в рабочих днях** считается без праздничного календаря — суббота и воскресенье всё,
  что мы знаем наверняка (`SLA_BUSINESS_DAYS`: обычная заявка 5, KYB 10, точка 3).
- **Старые экраны очередей не тронуты** и работают до слайса AP.
- **Что дальше:** слайсы AN–AR шипнуты; следующего в этой линии пока нет.
- **Найдено живым прогоном:** в очереди бирж 31 заявка PENDING с мусорными именами от
  ботов (gmail с точками-алиасами, случайные юзернеймы). Форма `/exchange` подачи заявки
  ничем не защищена — вопрос к владельцу, ставить ли капчу и чистить ли очередь.

## Слайс AO — переписка по делу и колокольчики

Шипнуто 2026-11-17. План `docs/superpowers/plans/2026-11-17-compliance-case-messaging.md`,
спека та же (`2026-11-17-compliance-case-management-design.md`, раздел «Переписка (портал RFI)»).
До него дело было монологом: ответить заявителю из админки было нельзя, а заявитель не знал
о своей заявке ничего.

- **Живые адреса:** нитка — раздел 3 в `/{locale}/admin/cases/[id]` (журнал съехал на 4:
  разговор нужнее журнала); `/{locale}/admin/notifications` — колокольчики сотрудника;
  `/{locale}/cabinet/cases/[id]` — та же нитка глазами заявителя, вход из раздела
  «Ваши заявки» в `/cabinet` (`/business` — редирект на `/cabinet#companies`, свой раздел
  там не нужен).
- **Данные:** `CaseMessage` (side STAFF|APPLICANT, `attachments` JSONB, два штампа
  прочтения), `AdminNotification` (kind APPLICANT_REPLIED|DUE_SOON|CASE_OVERDUE|
  APPLICANT_SILENT), `ComplianceCase.firstResponseAt`, два вида события журнала
  (`MESSAGE_SENT`, `MESSAGE_RECEIVED`); миграция `20261117190000_case_messaging`
  (писана руками и применена `migrate deploy`: чекаут — прод, `migrate dev` умеет
  предлагать сброс базы).
- **Вложения приватны, и это сознательный отход от спеки.** Спека говорила «те же корни,
  что у логотипов и фото точек»; взято строже: `CASE_ATTACHMENTS_ROOT`
  (`/var/www/trientes-private/cases`) и отдача через `GET /api/case-attachment/[caseId]/[name]`
  с проверкой «админ или заявитель этого дела». Публичный `/uploads/` отдаёт nginx вообще
  без проверки, а в переписке комплайнса ходят уставы и паспорта — та же спека велит держать
  KYB-документы вне публичных корней. Имя файла придумываем мы (24 hex + расширение), и это
  единственная защита пути склейки — `isSafeAttachmentName`. svg в белый список не входит:
  это исполняемая разметка. **При переносе на другую машину каталог надо воссоздать**, как
  `trientes-uploads`.
- **Флажок «нужен ответ»** (включён по умолчанию) — только с ним дело уходит в
  `WAITING_APPLICANT` и часы срока встают. Без флажка статус и часы не трогаются: иначе
  любезная приписка «спасибо, смотрим» заморозила бы срок навсегда и дело выпало бы из
  поля зрения. Решённое дело (`APPROVED`/`REJECTED`/`CLOSED`) сообщением не открывается
  заново — это дело человека, а не реплики в нитке.
- **Непрочитанное считается по стороне, а не по человеку** (так в спеке): у сообщения два
  штампа, поэтому любой админ, открывший дело, гасит «непрочитано» для всей смены. Личное
  живёт в `AdminNotification`. Значок (🔔 с числом) стоит на плитке очереди и в строке дела;
  подсчёт — один `groupBy` по делам экрана, а не запрос на строку.
- **Звонок про молчание — новый повод, которого в спеке не было.** Часы стоят — значит,
  просрочки не случится никогда, и дело могло висеть месяцами. Поэтому `WAITING_APPLICANT`
  дольше 14 дней (то же число, которым спека меряет молчание в AQ) звонит взявшему дело.
  Прогон `runCaseDueSweep` в воркере на `10 * * * *`: просрочка важнее приближения, дело
  без взявшего молчит (безадресный звонок будил бы всех админов), один повод по одному делу
  звонит один раз (проверка по всем звонкам, а не только непрочитанным), непрочитанный
  звонок тем же поводом не плодится, а обновляется.
- **Заготовки — на языке кабинета заявителя**, а не страницы сотрудника: текст прочитает он
  (прецедент — письмо сброса пароля). Письмо/Telegram заявителю — там же, `notify.caseMessage.*`.
  Текст служебных уведомлений сотруднику по-английски, как во всех прежних вызовах `notifyUser`.
- **Заявителю статус пишется другими словами:** `cabinet.cases.status.WAITING_APPLICANT` —
  «ждём ваш ответ», а не «ждём заявителя». Поэтому namespace свой, а не переиспользование
  `admin.case.status.*`.
- **Попутно:** `pickLocale` вынесен из маршрута сброса пароля в `src/lib/locales.ts` — своя
  копия списка локалей в проекте уже однажды отставала на язык. Переписку видит только тот,
  кто подал заявку (`applicantUserId`): редактор компании нитку владельца не читает.
- **Живой прогон 17 ноября** (временное дело, заведено и удалено): наше сообщение →
  `WAITING_APPLICANT` и часы встали; ответ заявителя → `IN_REVIEW`, часы пошли, `dueAt`
  сдвинулся ровно на 120 минут простоя; прогон сроков дал один `CASE_OVERDUE`, повторный —
  молчание; два звонка про ответ схлопнулись в одну строку; каскад убрал за собой всё.
  Снаружи: `401` на вложение без сеанса, `400` на имя с выходом из каталога.

## Слайс AP — лист проверок, две подписи, аналитика по сотрудникам

Шипнуто 2026-11-17. План `docs/superpowers/plans/2026-11-17-compliance-checks-signatures.md`,
спека та же (`2026-11-17-compliance-case-management-design.md`, разделы «Правило четырёх
глаз» и «Часы: два разных числа»). До него дело умело вести переписку, но решение
по-прежнему принималось на старой таблице одним нажатием одного человека без следа того,
что именно сверили.

- **Живые адреса:** разделы 3 «Проверки», 4 «Документы» и 6 «Решение» в
  `/{locale}/admin/cases/[id]` (журнал съехал на 7); `/{locale}/admin/staff` — труд
  сотрудников числами, закладка «Staff» второй в полосе админки.
- **Данные:** `CaseCheck` (@@unique caseId+key), `CaseDocument` (@@unique caseId+url),
  подписи и решение в `ComplianceCase` (`reviewedById/At`, `approvedById/At`,
  `soleSignOff`, `decision`, `decisionReason`), виды событий `REVIEWED`/`CHECK_SET`/
  `DOCUMENT_VERDICT`; миграция `20261117210000_case_checks_signatures` (руками +
  `migrate deploy`).
- **Лист проверок живёт в коде, состояние — в базе** (`src/lib/cases/checklists.ts`,
  8 листов по типу заявки, 28 пунктов). Строка `CaseCheck` появляется только когда
  сотрудник по пункту высказался. Заведи строки при открытии дела — и список замрёт
  на том виде, в каком был в день подачи: новый пункт не появится у уже открытых дел.
  Ключи нарочно общие между типами (`websiteLive`, `sanctionsScreened`,
  `noMisleadingClaims`) — одна подпись на один вопрос; тест требует подпись каждому
  ключу и запрещает подписи без пункта.
- **«Проблема» одобрение не блокирует.** Блокирует только пункт без ответа. Решение
  требует, чтобы по каждому обязательному пункту был дан *ответ*, а не чтобы все
  ответы были «да»; механически блокируй FAIL — и проверяющий, которому надо пустить
  заявку с одним честным «нет», переправит FAIL в NA, и показатель начнёт врать.
  **FAIL и NA требуют примечания** (≥3 символа, порог причины отказа): «не применимо»
  без причины через год не значит ничего.
- **Отказ второй подписи не требует** — он ничего не публикует, а заявитель может
  подать заново; требование двух глаз на отказ держало бы годную заявку, пока второй
  сотрудник не придёт. Причина обязательна.
- **Подпись одним лицом.** Правило требует двух живых людей, поэтому у единственного
  сотрудника одобрение проходит с `soleSignOff = true` и словами в журнале
  «утверждено одним лицом, второго не было». Молчаливое послабление было бы хуже
  отсутствия правила. Сейчас в базе три `ADMIN`, так что путь не срабатывает — но он
  накрыт тестом, а не ждёт первого увольнения.
- **Документы в деле заново не загружаются.** `CaseDocument` собирается из двух уже
  существующих источников — `Company.kybDocuments` и вложения сообщений **заявителя**
  (наши собственные вложения судить незачем); приватный корень из AO остаётся
  единственным местом файлов. Сбор идемпотентен и зовётся при открытии дела; строка
  **не удаляется**, даже если документ исчез из источника: его видели и по нему
  высказались, снос стёр бы вердикт. Вердикт `RESUBMIT` блокирует и подпись, и
  одобрение.
- **Решение сначала применяется к объекту, и только потом пишется в дело**
  (`src/lib/cases/decide.ts` зовёт те же проверенные экшены старых экранов, а не
  переписанную копию их логики). Объект уже решён вне дела или исчез (`not_pending`,
  `not_found`) — дело закрывается как `CLOSED` **без решения**, иначе оно висело бы в
  очереди навсегда; у 33 дел посева это живой случай.
- **Старые экраны перестали показывать ожидающие заявки** (`QueueMoved` на
  `/admin/requests`, `/admin/exchanges`, `/admin/fintech`, `/admin/coin-cards` и в
  трёх видах `/admin/business`). Решение, принятое там, прошло бы мимо листа проверок,
  мимо переписки и мимо второй подписи — две двери к одному решению означают, что
  правила четырёх глаз нет. История решений (вкладки «approved»/«rejected»), владение
  карточками, правки, удалённые записи и курируемый финтех на этих экранах остались;
  у отклонённого финтеха кнопка «approve» в истории тоже осталась — это отмена
  прежнего решения, а не первое решение.
- **Труд считается на того, кто вёл дело** (`reviewedById ?? assigneeId`), вторая
  подпись — отдельное число: сложи их, и утвердивший чужое дело за минуту выглядел бы
  как закрывший его. В числа идут **только настоящие решения** (`decision != null`) —
  дело, закрытое из-за решённого вне дела объекта, решением сотрудника не является.
  Среднее время до первого ответа считается только по делам, где ответ был (иначе ноль
  врал бы), а «время в руках» прямо на экране названо приблизительным.
- **Ролей комплайнса по-прежнему нет**, хотя спека обещала их в этом слайсе: правило
  четырёх глаз различает людей, а не роли, разделять пока нечего, и роль, выданная не
  тому из трёх админов, заблокировала бы одобрение вообще. Вводить вместе с третьим
  живым сотрудником.
- **Живой прогон 17 ноября** (временное дело и временный админ, оба удалены): «проблема»
  без причины отвергнута вслух; FAIL закрыл обязательный пункт и одобрение не
  заблокировал; «проверил» перевело дело в `READY_FOR_APPROVAL`, после чего «Одобрить»
  погасло с надписью под кнопкой «вы проверяли это дело, утвердить должен кто-то
  другой»; отказ по делу с исчезнувшим объектом закрыл дело как `CLOSED` без решения;
  журнал читается рассказом («пункт «Screened against sanctions lists»: problem»).
  Прогон же вскрыл дефект: у закрытого без решения дела подпись раздела говорила
  «ждём вторую подпись» — добавлен `summaryClosed`.

## Слайс AQ — жалобы на точки

Шипнуто 2026-11-17. План `docs/superpowers/plans/2026-11-18-point-reports-aq.md`,
спека та же (`2026-11-17-compliance-case-management-design.md`, раздел «Жалобы на
точки»). До него посетитель, нашедший закрытый магазин, не мог сказать об этом
никому: карточка точки показывала адрес и часы и молчала.

- **Живые адреса:** кнопка «Сообщить о проблеме» на странице «Место» в карточке точки
  навигатора; `POST /api/point-report`; раздел «Жалобы» в `/{locale}/admin/cases/[id]`
  у дел очереди `pointReports`.
- **Данные:** `PointReport` (pointId, reporterUserId?, reporterIpHash, reason, comment?,
  photoUrl?), поля надзора у `CompanyPoint` (`underReviewAt`, `suspendedAt`,
  `suspendReason`), четыре вида события журнала (`POINT_REPORTED`, `POINT_ASKED`,
  `POINT_WARNED`, `POINT_SUSPENDED`), вид звонка `POINT_REPORTED`, коды аудита
  `SUSPEND_POINT`/`UNSUSPEND_POINT`; миграции `20261118060000_point_reports` и
  `20261118070000_point_supervision_audit` (руками + `migrate deploy`).
- **Жалоба принимается только на нашу точку** (`company/<id>`, `reportablePointId`).
  У точки зеркала BTC Map нет ни владельца, которому писать, ни способа её снять:
  ночной синк вернёт её обратно, и кнопка обещала бы то, чего мы не сделаем.
- **Фото от анонима не принимаем.** Колонка `photoUrl` заведена (спека её называет),
  но форма её не показывает и маршрут не принимает: загрузка файла от человека,
  которого мы не знаем, — отдельная дыра, а приватный корень вложений из AO рассчитан
  на автора, который у нас есть.
- **Снять точку по одной жалобе нельзя** — иначе конкурент закроет любой магазин
  одним нажатием. Порог — **три независимые жалобы за 60 дней**, и независимость
  считается по человеку, если он вошёл, и по адресу, если нет (`independentReporters`):
  один человек с телефона и с ноутбука иначе был бы двумя. Плюс не чаще одной жалобы
  в сутки с адреса на одну точку.
- **Лестница эскалации** (`escalationFor`, прогон `runPointReportSweep()` в воркере на
  `20 5 * * *`): порог достигнут → точка получает пометку «проверяется» (видна в
  карточке, но с карты не снята) и предприятию уходит вопрос в ту же нитку дела; нет
  ответа 14 дней → предупреждение; ещё 14 дней молчания → точка снимается с карты с
  записью причины. **Ответ предприятия лестницу останавливает** — дальше решает
  человек, а не часы: разговор начался, и автоматическое снятие посреди него было бы
  хамством. Раз в сутки, а не в час: шаги считаются днями.
- **Состояние лестницы читается из журнала дела**, а не из новых колонок: `CaseEvent`
  неизменяем и уже есть, а колонка под каждый шаг потребовала бы держать её в согласии
  с журналом руками.
- **Снятие — надзор, а не отмена решения модератора:** `CompanyPoint.status` остаётся
  `APPROVED`, с карты точку убирает `suspendedAt` в запросе фида. Вернуть её — одно
  действие, а не повторный проход через очередь.
- **Решение по делу жалобы названо своими словами:** «одобрить» тут значит
  «подтвердить жалобу и снять точку», «отклонить» — «вернуть точку»; подписи кнопок
  свои (`admin.case.decision.pointReport.*`), иначе это читалось бы как «одобрить
  точку». Номера разделов на странице дела стали считаться (`nextNo()`), потому что
  раздел «Жалобы» есть только у своего типа дела.
- **С жалобщиком переписки нет** (так в спеке): `applicantUserId` дела — владелец
  предприятия, с ним и ведётся диалог. Звонок сотрудникам — один, на первой жалобе по
  делу: каждая следующая звонила бы по десять раз за вечер, а делать с одной жалобой
  всё равно нечего.
- **Живой прогон 17 ноября** (на настоящей точке, всё убрано за собой) прошёл цепочку:
  повтор с того же адреса отвергнут (`too_soon`), при двух жалобах прогон молчит, при
  трёх — пометка, вопрос владельцу по-русски (язык его кабинета), дело в
  `WAITING_APPLICANT` с остановленными часами, журнал
  `OPENED → POINT_REPORTED ×3 → POINT_ASKED`, повторный прогон молчит. Прогон вскрыл
  дефект: `notifyApplicantOfMessage` читал строки через `getTranslations`, а тот вне
  запроса падает (`not supported in Client Components`) — сообщение в нитке появлялось,
  а владелец о нём не узнавал. Появился `src/lib/messages-raw.ts` (чтение перевода без
  контекста запроса, английский как база — как в `src/i18n.ts`), и письмо заявителю
  теперь читается им же.

# Phase 10 — Командные аккаунты

У компании может быть несколько сотрудников. Роли `CompanyRole`: **OWNER** (всё, включая команду и KYB), **EDITOR** (профиль и точки), **VIEWER** (только чтение). Доступ везде решается через `CompanyMember`, а не через `Company.ownerUserId` (поле осталось для модерации и аудита).

- **Где:** `/{locale}/cabinet/companies/[id]` → секция «Команда». Гейты — `src/lib/business.ts` (`getViewerCompanyById`, `canEditCompany`, `canManageMembers`).
- **Два способа позвать человека:**
  1. По юзернейму или email — `inviteMember()` в `src/app/actions/company-members.ts`; работает, только если аккаунт уже есть.
  2. **Ссылка-приглашение** — `src/app/actions/company-invites.ts` + `src/lib/company-invites.ts`; для тех, у кого аккаунта нет. Одноразовая, живёт 14 дней, ≤20 активных на компанию, отзывается владельцем. Приём — `/{locale}/invite/[token]`; у гостя ссылки на `/login?next=…` и `/register?next=…`, после регистрации он возвращается на страницу приглашения. Гонку двух переходов по одной ссылке снимает условный `updateMany` (`acceptedAt: null`) — членство получает только первый.
- **Защита от потери контроля:** последнего OWNER нельзя ни понизить, ни удалить (`last_owner`).
- **Редиректы после входа** чистятся через `safeNext()` (`src/lib/safe-next.ts`) — `//evil.com` и `/\evil.com` отбрасываются.
- **Модель:** `CompanyMember` (миграция `20260531080000_company_members`, бэкфилл владельцев) и `CompanyInvite` (миграция `20261105170000_company_invites`).
- **Уведомления:** при добавлении и при приёме приглашения владельцам уходит `notifyUser` (Telegram, email и web-push).

**Гигиена репозитория:** голосовые отчёты и скриншоты ассистента в корне НЕ хранятся — писать их в `/home/dv/trientes-artifacts/{audio,screens}/` (туда же убран архив прежних 181 файла). Корневые `*.png` / `*.mp3` на всякий случай в `.gitignore`.

# Языки интерфейса — правило

Правка `messages/en.json` без перевода остальных выходит на сайт по-английски
(загрузчик подмешивает английский как базу). После любой правки английского
файла — `npm run i18n`; прогон идемпотентный, уже переведённое не трогает.
Граница — `tests/messages-parity.test.ts`.

# Почта

- Своего почтового сервера нет: домен `trientes.org` заведён на Mailcow Селянской — `mail.selyanska.eu` (`165.245.254.8`, отдельный дроплет DO). MX, SPF, DKIM (`dkim._domainkey`) и DMARC — в DO-зоне `trientes.org`.
- Ящики: `listing@` (заявки на листинг) и `noreply@` (отправитель сайта); алиасы `postmaster@`, `abuse@`, `dmarc@` → `listing@`.
- Управление доменом: доменный админ Mailcow `trientes-admin`, вход на `https://mail.selyanska.eu/domainadmin/` (создан 2026-11-09). Видит только `trientes.org`: ящики, алиасы, пароли, квоты; `selyanska.eu` и `nadi.me` ему недоступны. Пароль есть только у владельца, на сервере и в репозитории его нет. Пароль `noreply@` без одновременной замены `SMTP_PASS` в `.env` и рестарта `trientes-web`/`trientes-worker` не менять, иначе сайт перестанет слать почту.
- Сайт шлёт через `src/lib/email.ts` (nodemailer, SMTP 587 + STARTTLS, логин `noreply@trientes.org`). Ключи — `SMTP_*` в `.env`; без `SMTP_USER`/`SMTP_PASS` письма молча пропускаются (`email_not_configured`).
- Новая заявка на `/request` → письмо на `LISTING_REQUESTS_TO` (по умолчанию `listing@trientes.org`), код в `src/lib/listing-desk.ts`. Форма на `/request` — мастер карточки монеты (`CoinCardWizard`): письмо уходит после шага 1, когда `createCoinCard` создал карточку в PENDING, со ссылкой на `/en/admin/coin-cards` (шаги 2–4 заявитель может дозаполнять позже). Старый `submitCoinRequest` (`CoinRequestForm`, сейчас нигде не показан) шлёт такое же письмо со ссылкой на `/en/admin/requests`. Сбой письма заявку не роняет: только `console.error` с `cardId`/`requestId`.
- Пароли ящиков в чат, логи и коммиты не выводить.

# Загрузки пользователей (важно)

Next.js запекает содержимое `public/` в сборку, поэтому файлы, записанные туда
**после** `npm run build`, отдаются как 404 — это ломало логотипы карточек монет,
фото точек и KYB-документы (баг жил незамеченным, потому что до 2026-11-06 ни
одной загрузки в проде не было).

Решение: файлы лежат в `/var/www/trientes-uploads/{coin-cards,points}` и отдаются
напрямую nginx (`location ~ ^/uploads/(coin-cards|points)/`). Корни заданы в `.env`:
`COIN_CARD_LOGO_ROOT` и `POINT_PHOTOS_ROOT`. KYB-документы сознательно **не**
попадают под это правило — они приватные и по URL недоступны.

При переносе проекта на другую машину эти два каталога и блок nginx нужно
воссоздать, иначе загрузки снова начнут отдавать 404.

# Deploy & push (server only)

This `/home/dv/trientes` checkout **IS the live production box** (trientes.org), not a clone. There is no separate deploy step over the wire — the site serves straight from this directory via PM2.

- **Выкладка = `scripts/deploy.sh`** (починка FT). Сборка идёт в `.next-build` и переключается двумя `mv`: `npm run build` прямо в `.next` чистит каталог под живым процессом и даёт посетителям окно `500` — и у чанков открытой вкладки, и у серверного рендера (`ChunkLoadError`). Скрипт сам отказывается переключать сборку без `BUILD_ID`, переносит свежие чанки прошлой сборки, сохраняет `.next/cache` и зовёт `scripts/pm2-restart.sh`. **Правка под `src/lib`, которую импортирует воркер, — `scripts/deploy.sh trientes-worker`:** воркер идёт через `tsx` и пинит lib-источник при старте, поэтому перезапуск одного веба оставляет его на старом коде (и он продолжит писать в Redis данные прежней формы).
- **Always push from here yourself.** The deploy key has write access; `git push origin main` works from this server. The laptop no longer pushes — never defer a push to it and never leave commits unpushed.

Full procedure, cadences, and the worker stale-lib gotcha: see the `project_trientes_deploy_from_server.md` memory.

# iOS builds (via the Mac at home)

This server cannot build iOS apps (Linux). For iOS work, drive the Mac at
home through the existing reverse SSH tunnel — `/home/dv/bin/mac-ios`
SSHes back through `localhost:2222` and invokes a fastlane lane on the
Mac:

```bash
/home/dv/bin/mac-ios --lane build_sim            # ~2 min — simulator smoke + unit tests
/home/dv/bin/mac-ios --lane release_testflight   # ~5 min — signed IPA → TestFlight
```

Always invoke with the absolute path — non-interactive `claude -p` does
not load `~/.profile`, so `~/bin` is not on PATH.

Source of truth: `~/trientes-ios/` on the Mac. Bundle ID `org.trientes.ios`.
Apple Dev account is **separate** from poolwatt's — team `MU88T5DUW2`
(TRUST CHANGE SP Z O O), ASC API key at `~/.trientes-ios-secrets/` on the Mac.

# Android builds (on this server)

Unlike iOS, Android builds run directly on this Linux server. A Capacitor
app at `~/trientes-android/` wraps `https://trientes.org` in a WebView
and produces a debug-signed APK.

```bash
/home/dv/bin/android-build                # build + publish (default)
/home/dv/bin/android-build --no-publish   # build only, no copy to /downloads/
```

Downloads land at:
- `https://trientes.org/downloads/trientes.apk` — always latest
- `https://trientes.org/downloads/trientes-build-<N>.apk` — versioned
- `https://trientes.org/downloads/` — autoindex listing

Builds keep on disk the newest 20 versioned APKs (~80 MB ceiling).

# Future project — «Нигингур» (global legal marketplace)

Working name: **Нигингур** (Nigingur) — from the Sumerian concept of a lawkeeper / righteous judge (see the memory file for the etymology caveat: this exact form isn't attested; the documented Sumerian legal terms are `di-ku5` = judge, `níĝ-si-sá` = justice/equity, `níĝ-gi-na` = truth). Brand chosen anyway for uniqueness and mythic weight.

**Vision:** an "Uber for lawyers" — a global marketplace where any lawyer, notary, or legal consultant can register, fill in a professional card, and be matched in real time to citizens who submit a legal request through a web form. Client submits problem → system routes to available lawyers by jurisdiction / specialty / language → instant online consultation (chat/video/call) → payment flows through platform.

**Not yet built.** Currently a concept only. Save further design decisions, roadmap, and iteration notes under the `project_nigingur_legal_marketplace` memory file, not in this CLAUDE.md.

**Brand & logo direction:** ancient Sumerian symbol of law rendered as a **chromed metal medallion**. Anchored on the historically authentic **rod-and-ring** symbol (the ancient Mesopotamian emblem of divine law — seen on the Hammurabi and Ur-Nammu stelae) plus the **rayed sun disc of Utu/Shamash** (Sumerian god of justice, patron of judges). Simple, memorable, symmetrical, ceremonial.

## Слайс AS — права комплайнса по очередям и настоящая вторая подпись

Шипнуто 2026-11-18. Спека `docs/superpowers/specs/2026-11-17-compliance-staff-roles-design.md`,
план `docs/superpowers/plans/2026-11-17-compliance-staff-roles-as.md`. До него роль была одна
(`ADMIN`) и означала всё: нанятый проверять карточки монет видел KYB-документы, пользователей
и журнал аудита, а «правило четырёх глаз» различало людей, а не право утверждать.

- **Живые адреса:** раздел «Сотрудники и доступ» и форма приглашения на `/{locale}/admin/staff`
  (только владелец); `/{locale}/staff-invite/[token]` — приём ссылки.
- **Данные:** значения `Role.{STAFF,OWNER}` (`ADMIN` оставлен и читается политикой как
  владелец — убрать значение enum внутри одной миграции нельзя, а оставить его бесправным
  значило бы запереть живую запись владельца); `StaffMember` (должность, обязанности, срок
  пересмотра, отзыв с причиной), `StaffGrant` (`userId × очередь × уровень`, необязательный
  срок), `StaffInvite` (пакет доступа, в базе только sha256 ссылки); `AdminNotification.subjectId`
  (миграция `20261118150000_notification_subject`) — звонок `ACCESS_REVIEW_DUE` первый, который
  говорит не о деле, а о человеке, и привязать его к `caseId` нечем.
- **Три уровня на очередь, запрет по умолчанию.** `VIEW` смотрит, `HANDLE` ведёт (берёт дело,
  пишет заявителю, отвечает по пунктам, ставит первую подпись), `APPROVE` утверждает; нет
  строки `StaffGrant` — очередь человеку не видна вовсе. Политика — чистые функции
  (`src/lib/authz/policy.ts`), охранник над Prisma — `guard.ts`, карта «экран → требование» —
  `map.ts` (ею же проверяется полнота). **Доступ читается из базы на каждом запросе**, поэтому
  снятое право действует сразу: живой прогон снял `coinCards` у сотрудника, и тем же сеансом,
  без перезахода, очередь и страница дела стали 404.
- **Истёкший срок права гасит его сам** — проверка в политике, а не в прогоне: прогон мог бы не
  состояться, и право прожило бы лишний день. Живой прогон: `APPROVE` с датой окончания в
  прошлом не даёт ничего, плиток на `/admin/queues` не остаётся.
- **Вторая подпись считается по тем, кто вправе утверждать именно в этой очереди**
  (`countApprovers`), а не по числу админов: иначе «четыре глаза» обеспечивал бы человек,
  который к этой очереди не допущен. Путь «утверждено одним лицом» из AP остался и накрыт
  тестом.
- **Конфликт интересов** (`src/lib/authz/conflict.ts`): сотрудник не ведёт дело объекта, с
  которым связан — членство в предприятии, курирование карточки, своя заявка. Живой прогон:
  до членства `null`, с членством `conflict_of_interest`, после снятия снова `null`.
- **Выдавать права может только владелец** (`requireOwner`), и себе — нельзя (`self_grant`),
  владельцу — нечего (`owner_target`). Матрица 8 × 4 одна и та же в приглашении и в правке
  прав: выдача и правка должны выглядеть одинаково. Четыре готовые должности только заполняют
  матрицу, после них галочки правятся руками.
- **Две двери, как в командах предприятий:** по логину или адресу (запись уже есть — права
  выдаются сразу) и ссылкой (`/staff-invite/[token]`, 14 дней, одноразовая, ≤20 активных, в
  базе sha256). Гонку двух переходов снимает условный `updateMany` по `acceptedAt: null`.
  Ссылка показывается **один раз** — повторно её не узнать. Все три негодных состояния
  объясняются своими словами (`revoked` / `accepted` / `invalid`), проверено снаружи.
- **Отзыв доступа строку сотрудника не удаляет** (журнал решений должен читаться), гранты тоже
  остаются — вернуть доступ это одно действие, а не повторная выдача восьми прав. Причина
  обязательна (≥3 символа). Отозванный уходит из `/admin` в `/cabinet` тем же сеансом, а его
  решения в аналитике труда по-прежнему посчитаны.
- **Пересмотр доступа — полгода** (частота ревизии доступа в SOC 2 и ISO 27001; отдельного
  интервала «высокого риска» у человека нет, своей колонки под него тоже). Прогон
  `runStaffAccessReviewSweep()` в воркере на `45 5 * * *` звонит **владельцам** (сотрудник не
  пересматривает себя), один повод на сотрудника не плодится, отозванный доступ прогон не
  трогает. Живой прогон: четыре владельца получили по звонку, повторный прогон их не
  размножил, «Пересмотр пройден» перенёс срок на 18 мая 2027 и погасил непрочитанные.
- **Найдено живым прогоном и починено:** одобрение, которое отверг сам объект
  (`too_incomplete`, `logo_required`, `slug_taken`), показывалось как «Не удалось сохранить» —
  проверяющий нажимал кнопку снова, а дело было в незаполненной заявке; теперь у каждого кода
  свои слова. И `formatHandled` подписывал время по-русски на любом языке («1 мин» на
  английском экране) — единицы стали строками перевода (`admin.case.handledUnits`).
- **Найдено живым прогоном, не код:** веб перезапускался каждые 10–30 минут по памяти (952
  рестарта, и каждый — окно 502). Причина не в `ecosystem.config.js`, а в том, что в окружении
  процессов экспортирован `max_memory_restart=314572800`, и **pm2 ставит env выше конфига**;
  значение воспроизводило себя при каждом старте, потому что каждый новый процесс наследует
  env от pm2. Лечится запуском без неё: `env -u max_memory_restart pm2 start
  ecosystem.config.js --only trientes-web` (и `pm2 save` так же). Веб теперь 768 МБ, воркер
  512 МБ, как в конфиге; бот не перезапускался — его трогать посреди сессии нельзя.
- **Что дальше по этой линии:** второй фактор входа для сотрудников (спека называет его
  следующим слайсом). Отдельно, не кодом: понизить две дублирующие записи владельца до `USER`,
  оставив `biotecbank` — пока записей три, правило четырёх глаз обходится одним человеком.

## Слайс AT — KYB заводит дело, повторная подача открывает дело, спам закрывается пачкой

Шипнуто 2026-11-18. Спека `docs/superpowers/specs/2026-11-18-compliance-gaps-design.md`,
план `docs/superpowers/plans/2026-11-18-compliance-gaps-at.md`. Не новые возможности, а
долг: очередь обещает «всё, что ждёт решения», и обещание было неверным в трёх местах.

- **KYB никому не был виден.** `submitKyb` не звал `ensureCase`, в
  `scripts/backfill-cases.ts` KYB не было, а старый экран ожидающих в AP заменён на
  `QueueMoved` — очередь `kyb` была готова целиком (право `kybDecision`, лист из шести
  пунктов, срок 10 рабочих дней, `applyDecision case "KYB"`) и **пуста по построению**.
  Дело KYB — отдельное от дела листинга компании: у дела `@@unique(subjectType,
  subjectId)`, и это два разных решения с разными сроками. Отзыв заявки
  (`withdrawKyb`) закрывает дело как `CLOSED` **без решения**: документы стёрты, и
  открытое дело звало бы проверяющего смотреть пустоту, а в аналитике труда отзыв не
  должен выглядеть работой сотрудника.
- **Повторная подача не возвращала дело в очередь.** `ensureCaseCore` идемпотентен, и
  это верно для повторной подачи того же объекта, но не для возврата объекта на
  модерацию: правка одобренной точки стирает решение и возвращает её в `PENDING`
  (`pointEditNeedsModeration`), KYB после отказа подаётся заново. Теперь найденное
  **решённое** дело открывается заново (`src/lib/cases/reopen.ts`): `NEW`, срок от
  повторной подачи, `reopenedAt`, решение и обе подписи стёрты, дело уходит из чьих-то
  рук в общий котёл. `openedAt` **не меняется** — первое обращение человека это факт, и
  возраст в плитке очереди считается от него. **Ответы листа проверок удаляются**:
  объект изменился, «да» по прежней версии ответом не является, а оставь строки — и
  одобрение прошло бы без единого живого взгляда (сами ответы остаются в журнале
  событиями `CHECK_SET`, журнал неизменяем). С документов снимается **только**
  `RESUBMIT`: присылка и есть ответ на эту просьбу, а не снятый вердикт блокировал бы
  одобрение навсегда. Открытое дело повторный вызов не трогает вовсе.
- **Спам читался по одному.** 31 заявка бирж от ботов (найдены живым прогоном AN):
  капча AR закрыла дверь, но лежащее требовало провести тридцать одно дело через лист
  и две подписи. В списке очереди появился выбор дел и одно действие «закрыть как
  спам» (`src/lib/cases/spam.ts` — чистые правила, `src/app/actions/case-spam.ts` —
  экшен, `src/components/admin/queue-spam.tsx` — галочки; строки дел по-прежнему рисует
  сервер и передаёт детьми, иначе клиентская копия карточки разошлась бы). Решения:
  объект отвергается **тем же** экшеном, что и человеком, но **молча** (флаг `silent`
  у шести экшенов отказа — письмо боту на случайный gmail-алиас портит репутацию
  домена, с которого мы пишем настоящим заявителям); дело закрывается `CLOSED` **без
  решения**, потому что спам не работа комплайнса и аналитика труда не должна считать
  его пачкой решений; лист и вторая подпись не требуются, но требуется право `APPROVE`
  в очереди и причина (≥3 символа); аудит пишет и обычный `REJECT_*` по объекту, и
  одну строку `CLOSE_CASES_AS_SPAM` на всю пачку. **`KYB` и жалобы на точки так не
  закрываются**: KYB подаёт уже заведённое предприятие («спам» означал бы «мы не
  смотрели документы»), а жалобу подтверждают или отклоняют своими словами. Пачка —
  не больше 50 за раз.
- **Живой прогон 18 ноября** (временная запись владельца, сеанс, предприятие и заявка
  биржи — всё убрано за собой): дело KYB завелось со сроком 10 рабочих дней и видно в
  плитке; повторная подача дала `OPENED → REOPENED`, срок пересчитан, `openedAt`
  прежний, ответы листа пусты, `RESUBMIT` снят, исполнитель снят; вызов на живом деле
  не изменил ни срока, ни числа событий; в UI отказ без причины отвергнут вслух,
  закрытие пачки дало «1 закрыто как спам», заявка стала `REJECTED`, дело `CLOSED` без
  решения, в журнале `CLOSED_AS_SPAM`, в аудите две строки; на очереди KYB кнопки
  «спам» нет.
- **Ждёт решения владельца, не кода:** 31 дело бирж от ботов по-прежнему в очереди —
  отвергать чужие заявки пачкой без слова владельца не стали. Инструмент готов, нужно
  одно нажатие.
- **Что дальше по этой линии:** второй фактор входа для сотрудников (спека AS называет
  его следующим). Вне слоя дел остаются три пути модерации — заявка на владение
  карточкой монеты (`CoinCardClaim`), правки карточки (`CoinCardRevision`) и просьба об
  удалении предприятия (`CompanyDeletionRequest`): все три сейчас пусты, и затаскивать
  их в дела стоит тогда, когда появится первая живая заявка, иначе это код, не
  проверенный живым прогоном.

## Уборка AU — чистая очередь, 55 проверенных карточек, словацкий язык

Шипнуто 2026-11-18. Не слайс, а уборка по просьбе владельца: «наведи порядок с
монетами, очисти все заявки, поудаляй прежние предприятия, поправь ошибки и
добавь словацкий». Спеки нет; разборы решений — ниже и в коммите `cb3f09b`.

**База вычищена.** Удалены все 34 дела комплайнса, оба предприятия (POOLWATT и
Arcon) с точками, членствами и приглашениями, 31 заявка на листинг биржи, одна
отклонённая заявка на монету, 38 записей ботов и пробных учёток скриптов, строки
аудита об исчезнувших объектах. Осталось 14 живых учёток, 55 карточек монет (54 строки посева плюс Taler),
202 монеты, 581 биржа и 28 записей финтех-каталога. Снимок затронутых таблиц до
уборки — `/home/dv/trientes-artifacts/db/pre-cleanup-20261118.sql.gz` (ночная
копия всей базы делается `/home/dv/pg-backup.sh` в 03:00, ~674 МБ).
Ботов узнаёт правило «gmail-адрес с точками-алиасами + случайное имя входа из
15+ букв + есть пароль»; из 31 заявки бирж настоящей выглядела одна
(Richamster.com), но подавалась она с gmail-адреса, а сама биржа уже есть в
каталоге CoinPaprika — удалена вместе с остальными.
**Удаление — не решение по делу:** экшены комплайнса не звались вовсе, строки
снесены SQL в одной транзакции. `AdminAuditLog` пришлось чистить **до** записей
людей: у `actorId` стоит `ON DELETE RESTRICT`, и пробная учётка с строкой
`TRANSFER_COIN_CARD` блокировала всю транзакцию.

**Три дефекта сетей, найденных живым запросом.**
- **Stride снят из посева** (`SEED_CARDS` и реестр Cosmos; карточка удалена).
  Единственный отвечающий REST — `stride-api.polkachu.com` — отдаёт **чужую
  сеть**: `agoric-3`, moniker `hello-agoric-relayer`, `bond_denom: ubld`.
  То же самое отдаёт `public.stakewolle.com/cosmos/stride/rest`; все прочие
  адреса из chain-registry (publicnode, lavenderfive, autostake, stakeandrelax,
  citizenweb3, uquad) не отвечают или 5xx. Охранник идентичности сработал верно
  (`genesis_mismatch`, чужие числа в карточку не попали), но карточку, которую
  нечем проверить, в посеве не держим — тот же разбор, что у sei/evmos/kujira в
  слайсе W. Диагностика заняла время из-за ложного следа: `curl` из песочницы
  отдавал `{"error":"bad_reason"}` с кодом 000 — это тело **прошлого** ответа в
  `/tmp`, а не ответ узла; при code=000 curl файл не перезаписывает.
- **Initia** переехала с `rest.initia.xyz` (502 на каждый запрос) на
  `initia-api.polkachu.com`.
- **Enjin** обновил рантайм (spec 1080, `transactionVersion` 19 вместо 18) —
  комиссия стала `runtime_changed`, то есть охранник сработал как задумано.
  Индекс палеты балансов проверен живым `payment_queryInfo` на новой версии и
  не изменился, в реестре поднята только версия.

Итог: у всех 55 карточек факты и выпуск читаются без ошибок. Непрочитанными
честно остаются комиссия перевода у 28 карточек (`fee_unsupported` — свойство
семьи или набора расширений) и выпуск у 19 (`supply_unsupported` — Bitcoin и
нативные монеты EVM).

**Корневая причина «no_reference»: монета с карточкой могла не иметь цены
никогда.** `syncPrices` пишет `CoinSnapshot` только тем монетам, что пришли в
ответе CoinGecko по категории layer-1, а `syncAdminAddedPrices` — только
заведённым руками. Монета, которая когда-то была в категории, а потом выпала из
сотни, остаётся в каталоге как `AUTO_L1` и цены не получает ни от одного
прогона: Moonbeam, Moonriver, Secret, AtomOne и Saga стояли с **опубликованной**
карточкой и нулём снимков за всю жизнь. Из-за этого посев рынков слайса X
отказывал по `no_reference` (опорная цена — защита от тикера-двойника), а в
карточке молчали капитализация, график и комиссия в долларах. Появился
`syncCardedCoinPrices` (`src/lib/sync/orchestrator.ts`, прогон `12 * * * *`,
правило выбора — чистая `staleCardedIds`, порог свежести час: главный прогон
ходит раз в десять минут, поэтому монета из сотни под правило не попадает
никогда). **В общий список монет (`adminAddedList`) эти монеты не кладутся
намеренно:** таблица на главной называется «Top Layer-1», и дописать в неё
монету из-за сотни — значит сменить обещание таблицы, а не починить цену;
карточке и посеву хватает снимка в базе и ключа монеты в Redis. После починки
посев завёл 22 рынка на 4 карточках: **48 карточек из 55 с рынками и индексом
цены** (было 44). Остаются 4 без пар на биржах (AtomOne, Provenance, Juno,
Unique) и 3 со спором цены (Acala, HydraDX, Neutron — у них Binance с настоящим
объёмом расходится с CoinGecko в 6–8 раз; это вопрос к данным, а не к коду).

**Табло рынков переехало с CNBC на Yahoo.** `quote.cnbc.com` с 16 ноября 23:08
отвечает нашему адресу **403 на любой запрос** — с браузерным UA, с referer и
origin тоже; табло 34 часа показывало прошлый снимок, и это видно глазом.
Открытая служба графиков Yahoo (`/v8/finance/chart/<symbol>`) нашему адресу
отвечает (прежде не отвечала — записано в спеке табло; адрес сменился при
переезде на DO), и все десять инструментов проверены живым запросом: `^DJI`,
`^IXIC`, `^GSPC`, `ES=F`, `CL=F`, `NG=F`, `GC=F`, `SI=F`, `PL=F`, `PA=F`.
Два решения вытащил живой прогон: **служба режет частоту** (десять
параллельных запросов прошли на четырёх, остальные 429; после разведки она
отказывала и одиночным запросам несколько минут), поэтому запросы идут **по
одному с паузой 1,2 с**; и **обход начинается со сдвигом** (`rotation` в
модуле) — под ограничителем успевает пройти первая горстка, и обход от начала
списка означал бы, что металлы в конце не обновляются никогда. Неполный ответ
это не беда: `syncMarkets` сливает его с прошлым снимком, и карточка несёт свой
штамп времени. Ключ снимка стал `snapshot:markets:v2` — символы переехали с
записи CNBC (`.SPX`, `@GC.1`) на запись Yahoo, и слияние с прежним снимком дало
бы двадцать карточек вместо десяти. Twelve Data по-прежнему не используется:
на тарифе Basic из десяти инструментов доступен один (XAU/USD).
**Что проверить потом:** при ограничителе за прогон проходит 1–2 инструмента,
то есть табло наполняется часами. Если окажется, что бюджет Yahoo больше, чем
показала разведка (её запросы его и выжгли), трогать ничего не нужно — обход со
сдвигом сам соберёт все десять.

**Двенадцатый язык — словацкий** (`sk`, «Slovenčina», голос `sk-SK`), все 2568
строк переведены `scripts/translate-messages.ts` со своим глоссарием. Карты
языков `LANG_NAMES` (`src/lib/translate.ts`) и `WIKI_LOCALE`
(`src/lib/wikipedia.ts`) стали **обязательными по типу** (`Record<Locale, …>` и
`Record<Exclude<Locale, "en">, …>`): прежде это были `Record<string, string>`, и
новый язык молча получал английскую прозу и английскую статью Википедии. Это
ровно та болезнь, о которой уже сказано выше («своя копия списка локалей
однажды отставала на язык») — теперь она не компилируется.

**Дыры, через которые интерфейс выходил английским на любом языке** (найдены
своим обходом JSX — текстовый узел может быть многострочным, и поиск по одной
строке такие пропускает): подписи полей раздела «Настройки» в кабинете
(Language / Currency / Theme) и сами названия тем (`light`/`dark`/`system`
показывались значениями из базы); кикеры разделов на восьми публичных страницах
(«Section · I», «Newsflow», «History») и слово «Admin» на восьми экранах
админки; подзаголовок страницы входа; заголовок таблицы монет «Top Layer-1.»;
подпись ранга и строка «Layer-1 · Native asset» в шапке монеты; подписи для
чтения с экрана (открыть/закрыть меню, валюта, закрытие окна); кнопки и
подсказки старых экранов точек и KYB. Новые ключи — `common.kicker.*`,
`common.a11y.*`, `common.meta.*`, `login.subtitle`, `home.topCoinsHeading`,
`detail.rankBadge`, `detail.assetKicker`, `admin.points.*`.
Сознательно **не** переводятся: картинки превью для соцсетей
(`opengraph-image.tsx` — английские по построению), названия магазинов
приложений, примеры в placeholder'ах (`BTC`, `example.org`, `ERC-20`,
`FOO/USDT`), аббревиатуры CEX/DEX и «Lightning».

**Метаданные страницы на языке страницы.** Корневой `app/layout.tsx` стоит выше
отрезка локали и языка не знает — его английский `<title>` уходил во все
одиннадцать языков. Появился `generateMetadata` в `[locale]/layout.tsx`
(заголовок и описание из того же файла переводов, число языков — из
`SUPPORTED_LOCALES.length`, вписанное руками «across 11 languages» уже
разошлось со списком). Две ловушки, обе поймал живой прогон:
**метаданные раскладки наследует каждая страница под ней**, поэтому `canonical`
в раскладке объявил `/sk/markets` дубликатом `/sk` — ссылки на переводы
переехали к самой главной (`[locale]/page.tsx`); и заголовок надо отдавать как
`title.absolute`, а не строкой или `default`, иначе корневой шаблон
«%s · Trientes» превращает его в «Trientes — … · Trientes».
Попутно вскрылся **более старый дефект**: в корневой раскладке стоял
`alternates: { canonical: SITE }`, то есть **каждая страница без своих
метаданных объявляла себя дубликатом главной** — `/{locale}/markets`,
`/exchanges`, `/fintech`, `/compare`, `/watchlist` все канонизировались на
`https://trientes.org`. Корневой `canonical` убран, этим пяти страницам даны
свои заголовок, описание, `canonical` и `hreflang`.

**Починен `scripts/backup-db.sh`:** перенаправление внутри `[[ ]]` — ошибка
синтаксиса bash, и скрипт не запускался вовсе. Ночные копии базы делает другой
скрипт (`/home/dv/pg-backup.sh`, cron `0 3 * * *`), так что копии не терялись.

**Ждёт решения владельца, не кода:** три учётки с ролью `OWNER` (две
дублирующие записи владельца) — пока их три, правило четырёх глаз обходится
одним человеком; и спор цены у Acala, HydraDX и Neutron (расхождение Binance с
CoinGecko в 6–8 раз).

## Уборка AV — чтение обмена, обход табло, замершие пары, один владелец

Шипнуто 2026-11-18, в тот же день, что AU. Спеки нет; разборы — здесь и в
коммитах `04f0e3d`, `6f66f3c`, `1d452e9`, `dd36f55`. Ничего нового не добавлено:
четыре места, где прод тихо показывал неправду, и они нашлись не глазом, а
чтением живых прогонов воркера.

**Чтение своего обмена молчало пять дней.** С 13 ноября часовой прогон писал
`own-dex markets ok: 0 written, 55 failed {"registry_unreadable":55}`, и у
карточки Taler не было живой цены (последняя — 11 951,82 $ от 13 ноября 08:50).
Узел отвечал нормально; ломался разбор списка монет. Прежний `decodeCoins`
искал **хвост** записи перебором и опирался на две догадки, которые живая сеть
опровергла разом: что знаки монеты равны знакам её тикера (у USDT и USDC на
сети BNB их 18 против 6, объявленных тикером) и что следом идёт монета с
номером на единицу больше (новые монеты получили номера **34 и 35 после 16**).
Теперь запись опознаётся по своему **началу** — номер, число сети, признак
моста и имя моста латиницей (`BtcBridgeMainnet`, `EthBridgeBnb`, `TronBridge`),
— а хвост не ищется, а проверяется: записи идут подряд, значит это 35 байт
перед началом следующей. Ложное начало внутри чужого адреса возможно, поэтому
разбивка выбирается **с возвратом**: годна только та, где записей ровно
столько, сколько объявил ответ, каждый хвост сошёлся с реестром тикеров и
последняя запись кончается концом ответа. Живой прогон: 17 тикеров, 19 монет,
22 пары за 124 мс; 9 карточек с рынком обмена вместо нуля; **Avalanche и
Hyperliquid впервые получили строку своего обмена** — эти монеты на обмене и
появились. Урок на будущее: догадка о форме чужих данных обязана падать громко
и **в отчёте**, а не в логе (см. ниже).

**Обход табло рынков начинался заново с каждым перезапуском воркера.** Сдвиг
жил в переменной модуля, воркер перезапускается по нескольку раз в день —
значит хвост списка (платина, палладий) не обновлялся никогда: в снимке стояло
шесть инструментов из десяти. Теперь порядок — чистая функция от прошлого
снимка (`marketFetchOrder`): ещё не снятый инструмент впереди всех, дальше по
давности штампа; снимок читается **до** запроса и он же задаёт обход, состояния
в модуле не осталось. Второе: замер показал, что бюджет Yahoo — около одной
котировки в полминуты и **от паузы между запросами не зависит** (с паузой 5 с
прошла одна из шести, с 1,2 с — одна-две из десяти), поэтому после **трёх 429
подряд обход прекращается**: прогон стал 5,4 с вместо 11,5 с, шесть запросов в
чужую службу не уходят. Живой прогон сразу взял `CL=F`, которого в снимке не
было.

**Спор цены у Acala и Neutron оказался не спором данных, а замершей парой.**
Снятая с торгов пара из снимка тикеров **не исчезает**: Binance отдаёт её
последнее состояние, и оно выглядит как обычная котировка. `ACA/USDT` показывал
0,0018 $ при настоящей цене 0,000158, `NTRN/USDT` то же самое; окно «за 24
часа» у обоих закрылось 13 ноября, а объём 371 тыс. и **ровно 4001 сделка**
относились к тому дню (та же подпись, что у застрявшей `BUSD`-пары из слайса
X — тогда её приняли за особенность одной пары). Опорная цена отвергала такую
пару только потому, что расхождение было одиннадцатикратным, — а вместе с ней
отвергалась вся биржа и вся карточка. **Замри цена ближе к настоящей — и снимок
выдал бы её за сегодняшнюю:** шесть таких пар действительно стояли
подтверждёнными рынками и шли в индекс BNB, TIA, S, SAGA и ENJ. Поэтому
отсекаем **по штампу, а не по расхождению**: у тикера появился `closedAt`
(конец окна в миллисекундах эпохи; отдают Binance, MEXC и OKX), `dropFrozen`
выбрасывает пару с окном старше шести часов. Пара **без** штампа остаётся —
«не знаю, когда» это не «знаю, что давно»; штамп из будущего тоже (часы биржи
могут спешить). Живой прогон: шесть замерших пар ушли (возраст 128–129 ч, у
всех ровно 4000 сделок), ни одной живой не потеряно; **Acala впервые получила
настоящий рынок** (`gate:ACA/USDT` 0,0001586 против опоры 0,00015844) и стала
**49-й карточкой с индексом цены**; Neutron честно остался без пар. У HydraDX
спор настоящий и охранник прав: Gate отдаёт `HDX/USDT` по 338,22 — это другой
актив под тем же тикером.

**Ночной отчёт замолчавший источник рынков не видел.** Он смотрел на свежесть
«ценового индекса карточек», а индекс считается по тем рынкам, что ответили.
Добавлены два прогона: «рынок своего обмена» (самая свежая строка нашего
обмена, норма 3 ч) и «рынки карточек, ветхая строка» (самая давняя проверка
среди всех строк) — второй заметит любой будущий источник, перестающий их
трогать. Живой прогон отчёта вскрыл сорвавшееся чтение Hyperliquid
(`decode_failed`: узел отдал прошлый блок пустым); повторный прогон прошёл, у
всех 55 карточек факты читаются без ошибок.

**Владелец остался один.** Из трёх записей с ролью `OWNER` две понижены до
`USER` (`dvvolkovv@gmail.com` — Google, `d.volkov@cityfarmer.ru` — Google без
имени входа, сеанс истёк в июне); осталась `biotecbank@me.com`. Пока записей
было три, правило четырёх глаз обходил один человек. Теперь `countOtherApprovers`
по всем типам дел даёт 0, то есть одобрение идёт путём `soleSignOff = true` —
«утверждено одним лицом, второго не было» в журнале. Это и есть честное
состояние: путь из слайса AP наконец достижим, а не замаскирован дубликатами.
Понижение обратимо одной строкой `UPDATE`. **Важно:** `ADMIN_WHITELIST` в
`.env` не менялся, и `dvvolkovv@gmail.com` в нём остался — повторное
`linkAccount` (не обычный вход) вернёт ему `OWNER`.

## Слайс BE — команда мерчанта: конструктор ролей, участки, журнал действий

Шипнуто 2026-11-19. Спека `docs/superpowers/specs/2026-11-19-merchant-team-roles-design.md`,
план `docs/superpowers/plans/2026-11-19-merchant-team-roles-be.md`. Четвёртый слайс линии
мерчантов (ТЗ 6.6). До него у предприятия было три роли на всё, заведённые в фазе 10 под
один раздел, и **все новые разделы охранял один и тот же `canWrite`**: кладовщик, позванный
вести приход на полку, вправе был поменять цену всей номенклатуры и объявить кэшбэк 50 %.

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/team` (члены, участки, конструктор
  ролей) и `/{locale}/cabinet/companies/[id]/journal` — обе видит **владелец**; полоса
  разделов кабинета теперь показывает ссылку только при праве на раздел.
- **Данные:** `CompanyTeamRole` (@@unique companyId+name, набор прав JSONB),
  `CompanyMemberPoint` (участок), `CompanyActionLog` (только вставка),
  `CompanyMember.roleId?`; миграция `20261119160000_merchant_team_roles`.
- **Разделов пять, и заведены только те, которым есть что охранять:** `card`, `points`,
  `products`, `warehouses`, `pricing`. ТЗ называет ещё эквайринг, отчётность и рекламу —
  их в проекте нет, и право, за которым нет ни одного действия, это обещание, а не
  доступ (прецедент BC: «`minQty` в схеме не заводим, пока нечему его читать»).
  **Цена и кэшбэк — один раздел:** кто ставит цену 10 $, тот объявляет и «−5 %
  кэшбэком»; разделить их значило бы дать маркетологу сдвинуть выручку на 50 %, не имея
  права тронуть цену. Уровней два (`VIEW`/`EDIT`): второй подписи внутри предприятия нет,
  модерацию делает платформа. Нет уровня — раздела в кабинете **не видно вовсе**.
- **Команда, KYB и удаление предприятия правами не настраиваются** — остаются у
  владельца. Право «выдавать права» в конструкторе прав означало бы, что приглашённый
  повышает себя сам (то же решение в AS: `requireOwner`, запрет `self_grant`).
- **Наследие фазы 10 сохранено дословно:** нет своей роли — `EDITOR` правит все пять
  разделов, `VIEWER` смотрит. Бэкфилл «завести каждому предприятию по роли» завёл бы роли
  тем, кто о них не просил; новое поведение включается в момент, когда владелец назначил
  роль.
- **Назначение своей роли ставит базовую роль `VIEWER`** — чтобы снос роли **понижал**, а
  не повышал: иначе удалённая роль у бывшего редактора вернула бы ему права на всё
  (`roleId` снимается в `SET NULL`). Живой прогон это и проверил: после сноса роли член
  остался `VIEWER` с `roleId: null`.
- **Шаблоны ролей — четыре, а не шесть** (`ROLE_TEMPLATES`, в коде, как лист проверок в
  AP и лестница уровней в BD): администратор, кладовщик, маркетолог, наблюдатель.
  Кассира и бухгалтера из ТЗ не заводим — кассы и отчётности нет, а шаблон с пустым
  набором прав это насмешка. Шаблон только заполняет галочки; сохранённая роль хранит
  свой набор и от шаблона больше не зависит (поправленный шаблон не меняет права живого
  кладовщика за спиной владельца). Роль без единого права отвергается вслух
  (`permissions_empty`): с ней человек не видит кабинета вовсе.
- **Участок по точкам продаж:** пусто — все точки. Непустой список сужает `points` (свои
  точки) и `warehouses` (склады **на своих точках**); **склад без точки** (оптовый,
  сторонний) в участок не попадает — он принадлежит предприятию целиком, и в этом смысл
  слов ТЗ «доступы по точкам продаж для сетей». Движение записывается, только когда **оба
  конца** в участке. `card`, `products` и `pricing` точками не сужаются: паспорт и цена —
  свойства предприятия, а не участка, и сужать их значило бы заявить «у этой полки своя
  цена», чего в данных нет. Форма склада под участком не предлагает ни «не на точке», ни
  оптового склада: обманка хуже отказа.
- **Калитка одна, и раздел у неё обязательный параметр:** `canWrite(gate, "warehouses")`.
  Старую подпись без раздела **удалили**, а не оставили как «любой раздел» — забытый
  вызов должен падать на сборке, а не тихо пускать кладовщика в цену. `editKind` паспорта
  читает теперь права, а не роль.
- **Журнал — одна строка «кто, что и когда»** и 31 код действия; он **не заменяет**
  историю правок паспорта (`ProductEdit`, BB) и движения (`StockMovement`, BC), где лежат
  различия и количества. Автор снимается `SET NULL`, а не `RESTRICT`: уборка AU уже
  упиралась в `AdminAuditLog.actorId` с `RESTRICT`. Сбой записи журнала работу не роняет
  (`logCompanyAction` ловит и пишет в лог) — прецедент `ensureCase` в AN. Незнакомый код
  показывается как есть: журнал неизменяем, и строка старого вида должна остаться читаемой.
- **Два дефекта, которые поймал только живой прогон:** раздел KYB показывал **список
  поданных документов любому члену** — кладовщик видел уставы и паспорта (теперь раздел
  виден только владельцу); блок «моё предложение» на странице паспорта был привязан к
  праву на **паспорт**, а не на цену — маркетолог с правом на цену не увидел бы формы
  вовсе, а продуктолог без права на цену видел бы форму, которую действие отвергает.
- **Живой прогон 19 ноября** (временные владелец, сотрудник, предприятие с двумя точками,
  тремя складами и паспортом — всё убрано за собой): приглашённый редактор фазы 10 видел
  всё, как прежде; роль «кладовщик» из шаблона сузила кабинет до «Товары» и «Склады»,
  участок из одной точки убрал вторую полку и центральный склад из списков, чужая полка и
  страницы «Кэшбэк», «Команда» отдали 404, приход 10 на свою полку записался, паспорт
  сказал «правка недоступна»; роль «маркетолог» дала профиль, предложение и ставку (3 %
  сохранились), но убрала склады, точки и KYB; журнал прочитался рассказом с авторами —
  три действия владельца и два сотрудника.
- **Чего в слайсе нет намеренно:** задачи, доска и отчёты по ним (ТЗ 6.6 — своя модель и
  свои экраны, следующий слайс), внутренний чат команды, дашборд (половина его чисел —
  продажи и сообщения покупателей — берётся с эквайринга и переписки, которых нет),
  ответы сотрудников покупателям от имени магазина (такой переписки в проекте нет вовсе).

## Слайс BF — задачи команды мерчанта: доска, назначение, отчёты

Шипнуто 2026-11-19. Спека `docs/superpowers/specs/2026-11-19-merchant-tasks-board-design.md`,
план `docs/superpowers/plans/2026-11-19-merchant-tasks-board-bf.md`. Пятый слайс линии
мерчантов. BE дал владельцу **кто что вправе делать** и **кто что сделал**; между ними не
было третьего — *кто что должен сделать*: поручение жило голосом или в чужом мессенджере.

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/tasks` (доска, фильтры, форма,
  отчёты) и `/{locale}/cabinet/companies/[id]/tasks/[taskId]` (задача, переходы,
  обсуждение); ссылка «Задачи» в полосе разделов — **у каждого члена**.
- **Данные:** `CompanyTask` (статус, приоритет, срок, постановщик, назначенный, взявший,
  сдавший, закрывший, причина отмены, привязки к точке/товару/складу),
  `CompanyTaskComment`, два enum; миграция `20261119180000_merchant_tasks`.
- **Раздел прав шестой (`tasks`), но правило «нет строки — ничего не видно» к нему
  применяется не дословно.** Роли BE заведены до этого слайса, и строки `tasks` у них нет:
  задача, назначенная кладовщику, оказалась бы невидимой тому, кому адресована. Поэтому
  ступеней три — **без уровня видно и ведётся только своё**, `VIEW` открывает доску
  участка, `EDIT` ставит задачи другим, принимает и отменяет. Запрет по умолчанию остался
  там, где он что-то значит: ставить задачу другому без `EDIT` нельзя.
- **Выполненной задачу объявляет не исполнитель.** «На проверке» имеет смысл только если
  закрывает работу постановщик или носитель `EDIT`, **и не тот, кто сдавал** — иначе это
  слово, которое никто не читает. Переходы — одна чистая `canTransition`, и те же правила
  решают, какие кнопки рисовать: вторая копия правила в браузере разошлась бы с первой.
  `DONE` — конец, переоткрытия нет (вернувшаяся работа это новая задача со своим сроком);
  отмена требует причины (≥3 знака), приём — нет.
- **«Кто получил» и «кто взял» — два разных поля** (ТЗ просит видеть оба). Задача без
  исполнителя законна («кто возьмёт»), взявший становится исполнителем, а пустой
  `assignedAt` остаётся следом того, что лично её никто не поручал.
- **Назначение за пределы участка отвергается вслух** (`assignee_out_of_scope`): задача с
  привязкой к точке, назначенная тому, кто её не видит, была бы задачей-невидимкой. Свои
  задачи при этом видны **всегда**, даже если точка позже вышла из участка — иначе
  поручение пропадает молча в день, когда владелец переставил участки.
- **Срок — дата, а не час:** часового пояса у предприятия в данных нет, «к 18:00»
  означало бы неизвестно чей вечер; хранится концом дня по UTC, дата в прошлом отвергается
  (сегодняшний день считается будущим). **Просрочка — свойство, а не статус.**
- **Привязок три, а не четыре:** точка, товар, склад. Акций в проекте нет (BD их не
  заводил), и `promoId`, который никто не читает, был бы обещанием, а не привязкой — то же
  решение, что `minQty` в BC и права на эквайринг в BE.
- **Листинга задачи не требуют** (в отличие от паспорта, цены и остатка): это внутренняя
  работа, витрине она ничего не обещает, и предприятие в модерации уже готовит открытие.
  Снятое надзором или удалённое — только чтение.
- **Обсуждение внутри задачи есть, общего чата команды нет** (своя модель, своё
  непрочитанное — отдельная линия). Уведомления — `notifyUser` теми же каналами, что
  приглашение в команду, и **на языке кабинета получателя**; колокольчика у мерчанта нет
  (`AdminNotification` — таблица сотрудников платформы). Автору своего действия не пишем.
- **Отчёты — числа, которые у нас есть:** по исполнителю и по точке — открыто, просрочено,
  на проверке, сделано за 30 дней. Среднего времени выполнения нет: закрытых задач пока
  ноль, и «0 ч» объявляло бы измерение, которого не было (прецедент `levelFor(null)` в BD).
- **Потолки:** 300 незакрытых задач на предприятие, 200 новых в сутки (счёт до работы, как
  `DAILY_MOVEMENTS` в BC), 100 реплик на задачу. Задача **не удаляется**: отменённая
  остаётся строкой, как движение склада и строка журнала.
- **Четыре дефекта, которые поймал только живой прогон, все починены:** сдавший задачу не
  видел ни кнопок, ни слов — раздел действий был скрыт целиком, и человек смотрел на «на
  проверке» без объяснения; кнопка возврата из «на проверке» была подписана «Взять»
  (подпись-ложь — появился свой ключ `moves.RETURN`); у закрытой задачи оставалась форма
  переназначения, которую действие всё равно отвергает (обманка хуже отказа, правило BE);
  журнал предприятия показывал `TASK_CREATED` кодом — новым кодам положены слова.
- **Живой прогон 19 ноября** (временные владелец, кладовщик, продуктолог, предприятие с
  двумя точками, полкой и паспортом — всё убрано за собой): назначение на точку вне
  участка отвергнуто вслух; на своей точке задача завелась с приоритетом, сроком и тремя
  привязками; кладовщик увидел её, взял, написал реплику, сдал — и на экране получил
  «утвердить должен кто-то другой», кнопки «Выполнено» у него нет; владелец принял
  (`Сделано`, «закрыл владелец»); продуктолог без права на задачи увидел «Задачи,
  назначенные вам» и пустую доску, а чужая задача по прямой ссылке отдала 404; задача
  «кто возьмёт» завелась без исполнителя; отмена без причины отвергнута, с причиной
  закрыла задачу и показала причину; отчёты дали «сделано за 30 дней: 1» по исполнителю и
  по точке; журнал прочитался рассказом с авторами; русский и телефонный вид проверены.
- **Чего в слайсе нет намеренно:** общий чат команды и дашборд (половина его чисел — с
  эквайринга, которого нет), повторяющиеся задачи и шаблоны поручений, вложения в задаче,
  задачи от правила «если — то» (ТЗ 6.7 — после продаж), ответы покупателям от имени
  магазина.

## Слайс BG — акции магазина, подписки и рассылка с антиспамом

Шипнуто 2026-11-19. Спека `docs/superpowers/specs/2026-11-19-merchant-promos-antispam-design.md`,
план `docs/superpowers/plans/2026-11-19-merchant-promos-antispam-bg.md`. Шестой слайс линии
мерчантов. BB–BF дали мерчанту сказать о себе **внутри кабинета**; обратиться к покупателю
он не мог никак. **Это первый слайс, где мы пишем людям от чужого имени, поэтому он больше
про ограничители, чем про возможности.**

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/promos` (акции, числа, кнопка
  рассылки), раздел «Акции» и кнопка «Следить» на `/{locale}/companies/[id]`, строка акции
  в разделе «Где взять» на `/{locale}/product/[slug]`, строка акции в карточке точки
  навигатора, раздел «Подписки» (`#subscriptions`) в `/{locale}/cabinet`,
  `/{locale}/promo/[id]` — единственный переход, он же счётчик.
- **Данные:** `CompanyFollow` (@@unique userId+companyId, `muted`), `MerchantPromo`
  (срок, привязки к товару и точке, `archivedAt`, `sentAt`), `PromoSend`, `PromoDelivery`
  (enum `PromoDeliveryOutcome`), `PromoClick`, `User.notifyPromos`; миграция
  `20261119200000_merchant_promos`.
- **Акция и рассылка — две разные вещи, и по одной акции рассылка делается один раз.**
  Повторная рассылка того же текста и есть спам в чистом виде; запретить его правилом
  дешевле, чем ловить лимитами — вторая рассылка означает новую акцию со своим сроком и
  своим расходом квоты.
- **Аудитория только по согласию.** `CompanyFollow` создаётся нажатием человека, и
  рассылку получает только подписчик: рассылок «по всей базе» в проекте нет и быть не
  может — живых учётных записей пятнадцать, и первая массовая рассылка стоила бы домену
  репутации, с которой мы пишем настоящим заявителям (прецедент AT: спам отвергаем молча).
- **Антиспам — четыре числа, все наши** (`src/lib/promos/antispam.ts`; ТЗ зовёт их
  «настраиваемыми платформой», то есть константами в коде, как лестница BD и лист AP):
  `PROMO_SENDS_PER_DAY = 1` (вилка ТЗ 1–5, берём нижнюю границу — поднять легко, вернуть
  отписавшегося нельзя), `PROMO_MIN_GAP_HOURS = 20` (без зазора «одна в сутки» = 23:59 и
  00:01), `PROMO_RECEIVES_PER_DAY = 5` на **человека** от всех магазинов (десять магазинов
  по одной рассылке — десять сообщений, и ни один правила не нарушил), `PROMO_TEXT_MAX = 600`.
  Потолки считаются по факту отправленного и **до** работы (прецедент `DAILY_MOVEMENTS` в BC);
  потолок получателя считается только по **доставленному** — пропуск сообщением не был.
- **Отключений три, и порядок проверки — порядок их силы:** общий выключатель человека
  (`User.notifyPromos`) старше отключения по магазину (`muted`), оба старше потолка, а
  канальные выключатели фазы 10 (`notifyTelegram`/`notifyEmail`/`notifyWebPush`) старше всех
  — выключивший почту не получит почту и от магазина.
- **Ссылок в тексте акции нет** (`hasLink`, отказ `text_has_link`): сообщение приходит из
  нашего бота и с нашего домена, значит за ссылку в нём отвечаем мы. Проверяются схема,
  `www.`, почта, домен с косой чертой и голый домен со знакомым TLD — ровно то, что станет
  нажимаемым у получателя. Переход один, и ставим его мы.
- **Гео-баннера и гео-рассылки нет честно** (ТЗ 4.2 и 6.5 их называют): фоновой
  геолокации нет ни в браузере, ни в нашей Capacitor-обёртке без нативного плагина, а
  координаты человека — персональные данные, которых мы не храним нигде и ради баннера
  заводить не станем. Вместо рассылки по радиусу акция **видна рядом сама** — строкой в
  карточке точки навигатора: это гео-витрина, и она не требует знать о человеке ничего.
  Вид булавки акция не меняет (цвет каёмки занят источником, середина — категорией).
- **Показы не считаем и так и говорим.** ТЗ просит «показы и переходы», но показ элемента
  честно считает только счётчик в браузере, которого у нас нет, а приписать показ акции
  просмотру страницы — врать (страницу открывают боты, акций на ней несколько). Три
  честных числа лучше четырёх с одним выдуманным: доставки по каналам, пропуски **с
  причиной** и переходы.
- **Своей модерации у акции нет** — её объявляет уже залистованное предприятие тем же
  правом, которым BB правит паспорт и BC цену; гасят её те надзоры, что уже есть
  (`promoVisible`). Снятый паспорт или снятая точка гасят **привязку, а не акцию**.
  Архив вместо удаления: разосланное обещание люди получили, и числа должны остаться.
- **Раздел прав седьмой — `promos`.** В BE его не завели сознательно («право, за которым
  нет действий, — обещание, а не доступ»); теперь действия есть. Шаблон «маркетолог»
  получает `promos: EDIT`, кладовщик — ничего. Привязка к точке вне участка отвергается
  вслух (`point_out_of_scope`), привязка к товару без своего предложения —
  `product_not_offered`.
- **Текст акции не переводим** (решение BB: состав скидки — утверждение продавца), наша
  обёртка в сообщении — на языке кабинета получателя (прецедент письма сброса пароля).
- **Два дефекта, которые поймал только живой прогон:** переход по ссылке акции отдавал
  `ERR_SSL_PROTOCOL_ERROR` — за nginx `req.url` указывает на localhost, и
  `new URL(target, req.url)` склеивал внутренний адрес (теперь `PUBLIC_ORIGIN` с
  запасным `https://trientes.org`, как в подтверждении почты); и кнопка рассылки при
  израсходованной квоте **гасла без объяснения** — тот же дефект, что живой прогон BF
  нашёл у задачи «на проверке» (появился `sendBlocked` со своими словами). Третий поймал
  старый тест карточки точки: моя строка акции была подчёркнутой ссылкой, а там всё —
  кнопки под палец.
- **Новый тест границы** `tests/merchant-labels.test.ts`: у каждого раздела прав есть
  название и дверь в кабинете, у каждого шаблона роли — имя, у каждого кода журнала —
  фраза, и в переводах нет фраз для исчезнувших кодов. Живой прогон BF уже ловил
  `TASK_CREATED` кодом на экране — теперь это не компилируется мимо.
- **Живой прогон 19 ноября** (временные владелец, три подписчика, кладовщик, предприятие с
  точкой, товаром и предложением — всё убрано за собой): ссылка в тексте отвергнута
  («Уберите ссылку…»), та же фраза без ссылки принята; витрина показала акцию с товаром и
  точкой; фид карты отдал точку с акцией; снятие предприятия надзором убрало акцию с
  витрины, возврат вернул; подписка/отписка кнопкой на витрине; раздел «Подписки» в
  кабинете по-русски с «Отключить»/«Отписаться» и общим выключателем; рассылка дала
  «Подписчиков на момент отправки: 3 · доставлено: 0 · пропущено: 3» (у временных записей
  нет ни одного канала — честный `SKIPPED_NO_CHANNEL`, плюс один `muted` и один `off`),
  после неё кнопки рассылки у этой акции нет вовсе, квота стала «0 из 1», а у второй акции
  кнопка погасла с подписью «Сегодняшняя рассылка исчерпана — следующая будет завтра»;
  архив и возврат; переход по `/ru/promo/<id>` привёл на паспорт товара и записал клик;
  журнал прочитался рассказом («Предложение отправлено подписчикам · Скидка на чай»);
  кладовщик без права `promos` получил 404 и не увидел ссылки в полосе кабинета; на
  экране 390 px горизонтальной прокрутки нет.
- **Чего в слайсе нет намеренно:** платные слоты и приоритетный показ (нет платежей —
  решение линии: денежной логики не заводим), сегменты по покупкам и сценарии удержания
  (ТЗ 6.7 — нужны покупки), жалоба на акцию как дело комплайнса (прецедент AT: не
  затаскиваем в дела то, чего ещё не было ни разу живьём), начисление кэшбэка по акции
  (с эквайрингом).

## Слайс AR — надзор над предприятием и капча «Соберите знак»

Шипнуто 2026-11-17. Спека `docs/superpowers/specs/2026-11-17-captcha-and-company-supervision-design.md`,
план `docs/superpowers/plans/2026-11-17-captcha-and-company-supervision-ar.md`. Две
независимые половины: капча закрывает дыру, найденную живым прогоном AN
(«31 заявка PENDING с мусорными именами от ботов»), надзор — последний пункт
разделения на слайсы в спеке управления делами.

### Капча «Соберите знак»

- **Дыра была не там, где казалось.** Формы подачи все за входом; боты завели
  себе кабинеты сами — `/register` открыт, и единственной преградой были пять
  регистраций с адреса в час. Поэтому капча стоит на трёх **анонимных** дверях:
  `POST /api/auth/password/register`, `POST /api/auth/password/forgot`,
  `POST /api/point-report`. **Вошедший её не видит никогда** — он уже прошёл
  дверь. Вход (`login`) намеренно без неё: там свой ограничитель по неудачам, а
  капча на входе бьёт по забывшему пароль чаще, чем по подборщику.
- **Клиент о сеансе ничего не знает:** `GET /api/captcha` вошедшему отвечает
  `{ needed: false }`, и компонент не рисует ничего. Это дешевле, чем тащить
  свойство «вошёл ли» через полстраницы навигатора.
- **Честно про силу.** Точка сборки нарисована на экране, значит известна и
  роботу, читающему DOM. Капча бьёт по тупому спаму, который постит прямо в
  маршрут, — а это ровно наш случай. Значение имеет серверная часть: задача
  подписана HMAC с длинами полей (`src/lib/captcha-store.ts`), живёт 5 минут,
  привязана к адресу, **одноразовая** (Redis), точка сборки каждый раз новая,
  ответ быстрее 800 мс не принимается.
- **Redis лёг — дверь не запираем.** Подпись и срок остаются, одноразовость
  теряется: дыра в пять минут меньше, чем «никто не может зарегистрироваться».
  Пишется `captcha_store_unavailable`.
- **Задача гасится последней** — после проверки попадания: иначе промахнувшийся
  мимо допуска оставался бы без задачи. А отказ по капче в форме меняет ключ
  компонента (`captchaAttempt`) и берёт новую: иначе человек упирался бы в
  «проверка не пройдена» навсегда.
- **Картинка — наш знак, а не сторонний виджет:** `public/captcha-mark.png`
  (глиф из `public/logo.png`, порог альфы 200 + обрезка по рамке, скрипт
  `scripts/make-captcha-mark.ts`) режется `clip-path` по своим швам на рога с
  крышей, среднюю галочку и нижнюю дугу. Один растр в маске CSS, цвет частей
  задаёт фон. Клавиатура обязательна (Tab → стрелки → Enter): капча без неё
  запирает дверь человеку, который не может тянуть пальцем.
- Живой прогон 17 ноября снаружи: без капчи `captcha_required`, мгновенный ответ
  `captcha_too_fast`, мимо места `captcha_invalid`, в место `ok`, повтор той же
  задачи `captcha_invalid`, подделанная точка сборки `captcha_invalid`.
  Призрак знака пришлось поднять с 34 % до 50 % — на живом экране его не было
  видно вовсе.

### Надзор над залистованным предприятием

- **Живой адрес:** `/{locale}/admin/companies/[id]` — три числа (точек на карте,
  жалоб за 90 дней, предупреждений), надзор со сроком пересмотра, связь,
  объекты, листинг. Ссылки — из строки компании в `/admin/business` и из дела.
- **Данные:** `Company.{suspendedAt,suspendReason,suspendedById}`,
  `ComplianceCase.nextReviewAt`, события `COMPANY_WARNED`/`COMPANY_SUSPENDED`/
  `COMPANY_RESTORED`/`REVIEW_PASSED`, звонок `REVIEW_DUE`, коды аудита
  `SUSPEND_COMPANY`/`UNSUSPEND_COMPANY`/`WARN_COMPANY`/`REVIEW_PASSED`;
  миграции `20261118100000_company_supervision` и `…110000_…_audit`.
- **Снятие — надзор, а не отмена решения модератора:** `status` остаётся
  `APPROVED`, с витрины предприятие убирает `suspendedAt` (как точку в AQ).
  Вернуть — одно действие.
- **Найденная дыра: на статус компании не смотрел никто.** Правило видимости
  собрано в `src/lib/company-visibility.ts` (`PUBLIC_COMPANY`,
  `LIVE_CARD_COMPANY`) и подмешано в фид карты, поиск точек по названию,
  каталог услуг, каталог и страницу компаний, витрину и страницу карточки
  монеты, бейдж, sitemap, выбор карточки в навигаторе и форме финтеха — и в
  **глобальный поиск**, который живой прогон поймал последним: снятая компания
  всё ещё находилась по имени. У карточки без компании (`companyId = null`,
  все 56 посеянных) не меняется ничего. Подмешивать `LIVE_CARD_COMPANY` в
  `where`, где уже есть свой `OR`, нельзя — в поиске он идёт через `AND`.
- **Дело пересмотра не заводим:** у дела `@@unique(subjectType, subjectId)`,
  второго дела у той же компании быть не может. Вместо этого `nextReviewAt` в
  самом деле: 12 месяцев, при высоком риске 6 (срок выводится из `risk`, своей
  колонки под интервал нет). Ставится при одобрении дела компании; у
  залистованных раньше — наверстывается прогоном молча.
- **Прогон идёт от предприятий, а не от дел** (`runCompanyReviewSweep`,
  `35 5 * * *`): у залистованного до слайса AN дела нет вовсе, и прогон по делам
  не увидел бы его никогда. Такому предприятию заводится дело **уже решённое**
  (`status: APPROVED`, но `decision: null`): решение принималось на старом
  экране, и записать его в дело значило бы приписать сотруднику работу, которой
  не было — аналитика считает именно `decision != null`. Открытым заводить
  нельзя тем более: оно повисло бы в очереди просроченным.
- **Звонок адресный:** проверявший → взявший → утвердивший дело → одобривший
  компанию на старом экране. Некому звонить и дело заведено наверстыванием —
  оно **открывается заново** и ложится в очередь: пересмотр это работа, и она
  не должна пропадать в логе. Дело, решённое уже в системе, заново не
  открывается (повторное одобрение прошло бы мимо объекта).
- **Автоматической приостановки нет и не будет:** лестница есть у точки (AQ), а
  предприятие снимает только человек. Предприятие — это договор, его не
  разрывают часы.
- **Предупреждение живёт в журнале**, а не в своей таблице; само сообщение пишет
  `sendStaffMessage`, а не копия его логики (там первая отзывчивость, остановка
  часов и уведомление владельца). Владелец видит причину снятия плашкой в
  `/cabinet/companies/[id]`.
- **Живой прогон 17 ноября** на настоящей компании (всё убрано за собой):
  предупреждение → `OPENED → MESSAGE_SENT → COMPANY_WARNED` и строка аудита;
  снятие → точка ушла из фида, услуги и каталог пусты, страница компании 404,
  поиск молчит, плашка «Снято с витрины» с причиной; возврат → точка на карте;
  «Пересмотр пройден» → следующий срок 17 ноября 2027.

## Пожертвования на главной (слайс AV)

Шипнуто 2026-11-18. Спеки нет — просьба владельца «вынеси на главную возможность
донатить, взять можно из DEX, она уже работает».

- **Живой адрес:** раздел «Поддержка» на `/{locale}` между лентой новостей и
  таблицей монет: три суммы нажатием и «другая сумма».
- **Денежной логики на сайте нет и не будет.** Заявку создаёт экран
  пожертвований обмена (`/exchange/#/donate`, репозиторий `trientes-dex-ui`,
  магазин `donate` службы оплаты `pay` из его `config.json`): ссылка ведёт туда
  с выбранной суммой (`#/donate?amount=20`), экран подставляет её в поле и ведёт
  человека на страницу платежа счёта. Повторить `POST /donate/<магазин>` у себя
  значило бы завести второго автора денежной заявки.
- **Суммы называет служба, а не мы** (`src/lib/donations.ts`, `GET /donate/<магазин>`):
  сегодняшние пределы ходят за запасом монеты выплаты и её ценой — 18 ноября это
  «от 10 до 75,84 $», и жёстко вписанные $100 отправляли бы человека на отказ.
  Набор сумм показывается только внутри пределов, ответ читается строго (поле не
  той формы делает ответ не ответом), а **служба молчит, отвечает не своей формой
  или пожертвования закрыты — раздела на главной нет вовсе**: приглашение,
  ведущее на «сейчас не принимаем», хуже отсутствия приглашения.
- **Главная ждать не может:** таймаут 3 с, удачное чтение лежит в Redis минуту,
  **молчание — полминуты** (без этого каждый показ главной ждал бы таймаут
  заново). Нет Redis — раздел просто читает службу каждый раз.
- **Доллары остаются долларами:** служба считает пожертвование в $, и пересчёт в
  выбранную на сайте валюту обещал бы платёж, которого не будет.
- **Ключи в `.env`:** `DONATE_PAY_API` (`https://pay.trientes.com`) и
  `DONATE_MERCHANT` (`m_…`) — оба из `config.json` выкладки обмена. Нет ключей —
  раздела нет; в репозитории их нет.
- **Проверено живым прогоном 18 ноября:** на `/ru` раздел с $10/$20/$50 и
  «Сегодня от $10 до $75.84», переход по `$20` открыл экран обмена с нажатой
  кнопкой «20 $» и полем «20». Платёж не создавался — заявок для проверок не
  делаем.
- **Словацкий у обмена появился 18 ноября** (см. уборку AW ниже): `?lang=sk`
  больше не пропускается молча.

## Своя точка на карте и фирменные булавки (слайс AY)

Шипнуто 2026-11-18. Спека `docs/superpowers/specs/2026-11-18-point-claim-and-brand-pins-design.md`.
Просьба владельца: довести до ума карточку заведения, открывающуюся с карты, и
обозначить точки BTC Map фирменными кружками.

- **Живые адреса:** `/{locale}/claim/<node:123>` — «это моё предприятие»
  (кнопка из витрины карточки точки); дальше всё в уже существующем кабинете
  `/{locale}/cabinet/companies/[id]` и в очереди `points`.
- **Данные:** `CompanyPoint.osmId` (ключ зеркала, `node:123`), миграция
  `20261118190000_point_claim_osm`.
- **Кнопка «это моё предприятие» прежде вела в пустой кабинет** — без
  упоминания точки: заведение заводило свою точку руками, и на карте вставало
  **две булавки** (своя рядом с зеркальной). Теперь заявка знает, о какой точке
  речь, а **поля берёт сервер из нашего зеркала**, а не браузер заявителя (имя,
  адрес, часы, связь, монеты из тегов OSM; монета, которой нет в каталоге, в
  поле не идёт). Дальше точка идёт **обычным путём** — PENDING, дело в очереди,
  те же лимиты и та же вторая подпись: вторая дверь к решению не появилась.
- **Одна точка — одна булавка:** после одобрения фид прячет зеркальную
  (`fetchClaimedOsmKeysInBbox`). Фильтр по выбранной монете к этому запросу не
  применяется: точку представляет хозяин, и если он монету не заявил, честный
  ответ — «тут её не принимают», а не вторая булавка из чужих данных. Сбой
  чтения оставляет дубль, а не пустую карту.
- **Отклонённая заявка точку не держит** (`claimBlockedBy`) — заведение вправе
  подать снова; ожидающая и одобренная держат, иначе одно место досталось бы
  двум предприятиям.
- **В булавке два знака, и путать их нельзя** (`src/lib/poi-brand.ts`,
  `poi-layers.ts`). **Каёмка — кто за точкой стоит:** оранжевая у нашего
  предприятия, серая (металлик) у каталога финтеха, белая у зеркала BTC Map;
  правило про **источник, а не вывеску** — банк из зеркала остаётся белым.
  **Пульсирующая середина — что это за место:** банкоматы, банки и обменники
  оранжевым, магазины зелёным, заправки синим (заправка — единственное место,
  где категория сильнее слоя: в OSM это `amenity=fuel`, к нам она приходит
  «магазином»). «Принимают выбранную монету» показывает **толщина** каёмки:
  цвет уже занят источником. Булавка — два слоя MapLibre (`poi-<layer>` и
  `poi-<layer>-core`), фильтры применяются к обоим.
- **Пульс: пятнадцать кадров в секунду, а не шестьдесят** — каждая запись
  свойства перерисовывает карту целиком; при `prefers-reduced-motion` пульса
  нет вовсе; карта за краем экрана не дышит (`IntersectionObserver`) — на
  странице монеты навигатор ниже сгиба. Сам кадр считает чистая `pulseFrame`,
  иначе правило не накрыть тестом.
- **В деле видно, что заявка на чужую точку:** строки `claims BTC Map point` и
  ссылка на OpenStreetMap. Новых пунктов в лист проверок не добавлено: они
  общие для всех точек.
- **Ловушка сборки:** клиентский компонент витрины импортировал ключ из
  `point-claim`, а тот тянет `crypto-map` с `node:dns` — Turbopack упал
  («does not support external modules»). Ключ вынесен в отдельный
  `src/lib/osm-key.ts`; правило общее — чистая мелочь, нужная браузеру, не
  должна жить в модуле с серверными импортами.
- **Живой прогон 18 ноября** (временная запись с предприятием, убрано за
  собой): вход с `?next=` вернул на заявку, «Это мой бизнес» завело точку
  `Café Sladkovský` с адресом и часами из зеркала и дело со сроком 23 ноября;
  до одобрения фид отдавал зеркальную точку, после — только `company/…`;
  уборка вернула зеркальную на место.
- **Не сделано осознанно:** реклама заведения в карточке (отдельный слайс),
  доказательство владения кодом/письмом (пока решает человек в очереди),
  заявка без входа.

## Закладка карточной монеты и оценка монет звёздами (слайс AX)

Шипнуто 2026-11-18. Спеки нет — просьба владельца: «чтобы сам Talеr в списке
можно было добавить в избранное, там звёздочки нет, и плюс сделаем оценку всем
монетам, чтобы клиенты могли оставлять в виде звёздочек».

- **Живые адреса:** звёздочка закладки у каждой строки `/{locale}` и в шапке
  страницы монеты, живущей одной карточкой; раздел «Рейтинг» (`#rating`) на
  `/{locale}/coin/<slug>` в обоих видах страницы — и у монеты рыночного фида,
  и у карточной.
- **Данные:** `CardWatchlist` (userId × `CoinCard.slug`) и `CoinRating`
  (`coinKey`, userId, stars, @@unique(userId, coinKey)); миграция
  `20261118170000_coin_ratings_card_watchlist` (руками + `migrate deploy`).
- **Закладка карточной монеты легла в свою таблицу, а не в `Watchlist`:** там
  `coinId` — внешний ключ на `Coin`, а у монеты, живущей одной карточкой,
  строки `Coin` нет по замыслу (рыночного фида у неё не существует) — поэтому
  кнопка у строки Taler прежде не рисовалась вовсе. Тот же приём уже был у бирж
  (`ExchangeWatchlist`). Наборы закладок **не сливаются в один**
  (`readUserWatchedCardSlugs` отдельно от `readUserWatchedIds`): ключи из разных
  пространств (`Coin.id` против `CoinCard.slug`), и в общем наборе закладка
  одной монеты могла бы зажечь звёздочку другой. Страница закладок читает такие
  строки из карточки (`readCardRowsBySlugs`) — отфильтровать их из рыночного
  фида нечем; номера списка (`listNo`) у них там нет, в столбце стоит «—»:
  номер принадлежит главной.
- **Ключ оценки — адрес страницы монеты** (`/coin/<coinKey>`), а не внешний
  ключ: монета бывает строкой `Coin`, карточкой или обеими сразу, а страница у
  неё одна, и оценка не должна зависеть от того, с какой стороны монета
  заведена. В базе все `Coin.slug` равны `Coin.id`, у карточки свой
  `slug @unique` — адрес единственная общая опора. Существование монеты
  проверяется действием (годится строка `Coin` или **опубликованная** карточка),
  иначе ключом можно было бы насыпать оценок чему угодно.
- **Одна оценка на человека, и её можно забрать:** нажатие на другую звезду
  меняет оценку, на свою же — снимает. Промах пальцем не должен держаться в
  средней вечно. Полузвёзд нет: средняя считается нами и стоит рядом цифрами
  (до десятой доли — вторая цифра у дюжины голосов означала бы точность,
  которой нет), а звёзды целые.
- **Одна шкала показывает два разных числа, и цвет их различает:** пока
  посетитель не оценивал, приглушённо закрашена **средняя**; как только он
  поставил свою — видна **его** оценка цветом выделения. Одинаковый цвет
  выдавал бы среднюю за личную оценку.
- **В основном списке оценок нет намеренно:** звёздочка в строке уже значит
  «избранное», и вторая звёздочка рядом читалась бы как то же самое. Столбца
  рейтинга в таблице не заводили — это решение владельца, а не умолчание.
- **Живой прогон 18 ноября** (временная учётная запись, убрана за собой):
  звёздочка у строки Taler на главной зажглась и монета появилась в
  `/ru/watchlist`; на `/ru/coin/taler` оценка «4» дала «4.0 · Оценок: 1» и
  «Ваша оценка: 4 из 5», пережила перезагрузку страницы, повторное нажатие той
  же звезды вернуло «Пока нет оценок»; удаление учётной записи снесло и
  закладку, и оценку каскадом.

## Уборка AW — Taler в основном списке, карта к точкам приёма, словацкий у обмена

Шипнуто 2026-11-18. Спеки нет: просьба владельца «поставь Taler в основной
список на позицию номер 8, и не надо писать капитализацию — только деньги,
которые в обороте» плюс закрытие долгов, перечисленных в отчёте того же дня.

**Taler стоит восьмой строкой и капитализации у него нет.** Монета без строки
`Coin` в списке не появлялась вовсе (рыночного фида у неё нет по замыслу), а
рейтинг по капитализации поставил бы её первой: 4,16 трлн $ при суточном обороте
в двести долларов — это цена одного маркетмейкера, а не размер рынка. Поэтому
строку даёт карточка: `src/lib/pinned-coins.ts` читает `CoinCardPriceIndex`,
выпуск сети и наш же часовой ряд цен, а `insertPinned` ставит её на названное
место. Решения, которые стоит помнить:
- **Капитализации нет вовсе, в её столбце стоит оборот в монетах** (349.43M).
  Карточка это решила раньше (`circulatingCoins`, `CirculatingLine`), и список
  обязан говорить то же самое; тип строки списка стал `ListRow` с
  `marketCapUsd: number | null` — `MarketRow` рыночного фида не тронут, его
  капитализация по-прежнему обязательна. **Тикер рядом с числом не пишется**
  (решение владельца 18 ноября): столбец числовой, а что это за число, говорит
  подсказка `listing.circulating`; на телефоне число стоит рядом с номером
  строки («#8 · 349.43M»).
- **Номер в списке — порядок списка, а не место в мировом рейтинге**
  (`ListRow.listNo`, ставит `insertPinned` после вставки). Прежде столбец
  показывал `rank` CoinGecko, и на главной он разрежён (1, 2, 4, 6, 7, 8, 10…),
  потому что страница показывает категорию layer-1, а не весь рынок: на экране
  это читалось как пропуски строк, а у закреплённой монеты места в рейтинге нет
  вовсе и стояло «—». Теперь числа идут подряд, Taler носит номер 8, следующая
  монета 9. `rank` остаётся ключом сортировки и не затирается — иначе строка
  рыночного фида потеряла бы своё настоящее место. Нумерует только главная
  (через `insertPinned`); в закладках строк мало и своих мест у них нет, там
  по-прежнему виден `rank`.
- **Место считается по порядку рейтинга, а не по порядку в массиве.** Живой
  прогон поймал это сразу: `readTop100` склеивает два снимка, USDT и USDC лежат
  в хвосте массива, но на экране стоят третьей и пятой — и Taler уехал на
  десятое место вместо восьмого.
- **Закладки у строки нет:** `Watchlist.coinId` — внешний ключ на `Coin`, а
  такой строки у монеты, живущей одной карточкой, нет. Кнопка обещала бы
  невозможное.
- **Цена старше шести часов в список не идёт** (строки просто нет): прогон
  своего обмена ходит раз в час, а молчавший пять дней читатель (живой случай
  13–18 ноября) не должен оставлять в списке цену прошлой недели.
- **Изменение за сутки и за неделю считается по нашему ряду с узким допуском**
  (15 % срока): в ряду бывают дыры, и «за неделю» от цены пятидневной давности —
  не изменение за неделю, а молчание честнее. 18 ноября суточное изменение
  поэтому пустое, недельное (−0,90 %) считается от точки 11 ноября.
- **В настроении рынка (бык/медведь) монета без капитализации не участвует** —
  вес взять нечем.
- Кэш закреплённых строк — Redis `snapshot:list:pinned` на пять минут; нет
  Redis — читается база, это два запроса.

**Владелец остался один по-настоящему.** Уборка AV записала, что
`dvvolkovv@gmail.com` понижен до `USER`, но в базе он так и стоял `OWNER` (живая
проверка 18 ноября). Теперь понижен, а его адрес **убран из `ADMIN_WHITELIST`** —
иначе повторный `linkAccount` вернул бы роль. В списке остались
`telegram:50138659` (путь восстановления владельца, строк `Account` с таким
провайдером в базе нет) и `email:biotecbank@me.com`. Копия прежнего `.env` —
`/home/dv/trientes-artifacts/env-backup-20261118.txt`.

**Решение владельца 2026-11-19: `dvvolkovv@gmail.com` — владелец.** По его прямой
просьбе роль `OWNER` возвращена, а `email:dvvolkovv@gmail.com` снова в `ADMIN_WHITELIST`
(копия `.env` до правки — `/home/dv/trientes-artifacts/env-backup-20261119T080712Z.txt`).
Записи выше о том, что он понижен и что «владелец остался один», устарели: владельцев
двое, `dvvolkovv@gmail.com` и `biotecbank@me.com`. **Не понижать и не убирать из списка
без прямой просьбы владельца** — 18 ноября уборка уже откатила это повышение, приняв
его за остаток.

**Словацкий у обмена** (репозиторий `trientes-dex-ui`, коммит `2ce9cb5` в
`main`): `sk` добавлен в `LANGS`, `LANG_LABELS`, `FILES` (без последнего словарь
не грузится вовсе — поймал тест) и переведён скриптом обмена (1489 ключей).
Множественное число словацкого — **четвёртая форма правил**, а не копия русской:
1 — `one`, 2–4 — `few`, от пяти и выше обычное множественное, а не `many`
(«5 jednotiek LP» против «5 единиц»). **На живой обмен это пока не выложено:**
`npm run deploy -- org --send=…` трижды отказал на перфтесте квитанции
(`receipt/pdf.test.ts`, 20 000 символов без пробела: 2,3 с при пороге 2 с на
этой четырёхъядерной машине под нагрузкой). Тест не ослабляем и не отключаем —
это правило их репозитория; нужно либо выкладка с незанятой машины, либо слово
владельца.

**Попутно, то же 18 ноября (коммиты `1b37ac9`, `e3cbe43`):** ссылка «где именно»
в разделе приёма карточки ведёт в саму точку (`&point=<id>`, видимость сверяется
теми же правилами, что у фида); бейдж для чужих сайтов считает ширину надписи по
таблице символов плюс `textLength`/`lengthAdjust` в SVG (по-русски «Принимаем
TAL» наезжало на адрес и читалось «Принимаем TALentes.org»), кеш бейджа снижен с
суток до часа; кнопка «Открыть на карте» открывает **прямоугольник точек, где
монету принимают** (`getAcceptanceArea`), а не место, где стоит нажавший —
единственный магазин Taler в Швейцарии, и в кадре Мадрида его не было вовсе;
карта появилась на странице «только карточка», но лишь когда прямоугольник есть.
Сводка приёма перестала считать точки, снятые надзором.

**Ждёт решения владельца, не кода:** спор цены у HydraDX и Neutron (Gate отдаёт
`HDX/USDT` по 338 $ — это другой актив под тем же тикером; у Neutron после
отсечения замерших пар живых пар не осталось), и выкладка обмена со словацким
(см. выше).

## Уборка AZ — табло перестало голодать, словацкий выложен на обмен

Шипнуто 2026-11-18, тем же днём. Спеки нет: очередь долгов, названных в отчёте
AW, по порядку.

**Платина и палладий не обновлялись на табло ни разу.** В снимке стояло восемь
инструментов из десяти, и живой запрос показал, что служба их отдаёт (`PL=F` —
200 с данными). Дело было в очереди обхода: она считалась по штампу котировки
(`regularMarketTime`), а **штамп принадлежит рынку, а не нам** — у рынка,
который стоит закрытым или торгуется в другие часы, он не двигается. Такой
инструмент навсегда оставался самым ветхим, навсегда стоял первым, а
ограничитель Yahoo режет именно **начало** обхода: не спросили → штамп не
обновился → снова первый → снова 429. **Голодание закрепляло себя**, и правка
слайса AV («самый ветхий первым») его не лечила, а создавала: до неё обход шёл
от начала списка, и металлы в хвосте не обновлялись по другой причине.
Теперь очередь строится по **нашему собственному факту** — о чём и когда мы
спрашивали (`marketFetchOrder(asked)`, ключ `snapshot:markets:asked`, TTL 7
суток). Спрос записывается, **даже когда ни одна котировка не прошла**: иначе
очередь не двигается, и это была бы та же болезнь. Жертвенный слот начала
обхода достаётся всем по разу. `fetchMarkets` возвращает `MarketSweep`
(`quotes` + `asked`), потому что получивший 429 — тоже спрос. Живой прогон:
три спроса (`^DJI`, `^IXIC`, `^GSPC`), все 429, карта записана, снимок табло не
тронут; очередь следующего прогона — `ES=F CL=F NG=F GC=F SI=F PL=F PA=F ^DJI
^IXIC ^GSPC`, то есть металлы доходят до спроса за час-полтора, а не никогда.

**Словацкий на обмене выложен.** Вчерашний отказ был не в коде: перфтест
квитанции (20 000 символов без пробела, порог 2 с) не укладывался на занятой
машине; на свободной прошёл за 1,2 с. Попутно пришёл снимок DEX с новой строкой
`order.substrate.addressNetworkPolkadot` (предупреждение «только Asset Hub, не
Polkadot Relay Chain»): во всех языках она есть, в словацком не было — язык
заводили мы, и снимок о нём не знает. Переведена их же скриптом
(`scripts/translate-dict.mjs sk`), тест паритета это и поймал.
**Ловушка, стоившая часа:** `npm test` в репозитории обмена падал 644 тестами
с `act is not a function` — это артефакт оболочки, а не кода: у процесса бота
`NODE_ENV=production`, и Vite берёт продакшн-сборку React, где `act` не
экспортируется. Скрипт выкладки гоняет тесты с `NODE_ENV: 'test'`
(`scripts/deploy.mjs:193`) — руками надо так же.

## Слайс BA — второй фактор входа для сотрудников

Шипнуто 2026-11-18. Спека `docs/superpowers/specs/2026-11-18-staff-second-factor-design.md`
(плана отдельным файлом нет: слайс делался одним проходом). До него право
залистовать биржу, пустить предприятие на витрину или выдать права другому
человеку было защищено **одним паролем**: ограничитель входа бьёт по подбору,
но не по украденному паролю — вор набирает верный с первого раза.

- **Живые адреса:** `/{locale}/mfa/setup` — заведение, `/{locale}/mfa` — ввод кода,
  раздел «Вход и безопасность» в `/{locale}/cabinet` (только у сотрудника),
  второй фактор в строке сотрудника на `/{locale}/admin/staff` (снимает владелец).
- **Данные:** `StaffMfa` (ключ, подтверждение, `lastStep`, снятие с причиной),
  `StaffMfaRecoveryCode` (sha256, одноразовые), `Session.mfaAt`, `MfaKind`,
  коды аудита `STAFF_MFA_ENABLED`/`STAFF_MFA_DISABLED`; миграция
  `20261118190000_staff_mfa` (руками + `migrate deploy`).
- **TOTP, а не письмо с кодом:** через почту у нас идёт сброс пароля, то есть
  второй фактор совпал бы с первым путём восстановления. SMS ломается подменой
  SIM и требует шлюза, которого нет.
- **Фактор проверяется на сеансе, а не внутри входа.** Провайдеров входа четыре
  (пароль, Google, GitHub, Telegram), и встраивать проверку в каждый — четыре
  места, где можно забыть. Штамп `Session.mfaAt` читает `requireStaff()` —
  та же калитка, где читается право на очередь, поэтому фактор спрашивается у
  любого экрана **и любого действия** админки сразу.
- **Требование по роли, а не по уровню:** сотрудник с `HANDLE` пишет заявителям
  от имени проекта и видит их документы — это тот же привилегированный доступ,
  что и право утверждать.
- **Заведение — дверь, а не настройка:** «включу потом» означает «не включу».
  Правило «куда отправить непущенного» вынесено в `adminRedirectFor`
  (`src/lib/authz/map.ts`) и накрыто тестом: новый повод отказа, забытый в
  раскладке, молча уводил бы человека в кабинет, хотя он всего лишь не показал код.
- **Ключ в базе зашифрован** (AES-256-GCM, `MFA_SECRET_KEY` в `.env`): хешировать
  его нельзя — по нему считается код, — поэтому дамп таблицы без ключа приложения
  входа не даёт. Нечитаемая строка отвечает `unreadable`, а не «код не подходит»:
  иначе человек набирал бы верные коды вечно.
- **Код одноразовый.** Принятый шаг пишется в `lastStep` условным `updateMany`
  по прежнему значению: без этого подсмотренный через плечо код годился бы все
  тридцать секунд, а с допуском ±1 шаг — полторы минуты. Допуск ровно один шаг:
  шире — только для подсматривающего.
- **Дыра, найденная в собственном коде до выкладки:** действие
  `startMfaEnrollment` не спрашивало калитку, и украденного пароля хватало бы,
  чтобы завести сеанс и **перезаписать ключ своим** — то есть обойти фактор через
  дверь его же заведения. Экран `/mfa/setup` это и так не показывает, но
  серверное действие вызывается прямым запросом. Правило стало чистой
  `enrollmentAllowedFor(gate)` («фактора нет» или «код в этом сеансе показан») и
  накрыто тестом.
- **Коды восстановления** — десять, одноразовые, в базе только sha256,
  показываются один раз. Снятие фактора владельцем гасит **все сеансы** записи:
  иначе снятый фактор оставался бы «показанным» в живом сеансе.
- **Аварийный выход — `scripts/disable-mfa.ts`** (`--list`, `--user= --reason=`).
  Владелец у нас один, и потерянный телефон вместе с кодами запер бы его
  навсегда: снять фактор может только *другой* владелец, а его нет. Скрипт и есть
  этот другой, и работает он только с машины, где лежит база; в журнал пишется
  `[сервер]` с причиной.
- **QR в этом слайсе не рисуем:** ссылка `otpauth://` нажатием с телефона заводит
  фактор в один шаг, а ключ буквами остаётся для случая «кабинет на компьютере».
  Своего кодировщика QR в репозитории сайта нет (он есть в репозитории обмена), и
  тащить 360 строк в слайс про вход не стали.
- **Passkeys не взяты первыми** намеренно (строго лучше, но это вторая
  реализация и привязка к устройству): `StaffMfa.kind` оставляет место.

## Слайс BB — паспорт товара мира и каталог товаров

Шипнуто 2026-11-18. Спека `docs/superpowers/specs/2026-11-18-product-passport-catalog-design.md`,
план `docs/superpowers/plans/2026-11-18-product-passport-catalog-bb.md`. Первый слайс
линии мерчантов из ТЗ «карточки мерчантов, криптоэквайринг и CRM»
(`incoming/20261118-202837-Техническое_задание…`). Эквайринг владелец подключит сам,
когда будет готова его панель мерчанта, — поэтому слайс нарочно строит только то, что от
оплаты не зависит.

- **Живые адреса:** `/{locale}/products` — каталог, `/{locale}/product/[slug]` — паспорт,
  `/{locale}/product/[slug]/claim` — заявка производителя,
  `/{locale}/cabinet/companies/[id]/products[/<id|new>]` — кабинет, очередь **`products`**
  (📦) в `/{locale}/admin/queues`.
- **Три разные вещи, и смешивать их нельзя:** паспорт товара (что это за вещь),
  предложение продавца (цена, кэшбэк — **следующий слайс**), остаток и движение (склады,
  перевозчик в пути — **следующий слайс**). Цена и остаток — свойства продавца, а не вещи:
  положи цену в паспорт, и второй продавец той же бутылки воды обязан завести второй
  паспорт, а «карточка мира» распадается на карточки магазинов.
- **Данные:** `Product` (+`gtin @unique`, `ownerCompanyId`, `suspendedAt`, `mergedIntoId`,
  `tokenChain/tokenAsset`), `ProductEdit` (только вставка), `ProductClaim`,
  `ProductRevision`, `ProductReport`; `CaseSubjectType` += `PRODUCT_CLAIM`/`PRODUCT_REPORT`;
  миграции `20261118210000_product_passport`, `…213000_product_case_kinds`,
  `…214000_product_audit_actions`. Паспорт **переживает предприятие**, которое его набрало
  (`SET NULL`, не каскад): карточка мира продавцу не принадлежит.
- **Кто правит: начинает продавец, закрепляет производитель.** Пока хозяина нет, правит
  любое **залистованное** предприятие сразу, без очереди — очередь на каждую правку убила
  бы наполнение каталога. Защита не очередью, а тремя вещами: правит только прошедшее нашу
  модерацию и не снятое надзором предприятие (роль не VIEWER), у каждой правки автор и
  время в неизменяемой истории, откат — **новая** запись, а не удаление старой, и на
  паспорт можно пожаловаться. Забрал производитель (`ProductClaim` → дело в очереди с
  листом проверок и двумя подписями) — чужие правки становятся `ProductRevision`, и решает
  их **хозяин, а не администратор платформы**: это спор двух предприятий о свойствах их
  товара. Хозяин, отклоняющий верные правки, ловится жалобой.
- **Опознание товара — штрихкод.** `parseGtin` требует контрольную цифру (EAN-13, UPC-12 →
  EAN-13, EAN-8): опечатка в одном знаке иначе заводит паспорт-двойник, который потом
  сливать руками тысячами. Занятый код отвергается **вслух** со ссылкой на найденный
  паспорт (`gtin_taken`), а не обнуляется молча. Товар без кода (услуга, развес, ручная
  работа) живёт своим паспортом; дубли сливает администратор (`mergedIntoId`, страница
  отдаёт 308), слияние обратимо, цепочки слияний запрещены.
- **Статуса PENDING у паспорта нет** — правка идёт без очереди, значит паспорт виден
  сразу; убрать его может только надзор (`suspendedAt`, страница 404, из каталога и
  `sitemap.xml` исчезает).
- **«Токенизированная продукция» — название, которое соврало бы с первого дня:** токенов
  нет. Вместо него считается **готовность** (`tokenizationReadiness` — чистая функция):
  название, категория, описание ≥120 знаков, фото, штрихкод, подтверждённый производитель,
  документ; страница перечисляет недостающее. Появились `tokenChain/tokenAsset` — показываем
  токен. **Выпускает сеть, не сайт:** право собственности это деньги, а у денег один автор.
- **Видео своё, а не чужой проигрыватель** (решение владельца): mp4 ≤30 МБ, одно на товар,
  корень `PRODUCT_MEDIA_ROOT` (`/var/www/trientes-uploads/products`), nginx-блок расширен
  до `(coin-cards|points|products)`. Проверяются **магические байты** (`ftyp`), а не
  заявленный `Content-Type`: файл потом отдаёт nginx. **Длительность не проверяется** —
  `ffprobe` на сервере нет, и выдумывать проверку, которой не делаем, нельзя; предел
  честно в байтах. `svg` в белый список не входит.
- **Голос — браузерный синтез** (`speechSynthesis`), язык из `Product.language`, а не
  страницы: описание написано мерчантом на своём языке. Нет голоса под этот язык — кнопки
  нет вовсе. Серверный синтез (как в отчётах ассистента) не взят: платный вызов на каждый
  товар и каждый язык плюс хранение и гашение при правке описания.
- **Описания не переводим машинно:** состав продукта — утверждение, за которое мы не
  отвечаем. Интерфейс вокруг переведён на все `SUPPORTED_LOCALES` (`products.*`,
  `cabinetProducts.*`, `admin.products.*`).
- **Три дефекта поймал живой прогон, все починены:** `emptyProduct` жила в клиентском
  модуле, и серверная страница падала («it can only be rendered as a Component») — правило
  общее: чистая мелочь, нужная обеим сторонам, живёт в своём модуле (`products/form-values.ts`);
  JSONB отдаёт ключи объекта своим порядком (`{key, unit, value}` вместо `{key, value, unit}`),
  и сравнение простым `JSON.stringify` писало в историю «свойства изменились» при **каждом**
  сохранении — сравнение стало устойчивым к порядку ключей и к `null`/отсутствию поля; в
  заголовке дела стоял cuid предприятия вместо названия.
- **Живой прогон 18 ноября** (два предприятия, два сотрудника, всё убрано за собой):
  паспорт Coca-Cola с живым штрихкодом 5449000000996 заведён первым предприятием; второе,
  набрав тот же код, получило ссылку на существующий паспорт, а не второй — дубля нет;
  правка вторым предприятием записалась сразу с автором в истории; заявка производителя
  завела дело со сроком 25 ноября (5 рабочих дней), лист из пяти пунктов, «проверил» и
  «утвердил» — **разные люди** (`soleSignOff = false`), после одобрения `ownerCompanyId`
  проставлен и в аудите `APPROVE_PRODUCT_CLAIM`; после этого правка первого предприятия
  стала предложением («ваша правка отправлена производителю»), хозяин её принял; жалоба
  завела дело на 23 ноября, повтор с того же адреса `too_soon`, «неверные данные» без слов
  `comment_required`, звонок ушёл трём сотрудникам один раз; решение «подтвердить жалобу»
  без причины отвергнуто вслух, с причиной — паспорт снят, страница 404, каталог пуст,
  аудит `SUSPEND_PRODUCT`; дубль отдал 308 на главный паспорт; снаружи: жалоба без капчи
  `captcha_required`, загрузка без сеанса 401.
### Дополнение BB-2 — сканер штрихкода камерой и голосовой набор описания

Шипнуто 2026-11-18. Спека `docs/superpowers/specs/2026-11-18-barcode-scan-and-dictation-design.md`.
Просьба владельца: паспорт заводят стоя у полки с телефоном, а форма требовала набрать
тринадцать цифр с упаковки и описание большими пальцами по стеклу.

- **Живые адреса:** кнопка «Сканировать» у поля штрихкода в
  `/{locale}/cabinet/companies/[id]/products/<id|new>`, кнопки «Диктовать» у описания,
  применения и состава там же, «Сканировать» рядом с поиском в `/{locale}/products`.
- **Читателей кода два, и порядок не случаен:** сперва браузерный `BarcodeDetector`
  (Chrome на Android разбирает наклонённый код лучше), где его нет — **а это весь Safari,
  то есть все iPhone** — наш разбор кадра (`src/lib/barcode/{ean,scan}.ts`). Поэтому своё,
  а не wasm-сборка ZXing ради тринадцати цифр; прецеденты своих кодеков в проекте уже есть.
- **Контрольная цифра — охранник обоих читателей** (`parseGtin`), и код должен
  прочитаться **дважды**: осечка, случайно сложившаяся в годный код, заводит паспорт
  чужого товара. **Тусклый кадр не разбирается вовсе** (размах яркости строки < 40):
  в сумерках случайные полосы складываются в случайные цифры.
- Разбираются **не весь кадр, а строки и столбцы** от середины наружу: линейный код
  одинаков по всей высоте, а столбцы нужны затем, что телефон держат и поперёк. Задняя
  камера просится как `ideal`, а не `exact` — на ноутбуке её нет. Нет камеры — нет кнопки;
  набор цифр руками остаётся всегда. Снятый код сразу идёт в проверку «такой уже есть».
- **Диктовка дописывается в конец, поле остаётся обычным полем** — это и есть
  «редактирование сути»: человек говорит суть, потом правит руками. Промежуточная догадка
  речи — серым **под** полем: в самом поле она затирала бы правку. Знаков препинания от
  себя не ставим, заглавная — только после точки. Язык распознавания — язык описания, а
  не страницы (как у озвучивания). Safari обрывает распознавание после каждой фразы →
  перезапуск, но не после отказа в микрофоне (иначе вечный запрос разрешения) и не после
  четырёх пустых обрывов подряд.
- **Кодировщик штрихкода живёт в тесте** (`tests/fixtures/ean-symbol.ts`): сайт штрихкоды
  читает, а не печатает, и кодировщик здесь — определение формата для читателя.
- **Живой прогон 18 ноября:** Chrome с поддельной камерой (`--use-file-for-fake-video-capture`,
  кадр Y4M с настоящим EAN-13 Coca-Cola) на `/en/products` — код прочитан, проверен и
  спрошен у сервера за две секунды; тот же прогон на экране 390 px по-русски показал
  «Паспорт со штрих-кодом 5449000000996 пока не найден». Тест остался в репозитории
  (`tests/e2e/product-barcode-scan.spec.ts`).
- **Сознательно нет:** фонарика и наводки на резкость (нестандартные свойства трека,
  кнопка-обманка хуже её отсутствия), QR (на упаковке он ведёт на сайт производителя, а
  не к товару), разбора сильно наклонённого кода своим читателем (наклон выправляет рука),
  серверного распознавания речи и перевода надиктованного.

## Слайс BC — предложение продавца, склады и «где взять»

Шипнуто 2026-11-19. Спека `docs/superpowers/specs/2026-11-19-product-offers-warehouses-design.md`,
план `docs/superpowers/plans/2026-11-19-product-offers-warehouses-bc.md`. Второй слайс линии
мерчантов: BB завёл паспорт товара (**что** это за вещь), BC — две оставшиеся вещи из той же
тройки: **предложение продавца** (цена, единица, ставка кэшбэка, правила продажи) и
**остаток с движением** (склады, полки, перевозчик в пути). Эквайринга по-прежнему нет,
поэтому слайс строит только то, что от факта платежа не зависит.

- **Живые адреса:** раздел «Где взять» на `/{locale}/product/[slug]`; раздел «Товары» на
  `/{locale}/companies/[id]`; `/{locale}/crypto-map?product=<slug>`;
  `/{locale}/cabinet/companies/[id]/warehouses[/<wid>]`; блок «Моё предложение» на
  `/{locale}/cabinet/companies/[id]/products/[productId]`.
- **Данные:** `ProductOffer` (@@unique companyId+productId), `Warehouse`
  (WHOLESALE | SHELF | THIRD_PARTY, `pointId?`, `online`, `archivedAt`), `StockBalance`
  (@@unique warehouseId+productId), `StockMovement` (RECEIPT | ISSUE | TRANSFER | ADJUST ×
  IN_TRANSIT | DONE | CANCELLED, перевозчик, трек, сроки, `reverseOfId`); миграция
  `20261119060000_product_offers_warehouses`.
- **Полка — это склад, а не отдельная сущность**, и она обязана где-то стоять: своя
  одобренная точка или онлайн (`shelf_needs_place`). Раздел «где взять» считается ровно по
  полкам, и полка, которая нигде не стоит, обещала бы место, которого нет. **Сторонний
  склад в «где взять» не показывается никогда** — это чужое плечо логистики. Точка бывает
  только у полки; «онлайн» у оптового склада нормализуется в `false`, а не отвергается
  новой ошибкой.
- **Остаток — свёртка движений, и он хранится.** Считать по миллиону движений на каждый
  показ страницы нельзя, держать только баланс — значит не уметь объяснить, откуда он
  взялся. Пишется в той же транзакции, что движение; расхождение ловит
  `scripts/stock-audit.ts`, и он **печатает его, а не исправляет молча**: расхождение
  означает дефект в коде движений, и затирание баланса спрятало бы его от нас.
- **Товар у перевозчика — третье место, а не остаток получателя.** Названный перевозчик
  превращает перемещение в путь: с источника списано сразу, получателю зачислено только
  при приёме. Иначе едущий товар существует дважды или исчезает. **Отмена — встречное
  движение** (`reverseOfId`), а отменённая запись остаётся со статусом `CANCELLED`: журнал
  неизменяем, как история правок паспорта и `CaseEvent`.
- **Остаток в минус не уходит** (`insufficient_stock`), кроме поправки: пересчёт вправе
  обнаружить дыру, а везде иначе минус — ошибка ввода, то есть обещание «в наличии».
  Проверка идёт **дважды и по-разному**: до записи — чтобы отказать словами, ничего не
  записав; после применения внутри транзакции — потому что проверка «до» под двумя
  одновременными расходами пропускает оба, а `UPDATE … increment` строку блокирует.
  Поправка требует причины (≥3 знака) и только она принимает отрицательное количество.
- **Предложение модерацию не проходит:** его публикует уже залистованное предприятие — то
  же право, что правит паспорт без очереди в BB. Снимают три надзора, которые уже есть
  (предприятие снято, паспорт снят или слит, продавец поставил паузу); своей очереди,
  своей жалобы и своего `suspendedAt` у предложения нет. Правило видимости живёт чистой
  функцией `offerVisible`, а условия запроса — её ускорение.
- **Одно предложение одного предприятия на один товар.** Две цены одной вещи у одного
  продавца — и покупатель не знает, какая настоящая; разная фасовка это разные товары с
  разными штрихкодами (правило BB).
- **Цена в валюту сайта не пересчитывается** — прецедент пожертвований (слайс AV):
  пересчёт обещал бы платёж по нашему курсу, а платёж пойдёт через эквайринг. Валюта —
  фиатная часть того же `CURRENCIES`, второго списка валют не заводим. **Единица измерения
  — свойство предложения**, а не паспорта: один продаёт колбасу килограммами, другой
  палками.
- **Кэшбэк — ставка, а не начисление:** 0,1–50 % (выше почти наверняка набрали 500 вместо
  5,00 — отказ вслух), и рядом стоит строка «начисление заработает с оплатой через кошелёк
  платформы». Обещать «вы получите» нельзя: кошелька нет.
- **Покупателю — наличие, а не число.** Точный остаток это коммерческая тайна продавца и к
  тому же заявление, которого мы не проверяли; число видит сам продавец в кабинете. Ноль —
  это ноль: раздел не скрывается, а говорит «пока никто не продаёт» (как раздел приёма у
  монеты). Витрина предприятия, наоборот, пустой не показывается вовсе: предприятию без
  товаров рассказывать нечего.
- **Третий фильтр карты — `?product=<slug>`** (были монета и точка): фид отдаёт **только
  наши точки** с товаром на полке, зеркало BTC Map и каталог финтеха не домешиваются (о
  товарах они не знают). Монета при этом не фильтрует: человек ищет товар, а чем платить —
  отдельный вопрос, и ответ стоит в карточке точки. Пустой список точек означает «ни
  одной», а не «все»; сбой чтения даёт пустую карту, а не карту всех точек — вторая врала
  бы о товаре. Карта открывается прямоугольником полок с товаром (приём слайса AW).
- **Склад архивируется, а не удаляется**, и с остатком или грузом в пути архив
  запрещён (`warehouse_not_empty`, `transit_pending`): иначе товар исчезает молча.
  Потолки: 50 складов на предприятие, 500 движений в сутки (считаются до работы, как
  `DAILY_EDITS` в BB).
- **Предложение правится там, где правится товар** — два экрана на одну вещь это две
  двери, через которые данные расходятся. `editorCompany` вынесен из `actions/products.ts`
  в `src/lib/products/editor-company.ts`: то же право правит паспорт, цену и остаток, а
  вторая копия правила разошлась бы с первой.
- **Живой прогон 19 ноября** (временные запись, предприятие, точка и паспорт — всё убрано
  за собой): полка без места отвергнута вслух; полка на точке и оптовый склад завелись;
  ставка 500 % отвергнута, 5 % принята; приход 100; попытка выдать 150 отвергнута и число
  не тронуто; перемещение 40 с перевозчиком дало источнику 60, полке 0 и строку «в пути» с
  треком и сроком — паспорт в этот момент честно говорил «сейчас нет в наличии»; приём
  положил 40 на полку, и на паспорте появились «в наличии», место с городом и страной,
  «где именно» и «открыть на карте»; фид по товару отдал одну нашу точку там, где без
  фильтра их 37; поправка −3 без причины отвергнута, с причиной прошла (57); отмена
  транзита вернула 7 источнику встречным приходом; пауза предложения убрала его разом из
  паспорта, витрины и фида карты.
- **Дефект, который поймал только живой прогон:** сверка остатков считала отменённое
  перемещение «не бывшим» и пропускала целиком — а источник оно **уже списало** (отменить
  можно лишь отправленное), и возврат пришёл встречным приходом отдельной строкой. Из-за
  этого пересчёт давал 64 против верных 57. Починено в `scripts/stock-audit.ts`:
  отменённое перемещение по-прежнему списывает источник, зачисление делает только `DONE`.
- **Попутно:** веб перезапущен из `ecosystem.config.js` через `env -u max_memory_restart` —
  обычный `pm2 restart --update-env` снова подтянул из окружения лимит 300 МБ (болезнь
  записана в памяти `project_trientes_pm2_env_memory_limit`); теперь опять 768 МБ.
- **Что дальше по этой линии:** команда мерчанта из ТЗ 6.6 (конструктор ролей, задачи,
  чат, дашборд) и портал поставщика с автозаказом. Вне слайса сознательно остались: чеки и
  касса, заказ и доставка, серийные номера и партии, порог автозаказа (`minQty` в схеме не
  заводим, пока нечему его читать), выпуск токена, сторонний эквайринг магазина (факта
  платежа мы не видим — кэшбэка на такой покупке не будет).

## Слайс BD — лояльность наполовину: ставки и уровни

Шипнуто 2026-11-19. Спека `docs/superpowers/specs/2026-11-19-loyalty-rates-levels-design.md`,
план `docs/superpowers/plans/2026-11-19-loyalty-rates-levels-bd.md`. Третий слайс линии
мерчантов. Начисление кэшбэка идёт с факта оплаты, а факта оплаты у сайта нет — поэтому
слайс строит ровно ту половину, которая от платежа не зависит: **кто и сколько обещает**
(ставки) и **какая лестница объявлена** (уровни).

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/loyalty` (ставки продавца, ссылка в
  той же полосе, где «Товары» и «Склады»); раздел «Кэшбэк» на `/{locale}/companies/[id]`;
  раздел «Кэшбэк и уровни» (`#loyalty`) в `/{locale}/cabinet`; действующая ставка в
  разделе «Где взять» на `/{locale}/product/[slug]` и на витрине предприятия.
- **Данные:** `Company.cashbackBasePercent Decimal?(5,2)`, `CashbackRule`
  (@@unique companyId+category); миграция `20261119140000_loyalty_rates`. Отдельной
  строки под ставку «на всё» не заводили: одна строка на предприятие — это колонка, а
  `@@unique` с `NULL` в Postgres ничего не держит (NULL-ы различны).
- **Побеждает ближайшая к товару ставка, а не наибольшая** (`effectiveCashback`): товар →
  категория → «на всё». Максимум выглядит выгоднее для покупателя, но тогда продавец не
  может **понизить** ставку на отдельный товар — его же общая встала бы сверху. Функция
  возвращает и источник (`offer`/`category`/`company`), и в кабинете у товара без своей
  ставки стоит строка «здесь действует ваша ставка категории: 7 %»: иначе продавец
  удивится на странице покупателя.
- **Пустое поле снимает ставку, а не пишет ноль.** «Кэшбэк 0 %» — обещание, которого
  никто не давал; отсутствие ставки это отсутствие обещания. Пределы (0,1–50 %) берутся
  импортом из правил предложения BC — второй список разошёлся бы с первым.
- **Ставки сами по себе покупателю видны только на карточке магазина** одной строкой
  («3 % на всё, до 7 % по категориям»); «до» не пишется, когда лучшая категория не лучше
  базы. Ни одной ставки — строки нет вовсе: обещание кэшбэка на товар, которого продавец
  не продаёт, это реклама без товара.
- **Уровни — лестница платформы, одна на сеть, в коде** (`src/lib/loyalty/levels.ts`, то
  же решение, что лист проверок в AP). Своя лестница у каждого магазина означала бы, что
  покупатель не может назвать свой уровень, не открыв тридцать карточек. Уровень даёт
  **надбавку платформы в процентных пунктах**, а не множитель к ставке продавца:
  множитель — чужие деньги, за «×1,2» платил бы тот, кого не спросили. Числа
  (0 / $500 +0,25 / $5 000 +0,5 / $25 000 +1 п.п.) — предложение, владелец меняет одной
  строкой.
- **`levelFor` принимает `null`, и это не ноль:** оборот в сети не считает никто, экран
  говорит «оборот ещё не считается». Ноль заявлял бы измерение, которого не было.
- **Модерации у ставки нет:** её объявляет уже залистованное предприятие тем же правом
  `editorCompany`/`canWrite`, которым BB правит паспорт и BC — цену; снимают те же три
  надзора (`offerVisible`). Смена ставки обновляет страницы всех товаров продавца, и
  потолок в 200 страниц пишется в лог — молчаливое обрезание читалось бы как «обновили
  все».
- **Живой прогон 19 ноября** (временные запись, предприятие, точка, паспорт, полка —
  убрано за собой): у паспорта без своей ставки проступила ставка «на всё» 3 %; ставка
  категории 7 % её перебила; своя ставка товара 1 % перебила обе и погасила подсказку в
  кабинете; 500 % отвергнуты вслух; снятие ставок по одной вернуло 3 %, потом пустоту —
  и раздел «Кэшбэк» исчез с карточки магазина; в кабинете покупателя лестница с
  «Базовый · сетевой оборот ещё не посчитан».
- **Два дефекта перевода, найденных живым прогоном:** русский получил «кешбэк» рядом с
  «кэшбэк» (в скрипт переводов добавлен ru-глоссарий), а «1 товаров в продаже» не
  согласовывалось ни в одном языке — ICU-множественное число прогон переводов **не
  осиливает** (такой строки в проекте не было ни одной, и она вышла на сайт
  по-английски), поэтому формулировка стала «В продаже: 1», без согласования.
- **Чего в слайсе нет намеренно:** акции и рассылки (ТЗ 6.5 — своя линия с аудиторией и
  лимитами); доля платформы в кэшбэке (коммерческое число владельца); кэшбэк в карточке
  точки навигатора (обещание относится к товару, и место ему там, где товар); свои группы
  товаров продавца (категория — уже готовая общая ось, вторую раньше первой не заводим);
  баланс, начисление, списание и взаиморасчёты сетевого кэшбэка — всё это с эквайрингом.


## Слайс BL — свой счёт вызовов чужих служб, Coinlore и DefiLlama

Шипнуто 2026-11-20. Спека `docs/superpowers/specs/2026-11-20-quota-ledger-free-sources-design.md`,
план `docs/superpowers/plans/2026-11-20-quota-ledger-free-sources-bl.md`. **Решение владельца:
платных тарифов не берём** (вопрос о платной CoinPaprika висел с уборки BH). Слайс не добавляет
посетителю ни одной возможности — он закрывает то, из-за чего 19 ноября сайт лежал: своего
расхода мы не знали.

- **Корень беды.** Ни CoinGecko, ни CoinPaprika счётчика не отдают: про исчерпанный запас мы
  узнаём из текста отказа, то есть уже уперевшись в стену. Уборка BH сбила расход с 37 тыс./мес
  до 8 тыс. при запасе 20 тыс., но сбила **пришпиленным числом** (`detailCallBudget: 10`), которое
  не знает ни про остаток месяца, ни про то, сколько прочитали живые страницы.
- **Счёт — в единственной двери каждой службы** (`src/lib/quota/ledger.ts`, мост
  `count.ts`, установка `install.ts` из воркера и `src/instrumentation.ts`). Другого пути наружу
  у службы нет, поэтому забытый вызов мимо счёта не пройдёт — то же правило, которым BE дал
  калитке `canWrite` обязательный раздел. Считается **каждая попытка, ушедшая в сеть**, включая
  повторы и отказы: чужая сторона считает их тоже (её счётчик 19 ноября показал 20003 из 20000).
  Запрос, **не ушедший** в сеть (запрет после исчерпанного запаса), не считается — накрыто тестом.
- **Два счётчика и два окна, путать нельзя:** `bg` (прогоны) и `ui` (отрисовка страниц) × месяц и
  сутки. Сложи `bg` с `ui` в одно число — и дневной всплеск посетителей выглядел бы как
  перерасход прогонов. Чей вызов, говорит вызывающий (`scope`), а не догадка о среде: `cgGet`
  зовётся из обоих процессов.
- **Наше число — нижняя граница, и запас взят ниже настоящего** (16 000 из 20 000 у CoinPaprika):
  служба считает по адресу, то есть вместе с тем, чего мы не видим, а запись на пути посетителя
  **не ожидается** (`void countCall`) — разбор в `rate-gate.ts` прямо называет Redis на пути
  пользовательского графика лишней точкой отказа.
- **Нет Redis — дверь запираем фону, а не посетителю.** Прогон не идёт (`no_ledger`): он подождёт
  час, а запас считается месяцем. Посетитель читает как раньше — отказать ему значит показать
  пустую страницу. Эта асимметрия и есть «броня», о которой просил владелец.
- **Дефект, который поймал живой прогон, и он в самом расчёте.** Счётчик заводится в какой-то
  день, а не первого числа: 20 ноября он показал ноль истраченного при настоящем расходе больше
  двадцати тысяч. «Остаток ÷ сутки до конца месяца» выдал на таком счётчике **1090 вызовов за
  день вместо 400** — то есть бюджет сам нагонял расход и сжёг бы остаток за трое суток. Поэтому
  суточная доля — `min(ровная доля месяца, остаток ÷ сутки до конца)`: наверстывание и есть то,
  что жжёт запас, и оно же случилось бы после очистки Redis или суток простоя прогона.
- **Второй дефект того же прогона, и он тоньше первого.** Счётчик жил переменной модуля, а Next
  собирает серверный код **бандлами**: `instrumentation.ts` поставил его в своём экземпляре
  модуля, а маршрут графика считал в чужом — вызов, честно ушедший в CoinGecko (живой ответ 429),
  в расход не попал, то есть броня посетителям весь месяц считалась бы от нуля. Счётчик переехал
  на `globalThis` (тот же приём и по той же причине, что в `redis.ts` и `prisma.ts`), а установка
  печатает одну строку при старте: «счётчик не поставлен» и «служба молчит» — разные беды, и их
  надо различать глазом. После починки живой прогон дал `страницы 2` на один запрос графика —
  вызов и повтор после 429, оба чужая служба считает.
- **`detailCallBudget` больше не константа:** его выводит `runBudget` из остатка, брони и числа
  прогонов до конца суток; истрачен весь наш запас (`bg + ui ≥ budget`) — фон молчит совсем, даже
  не выбрав своей доли, и остаток до настоящего потолка принадлежит живым страницам. Живой прогон
  20 ноября: бюджет 24 вызова, обход обогатил 187 строк из списка, первая же подробность ответила
  «запас месяца исчерпан» (он у CoinPaprika действительно ещё не обновился), прогон перестал
  спрашивать подробности и записал причину; у следующего прогона бюджет стал 23.
- **Coinlore — бесплатный источник пар** (`src/lib/coinlore.ts`, прогон `15 2 * * *`): ключа нет,
  месячного запаса нет, предел — запрос в секунду. **`ExchangeMarket` была пуста у всех 581 биржи
  с начала проекта** (слайс AD это записал, наполнять её было нечем), и живой прогон завёл в ней
  **4701 строку** за 111 с: 108 бирж из 141 сошлись, 33 нет, 366 пар старше недели отброшены,
  2 сбоя пар; счётчик записал 111 вызовов.
  У 146 бирж появилось число пар, у 86 — штамп рынков; страницы бирж впервые показывают пары
  (`/en/exchanges/bitget` — 200 за 0,2 с).
- **Новых бирж Coinlore не заводит, и объём чужой строки не затирает.** Каталог и так наполняют
  два источника, и в базе уже лежат `gate` и `gateio`, `bybit_spot` и `bybit-spot`,
  `uniswap_v2` и `uniswap-v2` — одна биржа двумя строками; третий автор умножил бы это, а строке
  новой биржи нужны логотип и опознание, которых Coinlore не даёт (её id — число).
- **Опознание — по ключу, а не по похожести** (`matchExchange`): пришпиленный псевдоним
  (`coinbase` → `gdax`, тот же случай, что `directoryId` в AD) → точный `name_id` → единственное
  совпадение нормализованного ключа → единственное совпадение нормализованного имени → отказ.
  Неоднозначное имя — **отказ, а не выбор первого**: у Coinlore один `Uniswap` с 1140 парами, а
  в нашем каталоге ему отвечают **сорок** строк по сети и версии.
- **DefiLlama — бесплатная опора цены** (`src/lib/defillama.ts`): ключа нет, предела нет, в ответе
  цена, **тикер** и `confidence`. Опора нужна посеву рынков (слайс X) как защита от
  тикера-двойника; у шести монет её не было вовсе, и уборка AU доплатила за неё **ещё одним
  прогоном к CoinGecko**, то есть запасом главной страницы. Теперь опора берётся запасной, когда
  своего свежего снимка нет, одним запросом на прогон; тикер сверяется (ключ не на ту монету
  опорой быть не может), доверие ниже 0,9 опорой не считается. Своей цены в карточку служба не
  пишет и в индекс не идёт. **Попутно закрылся спор, который ждал решения владельца с уборки AV:**
  DefiLlama отдаёт HDX по **0,00578 $** против 338 $ у Gate — охранник был прав, под тикером
  `HDX` там другой актив.
- **Мониторинг не делает ни одного запроса наружу.** Раздел «Запас чужих служб» в ночном отчёте
  читает только наши счётчики; правило AA сохранено — строка печатается лишь у службы, где
  истрачено больше половины запаса или прогноз выше запаса, иначе одна строка «запасы в норме».
  Прогноз выше запаса — строка с **датой стены**. Руками: `npx tsx scripts/quota-report.ts`.
- **Демо-ключ CoinGecko брать нельзя, и это решение, а не умолчание:** он ставит потолок 10 тыс.
  вызовов в месяц, а фоновый расход уже ≈390 в сутки (≈11,7 тыс./мес); у вызовов без ключа
  месячного потолка нет вовсе, ограничена только частота. Ключ сделал бы хуже.
- **Ключ CryptoCompare (100 тыс./мес бесплатно) не заводили:** нужна регистрация руками на почту
  владельца, а Coinlore с DefiLlama закрывают ту же нужду без неё. Реестр служб
  (`QUOTA_SERVICES`) готов принять ещё одну.
- **Найдено живым прогоном, не наш код:** `litecoinspace.org` отвечает нашему адресу Cloudflare
  525 (сбой их источника) — отсюда `rpc_unreachable` у карточки Litecoin **и** 434 ответа 503 на
  `/exchange-api/health` за восемь часов: служба заявок обмена читает комиссию LTC через ту же
  Esplora и честно жалуется («цена сети не читается 397 мин»). Наш читатель прав, прежние числа
  карточки на месте. Замены не нашлось: Trezor Blockbook отдаёт 403, `litecoin.atomicwallet.io`
  отвечает, но это Blockbook, а не Esplora — другой транспорт, и заводить его ради одной монеты в
  этом слайсе не стали.
- **Чего в слайсе нет намеренно:** слияния двойных строк каталога (`gate`/`gateio` — отдельная
  работа с решением, какая строка главная); счётчика, согласованного между вебом и воркером до
  единицы (запись на пути посетителя не ожидается, значит число — нижняя граница, и точного счёта
  чужая служба всё равно не покажет); ограничения **посетителя** по запасу — кончился запас,
  страница отдаётся числами из базы со своим штампом времени, как уже делает `exchange-fresh`.

## Слайс BK — маршрут A→B: интересы, места по пути, подсказка за 1–2 км

Шипнуто 2026-11-20. Спека `docs/superpowers/specs/2026-11-20-route-interests-stops-design.md`,
план `docs/superpowers/plans/2026-11-20-route-interests-stops-bk.md`. ТЗ 4.4 целиком и
**первый слайс, который связывает навигатор с данными мерчантов**: BB завёл паспорт, BC —
цену и остаток, BD — ставки кэшбэка, BG — акции, но человек в дороге их не видел.

- **Живые адреса:** панель «По пути» в карточке точки навигатора (`/{locale}/crypto-map`,
  страница «Карта», под сводкой маршрута) и под картой, когда карточка закрыта; раздел
  «Интересы и маршруты» (`#interests`) в `/{locale}/cabinet`; `POST /api/crypto-map/along-route`.
- **Данные:** `UserInterest` (userId × ключ, `LIKE|DISLIKE`, @@unique), поля
  `User.routeCorridorMeters` (1500) и `User.routeAlertMeters` (1500); миграция
  `20261120060000_route_interests`.
- **Нового источника мест нет.** Места по пути берутся из того же фида — зеркало BTC Map,
  наши точки, финтех, — то есть это **крипто-принимающие** заправки и кафе, а не все
  подряд: общей базы POI у нас нет (Overpass насыщен месяцами), и обещать «все заправки по
  пути» значило бы врать. На экране это сказано строкой.
- **Ось интересов — пять ключей в коде** (`src/lib/interests.ts`: fuel, food, lodging,
  shop, cash), как лист проверок в AP и лестница BD. `shop` — **падающий остаток** слоя
  «магазин»: категория зеркала приходит свободным текстом из тегов OSM, и место, не
  попавшее ни в одно правило, честнее показать магазином, чем потерять.
- **У своей точки вид заведения по названию предприятия не угадывается** (поймано живым
  прогоном): в `Poi.category` у неё стоит **название компании**, а `CompanyPoint.type`
  знает только SHOP/ATM/POS/SALES_OFFICE. Предприятие «Benzina s.r.o.», торгующее одеждой,
  стало бы заправкой, а наша кофейня «Coffee & Co» — едой по совпадению слов. Поэтому своя
  точка это «магазин», кроме банкомата, и своего поля вида мы не заводили.
- **Молчание — это все пять интересов, а не ни одного** (`activeInterests`): человек,
  впервые строящий маршрут, ещё ничего о себе не сказал. Любой «нравится» сужает набор,
  «не нравится» вычитается всегда и сильнее «нравится». **Отметка не убирает булавку с
  карты** — карта показывает действительность; «не нравится» действует на список по пути
  и на голос.
- **Два числа человека:** коридор (200–10 000 м) и за сколько предупредить (500–5000 м).
  Это та часть «настройки радиуса» из ТЗ, которую мы делаем честно: **гео-баннера и
  фоновой геолокации нет** (решение BG), «привычных мест» в данных нет вовсе.
- **Отмеченная точка — напоминание, а не крюк.** Прокладывать маршрут через выбранные
  места значило бы менять длину, время и все манёвры, а каждый пересчёт обнулял бы
  подсказки ведения. На экране стоит «300 м в стороне, через 42 км», а не «+6 минут».
- **Отметки живут в браузере** (`localStorage`, ключ — цель маршрута): это поездка, а не
  коллекция, а навигатор нарочно работает без входа — таблица отдала бы отметки только
  вошедшим. Перезагрузка посреди дороги их не теряет (проверено живым прогоном).
- **Голос — один раз на точку за поездку**, порог `max(настройка, скорость × 60 с)`:
  на 110 км/ч полтора километра это 49 секунд, и фраза должна прозвучать до поворота.
  Проехал мимо — молчим, догонять поздно. **Кэшбэк в голос не идёт** (он на экране, а за
  рулём фраза должна быть короткой); заблокированного экрана у нас нет и мы его не обещаем.
- **Цена — только при фильтре по товару.** Литр бензина в наших данных существует только
  как `ProductOffer` с паспортом; «средняя цена по магазину» была бы выдумкой. При
  `?product=<slug>` список сужается до полок с товаром — ровно как фид карты в BC (зеркало
  и финтех о товарах не знают), и тогда сравнение «через 100 км или через 150» идёт по
  настоящей цене. Без товара сравниваются кэшбэк и крюк. Ставка товара старше ставки
  предприятия (`effectiveCashback`).
- **Порядок — по расстоянию вдоль маршрута:** это и есть сравнение из ТЗ, отдельной
  таблицы оно не требует. Потолок 40 строк, остаток назван вслух («ещё N по пути»),
  коснулись потолка выборки — сказано тоже.
- **Геометрия — чистый модуль** (`route-corridor.ts`): прореживание линии (250 м),
  прямоугольники кусков по 25 км с запасом на коридор (не один bbox на весь маршрут:
  Прага–Берлин это 300 × 300 км чужих точек), проекция «где по пути и насколько в
  стороне». Кусков не больше 48 — маршрут длиннее просто даёт куски крупнее, точный отбор
  всё равно в коде, поэтому молчаливого обрезания нет.
- **У транспорта остановок по пути нет** (человек в вагоне никуда не свернёт), маршрут
  короче 500 м панели не имеет, сбой чтения и «ничего по пути» — **разные** состояния,
  ответ лежит в Redis 10 минут по ключу линии, интересов, коридора и товара.
- **Дефект, который поймал только живой прогон:** панель стояла под картой, в блоке
  `!selected`, — а обычный путь человека это «нажал точку → карточка открыта → Маршрут
  сюда», и панели он не видел вовсе. Теперь узел собирается один раз и уезжает **в
  карточку точки**, рядом с остальным управлением маршрутом (правило AI), а под картой
  рисуется только когда карточка закрыта. Там же поймано «через 0 m» у места в начале
  пути (стало «в начале») и обрезанная строка подробностей.
- **Живой прогон 20 ноября** (временные запись, предприятие, точка, товар с ценой и
  полкой — всё убрано за собой): маршрут по Праге 5,9 км → 40 мест из 59, у гостя
  умолчания (коридор 1500, подсказка 1500); у вошедшего с «нравится: топливо, еда» и
  коридором 400 м — 4 места; своя точка в 836 м от линии дала кэшбэк 3 % («на всё»), а с
  фильтром по товару — **одну** строку с ценой 36,9 CZK/л и ставкой товара 5 %; транспорт
  и короткий маршрут отдают пусто, негодное тело — 400; на экране 390 px по-русски панель
  в карточке, отметка держится после перезагрузки, горизонтальной прокрутки нет.
- **Чего в слайсе нет намеренно:** крюк через отмеченную точку (многоточечный маршрут),
  гео-баннер на заблокированном экране и радиус вокруг «привычных мест» (нет фоновой
  геолокации), цена без товара, отдельная рассылка акций на маршруте (лимиты BG уже
  считают её), сохранённые маршруты.

## Уборка BH — список монет, исчерпанная квота CoinPaprika, сроки у чужих вызовов

Шипнуто 2026-11-19 вечером. Спеки нет: владелец заметил глазом, что «в разделе
коинс пропали монеты, нет биткойна», и попросил проверить сайт целиком.
Коммиты `4fec178`, `c6d57e5`, `97a6abf`. Три дефекта, и ни один не был виден в
коде — все три нашлись чтением живых прогонов и живым замером страниц.

**Главная отдавала половину списка, и это была не случайность.** Снимок списка
состоит из **двух половин с разным сроком жизни**: категория layer-1 (`topList`,
15 минут) и монеты, заведённые руками (`adminAddedList`, час). Читатель отдавал
любую уцелевшую (`l1.length > 0 || admin.length > 0`), поэтому достаточно было
одного 402 от CoinGecko, чтобы основная половина истекла, а вторая осталась: в
18:35–18:50 главная показывала 27 монет без биткойна и эфира, с разорванной
нумерацией и без строки BTC в бегущей строке. 429 у CoinGecko не редкость, а
будни — лимит бесплатного тарифа считается **по IP и общий у веба с воркером**,
за сутки их было 9, за 10 ноября 45. Теперь снимок годен только целиком, иначе
читается база (там снимки всех монет от последнего удачного прогона), а **пустая
основная половина считается сорванным чтением**: в категории layer-1 пустого
рынка не бывает; пустая половина заведённых руками — законный ответ (их может
не быть). Запасной путь отсекает снимки **старше шести часов** (порог
закреплённой строки из AW): в базе лежат и монеты, выпавшие из категории, их
цену не обновляет никто, и самой старой на живом проде было 680 часов. Прогон
цен больше не пишет пустой список: записанный пустым снимок читатель счёл бы
годным — та же дыра с другой стороны. Проверено живым удалением ключа Redis:
страница собралась из базы, 138 монет с биткойном.

**CoinPaprika исчерпала запас месяца, и из-за этого падал весь сайт.** Живой
запрос: `402 {"error":"This plan has 20000 monthly requests limit, your requests
rate is: 20003"}` на **любой** путь. Страница биржи зовёт подробности при
отрисовке, 402 считался «приходи позже» и повторялся через 10 и 30 секунд —
`/en/exchanges/matcha_base` отдавался **50,2 секунды** живым замером. Обход
Facebook-бота (`57.141.20.x`) по двенадцати языкам разом догонял веб до 800 МБ,
pm2 перезапускал его по памяти (17:03, 17:34, 18:36 — и так 15 раз за сутки), и
в каждое такое окно **все** посетители получали 502, а страницы бирж — 504.
Четыре границы, каждая на своём уровне: служба различает два 402 **по телу
ответа** (счётчик меньше предела — частота, повторяем; счётчик достиг предела —
месяц кончился, повтор бессмыслен) и после исчерпанного запаса **шесть часов не
звонит вовсе** (`CpQuotaBlockedError`, запас проверяется сам — звонок раз в
шесть часов стоит дешевле, чем ручное снятие); у страницы **срок три секунды**
(числа из базы у неё уже есть, прецедент — рельс пожертвований); **один запрос
на одну биржу** (двенадцать языков одной страницы — один вопрос, а не
двенадцать); и расписание прогона считается **от запаса месяца, а не от
частоты** — было два прогона в час по 26 запросов (37 тыс. в месяц против
запаса 20 тыс.), стало один по 11 (≈8 тыс.), при старте воркера прогон не
зовётся (его ответы ложатся в базу, а воркер перезапускается по нескольку раз в
день — 14 раз за сутки). После правки: 50,2 с → 0,29 с; 72 страницы бирж в
двенадцати языках разом — RSS 505 МБ, все ответы 200. Предел памяти веба поднят
с 768 МБ до 1 ГБ (перезапуск по памяти — это окно 502 для всех, а на машине
свободно 5,4 ГБ); запускать по-прежнему только через
`env -u max_memory_restart`.

**У чужих вызовов не было сроков вовсе.** `fetch` своего срока не имеет, а
страницу монеты, страницу биржи и маршрут графика рисует запрос в чужую службу:
замолчавшая служба держала бы отрисовку столько, сколько молчит — хуже, чем
конечные повторы CoinPaprika. Сроки появились у клиентов CoinGecko (15 с в
фоне, 6 с при отрисовке), CoinPaprika (10 с), коннекторов бирж и Binance (8 с),
Telegram из серверных действий (8 с) и ряда свечей обмена (8 с). У читателей
сетей (`json-rpc`, 8 с), новостей, индекса страха, табло, пожертвований и
Википедии сроки были и раньше. Граница — `tests/outbound-timeouts.test.ts`:
модуль с запросом наружу (прямым или через внедрённый `fetchImpl`) обязан нести
срок, иначе тест называет файл.

**Что проверено и оказалось в порядке:** все 11 прогонов свежие; у 55 карточек
факты и выпуск читаются (честные `supply_unsupported` ×19); на табло рынков
**все десять инструментов, включая платину и палладий** — правка AZ («очередь по
нашему спросу») работает; 24 публичные страницы отдают 200 за 0,1–1,6 с, вход и
кабинет — 307 на `/login`; база 1,2 ГБ, ночные копии идут (710 МБ, 19 ноября
03:05), диск 22 %, сертификат до 14 февраля.

**Три класса шума в логе nginx, которые не дефекты** (20 % ответов — 404, и это
нормально): `/exchange-api/book/TAL-USDT/stream` ×276 — у TAL нет рынка на
Binance, служба заявок честно отвечает 404, а фронт DEX сам растягивает
повторы до десяти минут (его код это прямо описывает); `/` ×90 — сканеры,
стучащие по IP с чужим `Host`, их забирает default-сервер nginx; `/.env`,
`/.git/config` — обычные боты.

**Найдено попутно, не починено (мелочь, но записано):**
`Exchange.fetchedAt` **свежестью каталога не является** — прогон CoinGecko в
ветке `update` его не пишет, а прогон CoinPaprika не пишет вовсе, поэтому
`max(fetchedAt)` = 16 ноября (день появления последней новой биржи). Строить на
нём проверку в ночном отчёте нельзя; чтобы отчёт видел замолчавшую CoinPaprika,
нужно писать факт отдельно.

**Ждёт решения владельца, не кода:** платный тариф CoinPaprika (сейчас
подробности бирж обновляются ~11 запросами в час вместо 52 — каталог из 581
биржи обходится за двое суток, и это нормально, но следующий месяц снова
кончится, если страницы будут читать много); спор цены у HydraDX и Neutron
(Gate отдаёт `HDX/USDT` по 338 $ — другой актив под тем же тикером); поднимать
ли потолок рассылки акций с одной в сутки до пяти; и на машине с 7 дней висит
`vite --port 5181` от репозитория DEX (583 МБ) — похоже, забытый сервер
разработки из прежней сессии, сам он ничему в проде не служит.

## Уборка BJ — отчёт видит замолчавшую CoinPaprika, исчезнувшая монета больше не стоит вызова

Шипнуто 2026-11-19 ночью, сразу за BH. Спеки нет: три пункта долга, названные в
отчёте того же дня, по порядку.

**Ночной отчёт не увидел бы, что CoinPaprika замолчала.** Отчёт мерит прогоны по
возрасту того, что каждый пишет, — журнала запусков в проекте нет. У обхода
каталога бирж такого следа **не существует**: строки `Exchange` трогает и прогон
CoinGecko (его `updatedAt` свеж всегда), `fetchedAt` в ветке правки не пишется
вовсе, а `marketsFetchedAt` пусто у всех 581 бирж — подробности CoinPaprika
рынков так и не отдали ни разу (`ExchangeMarket` пуста, как записал слайс AD).
Поэтому прогон теперь **пишет факт о себе сам**: `src/lib/sync/run-state.ts`,
ключ Redis `run:coinpaprika`, TTL месяц; таблицу под это не заводили — одна
проверка не стоит своей таблицы. Решения, которые стоит помнить:
- **Два часа хранятся отдельно, и путать их нельзя:** `okAt` — когда прогон
  прошёл до конца, `quotaAt` — когда служба отказала по исчерпанному запасу.
  Отказ по запасу прежний удачный час **не затирает**: по первому мерится
  свежесть, второй объясняет тишину.
- **Исчерпанный запас — состояние службы, а не замолчавший прогон.** При нём
  прогон из списка свежести **выпадает вовсе**, а в отчёте появляется раздел
  «Чужие службы» со своей строкой («запас исчерпан 3 ч, последняя удачная
  выборка 14 ч назад»). Строка «прогон замолчал» каждую ночь до обновления
  месячного запаса приучила бы не читать отчёт целиком — правило слайса AA.
- **Сбой записи факта прогон не роняет** (прецедент `logCompanyAction`), а
  негодная или пропавшая запись читается как «не записал ничего» — отчёт говорит
  это прямо, а не молчит.
- Обход каталога считает **подробности, на которые служба ответила**
  (`detailsOk`), отдельно от попыток. `fetchDetail` молчание службы превращает в
  `null` (не повод валить обход), и строка лога «10 details» одинаково выглядела
  при десяти ответах и при десяти отказах. **Новый счётчик немедленно вскрыл
  дефект, из-за которого вся правка была бы напрасной:** живой прогон 22:25 дал
  `0/10 details` — список бирж отвечал 200, а подробности **всем десяти**
  отвечали 402 «запас месяца исчерпан» (20003 из 20000), `fetchDetail` этот
  отказ проглатывал как «у биржи нет данных», и прогон записывал о себе `ok`.
  То есть отчёт по-прежнему сказал бы, что служба здорова. Теперь отказ по
  запасу **не тонет**: `isCpQuotaError` отличает отказ всей службе от отказа по
  одной бирже, `fetchDetail` его перебрасывает, обход перестаёт спрашивать
  подробности (спрашивать о следующей бирже бессмысленно — отказ не про неё),
  но **числа из списка пишет всем** — они пришли одним запросом и уже у нас,
  иначе объёмы 580 бирж стояли бы ветхими до обновления запаса. Прогон с таким
  исходом записывает `quota`, а не `ok`: `pairsCount` и рынки не обновятся ни у
  кого.
- **Запас месяца действительно исчерпан** (живой запрос 19 ноября: 20003 из
  20000), и к 22:30 402 отвечал уже и список. То есть каталог бирж обновляться
  не будет до обновления запаса — это и есть то решение владельца о платном
  тарифе, которое ждёт с уборки BH, а не наш дефект. Отчёт теперь говорит это
  словами, а не молчит.

**Монета, которой нет в каталоге источника, стоила по вызову за прогон вечно.**
`coinex-token` (CET) с 11 ноября отвечала `404 coin not found`, и каждый прогон
метаданных (при старте воркера и в `30 3 * * *`) тратил на неё вызов; лимит
бесплатного тарифа CoinGecko считается по адресу и общий у веба с воркером, то
есть вызов отбирался у живых посетителей. Теперь 404 — **приговор каталога, а не
сбой связи**: монета скрывается (`isActive = false`), и обход её больше не
видит. Охранник важнее самого правила: **скрываем только ту, которой и цены
никто не пишет** (нет снимка свежее семидневного окна). Монета из сотни
категории layer-1 получает цену каждые десять минут — её 404 означал бы сбой на
стороне службы, и этот путь её не тронет никогда; 429 не скрывает ничего вовсе
(это про частоту, а не про существование); без проверки цены 404 остаётся
обычным сбоем — не зная, жив ли ключ, монету не скрываем. Скрытие обратимо из
админки (`toggleCoinActive`). Живой прогон: `retired=1`, `failed=0` впервые за
неделю, в каталоге 201 активная монета.

**Забытый сервер разработки снят.** С 12 ноября на машине висел
`vite --port 5181` репозитория обмена (583 МБ) — остаток прежней сессии, проду
он не служил.

**Проверено живым прогоном 19 ноября:** отчёт на пустом факте сказал «каталог
бирж (CoinPaprika): не записал ничего»; настоящий прогон в 22:25 записал `ok` и
`0/10 details`; настоящий отказ службы был опознан (`CpHttpError`,
`quotaExhausted`), записан как `quota`, и отчёт сказал «Чужие службы •
CoinPaprika: запас исчерпан 0 мин назад, последняя удачная выборка 6 мин назад»,
оставив в списке свежести 11 прогонов вместо 12 — одна причина вместо двух строк
об одном; прогон метаданных скрыл `coinex-token`, впервые дал `failed=0` и в
каталоге осталось 201 активная монета; три живые страницы отдают 200 за
0,2–0,44 с.

## Слайс BI — портал поставщика и автозаказ

Шипнуто 2026-11-19. Спека `docs/superpowers/specs/2026-11-19-supplier-portal-autoorder-design.md`,
план `docs/superpowers/plans/2026-11-19-supplier-portal-autoorder-bi.md`. Седьмой слайс
линии мерчантов (ТЗ 6.7 и 11.2). BC дал склады, остатки и движения, но у прихода не было
**откуда**: поставщика в данных не существовало, «будет во вторник» жило голосом, а
кончившийся на полке товар не звал никого.

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/supply` (заказы, поставщики, пороги
  автозаказа и — у поставщика — «Заказы нам») и `/{locale}/cabinet/companies/[id]/supply/[orderId]`;
  ссылка «Поставки» в полосе разделов по праву `supply`.
- **Данные:** `Supplier`, `SupplyOrder`, `SupplyOrderLine`, `ReorderRule`,
  `StockMovement.supplyLineId`; миграция `20261119220000_supplier_portal`.
- **Поставщик — не третий вид учётной записи.** Записей у нас две: человек и предприятие;
  третья означала бы свою регистрацию, свой сброс пароля и свою модерацию. Поставщик,
  который сам есть предприятие платформы, портал уже имеет — это его собственный кабинет;
  остальные живут записью-контактом, и кнопки «портал» у них нет (обманка хуже отказа,
  правило BE). Приглашения поставщика ссылкой нет: приглашённый заводил бы `Company` мимо
  очереди AN и надзора AR.
- **Заказ — документ, а не платёж:** цена справочная, сумма считается на экране, под ней
  строка «оплата проходит вне платформы». Ни счёта, ни долга, ни взаиморасчётов в данных
  нет — денежной логики линия не заводит.
- **Остаток меняет только приёмка покупателя.** Поставщик, нажавший «отгружено», сообщает
  факт, а не пополняет чужой склад. Приём идёт построчно (недовоз — обычное дело), по всем
  строкам принято — заказ закрывается сам, раньше его закрывает человек с причиной.
  `applyDeltas` вынесена из `src/app/actions/warehouses.ts` в `src/lib/warehouse/apply.ts`
  и зовётся обеими дверями: у остатка один автор (прецедент `editorCompany` в BC), а
  движение несёт `supplyLineId` — иначе через месяц не ответить, откуда взялся приход.
- **Автозаказ формирует черновик, а не заказ** (`runReorderSweep()`, воркер `30 5 * * *`):
  ТЗ говорит «система формирует заявку», а отправка — обещание купить, и его автором
  должен быть человек. Поставщик у правила обязателен (`supplier_required`): правило без
  адресата это сигнал, а сигналов мы не шлём. Запас в пути считается наравне с остатком, и
  незакрытый заказ по паре «склад × товар» гасит прогон целиком — без этого за неделю
  молчания кладовщика лежало бы семь одинаковых черновиков. Строки правил одного
  поставщика группируются в один черновик.
- **Накладная — приватный файл** (`SUPPLY_DOCS_ROOT`, `/var/www/trientes-private/supply`,
  отдача `GET /api/supply-doc/[orderId]/[name]` с проверкой членства в одном из двух
  предприятий сделки). Схема имени и белый список взяты у вложений AO **импортом**, а не
  копией; svg в список не входит. **При переносе на другую машину каталог надо
  воссоздать**, как `trientes-uploads` и корень вложений дел.
- **Раздел прав восьмой — `supply`.** Не `warehouses`: кладовщик, которому поручено вести
  приход на полку, не должен заказывать у поставщика — заказ это обещание заплатить (тот
  же мотив, которым BE отделил `pricing`). Участок сужает заказы по складу, но не
  поставщиков: поставщик принадлежит предприятию целиком. Листинга внутренняя работа не
  требует, но **отправка заказа предприятию платформы требует** — иначе кто угодно, едва
  зарегистрировавшись, писал бы чужим предприятиям.
- **Три дефекта, которые поймал только живой прогон, все починены:**
  1. **Заказ внешнему поставщику был тупиком.** У поставщика без портала второй стороны не
     существует вовсе, значит «подтвердить» и «отгружено» нажать некому — заказ замирал на
     «отправлено» навсегда, и товар с него не попадал на полку никогда, хотя спека прямо
     обещает «он сам ведёт его статусы». Теперь `canTransition` принимает `hasPortal`, и
     при `false` ходы поставщика разрешены покупателю — со своими словами на кнопках
     («Зафиксировать дату поставщика», «Отметить как отправлено поставщиком») и строкой,
     объясняющей, почему эти кнопки у него; уведомление в этом случае не шлётся (обе
     стороны — одни и те же люди). Отказ остался ходом портала: отказ внешнего поставщика
     покупатель записывает отменой с причиной — двух путей к одному факту не заводим.
  2. **Поле даты у поставщика было без подписи вовсе** — на экране пустой прямоугольник
     рядом с кнопкой, тогда как поле приёмки подписано («Принять, до 8»).
  3. **В журнале предприятия стоял cuid заказа** вместо имени второй стороны: строка «кто,
     что и когда» должна читаться рассказом (тот же дефект, что cuid предприятия в
     заголовке дела — живой прогон BB).
- **Попутно русские слова:** раздел звался в полосе «Поставка», а на своей странице
  «Закупки» — теперь везде «Поставки»; «ночной запуск создает заказ на покупку» стало
  «ночной прогон создаёт черновик заказа поставщику».
- **Живой прогон 19 ноября** (два временных предприятия — покупатель и поставщик с
  порталом, кладовщик с участком из одной точки, внешний поставщик, товар, две полки и
  центральный склад; всё убрано за собой): отправка без строк отвергнута вслух, повтор
  того же товара строкой — тоже; заказ порталу прошёл цепочку отправка → подтверждение
  срока поставщиком (две разные даты рядом: «вы запросили 24-го», «поставщик подтвердил
  25-е») → накладная pdf от поставщика → «отгружено» → приём 12 из 20 (остаток полки 12,
  движение `RECEIPT` с `supplyLineId`, паспорт товара показал «В наличии» и точку) →
  попытка принять 9 при остатке 8 отвергнута → закрытие недовоза с причиной; отказ без
  причины отвергнут вслух, с причиной — закрыл заказ и показал её покупателю; кладовщик с
  `VIEW` увидел заказы своей точки без единой кнопки («просматривать, но не действовать»),
  заказ на чужую полку по прямой ссылке отдал 404, а в его форме склад вне участка не
  предлагается вовсе; правило автозаказа отвергло «пополнить до», равное порогу, и
  завелось на 20 → 50; прогон создал черновик ровно на 38 (50 − 12 на полке), повторный
  прогон промолчал (`skippedOpenOrder: 1`), а после отказа поставщика — снова завёл;
  снаружи накладная отдала 401 без сеанса и 400 на имя с выходом из каталога, загрузка без
  сеанса — 401; на экране 390 px горизонтальной прокрутки нет.
- **Чего в слайсе нет намеренно:** оплата, счёт и долг (эквайринга нет); автоматическая
  отправка заказа; приглашение поставщика ссылкой; партии, серийные номера и срок
  годности; конструктор правил «если — то» (ТЗ 6.7 — ждёт продаж); открытый API и EDI
  (нужна вторая сторона, умеющая их читать); задача кладовщику на пополнение вместо
  черновика (черновик адресован тому, кто вправе заказать, а задача — тому, кто носит
  коробки).

## Слайс BM — кабинет предприятия: карточка вместо формы, плитки разделов, лестница товара

Шипнуто 2026-11-20. Спека `docs/superpowers/specs/2026-11-20-merchant-cabinet-card-tiles-design.md`,
план `docs/superpowers/plans/2026-11-20-merchant-cabinet-card-tiles-bm.md`. Просьба владельца
голосом: «наведём порядок в кабинете, в разделе компания». Восемь слайсов линии мерчантов
добавляли по разделу, и страница предприятия стала всегда открытой формой из четырнадцати
полей с лентой пилюль под ней.

- **Живые адреса:** `/{locale}/cabinet/companies/[id]` — карточка (форма только при
  `?edit=1`), `/{locale}/cabinet/companies/[id]/g/[group]` — три группы плиток («Витрина»,
  «Хозяйство», «Команда и порядок»), раздел «Правка карточки» в деле очереди `companies`.
- **Данные:** `CompanyRevision` (набор изменений и документы в JSONB, статус, причина
  отказа), `CaseSubjectType += COMPANY_REVISION`; миграции `20261120090000_company_revision`
  и `…091000_company_revision_case_kind`.
- **Решение владельца по модерации:** правка карточки залистованного предприятия **на
  витрине не появляется**, пока модератор её не одобрил. Поэтому поля делятся на три класса
  по вреду для покупателя (тот же принцип, что `point-edit.ts` и `coin-card-risk.ts`):
  свободные (`description`, `logoUrl`) пишутся сразу; модерируемые (витринное имя, связь,
  адрес по частям) ложатся в `CompanyRevision`; **документальный только `legalName`** —
  юридическое лицо подтверждается бумагой, и правка его текстовым полем означала бы, что
  одобренную проверку можно переписать на другое лицо. Телефон в документальный класс не
  кладём: заставлять присылать устав за смену телефона значит, что телефон никто не поправит.
- **Выводимый адрес не правится напрямую** (`address` — строка «улица дом, индекс город,
  страна»): он пересчитывается при одобрении правки, у выводимого поля один источник.
- **Пока предприятие не одобрено, правки идут сразу** (`PENDING`/`REJECTED`): на витрине нет
  ничего, что надо защищать, а заявитель обязан дозаполнить то, что у него же на проверке.
- **Одна ждущая правка на предприятие:** новая гасит прежнюю неодобренную (прецедент — просьба
  о сбросе пароля гасит прежние ссылки). Две ждущие означали бы, что модератор одобряет
  изменения в порядке, которого никто не выбирал.
- **Своей очереди у правки нет:** `COMPANY_REVISION` живёт в очереди `companies` (прецедент —
  `products` держит `PRODUCT_CLAIM` и `PRODUCT_REPORT` одной плиткой), новых прав не
  появилось. Срок 5 рабочих дней, лист из четырёх пунктов.
- **Верификация переехала строкой в карточку**, отдельной секции KYB снизу больше нет: форма
  документов показывается только владельцу и только при `kybStatus !== APPROVED`. Пройденная
  проверка — факт, а не задание. **Попутно закрылась дыра BE:** список поданных документов
  видел любой член команды.
- **Плиточный язык не изобретался** — `ADMIN_TILE`/`ADMIN_COLUMN`/`ADMIN_BUTTON` из
  `src/lib/admin-ui.ts`, тот же модуль, которым сделаны очереди `/admin/queues` в AN: своя
  копия правил вида в проекте уже однажды отставала (список локалей, уборка AU). Карта групп
  и плиток — `src/lib/cabinet/company-nav.ts`, плитка видна только при праве на раздел.
- **Тип точки выбирается плитками** (шесть типов), а не шестью пилюлями высотой 28 px — та же
  жалоба и то же лечение, что в AN («пальцем в слово не попасть»).
- **Лестница товара — шесть ступеней** (`src/lib/products/ladder.ts`): паспорт → предложение →
  где продаётся → кэшбэк → акция → поставка. Это **указатель, а не калитка**: все формы
  остаются доступными, а заблокированная ступень **говорит почему** («сначала цена, потом
  кэшбэк») — правило BG («кнопка гасла без объяснения» было дефектом) и BI («обманка хуже
  отказа»). Лестница одна для онлайна и для полки: различие прячется внутри ступени «где
  продаётся», две лестницы разошлись бы.
- **Телефон проверяется тестом, а не на глаз:** `tests/e2e/cabinet-no-hscroll.spec.ts` требует
  `scrollWidth <= clientWidth` на ширинах 320 и 390 у каждого экрана кабинета предприятия;
  `overflow-x: clip` на колонке — последняя защита, а не лечение причины.
- **`<ViewTransition>` не взяли:** она требует React 19.3, в проекте 19.2.4 (проверено
  `'ViewTransition' in require('react')`); поднимать React ради перехода в одном слайсе —
  отдельное решение владельца.
- **Живой прогон 20 ноября** (временное предприятие, убрано за собой): правка витринного имени
  и города дала «на проверке: 2 изменения» с было → стало, витрина при этом показывала
  прежнее; дело прошло лист из четырёх пунктов, проверил и утвердил разные люди; одобрение
  применило изменения и пересчитало выводимый адрес.
- **Чего в слайсе нет намеренно:** своей очереди и своего права для правок профиля; кнопки
  «отозвать правку» (новая гасит прежнюю — второй путь к тому же состоянию); истории правок
  профиля отдельной таблицей (`CompanyActionLog` из BE уже пишет «кто и когда»); машинного
  перевода описания предприятия (решение BB).

## Слайс BN — режим работы, вид заведения, политика возврата

Шипнуто 2026-11-20. Спека `docs/superpowers/specs/2026-11-20-store-hours-category-returns-design.md`,
план `docs/superpowers/plans/2026-11-20-store-hours-category-returns-bn.md`. Закрывает ТЗ § 3.1 —
содержание карточки магазина. Модуль «карточка магазина и витрина» ТЗ называет **базовым и
обязательным**, а восемь слайсов линии пристраивали к нему разделы, ни разу не дочитав сам
список обязательных полей.

- **Живые адреса:** `/{locale}/companies/[id]` (вид заведения, тип магазина, политика возврата,
  состояние и расписание у каждой точки), карточка точки в навигаторе («Открыто сейчас · до
  18:00» и неделя), `/{locale}/product/[slug]` (строка возврата в «Где взять»), форма точки и
  карточка предприятия в кабинете.
- **Данные:** `CompanyPoint.{hours Json?, timezone, category}`, `Company.{category, returnPolicy,
  returnDays}`; миграция `20261120140000_store_hours_category_returns`.
- **Часов нельзя было задать вовсе.** Поле `openingHours` живёт с фазы 10, но **форма точки его
  не показывала** — заполнялось оно только заявкой на точку зеркала BTC Map (AY), где приходит
  текстом из тегов OSM. Теперь расписание структурное (семь дней × до двух промежутков, или
  «круглосуточно», или «закрыто»): на строке нельзя ответить на единственный вопрос, который
  человек задаёт расписанию, — «открыто ли сейчас».
- **Синтаксис OSM не разбираем и не пишем:** в нём `PH`, `off`, `sunrise`, месяцы и
  `week 1-53/2`, а частичный разбор ответит «закрыто» у открытого места. У точки зеркала
  остаётся прежний текст как есть, без состояния. Старое поле не удалено — это всё, что мы о
  тех часах знаем.
- **Часовой пояс обязателен, иначе «открыто сейчас» — гадание.** Сервер стоит в UTC, браузер
  покупателя — в его поясе, и ни один из них не пояс магазина (ту же причину BF назвал, отказав
  сроку «к 18:00»). Список зон берётся у платформы (`Intl.supportedValuesOf`), а не своей
  таблицей, которая отстала бы от переводов летнего времени; подстановка — по стране, и только
  у однопоясной (`src/lib/timezones.ts`; Португалии, Испании, Новой Зеландии, Чили и Эквадора
  там нет — у них острова со своим поясом). **Пояса нет — расписание видно, состояние не
  показывается вовсе:** неверное «закрыто» отправит человека мимо открытой двери. По
  координатам пояс не выводим: поиска по границам зон в платформе нет.
- **Имя зоны приводится к тому, которое знает платформа** (`canonicalTimezone`): у зоны бывает
  два имени (`Europe/Kyiv` и `Europe/Kiev`, `Asia/Kolkata` и `Asia/Calcutta`), оба рабочие, но в
  списке лежит одно — и подставленное второе не нашлось бы в выпадающем списке. Поймано тестом,
  а не глазом.
- **Промежуток через полночь принадлежит дню, в котором начался:** бар до двух ночи в два часа
  ночи **открыт**. «Откроется в» ищется вперёд не больше семи дней; «закроется в» показывается
  только внутри текущего промежутка (в обед «до 13:00» было бы обещанием, которого расписание
  не даёт); у круглосуточного дня часа закрытия нет вовсе.
- **Семь закрытых дней — не «закрыто навсегда», а расписание, из которого ничего не следует:**
  точка стоит на карте, и постоянное «закрыто» было бы либо ложью, либо бессмыслицей. Такое
  расписание отвергается вслух (`hours_empty`), а если оно всё же в базе — состояние не
  показывается.
- **Часы — свободное поле:** правка не возвращает точку на модерацию. На праздники часы меняют
  каждый год, а возврат в очередь означает, что точка уходит с карты до решения человека
  (правило AT).
- **Вида заведения в данных не было вовсе.** `CompanyPoint.type` знает `SHOP`, `ATM`, `POS`,
  `SALES_OFFICE`, `COMPANY`, `ONLINE` — это **способ приёма**, а не род занятия, и поэтому BK
  честно записал «своя точка, кроме банкомата, это магазин»: наша заправка не находилась по
  интересу «топливо», а булавка пульсировала зелёным, хотя AY умеет красить заправку синим — у
  точки зеркала, где род занятия приходит из OSM. Теперь реестр из пятнадцати видов в коде
  (`src/lib/merchant-categories.ts`), у каждого — знак и **интерес** оси BK; ось не раздваивается,
  связь задана кодом, а не угадывается словами. Живой прогон: своя точка по маршруту пришла с
  `interest: fuel` — до слайса это был бы `shop`.
- **Вид у предприятия, уточнение у точки** — побеждает ближайшая к месту (`effectiveCategory`),
  как ставка кэшбэка в BD идёт товар → категория → предприятие. **Текстовую подпись не
  подменяем:** в `Poi.category` остаётся имя предприятия (оно про то, с кем человек имеет дело),
  а правилам служит новый `Poi.categoryKey`. Вид — свободное поле: он не меняет ни места, ни
  монет, ни хозяина, а очередь за уточнение вида означала бы, что вид никто не уточнит;
  злоупотребление ловится жалобой (AQ) — тот же разбор, которым BB оставил правку паспорта без
  очереди. Выдуманный ключ отвергается (`category_invalid`): он покрасил бы булавку и попал бы в
  интересы маршрута.
- **Политика возврата показывается всегда, даже когда её нет:** «продавец не указал» — честная
  строка, а промолчать значит создать впечатление (в любую сторону), которого мы не вправе
  создавать. ТЗ требует показа «на карточке и перед оплатой»; оплаты нет, поэтому «перед
  оплатой» — это место, где названа цена, то есть строка продавца в разделе «Где взять». Срок
  без текста законен и наоборот. Машинно не переводим (решение BB).
- **Тип магазина выводим из фактов, а не спрашиваем** (`companyMode`): заявленный соврал бы в
  тот же день, когда у предприятия сняли надзором последнюю точку (AR) или оно убрало товар с
  онлайн-полки. Сайт магазином не считается — предприятие без точек и полок остаётся без строки
  типа вовсе.
- **Дефект, который поймал только живой прогон на 390 px:** в редакторе часов колонка дня была
  40 px под английское «Mon», и по-русски выходило «Понедельни», «Суббот», «Воскре» — имена
  дней в редакторе стали короткими (`dayShort`). Полные имена остались там, где место есть, — в
  расписании на витрине.
- **Живой прогон 20 ноября** (временные запись, предприятие и точка в Праге — всё убрано за
  собой): витрина показала «⛽ АЗС», «Физические точки», «Возврат 14 дней · …», а у точки —
  «Открыто сейчас · до 18:00» (14:40 по Праге, пятница) и неделю с «Круглосуточно» в субботу и
  «Закрыто» в воскресенье; фид карты отдал `categoryKey`, `hours` и `timezone`; маршрут мимо
  точки показал её с интересом `fuel`; форма точки на 390 px — плитки видов, редактор семи дней,
  пояс `Europe/Prague`, горизонтальной прокрутки нет (`tests/e2e/cabinet-no-hscroll.spec.ts`
  проходит на 320 и 390).
- **Воркер не перезапускался намеренно:** новых модулей он не импортирует, а единственный его
  путь к `crypto-map` получил импорт типа, который стирается при сборке.
- **Чего в слайсе нет намеренно:** разбора синтаксиса OSM и обратной записи в OpenStreetMap;
  праздничных календарей и исключений одной датой (прецедент AN: суббота и воскресенье — всё,
  что мы знаем наверняка); часов у предприятия целиком (расписание принадлежит месту, у сети с
  десятью точками общих часов не бывает); предупреждения «закрывается через 15 минут» (нужны
  часы самого человека и его геопозиция, а «открыто · до 18:00» говорит то же без догадок);
  событий (ТЗ называет их рядом с акциями — это своя модель с местом, временем и записью
  желающих, а не поле).

## Уборка BO — табло мерит себя своим фактом, Litecoin переехал на BlockCypher

Шипнуто 2026-11-20 вечером. Спеки нет: разбор ночного отчёта по порядку.
Ни одной новой возможности — два места, где прод говорил неправду о себе.

**Отчёт здоровья каждую ночь жаловался на «тишину» табло рынков, а тишины не
было.** Свежесть мерилась **временем записи снимка**, а снимок пишется только
при удачном ответе: с 18 ноября Yahoo отдаёт одну-две котировки из десяти за
прогон (живой счёт за трое суток — 231 пустой прогон из 300), и семь пустых
прогонов подряд читались как замолчавший прогон. Теперь у каждой карточки свой
**наш** штамп (`MarketQuote.gotAt`, ставит `syncMarkets`, а не разбор ответа), а
отчёт смотрит на **самую ветхую из десяти** (`stalestQuoteAt`, норма
`MARKETS_STALE_MINUTES = 480` — круг обхода при живой пропускной способности
три-пять часов). По этому числу видно и голодание одного инструмента, и
умерший источник, чего время записи не различало вовсе; штамп рынка
(`date`/`time`) для этого не годится — он принадлежит рынку и у закрытого
индекса стоит на закрытии.
Там же закрыта **вторая дыра той же природы**: снимок живёт сутки, а источник
отказывал сутками напролёт (живой случай CNBC 17 ноября) — ключ истекал, и
табло гасло **вовсе**. Пустой ответ теперь перезаписывает прежний снимок теми
же значениями: ветхая котировка со своим штампом честнее пустого табло. И
штамп переноса ставится **на обоих путях одним правилом** — иначе снимок,
доживший до правки, так и остался бы без штампов, пока служба молчит, то есть
ровно тогда, когда возраст и нужен (поймано живым прогоном: после первой
правки отчёт сказал «возраст неизвестен»). Живая проверка: пустой прогон 14:55
проштамповал все десять карточек и продлил TTL до 85 845 с, отчёт 15:04 —
«Прогоны: все 11 свежие».

**Карточка Litecoin неделю стояла с `rpc_unreachable` у живого узла.** Причина
не в наших числах: `litecoinspace.org` за Cloudflare отдаёт 520/525
**пачками**. Живой замер — 30 одинаковых запросов с паузой 0,3 с:
`.xxxxxxxxxxx.xxxxx..x.....x.x.`, то есть серии по 5 и по 11 подряд при
половине удачных ответов в целом. Чтение цепи — пять-шесть запросов подряд,
поэтому полный проход почти никогда не складывался (живой замер до правки:
три попытки по 27, 20 и 11 с, все `rpc_unreachable`). Два вывода:
- **Повторы надо мерить временем, а не попытками** — и это общее для всей семьи
  Bitcoin. Правило слайса Y «5xx — связь, один повтор» писалось по узлу, который
  отказывал изредка. Теперь **быстрый** отказ (статус ответа) пережидают окном
  `statusBudgetMs = 8 с` с паузой 600 мс и потолком `MAX_ATTEMPTS = 15`, а
  **медленный** (обрыв, таймаут) повторяется один раз: каждая его попытка стоит
  целый таймаут, и бюджет повторов — время. Класс отказа читается из нового
  `RpcError.detail` («http 525» против текста обрыва), а не из текста сообщения.
- **Окно в секунды пачку длиной в полминуты не переживает, и узел надо менять.**
  Второго Esplora для LTC не нашлось (`explorer.litecoin.net` — 301,
  `ltc.bitaps.com` — 403 Cloudflare, Blockbook `litecoin.atomicwallet.io` — 500
  и другой транспорт), зато **BlockCypher** у нас уже работает на Dogecoin и
  Dash и отдаёт тот же хэш блока 0. Litecoin переехал на
  `https://api.blockcypher.com/v1/ltc/main`. Живой прогон: чтение за 0,4–1,1 с
  вместо 27 с отказа; голова 3 216 342, блок 180,0 с, комиссия 1318 сатоши
  (прежние 141 — это была оценка Esplora `halfHourFee`, у BlockCypher своя,
  `medium_fee_per_kb`; обе — оценка узла, и подпись в карточке это называет).
  `txVsize` остался 141: размер — свойство формы перевода (Litecoin знает
  segwit), а не API. Прогон фактов 14:35 впервые дал **55 карточек, 0 сбоев**.

**Снято с машины три забытых отладочных сервера** прежних сессий (`node
/tmp/es429.mjs` — 10 суток, два `python3 -m http.server` — 3 и 2,9 суток), все
на localhost, проду не служили. Та же уборка, что `vite --port 5181` в BJ.

**Проверено и оказалось не нашим:** 940 ответов `503` на
`/exchange-api/health` за 15 часов — это служба заявок обмена читает комиссию
LTC через ту же сломанную Esplora. Она живёт **на другой машине**
(`rpc2.trientes.com`, nginx проксирует туда), в этом чекауте её кода нет; на
15:05 она отвечает `ok` без жалоб. Чтобы сменить ей источник LTC, нужно слово
владельца.

**Ждёт решения владельца, не кода:** запас CoinPaprika исчерпан (платных
тарифов не берём — решение BL, каталог бирж обновится с новым месяцем);
поднимать ли потолок рассылки акций с одной в сутки до пяти; спор цены у Neutron
(после отсечения замерших пар живых не осталось) — у HydraDX спор закрыт в BL,
DefiLlama подтвердил нашего охранника. **Слияние двойных строк каталога бирж
больше не ждёт:** сделано 21 ноября (41 пара, `src/lib/exchange-dedupe.ts`) и
добито 25-го (починка CJ).

## Слайс BP — общий чат команды мерчанта

Шипнуто 2026-11-20. Спека `docs/superpowers/specs/2026-11-20-merchant-team-chat-design.md`,
план `docs/superpowers/plans/2026-11-20-merchant-team-chat-bp.md`. Восьмой слайс линии
мерчантов и последний недостающий кусок модуля «Команда» (ТЗ 6.6 и 11.2): обсуждение
внутри задачи и уведомления о назначениях сделал BF, роли и журнал — BE, а общий чат оба
слайса отложили одними словами — «своя модель, своё непрочитанное, отдельная линия».

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/chat` — комната, плитка «Командный
  чат» в группе «Команда и порядок» со значком непрочитанного.
- **Данные:** `CompanyChatMessage` (тело, `mentions String[]`, отзыв `deletedAt/ById`),
  `CompanyChatRead` (@@unique companyId+userId); миграция `20261120210000_merchant_team_chat`.
- **Зачем чат, если есть задачи.** Задача — поручение: исполнитель, срок, приёмка.
  Половина разговора в магазине поручением не является («кто сегодня закрывает»,
  «привезли не тот чай»), и заводить под каждую фразу задачу значит засыпать доску и
  обессмыслить просрочку, которую BF считает числами.
- **Комната одна на предприятие, каналов и веток нет:** живая команда — три-десять
  человек, а канал, в который никто не пишет, хуже его отсутствия; обсуждение предмета у
  нас уже есть там, где лежит предмет (задача BF, дело AO, заказ BI).
- **Девятого раздела прав не завели.** Читают и пишут **все члены**, включая `VIEWER`:
  наблюдатель, который не может задать вопрос, — не наблюдатель, а право, умеющее только
  замолчать человека, это управление, а не доступ. Плитка видна каждому члену
  (`everyone`, как задачи в BM) и никому вне команды; живой прогон это и проверил —
  кладовщик со своей ролью без единого права на задачи писал в комнату свободно.
- **Непрочитанное считается на человека, а не на сторону** — сознательный отход от
  `CaseMessage` (AO), где смена гасит «непрочитано» друг за друга: там дело ведёт смена,
  а здесь сообщение адресовано команде и ждёт каждого. Живой прогон: кладовщик прочёл —
  значок погас у него, у наблюдателя остался «2».
- **Уведомление каналами уходит только по упоминанию** `@логин` члена этой же команды
  (`notifyUser` на языке кабинета получателя). Письмо на каждую фразу — спам, которым мы
  портим домен, с которого пишем настоящим заявителям (разбор BG и AT); обычное
  сообщение только зажигает значок. `@all` и `@все` не заводим: это ровно та кнопка
  «разбудить всех», от которой антиспам BG защищает покупателя. Упоминание чужого логина
  — просто текст, разбор идёт **на сервере** по списку членов, а не доверяется браузеру.
- **Сообщение не правится, а отзывается:** правка меняет смысл сказанного под ней, а
  журналы проекта неизменяемы. Строка остаётся, текст заменяется словами «сообщение
  отозвано». Своё отзывает автор, **чужое — только владелец**, и отзыв чужого ложится в
  журнал предприятия (`CHAT_MESSAGE_DELETED`): убрать чужие слова — акт управления. Самих
  сообщений в журнале нет: он про изменения дела, а не про разговор.
- **Живость — опрос раз в 15 с и только пока вкладка видна** (приём биения дела в AN):
  вебсокетов в проекте нет ни одного, и заводить их ради комнаты из трёх человек
  несоразмерно. Молчащий опрос в базу не пишет; прочитанным помечаем при открытии и когда
  пришло чужое. Страница истории «раньше» прочтением не считается.
- **Пределы:** 4000 знаков, 1000 сообщений в сутки на предприятие (счёт до записи, приём
  BC), история страницами по 50. Снятое надзором или удалённое предприятие — только
  чтение (правило BF); листинга чат не требует.
- **Дефект, который поймал только живой прогон:** чип подстановки вставлял `@логин`, а
  разбор на сервере его не ловил — классы знаков разошлись (у чипа любой логин, у разбора
  `[a-z0-9_]`, как в `src/lib/username.ts`). Подсказка «он получит уведомление» при этом
  лгала молча. Теперь правило одно на обе стороны (`isMentionable`), и чип стоит только у
  того, кого разбор действительно позовёт.
- **Живой прогон 20 ноября** (временные владелец, кладовщик со своей ролью, наблюдатель
  наследия фазы 10 и человек вне команды — всё убрано за собой): упоминание дало
  кладовщику плашку «Вас упомянули» и строку `mentions` в базе; кнопки отзыва чужого у
  кладовщика нет, у владельца есть, после отзыва в журнале фраза с автором, а не код;
  опрос принёс владельцу два чужих сообщения без перезагрузки; снятое надзором
  предприятие показало «только для чтения» без поля ввода; не член команды получил 404,
  не вошедший — вход; на экране 390 px горизонтальной прокрутки нет.
- **Чего в слайсе нет намеренно:** переписка с покупателем (ТЗ 6.6 «сотрудники отвечают
  на сообщения покупателей» и 6.7 «единая лента» — это дверь снаружи со своим антиспамом,
  блокировкой и жалобой, следующий слайс линии); дашборд (половина чисел — продажи и
  сообщения покупателей, то есть эквайринг); каналы, ветки, реакции, правка сообщения,
  вложения (каждый приватный корень — каталог, который надо воссоздавать при переносе
  машины, а файл принадлежит тому, что он подтверждает).
- **Выложено без перезапуска воркера:** новых модулей он не импортирует.

## Слайс BT — профиль как единственная дверь к себе: настройки и безопасность внутри

Шипнуто 2026-11-22. Спека `docs/superpowers/specs/2026-11-22-cabinet-profile-one-door-design.md`
(плана отдельным файлом нет: слайс делался одним проходом). Просьба владельца голосом:
«раздел настройки перенесём в профиль… профиль нормально отредактируем: фамилия и имя по
центру, аватарку приклеить, под ними почта и телефон, люди их видеть не будут — они видят
никнейм через собачку… поменять пин-код, пароль платежа, 2FA — всё, что нужно для
безопасности».

- **Живые адреса:** `/{locale}/cabinet/profile` — шапка (аватар, имя по центру, `@имя-входа`,
  почта и телефон), «Ваши данные», «Настройки» (`#settings`), «Безопасность» (`#security`).
  Плиток `settings` и `mfa` на хабе больше нет; `/cabinet/settings`, `/cabinet/mfa` и старые
  якоря отвечают 30x на своё место внутри профиля (прецедент `/settings` → `/cabinet#settings`).
- **Миграции нет.** Аватар лёг в `User.image` — поле живёт с фазы 1, и Google с GitHub
  складывают туда свой снимок, просто до сих пор его не показывал ни один экран. Корень
  `AVATAR_ROOT` (`/var/www/trientes-uploads/avatars`), блок nginx расширен четвёртым словом
  (`(coin-cards|points|products|avatars)`), копия конфига до правки —
  `/home/dv/trientes-artifacts/nginx-trientes.bak-20261122`. **При переносе на другую машину
  каталог надо воссоздать.** Тип картинки читается **по первым байтам** (`src/lib/avatar.ts`,
  правило BB), `svg` в список не входит; снятие стирает файл **только под нашим корнем** —
  чужой адрес не наш. Новый снимок стирает прежний: показывается всё равно один.
- **ПИН-кода и платёжного пароля нет, и это решение, а не забывчивость.** Платежей на сайте
  нет ни одного (денежную заявку создаёт обмен, слайс AV; кошелька нет, кэшбэк объявлен
  ставкой и сам говорит «начисление заработает с оплатой»). Пароль, которым ничего не
  подписывают, — обещание безопасности, а не безопасность: то же правило, которым BE отказал
  правам на эквайринг, а BC — `minQty`. Заводить вместе с тем, что они защищают.
- **Вместо них в «Безопасность» встало то, что защищает по-настоящему:** пароль (переехал из
  «Профиля»), подтверждение почты, **второй фактор для каждого** и **чужие сеансы**.
- **Фактор слайса BA открыт посетителю.** Правило одно и чистое (`mfaGate`): **заведённый
  фактор спрашивается у всех**, а не заведённый отправляет заводить только того, кому он
  положен по роли. Иначе добровольный фактор был бы украшением — ключ в базе есть, а код
  никто не спрашивает; принуждать же посетителя нельзя, первый потерянный телефон стоил бы
  владельцу разбора. Спрашивается **на входе в кабинет** (`requireCabinetUser`) **и в самих
  действиях** над учётной записью (`requireOwnAccount` в `actions/account.ts`, та же проверка
  в маршруте аватара): только на странице — не защита, серверное действие вызывается прямым
  запросом (дыра, которую живой прогон BA нашёл у `startMfaEnrollment`). **Снять фактор себе
  может посетитель, но не сотрудник** (`selfDisableAllowed`): у сотрудника это право
  владельца, у посетителя владельца нет вовсе; снятие требует показанного в этом сеансе кода
  и гасит **остальные** сеансы, а свой оставляет. Экраны `/mfa` и `/mfa/setup` научились
  `?next=`: адрес по умолчанию у сотрудника `/admin`, у посетителя кабинет. Посетитель,
  включивший себе фактор, **в `AdminAuditLog` не пишется** — это журнал действий над
  проектом, а не над собой; заодно его строка держала бы учётную запись от удаления
  (`actorId` — RESTRICT, цена уже всплывала в уборке AU и всплыла снова в живом прогоне).
- **Чужие сеансы:** видно число живых и есть одно действие — «выйти на всех остальных
  устройствах»; **свой сеанс не гасим**, иначе нажатие выбрасывало бы нажавшего. Ни адреса
  входа, ни города, ни браузера у сеанса в базе нет, и «Chrome, Прага» было бы выдумкой —
  экран так и говорит, что показывать нечего, кроме количества.
- **Почта и телефон не публичны, и это сказано строкой:** публичной страницы человека в
  проекте нет, наружу человек виден `@именем-входа`. Молчание тут создаёт впечатление в обе
  стороны (решение BN о политике возврата).
- **Найдено живым прогоном, починено:** слово на кнопке настроек было **вписано
  по-английски** (`Save`) и выходило «SAVE» на всех двенадцати языках — та же дыра, что
  чинила уборка AU, и жила она с фазы 1; подпись экрана заведения фактора говорила
  «сотрудники входят в админку по коду» — посетителю это неправда (чтобы освежить уже
  переведённую строку, её пришлось удалить из локалей — находка BQ).
- **Живой прогон 22 ноября** (временная запись с двумя сеансами, всё убрано за собой, экран
  390 px по-русски): плитки «Настройки» на хабе нет, `/ru/cabinet/settings` ведёт на
  `profile#settings`; svg под видом аватара отвергнут вслух («Только PNG, JPEG или WebP»),
  png записан и отдан nginx (200, `image/png`); «выйти во всех остальных» дало «Закрыто: 1»,
  счётчик стал 1, кнопка погасла с объяснением, свой сеанс жив; фактор заведён кодом из
  приложения, десять кодов восстановления, возврат на профиль; **свежий сеанс без показанного
  кода** на `/ru/cabinet/coins` увело на `/ru/mfa?next=…`, а прямой `POST` на маршрут аватара
  отдал `403 verify_first`; код вернул на ту же страницу; «Выключить» потребовало второго
  нажатия, сняло фактор и закрыло остальные сеансы. Горизонтальной прокрутки нет ни на 320,
  ни на 390 px.
- **Чего в слайсе нет намеренно:** публичной страницы человека; passkey (место под него
  оставлено `StaffMfa.kind` ещё в BA); журнала входов с адресом и устройством; привязки и
  отвязки Google/GitHub/Telegram/Taler ID из кабинета (пять провайдеров и свой разбор
  «последней двери, которой нельзя лишиться»); обрезки аватара в браузере.

**Кончились кредиты OpenAI** (ключ `OPENAI_API_KEY`, ответ `insufficient_quota` 20 ноября
вечером). Два следствия: прогон переводов `npm run i18n` успел пройти **ru, zh-CN, es, ja,
ko, de** и оборвался на **fr, pt-BR, tr, hr, sk** — там строки чата пока английские
(загрузчик подмешивает английский как базу, страница работает, но язык не свой; после
пополнения счёта достаточно повторить `npm run i18n`, прогон идемпотентный). И голосовой
отчёт ассистента тем ключом больше не делается — запасной путь проверен живьём:
`scripts/tts-gemini.mjs` (ключ `GEMINI_API_KEY`, модель `gemini-2.5-flash-preview-tts`,
голос Charon). Он пишет **wav**, а не mp3: `ffmpeg` и `lame` на машине нет, а тащить
кодек в репозиторий ради обёртки не стали.

## Уборка BR — табло на четырёх источниках, Kava переехала, повторы мерятся временем

Шипнуто 2026-11-21. Спеки нет: разбор ночного отчёта по порядку. Ни одной новой
возможности — три места, где прод показывал неправду или молчал о себе.

**Табло висело на одном враждебном источнике, и это было видно глазом.** Самая
ветхая котировка простояла **16 часов** (`ES=F`, снята 20 ноября в 15:08).
Причина не в правке AZ, а в бюджете Yahoo для нашего адреса — около одной
котировки в полминуты; 21 ноября служба отвечала **429 на всё**: на
`/v8/finance/chart`, на многосимвольные `/v8/finance/spark` и `/v7/finance/quote`,
на обе точки входа (`query1`, `query2`), с cookie `A3` от `fc.yahoo.com` и без
неё, то есть cookie+crumb тут не помог бы. Живой счёт за трое суток — 231 пустой
прогон из 300. Один источник на десять инструментов — не источник, а узкое место.
Теперь табло читают **четыре открытые службы без ключа**, по одной на то, что
она действительно отдаёт (всё проверено живым запросом 21 ноября):
- **FRED** (`fredgraph.csv?id=…`, Сент-Луисский ФРБ) — дневные закрытия `DJIA` и
  `SP500`. Официальный ряд самого индекса, задержка 0–1 день, **ход дня считается
  по двум последним точкам того же ряда** (автор числа один). Сверка с прежним
  источником сошлась дословно: 48 147,33 и −1,934 %.
- **api.nasdaq.com** — Nasdaq Composite (`COMP`) от владельца индекса, с ходом
  дня, прошлым закрытием и размахом. Dow и S&P она не знает (`rCode 400` в теле
  при коде 200), товарных контрактов не отдаёт — проверено по семи символам.
- **api.gold-api.com** — спот `XAU`, `XAG`, `XPT`, `XPD`, свежий на минуту. **Хода
  за день служба не сообщает, и мы его не выдумываем:** посчитать его можно было
  бы только по нашему прежнему снимку, то есть выдать своё вычисление за факт
  источника. Карточка стоит без процента. Названия карточек табло всегда были
  «золото», «серебро» — то есть металл, а не ближний контракт COMEX, и спот им
  отвечает честнее; живая сверка с прежними числами сошлась (3539, 41,08, 1286).
- **Yahoo** — остался при трёх инструментах, которым бесплатной замены не нашлось:
  `ES=F`, `CL=F`, `NG=F`. Пять освобождённых слотов очереди означают круг обхода
  короче втрое.

Решения уборки, которые стоит помнить:
- **Счёт отказов по частоте — по источнику, а не на всё табло.** Три 429 Yahoo не
  должны лишать табло металлов и индексов: у каждой службы свой бюджет.
- **Подпись клиента у каждого источника своя, и это не косметика.** FRED
  браузерному UA не отвечает **вовсе**: его защита (Akamai) запрос с подписью
  Chrome не отклоняет, а **подвешивает** — живой замер дал обрыв по сроку на любом
  варианте с Chrome и ответ за 14–100 мс с любым другим, включая наш собственный
  `trientes.org/1.0`. Yahoo и Nasdaq, наоборот, голому клиенту отказывают. Час
  ушёл на то, что `curl` (без UA) работал, а наш прогон — нет.
- **Ключи инструментов стали своими** (`DJI`, `GSPC`, `IXIC`, `XAU`…): запись одной
  службы (`^DJI`, `GC=F`) после переезда стала бы ложью внутри наших же данных.
  Ключ снимка поднят до `snapshot:markets:v3`, а **слияние теперь выбрасывает
  карточку, которой в реестре нет** (`isMarketSymbol`) — прежде слияние переносило
  любую прежнюю карточку, и снятый инструмент остался бы на табло навсегда,
  вечно ветхий. Три карточки Yahoo перенесены в v3 руками со своими штампами —
  тот же инструмент, тот же источник, та же котировка.
- **Подпись под табло говорила «через CNBC»** — источник сменился 18 ноября, а
  строка осталась. Теперь называет все четыре службы, во всех двенадцати языках
  (ключ пришлось удалить из локалей: идемпотентный прогон переводов изменённую
  английскую строку не освежает — находка BQ).
- **Отчёт называет ветхую карточку и её источник** («ES=F, yahoo»): при четырёх
  службах безымянная «ветхая карточка» не говорит, какая из них замолчала.
- Отвергнуты живым запросом: `data-asg.goldprice.org` (403), `kitco`, `metals.live`
  (нет открытой точки), Stooq (404 на запрос котировок, как и в ноябре),
  `stockanalysis.com`, ETF-прокси Twelve Data (`SPY` вместо `^GSPC` — другой
  инструмент), ключи с регистрацией на почту владельца (Finnhub, Alpha Vantage —
  то же решение, что в BL).

**Карточка Kava стояла с `rpc_unreachable` и по фактам сети, и по выпуску.**
`api.data.kava.io` отвечает **503 на любой путь** (шесть запросов подряд, все
503 от их nginx). Переехала на `kava-api.polkachu.com` **с проверкой chain-id**
(`kava_2222-10`): уборка AU уже ловила узел, отдававший под именем Stride сеть
Agoric. Живой прогон: блок 5,7 с, минимальная цена газа 0,001, выпуск
1 082 846 850,80 KAVA.

**Правило повторов вынесено в `src/lib/rpc-retry.ts` и служит всем четырём
семьям.** Оно родилось в уборке BO на пачках 520/525 у Litecoin, а 21 ноября
понадобилось Substrate: Moonriver и Moonbeam записывались как `rpc_unreachable`
при узле, который тем же методом отвечает за 0,3 с — публичный `onfinality`
просто срезает по частоте, а повтор был один и немедленный. Классификация та же
(быстрый отказ со статусом в `detail` пережидается **окном времени** с паузой,
медленный получает попытки), но **окна разные по замеру, а не по вкусу**: у
семьи Bitcoin 8 с (пачки по одиннадцать отказов подряд), у Substrate, Cosmos и
EVM — 2,5 с, потому что чтение карточки это шесть-восемь запросов подряд, и
щедрое окно умножало бы время часового прогона по 55 карточкам. Живой прогон:
Moonbeam прочитался за 22,7 с (с повторами) вместо отказа, у **всех 55 карточек
факты читаются без ошибок**, непрочитанным честно остаётся выпуск у 19
(`supply_unsupported` — Bitcoin и нативные монеты EVM).

**Проверено и оказалось не дефектом:** 2973 ответа 404 одному адресу
(185.177.72.23) — сканер уязвимостей, перебирающий пути PHP (`/zend/vendor/…/eval-stdin.php`,
`/xoops_version.php`); тот же класс шума, что `/.env` в BH.

**Ждёт решения владельца, не кода:** запас CoinPaprika по-прежнему исчерпан
(платных тарифов не берём — решение BL, каталог бирж обновится с новым месяцем);
три карточки табло (`ES=F`, `CL=F`, `NG=F`) остаются ветхими, пока Yahoo держит
наш адрес в отказе, — бесплатной замены фьючерсам CME не нашлось, и отчёт будет
честно о них говорить; поднимать ли потолок рассылки акций с одной в сутки до
пяти; спор цены у Neutron. (Слияние двойных строк каталога сделано — см. CJ.)

## Слайс BQ — переписка покупателя с магазином

Шипнуто 2026-11-20. Спека `docs/superpowers/specs/2026-11-20-customer-messages-design.md`.
Девятый слайс линии мерчантов и **первая дверь снаружи внутрь кабинета**: ТЗ 6.6 «Связь с
покупателем». Восемь прежних слайсов дали мерчанту сказать о себе, а ответить ему было
нечем — на карточке магазина не было ни одной двери внутрь, и разговор уходил в телефон,
где нет ни истории, ни ответственного, ни защиты от заваливания. Поэтому слайс, как BG,
больше про ограничители, чем про возможности.

- **Живые адреса:** кнопка «Написать в магазин» на `/{locale}/companies/[id]`;
  `/{locale}/cabinet/messages[/<id>]` — глазами покупателя; плитка «Сообщения
  покупателей» в группе «Витрина» и `/{locale}/cabinet/companies/[id]/inbox[/<id>]` —
  глазами магазина; раздел «Сообщения магазинам» в `/{locale}/cabinet`.
- **Данные:** `CustomerThread` (@@unique companyId+customerUserId, штампы прочтения на
  **сторону**, блокировка с причиной), `CustomerMessage` (side CUSTOMER|STORE, автор
  `SET NULL`, отзыв), enum `CustomerSide`; миграция `20261120230000_customer_messages`.
- **Вход обязателен** (§ 2.1): анонимная дверь — дверь без обратного адреса, ответ
  магазина некому доставить. Жалоба на точку (AQ) анонимна намеренно — там мы принимаем
  сигнал, а не ведём разговор.
- **Нитка одна на пару** — то же решение, что `@@unique(subjectType, subjectId)` у дела:
  второе обращение к тому же магазину это та же нитка, иначе ответ уходит в одну, а
  покупатель смотрит в другую. Тем же правилом кнопка на витрине у начавшего разговор
  ведёт прямо в него, а у сотрудника этого же предприятия кнопки нет вовсе.
- **Магазин отвечает одним голосом:** покупатель видит «Магазин», имя сотрудника видно
  только внутри (ответственность, а не лицо) — ТЗ просит «от имени магазина».
- **Девятый раздел прав `customers`.** Общий чат команды (BP) раздела прав не получил —
  комната принадлежит команде, — а внешняя переписка не принадлежит всей команде по
  построению: `VIEW` читает, `EDIT` отвечает и блокирует, нет строки — раздела не видно.
  Шаблоны: администратор и маркетолог `EDIT` (маркетолог и есть голос магазина),
  наблюдатель `VIEW`, кладовщик ничего. Участком по точкам переписка **не сужается**:
  покупатель пишет предприятию, а не полке.
- **Непрочитанное считается по стороне** — отход от BP и возврат к решению AO: магазин
  отвечает одним голосом, и первый прочитавший гасит значок смене.
- **Антиспам — три числа** (`CUSTOMER_BODY_CHARS = 2000`, `CUSTOMER_DAILY_MESSAGES = 30`
  на **покупателя** по всем магазинам, `CUSTOMER_UNANSWERED = 10` своих подряд без
  ответа). Последнее — замена зазору по времени: зазор мешает дописать «и ещё забыл
  спросить», а заваливание это поток в тишину. Потолок на предприятие не заводим: он
  наказывал бы покупателей за чужую атаку. **Ссылки не запрещаем** (в отличие от рассылки
  BG): получатель — сам магазин, текст нажимаемым не становится.
- **Блокировка — право магазина, причина внутренняя** (покупатель видит «магазин закрыл
  этот диалог»), снятие — одно действие, и то и другое в журнале предприятия.
  **Закрытый блокировкой разговор покупатель не правит вовсе** — решение, принятое после
  живого прогона: кнопка «Отозвать» у покупателя противоречила надписи «только для
  чтения», а стереть сказанное после блокировки значило бы убрать то, на что магазин
  блокировкой ответил. Магазин своё слово убирает по-прежнему: блокировал он.
- **Уведомления:** покупателю — на каждый ответ (ответа ждут), сотрудникам — только на
  **начало разговора** (`notifiesStaff`: у магазина нет непрочитанных по нитке), иначе
  письмо на каждую фразу это спам, которым мы портим домен (правило BP). Колокольчика у
  мерчанта нет — `AdminNotification` таблица сотрудников платформы.
- **Два дефекта переводов, найденных живым прогоном:** плитка называлась «Сообщения
  клиентов», а страница «Сообщения покупателей» — одна вещь двумя словами (в глоссарий ru
  добавлено «customer → покупатель, никогда не «клиент»»); и «1 диалогов» — ICU-множественное
  прогон переводов по-прежнему не осиливает (та же болезнь, что в BD), поэтому
  формулировка стала «Диалогов: {count}». **Попутно вскрылась общая дыра прогона:**
  изменённая английская строка **сохраняет прежний перевод** — ключ уже переведён, и
  идемпотентный прогон его не трогает. Освежить можно только удалив ключ из файлов локалей
  (или `--force` на весь файл); так и сделано для `business.tileUnit.customers`.
- **Живой прогон 20 ноября** (временные владелец, покупатель, кладовщик со своей ролью и
  предприятие — всё убрано за собой, прогон шёл настоящим браузером с настоящими
  сеансами на экране 390 px по-русски): покупатель написал с карточки и попал в свою
  нитку; у магазина плитка «Диалогов: 1» со значком 🔔 1; кладовщик без права `customers`
  получил 404 и плитки не увидел; магазин ответил, и покупатель увидел «Магазин» без имени
  сотрудника; короткая причина блокировки отвергнута вслух и нитка осталась открытой;
  с причиной словами — блокировка, у покупателя «магазин закрыл этот диалог», поля ввода
  и кнопки отзыва нет, причины он не видит; снятие блокировки вернуло поле ввода; журнал
  прочитался рассказом («Ответ покупателю · В субботу до 20:00…», «Покупатель
  заблокирован · …»); у владельца на витрине своего же магазина кнопки «написать» нет;
  горизонтальной прокрутки нет.
- **Чего в слайсе нет намеренно:** публичных отзывов и рейтинга магазина (своя модель с
  модерацией и жалобой), вложений, шаблонов ответов, «единой ленты» дашборда (половина её
  чисел — продажи, то есть эквайринг), сегментов и сценариев удержания (ТЗ 6.7 — нужны
  покупки), превращения сообщения в задачу, жалобы на магазин как дела комплайнса
  (правило AT: не затаскиваем в дела то, чего не было ни разу живьём).

**Переводы больше не зависят от одной службы.** 20 ноября на ключе OpenAI кончились
деньги посреди прогона `npm run i18n`, пять языков остались английскими — ровно та
болезнь, от которой прогон и заведён. Теперь отказ по деньгам не сбой батча, а **смена
службы**: `scripts/translate-messages.ts` переключается на Gemini
(`TRANSLATE_ENGINE=openai|gemini`, `TRANSLATE_GEMINI_MODEL`, по умолчанию
`gemini-3.6-flash`) и доходит до конца; решение одно на весь прогон, охранники разбора и
плейсхолдеров служат обеим службам (`completeJson` — единственная дверь наружу).
Кредиты OpenAI на 20 ноября по-прежнему пусты (`credit_balance_exhausted`), поэтому все
двенадцать языков догнаны Gemini, и голосовой отчёт идёт через `scripts/tts-gemini.mjs`.
**21 ноября кредиты пополнены и OpenAI снова работает** (живая проверка: `/v1/models` 200,
`/v1/audio/speech` отдаёт mp3, `whisper-1` расшифровывает и mp3, и ogg/opus — тот формат,
который присылает голосовое сообщение Telegram). Распознавание голоса бота
(`transcribeBuffer` в `bot/voice.ts`) проверено живым вызовом: дословная расшифровка за ~1 с;
ключ работающего процесса бота совпадает с `.env`, перезапуск не нужен. Значит голосовой
отчёт снова идёт через `scripts/tts.mjs`, а `tts-gemini.mjs` остаётся запасным путём.

## Слайс BV — реквизиты предприятия, свои рубрики документов, плитка «+», колокольчик дел

Шипнуто 2026-11-22, следом за BU. Спека
`docs/superpowers/specs/2026-11-22-company-requisites-doc-rubrics-design.md`. Просьба
владельца голосом, четыре дела.

- **Логотип и часы остаются без модерации, критическое — через неё.** Деление полей на
  три класса сделано в BM (`src/lib/company-edit.ts`), и просьба подтвердила его
  дословно; слайс ничего тут не ослабил, а только дополнил — и накрыл тестом, чтобы
  следующая правка не утащила логотип в очередь.
- **Реквизиты — `Company.{registrationNumber,taxNumber}`** (миграция
  `20261122180000_company_requisites_doc_rubrics`), **класс документальный, вместе с
  `legalName`**: номер регистрации это имя лица на языке реестра, и правка его словом
  заявителя означала бы, что одобренную проверку можно переписать на другое лицо;
  налоговый номер там же — по нему предприятие сверяют в налоговом реестре страны.
  **Формата не проверяем** (`src/lib/company-requisites.ts`): в мире десятки видов — ИНН,
  VAT, EIN, IČO, KRS, UEN, CUIT, — своя таблица по странам отстала бы в тот же месяц, а
  частичная проверка отвергала бы верный номер (разбор BN про синтаксис OSM). Проверяем
  длину 2…40, отсутствие ссылки (правило BG) и управляющих знаков.
  **Выключателя публичности у них нет**: публичные реквизиты, которые не публичны, —
  противоречие в названии, а кто не хочет их показывать, просто не заполняет поле.
  **Обязательными при заведении не делаем** — в базе живут предприятия до слайса, и
  требование заперло бы им сохранение карточки; обязательность это пункт листа проверок
  у модератора, а не отказ формы.
- **Свои рубрики документов — `CompanyDocument.kindCustom` при `kind = "other"`**,
  дословно приём отрасли BU (`industry`/`industryCustom`). Группировка по своему
  названию **без учёта регистра** (`docRubricKey`): «Лицензия НБУ» и «лицензия нбу» —
  одна рубрика, иначе опечатка делит бумаги предприятия надвое. Рубрика выбирается
  **плитками**, и уже заведённые свои рубрики стоят плитками рядом — второй документ
  попадает в ту же рубрику нажатием, а не повторным набором слова.
- **Ссылка под документом — своё поле `linkUrl`**, а `url` стал необязательным. У
  лицензии две разные вещи: файл (скан) и **адрес, по которому её проверяют**; наш файл
  подтверждает только то, что продавец его загрузил, поэтому на витрине ссылка стоит
  отдельной строкой своими словами («проверить в реестре»), а не слеплена с названием.
  Хотя бы одно из двух обязано быть (`url_required`). Появилась правка документа
  (название, рубрика, ссылка) — **файл правкой не заменяется**: это другой документ,
  иначе сохранённая покупателем ссылка однажды покажет не ту бумагу.
  **Модерации у документов по-прежнему нет** (разбор BU и BB; ловится жалобой AQ и
  надзором AR).
- **«Добавить предприятие» — плитка с плюсом** в той же сетке; форма переехала на
  `/{locale}/cabinet/companies/new` (пунктирный контур, чтобы её не путали с живым
  предприятием). Всегда открытая форма под списком занимала экран телефона у того, кто
  пришёл войти в своё. Параметр `?card=` переносится — это живой путь с карточки монеты.
- **Колокольчик на плитке считает два источника** (`src/lib/cabinet/company-attention.ts`):
  покупателей — **только тому, у кого есть право `customers`** (до слайса число видел
  любой член команды, включая кладовщика: число сообщений тоже сведения), и комплайнс —
  **только заявителю дела** (`applicantUserId`), потому что нитку по построению видит
  только он (AO), и значок у того, кто не может её открыть, зовёт человека в закрытую
  дверь. Дела предприятия — `COMPANY`, `KYB`, `COMPANY_REVISION`, `POINT`; заявки на
  товар не в счёт — паспорт переживает предприятие, которое его набрало (BB).
  За колокольчиком на странице предприятия стоит блок **«Требует вашего внимания»** со
  строками-ссылками; пустым он не показывается вовсе (правило AA).
- **Два дефекта, которые поймал живой прогон:** подпись блока документов и отказ
  `documents_required` называли **только юридическое наименование** — человек, правивший
  реквизиты, читал про чужое поле (теперь обе строки говорят про лицо целиком, и строки
  пришлось удалить из локалей, чтобы прогон переводов их освежил — находка BQ); и статус
  предприятия в плитке по-русски звался «Акцептировано», тогда как в карточке «Одобрено»
  — одно состояние двумя словами.
- **Живой прогон 22 ноября** (временные владелец, предприятие и дело комплайнса с
  непрочитанным сообщением — всё убрано за собой, браузер 390 px по-русски): на плитке
  «🔔 1» от дела, на странице блок «Требует вашего внимания» со ссылкой в нитку;
  реквизит со ссылкой отвергнут вслух, без документа — тоже; с приложенной бумагой лёг
  в `CompanyRevision` со сроком 27 ноября, **карточка осталась прежней**, а в списке
  полей встало «на проверке»; документ со своей рубрикой «Лицензия ЧНБ», названием и
  ссылкой в реестр опубликован, второй попал в ту же рубрику нажатием плитки и **без
  файла, только ссылкой**; на витрине — «Реквизиты компании» с обоими номерами и рубрика
  с двумя бумагами, ссылки `nofollow`; плитка «+» завела второе предприятие. Экран 320 и
  390 px накрыт `tests/e2e/cabinet-no-hscroll.spec.ts` (новый адрес добавлен в список).
- **Чего в слайсе нет намеренно:** проверки реквизитов по государственным реестрам
  (внешняя служба на страну, а платных тарифов не берём — решение BL); модерации
  публичных документов и своего права под них; порядка документов перетаскиванием;
  замены файла внутри документа; колокольчика членам команды по чужим делам (нитка
  принадлежит заявителю, расширять — отдельное решение); второго письма о том, о чём
  уже написали `notifyApplicantOfMessage` (AO) и BQ.

## Слайс BW — выключатель политики возврата и возврат в кабинет из любого раздела

Шипнуто 2026-11-22, следом за BV. Спеки нет: две просьбы владельца голосом, обе про
кабинет предприятия.

- **Политика возврата стала седьмым выключателем «Что видят покупатели»** (`phone`,
  `email`, `preciseAddress`, `hours`, `documents`, `description`, **`returnPolicy`**).
  Это **сознательная отмена правила BN** («показывается всегда; не указана — говорим
  это словами, промолчать значит создать впечатление, которого мы не вправе
  создавать»). Разбор BN остаётся верным, но строка «Продавец не указал политику
  возврата» стояла на витрине у каждого предприятия по умолчанию, и продавец, у
  которого возврата нет по роду дела, читал её как упрёк. Выбор отдан ему: **выключено
  — строки нет вовсе**, а не «возврата нет». Умолчание — показывать, поэтому у
  нынешних предприятий не изменилось ничего (запись `publicFields` без ключа читается
  как умолчание). Из строки «всегда публично» политика возврата убрана во всех
  двенадцати языках (ключ пришлось удалить из локалей — прогон переводов изменённую
  английскую строку не освежает, находка BQ).
- **Выключатель один на оба места, где строка видна:** витрина
  `/{locale}/companies/[id]` и раздел «Где взять» на `/{locale}/product/[slug]`. Иначе
  продавец спрятал бы строку у себя и нашёл её на паспорте товара. Для второго места
  появился `publicFieldOn(raw, key)` — один выключатель **без контекста**: умолчание
  зависит от числа точек только у точного адреса, и подстановка `hasPhysicalPoints:
  false` ради одного поля однажды соврала бы про адрес.
- **Кнопка «← Назад в кабинет» стоит сверху всех 18 разделов** кабинета предприятия
  (`src/components/cabinet/company-back.tsx`). Прежде из предприятия вверх вела только
  мелкая подчёркнутая строка на **соседний** уровень («← Название», «Предприятие /
  Склады»), а из самой карточки предприятия — ничего. Хлебные крошки оставлены на
  месте: они ведут на шаг назад, а кнопка — домой; два разных действия, и подменять
  одно другим значило бы отнять шаг назад. Вид кнопки вынесен в
  `src/components/cabinet/back-link.tsx` и переиспользован `CabinetSectionShell` —
  второй копии не заводим (болезнь списка локалей из уборки AU). Подпись компонент
  читает сам (`cabinet.hub.back`): у разделов разные области перевода, и ещё один
  параметр через каждую страницу однажды забыли бы.
- **Кнопка стоит на всех страницах кабинета, а не только у предприятий** (владелец в тот
  же день: «где-то есть, где-то нет»): дописана своим заявкам (`cabinet/cases/[id]`),
  монетам (`coins/[id]`), биржам (`exchanges/[id]`) и переписке с магазинами
  (`messages`, `messages/[threadId]`) — в списке диалогов подчёркнутая строка «← Кабинет»
  заменена той же кнопкой, двух ссылок в одно место не держим. Модуль переименован в
  `src/components/cabinet/back-button.tsx`: он больше не только про предприятия.
  Исключений ровно два и оба честные — сам хаб `/cabinet` (это и есть место, куда ведёт
  кнопка) и страницы-перенаправления (`settings`, `mfa`), у которых своего верха нет.
- **Граница — тест исходников** `tests/cabinet-back-button.test.ts` (приём
  `outbound-timeouts.test.ts`): страница под `/cabinet` без `<CabinetBackButton>` или
  `CabinetSectionShell` называется по имени файла. Забытая в новом разделе кнопка видна
  только тому, кто туда зайдёт.
- **«Открыть на карте» на витрине предприятия вело на `/coin/bitcoin`** — страницу
  монеты, где навигатор лишь один из разделов: человек нажимал «посмотреть, где
  находится предприятие», и попадал в биткойн. Теперь это
  `/{locale}/crypto-map?point=<id>` — карта открывается **на самой точке** с раскрытой
  карточкой (тот же адрес, которым уже пользуются строка «где именно» в карточке монеты,
  переход по акции и ссылка на полку в «Где взять»). Монета в адресе не нужна: отбор
  «только принимающие выбранную монету» по умолчанию выключен, а человек здесь ищет
  место, а не монету.
- **Живой прогон 22 ноября** (временные владелец, предприятие, точка, товар с
  предложением и полкой — всё убрано за собой, браузер 390 px по-русски): на карточке
  семь выключателей, кнопка возврата высотой 44 px первой на экране; выключение
  «Политики возврата» убрало строку и с витрины, и с паспорта товара, включение
  вернуло, в журнале предприятия две строки `PUBLIC_FIELDS_SET`; все 15 адресов
  разделов предприятия и все 11 разделов личного кабинета отдают кнопку с
  `href="/ru/cabinet"`; нажатие «Открыть на карте» на витрине открыло навигатор на
  точке `bwlive point` с раскрытой карточкой, а не страницу монеты;
  `tests/e2e/cabinet-no-hscroll.spec.ts` проходит на 320 и 390 px.
- **Чего нет намеренно:** выключателей у витринного имени, юридического имени, страны
  с городом, вида с отраслью и адресов точек (разбор BU не изменился); отдельного
  выключателя у реквизитов (решение BV: публичные реквизиты, которые не публичны, —
  противоречие в названии); кнопки возврата в разделах **личного** кабинета помимо тех,
  что уже даёт `CabinetSectionShell`.

## Слайс BX — карточка предприятия: одна витрина, одни выключатели, один стиль

Шипнуто 2026-11-22, следом за BW. Спека
`docs/superpowers/specs/2026-11-22-company-card-one-showcase-design.md`, план
`docs/superpowers/plans/2026-11-22-company-card-one-showcase-bx.md`. Просьба владельца
голосом по живому Arcon: часов нет, монеты выбрать негде, модули не выключаются, карточка
с карты беднее витрины, подписки выглядят чужими, а ниже 300 px всё едет вбок.

- **Живые адреса:** `/{locale}/cabinet/companies/[id]` (выключатели и выбор монет),
  карточка точки в навигаторе (страницы «Место» и «Витрина»), `/{locale}/companies/[id]`,
  раздел «Подписки» в `/{locale}/cabinet`.
- **Данные:** `Company.acceptedCoinIds` / `acceptedCardIds` (миграция
  `20261122200000_company_accepted_coins`); новые ключи набора `publicFields` колонки не
  требуют — пустая запись читается как умолчание.
- **Один набор выключателей на обе витрины.** `publicFields` дополнен модулями `photos`,
  `coins`, `socials`, `website`, `products`, `promos`; умолчание у всех — «показывать», то
  есть у нынешних предприятий не изменилось ничего. **Выключенный модуль вырезается из
  ответа фида**, а не прячется в вёрстке: `/api/crypto-map/poi` публичный, и «скрыть в
  браузере» значит отдать наружу то, что продавец велел не отдавать.
- **Часы и монеты заводятся у предприятия, точка наследует** (`src/lib/company-inherit.ts`).
  Это уточнение правила BN («часы принадлежат месту»), а не его отмена: своё у точки
  сильнее, но пустота больше не означает «часов нет». **Пояс наследуется вместе с часами** —
  часы без пояса состояние не считают, и взять расписание предприятия с поясом точки значило
  бы показать «открыто» по чужому времени. Неделя из семи «закрыто» считается пустой.
- **Монеты предприятия — модерируемое поле, а не документальное.** Бумага подтверждает
  лицо, а не монеты; но и молчаливой правки тут быть не может: смена монет у точки
  возвращает её в очередь (`POINT_MODERATED_FIELDS`), и наследуемый набор, меняемый мимо
  модератора, был бы обходом того же правила. Перестановка того же набора изменением не
  считается (`sameIdList` вынесен в `src/lib/id-list.ts` и читается обоими модулями).
- **Выключателями управляет право на карточку, а не владение** (`canEditSection(…, "card")`
  вместо `isOwner` — и на экране, и в самом действии: экран без действия не защита). У
  владельца остаются команда, KYB, удаление предприятия и выдача прав (решение BE).
- **Выбор монет — один компонент на обе формы** (`src/components/business/coin-picker.tsx`):
  поиск, чипы 44 px (правило AN), выбранные первыми. Прежде выбор жил только в форме точки —
  чипами 11 px без поиска, — и владелец сказал прямо: «нет функции выбрать монету». Функция
  была, найти её было нельзя.
- **Карточка с карты показывает то, что уже опубликовано:** унаследованные часы с «Открыто /
  Закрыто» и строкой «часы работы компании», ссылку «Профиль компании» (её не было вовсе),
  политику возврата, реквизиты на «Витрине», до трёх товаров с ценой и ссылкой на паспорт,
  описание на языке страницы тем же `localizedProse` и с тем же знаком машинного перевода,
  что на витрине. Строка «О компании», печатавшая имя заведения второй раз, убрана.
- **Подписки рисуются той же плиткой, что в кабинете владельца**, действия — кнопки 44 px,
  общий выключатель — та же кнопка-переключатель, что в рассылках. Второго вида витрины «для
  подписчика» не заводим: нажатие ведёт на ту же страницу предприятия.
- **Один заголовок на раздел** (`tests/cabinet-single-heading.test.ts`): восемь разделов
  кабинета печатали `<h2>` с тем же ключом, что уже стоял в шапке раздела.
- **Горизонтальной прокрутки нет до 280 px** (`tests/e2e/cabinet-no-hscroll.spec.ts` на
  280/320/390): виноваты были колонки подвала и знак в шапке. Текстовое увеличение Safari
  («Aa» 150 % на iPhone 15) даёт эффективные 262 px — ниже 280 подвал всё ещё едет, и это
  названо прямо, а не выдано за починенное.
- **Два дефекта, которые поймал только живой прогон, оба починены:** новые выключатели
  читал **только фид**, а публичная страница предприятия показывала сайт, товары, акции,
  фотографии и часы точки по-прежнему — продавец выключал «Товары в продаже», видел их
  исчезнувшими в карточке с карты и находил на своей же витрине (граница закреплена
  `tests/company-public-fields-surfaces.test.ts`: у каждого ключа гейт обязан стоять на обеих
  поверхностях, а чего на поверхности нет вовсе — названо с причиной); и знак машинного
  перевода стоял только на странице «Место». Попутно «1 изменение(я) отправлено на проверку»
  стало «Изменений отправлено на проверку: 1» — ICU-множественное прогон переводов не
  осиливает (та же болезнь, что в BD и BQ).
- **Модуль `products` гасит список товаров предприятия**, но не убирает строку продавца с
  паспорта товара: уйти из «где взять» — это пауза предложения (BC), и подменять её
  выключателем витрины значило бы два пути к одному состоянию.
- **Живой прогон 22 ноября** шёл на **своём** временном предприятии
  (`scripts/bx-live-seed.ts` / `bx-live-clean.ts`), живой Arcon только читался — менять
  монеты и выключатели чужого предприятия ради проверки нельзя. Проверено браузером на
  390 px по-русски: в карточке с карты унаследованные часы («Закрыто · откроется Пн в 09:00»,
  «Часы работы компании», суббота 10:00–14:00 у точки без своего расписания), монеты BTC/ETH,
  товар «99 CZK / pcs», возврат 14 дней, реквизиты и «Профиль компании»; выключение
  «Принимаемых монет» в кабинете убрало их из фида (`coinSpecific: false`), а точку на карте
  оставило; выключение товаров, часов, фотографий и сайта убрало их и из фида, и с витрины,
  включение вернуло; сотрудник с `card: EDIT` видит 13 выключателей, с `card: VIEW` — ни
  одного; добавление SOL у залистованного предприятия легло в `CompanyRevision` с делом на
  27 ноября, а витрина и фид остались с BTC/ETH; в подписках один заголовок, плитка с
  логотипом и ссылкой на витрину; прокрутки нет на 280/320/390.
- **Чего в слайсе нет намеренно:** своего вида витрины для подписчика; выключателей у
  витринного имени, юридического лица, страны с городом, вида с отраслью, адресов точек и
  реквизитов (разборы BU и BV не изменились); ширин ниже 280 px.

## Слайс BY — карточка предприятия: баннер, реклама из кабинета, одна карточка на две поверхности

Шипнуто 2026-11-22, следом за BX. Спека
`docs/superpowers/specs/2026-11-22-company-card-banner-ads-design.md`. Просьба владельца
голосом и два круга макетов до единой строки кода — дизайн согласован до постройки
(«в принципе, так отлично»).

- **Живые адреса:** `/{locale}/companies/[id]` (новый порядок), страницы «Место» и
  «Витрина» в карточке точки навигатора, `/{locale}/cabinet/companies/[id]/ads` — студия
  баннера, `GET /api/company-card/[id]` — карточка для навигатора.
- **Данные:** `CompanyAd` (вид, заголовок, текст, язык, кадр или ролик, заставка,
  озвучка, промокод, срок, дата события, одно действие, статус, порядок) и
  `Company.paymentMethods`; миграция `20261122210000_company_ads`. Корень медиа —
  `AD_MEDIA_ROOT` (`/var/www/trientes-uploads/ads`), блок nginx расширен седьмым словом
  (копия конфига — `/home/dv/trientes-artifacts/nginx-trientes.bak-20261122-ads`).
  **При переносе на другую машину каталог надо воссоздать.**
- **Порядок карточки — решение владельца:** баннер → компания с рассказом и действиями →
  **реквизиты и контакты одним баннером** → часы → **точки приёма баннерами** → «принимаем
  к оплате». Ниже прежние разделы (документы, кэшбэк, акции, товары, онлайн-точки).
- **Баннер чистый, управление под ним.** Поверх кадра не лежит ничего: текст поверх
  светлой фотографии нечитаем, а кнопка поверх кадра отнимает у кадра нажатие — владелец
  отверг и то и другое прямо. Под кадром одна полоса: слева точки карусели, справа кнопки
  44 px («ролик», «слушать», «подробнее»). Нажатие на сам кадр равно «подробнее»: кадр —
  самая большая цель на экране. Описательная часть (метка, заголовок, текст, условия,
  промокод рамкой, одно действие) раскрывается **под** баннером. Листание — родная
  прокрутка со снапом, а не свой разбор жеста: у навигатора свой разбор уже есть (AK), и
  второй внутри него спорил бы за палец.
- **Реклама — своя строка, а не акция.** `MerchantPromo` (BG) это объект **рассылки** с
  аудиторией, квотой и антиспамом; баннер никто никому не шлёт. Одна строка на оба смысла
  означала бы, что ограничитель рассылки молча гасит витрину.
- **Озвучка: своя запись сильнее синтеза.** Причина владельца дословно — «люди, которые
  едут за рулём». Нет записи — текст читает `speechSynthesis` на языке материала
  (прецедент озвучивания паспорта товара в BB). Серверного синтеза не берём: платный вызов
  на каждый материал и каждый язык, а кредиты чужой службы в этом проекте уже кончались
  посреди работы (BQ). Длительность записи не проверяем (`ffprobe` на машине нет, правило
  BB) — предел честно в байтах.
- **Модерации у рекламы нет** (та же развилка, что паспорт BB, цена BC, акция BG):
  объявляет залистованное и не снятое надзором предприятие правом `promos: EDIT`, гасят
  надзор AR и жалоба AQ. Очередь на каждый ролик означала бы, что рекламы не будет:
  материал живёт неделю, а срок очереди пять рабочих дней. Десятого раздела прав не
  заводим — реклама работа маркетолога, и `promos` уже его. **Ссылок в тексте нет**
  (правило BG): текст читает голос, ссылка в голосе бессмысленна, переход один и названный.
- **Кадр — только наш файл** (`isOwnMedia`): чужой адрес исчезнет в день, когда его уберут,
  и унесёт с собой баннер. Тип читается по первым байтам (правило BB), `svg` в список не
  входит.
- **Одна карточка на две поверхности.** Модель представления собирает
  `src/lib/company-card/view.ts`, рисуют одни и те же клиентские компоненты
  `src/components/company-card/*`. Живой прогон BX уже показал цену второй сборки:
  выключатели читал только фид, а витрина показывала выключенное. Состояние часов считает
  **сервер** — пояс магазина не пояс браузера (разбор BN). Граница —
  `tests/company-public-fields-surfaces.test.ts`: поверхность «витрина» теперь это сборка
  плюс страница.
- **Навигатор берёт карточку отдельным запросом** (`/api/company-card/[id]` при открытии
  точки), а не через фид bbox: в кадре бывает двести точек, и реклама с реквизитами у
  каждой раздула бы ответ, который рисует карту. Сбой чтения оставляет точку с её
  собственными адресом и часами, а не ломает страницу.
- **«Витрина» в навигаторе — только товары** (решение владельца: «витрина — это витрина»).
  Адрес, телефон, сайт, реквизиты и соцсети ушли на «Место». Правило касается **нашей**
  точки: у зеркала BTC Map и у финтех-точки карточки предприятия нет вовсе, и витрина
  остаётся им прежней — иначе чужая точка стала бы пустым экраном.
- **Состояние «открыто/закрыто» одно на весь сайт** (`CardOpenBadge`): закрыто красным,
  открыто зелёным, подложка непрозрачная — плашка стоит и поверх фотографии. Прежде
  «закрыто» было серым и терялось в списке дней.
- **Точка приёма — баннер** с фотографией места, нажатие ведёт в навигатор на саму точку.
  Маленькой плитки 80×80 («маленький кубик», жалоба владельца) больше нет; своя неделя
  точки печатается под баннером только если она **своя**, а не унаследованная.
- **Способы оплаты помимо монет** (`cash`, `card`, `transfer`) — свободное поле, как часы
  и вид заведения: фильтром карты не служит, места и хозяина не меняет, неправда ловится
  жалобой. Монеты остаются модерируемыми (BX) — их читает фид и по ним ищут.
- **Дефект, который поймал только живой прогон:** кнопка «слушать» спрашивала
  `"speechSynthesis" in window` прямо на отрисовке, и разметка сервера с браузером
  расходилась — первая же страница с баннером давала ошибку гидратации (React #418).
  Теперь кнопка есть у всякого материала с текстом, а браузер без синтеза просто молчит.
  Там же убраны два повтора в навигаторе: юридический адрес рядом с адресом точки и вторая
  строка политики возврата.
- **Живой прогон 22 ноября** шёл на своём временном предприятии
  (`scripts/by-live-seed.ts` / `by-live-clean.ts`), живой Arcon только читался: баннер с
  двумя материалами и каруселью, раскрытие с промокодом «Копировать» и «Открыть товар»,
  реквизиты с контактами одним блоком, часы с красной плашкой на одной строке с
  заголовком, точка баннером с фотографией и «Открыть на карте», «Здесь принимают»
  (BTC/SOL/ETH + наличные и карта), товар строкой; в навигаторе «Место» показало тот же
  баннер, монеты точки, часы и реквизиты, «Витрина» — один товар и «Профиль компании»;
  студия в кабинете отвергла текст со ссылкой вслух; загрузка: svg и не-mp4 — `bad_type`,
  без сеанса — `unauth`, с правом `card`, но без `promos` — `forbidden`, загруженный файл
  отдаёт nginx; прокрутки вбок нет на 280/320/390 px.
- **Чего в слайсе нет намеренно:** платных слотов и чужой рекламы в карточке (платежей
  нет); модерации роликов, своей очереди и своего права; серверного синтеза речи и
  машинного перевода рекламного текста (решение BB); счётчика показов (решение BG: показ
  честно считает только счётчик в браузере, которого у нас нет); расписания показа по
  часам и таргетинга по человеку (гео-таргетинга нет — решение BG); оплаты из витрины
  (эквайринга нет, место под кнопку стоит).

## Слайс BZ — страница материала: место, срок события, живой голос

Шипнуто 2026-11-23. Спека `docs/superpowers/specs/2026-11-23-ad-page-place-voice-design.md`
(плана отдельным файлом нет: слайс делался одним проходом). Просьба владельца голосом,
продолжение BY: баннер должен идти с карточкой **везде**, нажатие — вести в отдельное
место, где с материалом можно работать; у события — начало и конец; голос должен быть
живым; у объекта рекламы — своё место и то, что там принимают.

- **Живые адреса:** `/{locale}/ad/[id]` — страница материала; баннер теперь ещё в
  `/{locale}/cabinet/companies/[id]` (предпросмотр владельцу) и на плитке подписок в
  `/{locale}/cabinet`; место, конец события и озвучка — в студии
  `/{locale}/cabinet/companies/[id]/ads`; `POST /api/ads/voice`.
- **Данные:** `CompanyAd.{eventEndAt, placeName, placeAddress, placeLat, placeLon,
  placeAcceptedCoinIds, placeAcceptedCardIds, placePaymentMethods, audioGenerated,
  audioVoice, audioTextHash}`; миграция `20261123060000_ad_place_voice`.
- **Жалоба «баннера нет на обычной карточке» подтвердилась наполовину, и вторая
  половина важнее.** На витрине баннер был — его не было **видно**, потому что у
  материала стояла дата начала «завтра»: материал честно ещё не начался. А вот в
  кабинете владельца и в подписках баннера не было вовсе — там карточка не
  собирается, рисуется плитка. Теперь собирается: предпросмотр владельцу показывает
  ровно то, что видит посетитель (`buildCompanyCard`, та же функция — вторая сборка
  одной витрины уже расходилась в BX).
- **Место материала — не точка приёма, и на карту навигатора оно не попадает.**
  Карта обещает «здесь принимают монеты», а офис, площадка события или дом в продаже
  такого не обещают. Поэтому место живёт полями самого материала, а не строкой
  `CompanyPoint`: своя булавка, свой адрес и свой набор «что здесь принимают»
  (монеты, наличные, карта) — свободное поле, как часы и вид заведения в BN.
  «Открыть на карте» центрирует навигатор на координате (`?at=широта,долгота`):
  карточке открываться нечему, и это сказано честно.
- **Название или адрес без булавки местом не считаются** (`place_coords_required`):
  «где-то в Херизау» — это строка, а не «где». Монеты и способы оплаты **без места не
  сохраняются вовсе**: обещание «тут берут биткойн» без адреса относится неизвестно к
  чему. (0,0) отвергается, как у точки приёма: это незаполненная форма, а не Атлантика.
- **Событие получило конец** (`eventEndAt`), а `eventAt` остался началом — колонку не
  переименовывали, данные уже есть. Конец без начала сроком не является
  (`event_required`), конец раньше начала отвергается вслух (`event_backwards`), конец
  в тот же день законен. **Времени суток нет:** часового пояса у материала нет, а «в
  18:00» без пояса — неизвестно чей вечер (разбор BF про срок задачи и BN про часы).
- **Голос теперь наш, и это сознательная отмена решения BY** («серверного синтеза не
  берём — платный вызов на каждый материал и каждый язык»). Платим не за показ:
  запись делается **один раз в студии** и дальше это обычный mp3, который отдаёт
  nginx. Выбор голоса (11) и манеры чтения (спокойно / бодро / торжественно) — у
  продавца; инструкция по интонации уходит в модель вместе с текстом, и это вся
  разница между диктором автоответчика и человеком.
- **Своя запись сильнее нашей** (правило BY сохранено): загруженный файл синтез не
  перетирает. **Текст правили после озвучки — рядом стоит честная строка «запись
  сделана по прежнему тексту»** (`audioTextHash`): молча переозвучивать нельзя (чужие
  деньги), молча оставлять расхождение — тем более. Отпечаток приходит из ответа
  маршрута, а не считается при сохранении: посчитанный заново он объявил бы
  устаревшую запись свежей.
- **Суточный потолок озвучек (30) считается по журналу предприятия** (`AD_VOICED`) —
  он уже есть и неизменяем; своей таблицы под один счётчик не заводим. Счёт до
  работы (приём BC). Три беды различаются словами: «не настроено», «слишком длинно»,
  «служба молчит» (правило BG о погасшей кнопке).
- **Покупки на странице материала нет** и не может быть: платежей и кошелька в
  проекте нет ни одного. Переход к товару ведёт на паспорт с ценой, а под кнопкой
  стоит строка «оплата идёт вне платформы».
- **Публичных комментариев нет** — это отдельный слайс, а не кнопка: обсуждение,
  которое видят все, требует модерации, жалобы, блокировки и защиты от заваливания
  (разбор BQ). Вместо него на странице — приватный вопрос магазину (BQ), у него есть
  ответственный, и подписка (BG).
- **Стрелочки порядка получили слова** («Выше», «Ниже») и номер места в карусели у
  каждой опубликованной строки: голая стрелка ничего не говорит — та же жалоба, что
  закрыл слайс AN у действий очереди.
- **Голос отчётов ассистента тоже стал живым:** `scripts/tts.mjs` передаёт модели
  `instructions` (темп, мелодика, паузы, ударение на числах) и принимает `--style`
  для разовой манеры. Прежде голос читал отчёт ровно, одной высотой.
- **Живой прогон 23 ноября** (временные владелец, наблюдатель, подписчик, предприятие,
  точка, товар и два материала — всё убрано за собой; браузер 390 и 320 px по-русски):
  страница материала отдала 200 за 1,3 с и показала кадр, текст, промокод с
  «Копировать», кнопку товара со строкой «оплата согласуется с продавцом», место
  `LMNT Offices` с картой, «здесь принимают: BTC, ETH, наличные, банковская карта»,
  «открыть на карте», подписку, вопрос магазину и второй материал внизу; нажатие на
  кадр баннера на витрине привело на эту же страницу; в студии нажатие «Записать
  снова» дало новую запись **за 2,4 с**, сохранение положило её в базу, а журнал
  прочитался рассказом («Элемент баннера озвучен · Проект дома за 7 дней»); правка
  текста после озвучки честно дала «Озвучено Trientes · записано по более раннему
  тексту»; в кабинете владельца появился предпросмотр баннера с подписью, в подписках
  — кадр материала над плиткой магазина; снаружи маршрут озвучки отдал 401 без сеанса,
  403 наблюдателю без права `promos` и 400 на пустой заголовок; горизонтальной
  прокрутки нет ни на 390, ни на 320 px.
- **Чего в слайсе нет намеренно:** публичных комментариев и отзывов; покупки и оплаты;
  счётчика показов и переходов (решение BY); модерации рекламы; машинного перевода
  рекламного текста (решение BB); булавки объекта на общей карте; времени суток у
  события; своей таблицы под счётчик озвучек.

## Слайс CC — реклама выходит через модератора, и поля в студии не ездят вбок

Шипнуто 2026-11-23, следом за BZ. Спека
`docs/superpowers/specs/2026-11-23-ad-moderation-queue-design.md` (плана отдельным файлом
нет: слайс делался одним проходом). Просьба владельца голосом: «сделай так, чтобы это было
безопасно для нас, чтобы там не заводилось всякое. У нас есть контроль — регистрация
предприятия, юридическое лицо проходит KYC, мы понимаем, кто за этим стоит. Такие вещи
нужно обязательно согласовывать через модератора»; и там же: «во время правок поля ездят
вправо-влево».

- **Живые адреса:** очередь `ads` (📣) в `/{locale}/admin/queues`, раздел «Материал» в
  `/{locale}/admin/cases/[id]`, студия `/{locale}/cabinet/companies/[id]/ads`, полоса
  предпросмотра на `/{locale}/ad/[id]`.
- **Данные:** `CompanyAdStatus += PENDING, REJECTED`; у `CompanyAd` — `submittedAt`,
  `decidedAt/ById`, `rejectionReason`, `pendingPayload`, `pendingAt`;
  `CaseSubjectType += COMPANY_AD`; `AdminAction += APPROVE_COMPANY_AD/REJECT_COMPANY_AD`;
  миграция `20261123090000_ad_moderation` (руками + `migrate deploy`).
- **Это отмена решения BY** («модерации у рекламы нет, очередь на каждый ролик означала бы,
  что рекламы не будет»). Разбор BY про скорость остаётся верным, но он промолчал о том, что
  реклама — **первый вид содержания, который предприятие показывает посетителям нашим
  голосом и нашим видео**: паспорт и цена это утверждения о товаре, а баннер — обращение к
  человеку, и за него отвечаем мы.
- **Три разные правки, и путать их нельзя.** Не опубликованный материал правится в колонках
  (снаружи его нет, защищать нечего — разбор BM). Материал **на проверке не правится вовсе**
  (`on_review`): иначе модератор смотрит ролик A, одобряет, а в карусель уезжает ролик B,
  подменённый секундой раньше; выход один — «Отозвать с проверки», и дело закрывается
  `CLOSED` **без решения** (прецедент `withdrawKyb` в AT: проверяющий работы не делал, и в
  аналитике труда отзыв работой выглядеть не должен). Правка **опубликованного** ложится
  слепком `pendingPayload`, а в карусели остаётся одобренное (дословно правило BM); ждущих
  правок не бывает двух — новая гасит прежнюю.
- **Слепок хранит форму, а не разобранные значения:** на одобрении он проходит ту же
  проверку, что живая форма (`readPendingPayload`), иначе правило, добавленное после
  сохранения слепка, обошли бы молча. Негодный слепок даёт `payload_invalid`, а не тихое
  применение.
- **Публикует только модератор.** Кнопки «Опубликовать» у продавца нет **вовсе** — ни в
  студии, ни на странице предпросмотра: кнопка, которую действие всё равно отвергает, хуже
  её отсутствия (правило BI). Возврат из архива ведёт в черновик, а не в карусель: «когда-то
  одобрено» не значит «одобрено сейчас».
- **Места в карусели считаются по `PUBLISHED + PENDING`** (`adSlotsTaken`): считай только
  опубликованные — и потолок вскрылся бы в момент одобрения, отказом по делу, которое
  проверяющий уже проверил.
- **Очередь своя, а не внутри `companies`** (мотив AS): посмотреть ролик и послушать озвучку
  — отдельная работа, и её можно поручить человеку, которому незачем видеть KYB-документы.
  Срок **2 рабочих дня**: кампания живёт неделю, и пятидневный срок означал бы, что реклама
  не выходит никогда. Лист из шести пунктов, обязательны три — права на кадр, отсутствие
  вводящих в заблуждение обещаний, допустимость содержания.
- **«Кто за этим стоит» вынесено в дело:** в разделе «Заявка» стоят юридическое
  наименование, номер регистрации, страна и состояние KYB — ровно то, на что сослался
  владелец. Новой проверки не заводили: это вынос уже имеющегося факта туда, где
  принимается решение.
- **Модератор смотрит тот же баннер, что посетитель** (`CaseAd` + `AdBanner`), а у ждущей
  правки под ним «было → стало» (`adDiff`). Предложенные значения накладываются на баннер
  поверх живых: проверяющий обязан смотреть тот ролик, который просят выпустить, а не
  прежний. Для этого же модератору очереди `ads` открыт предпросмотр `/{locale}/ad/[id]`
  (`hasQueueAccess`) — без единой кнопки продавца.
- **Прежние два опубликованных материала в проде остались в карусели:** модерация касается
  новых отправок и правок, а снимать живой баннер задним числом значило бы наказать за
  правило, которого не было.
- **Дефект, найденный до прогона:** отказ по **правке** опубликованного материала продавцу
  не показывался вовсе — статус остаётся «в карусели», и причина молчала. Теперь причина
  видна и там, своими словами («ваши изменения не приняты… текущая версия остаётся»).
- **Вторая половина — «поля ездят вправо-влево», и причина оказалась не в вёрстке студии.**
  Safari на iPhone **приближает страницу**, когда фокус попадает в поле с кеглем меньше
  16 px, и после этого она ездит боком — ровно «во время правок». Поля проекта стояли
  `text-sm` (14 px) с первой фазы. Правило теперь в `globals.css`: на узком экране поля
  ввода, списки и области текста не мельче 16 px (`!important` обязателен — класс Tailwind
  по весу сильнее селектора элемента). Настоящее переполнение тоже нашлось измерением: на
  280 px страница шире окна на 21 px, виновник — поле выбора файла в разделе бумаг (подпись
  у браузера своя и по-русски длиннее). **Прежний тест этого не ловил, потому что ходил по
  студии пустого предприятия** — там нет ни формы бумаг, ни предпросмотра, ни полей места;
  теперь он заводит материал и открывает студию **в режиме правки**, а заодно меряет кегль
  полей (прокрутки в Chromium при этом нет вовсе, и первая проверка такое пропускает).
- **Живой прогон 23 ноября** (временные продавец, два модератора с правом только на очередь
  `ads`, предприятие и материал — всё убрано за собой; браузер 390 px по-русски): в студии
  кнопки «Опубликовать» нет, отправка дала «У модератора» и закрыла правку; у модератора
  видна **одна** плитка 📣, дело со сроком 1 д 23 ч, раздел «Материал» с кадром,
  юридическим лицом и KYB; шесть пунктов листа отвечены, «проверил» подписано, и одобрение
  тому же человеку закрыто («утвердить должен кто-то другой»); второй модератор одобрил —
  материал в карусели витрины; правка заголовка легла слепком, витрина осталась прежней, в
  деле «запрошены изменения: 1» с «было → стало»; отказ с причиной стёр слепок, оставил
  материал опубликованным и показал продавцу причину; аудит — `APPROVE_COMPANY_AD` и
  `REJECT_COMPANY_AD` с видом решения, журнал предприятия читается рассказом
  (`AD_SUBMITTED → AD_APPROVED → AD_CHANGES_SUBMITTED → AD_REJECTED`). Снаружи: черновик
  анониму — 404, модератору очереди — 200 с плашкой и без кнопок продавца.
- **Чего в слайсе нет намеренно:** модерации бумаг объявления (решение BV: их судит тот же
  модератор пунктом листа); повторной проверки уже опубликованных материалов; своей очереди
  у акций рассылки (BG — другой объект со своей квотой); автоматического снятия материала
  по жалобе (жалоба на точку и надзор AR уже гасят всё предприятие).

## Починка CD — поиск адреса ставит метку, на месте материала стоит знак предприятия

Шипнуто 2026-11-23, следом за CC. Спеки нет: две просьбы владельца голосом по живой
ALTA Invest — «ввожу адрес, нажимаю «найти на карте» — ничего не происходит, метку не
ставит» и «после публикации устанавливаем туда логотипчик компании».

- **Причина первой жалобы — один запрос вместо списка.** Запрос склеивался из обоих
  полей места, и «ALTA Invest GmbH, Brehmstraße 19, 1020 Wien» Nominatim не знает вовсе
  (живая проверка: пустой список), хотя один адрес без названия находит за 0,3 с.
  Название предприятия есть в реестре улиц только у знаменитых мест. Теперь кандидат не
  один, а список по убыванию точности (`src/lib/geocode-place.ts`, чистая функция под
  тестом): название с адресом → адрес без названия → одно название; запросы идут по
  одному до первого непустого ответа, с паузой 1100 мс — у Nominatim предел запрос в
  секунду, тот же шаг, что в самом маршруте геокодера.
- **Найденное сразу ставит метку, а набранный адрес остаётся как набран.** Прежде метку
  ставил только выбор строки в списке, то есть при единственном ответе — автоматически, а
  при трёх — никогда. Теперь метка встаёт на первое найденное, список остаётся открытым, и
  строка говорит «метка поставлена по первому найденному — выберите ниже другой, если это
  не он». Нормализованный адрес геокодера (у живого случая это «Brehmstraße, 1110 Wien,
  Österreich» вместо дома с индексом) подставляется **только** по нажатию на строку: пока
  человек не выбрал, подменять его слова нельзя — то же правило, что у подписи метки.
- **Исход поиска сказан словами.** «Ничего не происходит» и было тем, что человек видел:
  отказ жил серой строкой в 11,5 px. Теперь строка в 12,5 px полужирным и четыре
  состояния — ищем, метка поставлена, выберите другой, не найдено.
- **Поиск по набору и кнопка — одна работа** (`runSearch`): живой прогон поймал, что они
  шли параллельно и спрашивали геокодер **по два раза подряд** — шесть запросов на одно
  нажатие. Теперь нажатие гасит отложенный поиск и отменяет его запрос; по набору метка
  ставится только пока её нет (поставленную пальцем набор не дёргает).
- **Страна уходит в запрос только при кириллическом наборе:** там она решает, по каким
  правилам читать адрес (немецкие или общие, `translitLangForCountry`). У латинского
  набора `countrycodes` — жёсткий фильтр ответа Nominatim, и место в соседней стране она
  бы отрезала молча.
- **Знак предприятия на месте материала — отход от BZ** («на карту навигатора место не
  попадает»). Разбор BZ про фид остаётся в силе: строки `Poi` у места нет, в поиске,
  фильтрах и bbox-ответе его нет, монеты места ничего не обещают карте. Но ссылка
  «открыть на карте» несла только координату (`?at=`), и карта вставала **на пустом поле
  без всякой отметки** — ровно та жалоба. Теперь адрес называет материал (`?ad=<id>`),
  сервер отдаёт карте знак (`readAdPlaceFocus`, видимость — те же правила, что у баннера:
  черновик цели карты не получает), и на месте стоит кружок с логотипом, нажатие ведёт на
  страницу материала. Знак появляется **после публикации**, как и просил владелец.
- **Метка собирается одной функцией на все места** (`src/lib/logo-marker.ts`): её рисуют
  точки приёма в навигаторе, место материала на его странице и цель карты. Вид —
  прежний `.cmap-poi-logo` из AK, своего размера и цвета не заводили. Знака нет — кружок с
  первой буквой названия; битый знак на точке приёма метку снимает (под ней остаётся круг
  слоя), а у места материала — **нет**: под ним круга нет, и место осталось бы ничем не
  отмечено. На странице материала битый знак возвращает обычную оранжевую булавку.
- **Живой прогон 23 ноября** (временные запись, предприятие в Вене и опубликованный
  материал — `scripts/cd-live-seed.ts` / `cd-live-clean.ts`, убрано за собой; живая ALTA
  только читалась; браузер 390 px по-русски, **через настоящий домен**, иначе `/uploads/`
  отдаёт 404 и знак подменяется запасным): до нажатия «Метки ещё нет»; нажатие с
  названием и адресом дало 48.17594, 16.40522 и «Метка поставлена» за 2,5 с и три
  запроса вместо шести; тот же адрес без названия поставил метку сам по ходу набора;
  выдуманный адрес отвергнут словами; на странице материала метка со знаком предприятия и
  ссылка `/ru/crypto-map?ad=…`; навигатор по ней встал на месте с тем же знаком, нажатие
  ведёт обратно на материал; прокрутки вбок нет.
- **Найдено живым запросом, не наш код:** у ALTA Invest в карточке стоит «Brehmstraße 19,
  1020 Wien», а в OpenStreetMap Brehmstraße есть только в **1110 Wien** (Simmering) —
  структурный запрос с индексом 1020 отдаёт ту же улицу в 1110. Поэтому метка встаёт в
  Зиммеринге: либо индекс в реквизитах не тот, либо улица. Это данные предприятия, и
  правит их владелец.
- **Чего нет намеренно:** структурного запроса по частям адреса у места материала (поле
  одно и свободное — человек пишет «площадка у озера»); строки места в фиде карты, в
  поиске и в фильтрах (разбор BZ); подмены набранного адреса без нажатия; своего размера
  метки под место.

## Слайс CE — кадры внутри материала: восемь слайдов за одну загрузку

Шипнуто 2026-11-24. Спека `docs/superpowers/specs/2026-11-24-ad-slides-inside-material-design.md`
(плана отдельным файлом нет: слайс делался одним проходом). Просьба владельца голосом:
«чтобы можно было добавлять до восьми слайдов или видеоматериалов за один клик. Я хотел
зарядить много фотографий — не дало: добавляю вторую, он удаляет прежнюю. И чтобы они
слайдами постоянно менялись, условно раз в 15 секунд».

- **Жалоба верна, и дело не в загрузке, а в модели.** У `CompanyAd` было одно поле кадра
  (`mediaUrl` + `mediaKind` + `posterUrl`), и форма студии — одно поле «Кадр»: вторая
  загрузка перезаписывала первую. «Восемь слайдов с автолистанием» слайса CB — это восемь
  **разных материалов**, у каждого свой заголовок, текст, промокод, действие и своё дело у
  модератора; просьба же была про один рассказ с восемью кадрами.
- **Живые адреса:** поле «Кадры» в `/{locale}/cabinet/companies/[id]/ads`, карусель на
  `/{locale}/companies/[id]` и странице «Место» навигатора, галерея на `/{locale}/ad/[id]`,
  строка различий в деле очереди `ads`.
- **Данные:** `CompanyAd.slides Json?` — список `{kind, url, poster}`; миграция
  `20261124060000_ad_slides` **без бэкфилла**: пустая колонка читается как один кадр из
  обложки (`adSlides`), поэтому живые материалы в проде не тронуты.
- **Кадры лежат в самом материале, а не в своей таблице** — чтобы они проходили модерацию
  вместе с ним. Слепок правки (`pendingPayload`, слайс CC) хранит форму, и кадр из
  отдельной таблицы менялся бы мимо модератора, то есть одобренный ролик подменялся бы
  после одобрения. Теперь добавление фотографии к опубликованному материалу идёт тем же
  путём, что правка заголовка: слепком, через дело.
- **Обложка выводится из первого кадра, а не задаётся отдельно.** `mediaUrl`/`mediaKind`/
  `posterUrl` остались и означают первый кадр: их читают лента новостей, плитка подписок,
  метаданные пересланной ссылки и предпросмотр. Автор значения один — `parseAdInput`
  ставит их из `slides[0]`, и в форме то же делает `setSlides`.
- **Потолок карусели переехал из материалов в кадры** (`MAX_CAROUSEL_SLIDES = 8` вместо
  `MAX_PUBLISHED_ADS`): иначе у числа «восемь» стало бы два смысла (восемь материалов ×
  восемь кадров = шестьдесят четыре позиции). Один материал вправе занять карусель целиком
  — ровно просьба владельца; восемь материалов по кадру — как было. В карусель материал
  влезает **целиком или никак** (`takeAdsWithinSlides`): кадры — один рассказ, а перескок к
  следующему материалу переставил бы порядок молча. Отказ по потолку приходит и при
  отправке на проверку, и при сохранении слепка, и у модератора на одобрении.
- **Карусель плоская, уровень листания один.** Позиция — пара «материал, кадр»; кадры
  одного материала идут подряд и несут его текст, промокод, голос и действие. Точки считают
  позиции («Кадр 3 из 8»). Два уровня (точки по материалам, кадры сами меняются внутри)
  человек не различает — это читается как дёргающийся баннер. **Голос замолкает только при
  переходе к другому материалу:** внутри рассказа запись относится ко всем его кадрам, и
  глушить её на втором кадре значило бы обрывать фразу.
- **Пятнадцать секунд на кадр** (`AD_SLIDE_SECONDS`, было семь — решение владельца). Четыре
  границы автолистания из CB сохранены дословно: молчит за краем экрана, молчит при
  `prefers-reduced-motion`, молчит пока раскрыт текст / играет ролик / говорит голос, и
  останавливается **навсегда** от первого касания.
- **На странице материала кадры листает человек, а не часы:** лента со снапом и точки, без
  автохода. На страницу приходят читать, и уезжающий из-под глаз кадр мешает — в отличие от
  баннера, который обязан сам показать, что внутри.
- **Загрузка пачкой — один запрос** (`getAll("file")`, до восьми): мульти-выбор и есть
  «за один клик». Негодный файл отвергает **весь** запрос: принять половину пачки и
  промолчать о второй — молчаливая потеря кадров.
- **Дефект, который поймал только живой прогон:** пачка, не влезающая в потолок,
  **грузилась и молча теряла часть** (выбрал два при месте под один — взят один, об этом ни
  слова, второй файл остался на диске мусором). Теперь это отвергается **до** загрузки
  своими словами («выбрано больше, чем влезает»). Там же поправлены слова: в студии
  заголовок «Кадры» соседствовал со счётом «Слайд 1 из 5» (одна вещь двумя словами — та же
  болезнь, что «Сообщения клиентов» в BQ), а подписи различий в деле печатались кодами полей
  (`SLIDES`, `MEDIAURL`) — появился `admin.case.ad.field.*` и тест границы
  `tests/ad-diff-labels.test.ts`: у каждого поля `AD_DIFF_FIELDS` есть слова, и слов для
  исчезнувших полей нет.
- **Живой прогон 24 ноября** (временные продавец, два модератора с правом только на очередь
  `ads`, предприятие с материалом на пять кадров — всё убрано за собой; браузер 390 px
  по-русски, через живой домен): мульти-выбор двух фотографий дал 5 → 7 кадров (прежние
  целы), ещё две упёрлись в потолок с объяснением и погасшими кнопками, «Выше» у второго
  кадра перенесло обложку, сохранение правки опубликованного легло слепком на 8 кадров — а в
  карусели остались прежние 5; модератор увидел «Кадры: 5 · ▣▣▣▣▣ → 8 · ▣▣▣▣▣▣▣▣» и
  предложенный баннер на 8 кадров, одобрение второго модератора применило их в карусель и
  стёрло слепок; на витрине автоход прошёл 0 → 1 → 2 с шагом 15 с и встал навсегда после
  касания; страница материала показала 8 кадров с точками; прокрутки вбок нет на 320 и 390 px.
- **Найдено попутно, не дефект кода:** e2e узкого экрана падал на `/ru/cabinet` «шириной
  697 px» — на порту 3200 сутки с лишним висел забытый `next start` прошлой сессии, его
  CSS-файлы перезаписаны новой сборкой и отдавались 500, то есть страница мерилась без
  стилей. Сервер снят, прогон против живой сборки зелёный на 280/320/390. Та же уборка, что
  `vite --port 5181` в BJ и отладочные серверы в BO.
- **Чего в слайсе нет намеренно:** своей таблицы кадров и правки кадров мимо модерации;
  обрезки и поворота кадра в браузере; разной длительности у отдельного кадра (второе число
  означало бы раскадровку, то есть видеоредактор); переходов с затуханием (листание — родная
  прокрутка со снапом, правило BY); проверки длительности ролика (`ffprobe` на машине нет).

## Слайс CF — удаление материала, правка кадров под баннером, десктоп как телефон

Шипнуто 2026-11-24, следом за CE. Спека
`docs/superpowers/specs/2026-11-24-ad-delete-and-desktop-parity-design.md` (плана
отдельным файлом нет: слайс делался одним проходом). Просьба владельца голосом, три дела:
удалять содержимое баннера и карточки навигатора; править кадры прямо под баннером, «не
гонять снизу доверху»; и «в веб-версии мы не видим карточку, которую открываем».

- **Живые адреса:** кнопка «✕ Удалить» в списке материалов
  `/{locale}/cabinet/companies/[id]/ads`; предпросмотр с лентой кадров — первым блоком
  той же формы; закладка «Маршрут» в карточке точки навигатора на десктопе.
- **Удаление материала — отмена решения BY** («материал не удаляется: показанное
  обещание люди видели»). Разбор верен для *архива*, но архив оставляет строку в списке
  навсегда: живой прод нёс три пробных материала с одним названием `LMNT Offices`, и
  убрать их было нечем. **Удаляется показ, а не след:** `CompanyActionLog` неизменяем и
  переживает материал (`AD_DELETED` с названием).
- **На проверке материал не удаляется** (`on_review`) — по той же причине, по которой он
  не правится (CC): модератор смотрит именно это содержание. Кнопки нет вовсе, а не
  погашена (правило BI). **Открытое дело закрывается `CLOSED` без решения** (прецедент
  `withdrawKyb` в AT): удаление не работа проверяющего.
- **Файлы стираются только под нашим корнем и только осиротевшие**
  (`src/lib/ads/media-files.ts`, приём `companyDocFilePath`): адреса собираются и из
  колонок, и из **слепка правки**, потом вычитаются адреса остальных материалов — один и
  тот же кадр бывает в двух материалах, и удаление первого не должно гасить второй. Живой
  прогон это и показал: из пяти файлов стёрлись четыре, пятый держал черновик. Бумаги
  материала уходят каскадом (`CompanyDocument.adId`), их файлы — тем же правилом.
- **Подтверждение — второе нажатие той же кнопки** (приём BT), а не диалог: на телефоне
  диалог это ещё один экран ради одного слова.
- **Кадры правятся под баннером.** Кадры добавлялись пачкой и убирались уже в CE, но
  список стоял наверху формы, а предпросмотр — в самом низу: человек смотрел на одно, а
  правил другое. Теперь предпросмотр первый, под ним лента миниатюр, под ней один видимый
  ряд: «+ Фото», «+ Ролик», «← Влево», «Вправо →», «Заставка» (у ролика), «✕ Убрать».
  Прежний длинный список кадров с четырьмя кнопками у каждого удалён.
- **Показанный кадр и правимый — одно число.** `AdBanner` принял управляемый номер
  (`activeIndex` / `onActiveIndexChange`) и признак `autoAdvance`: в студии часы кадры не
  листают — там правят. Второй «как это будет выглядеть» не заводим (болезнь двух сборок
  одной витрины, живой прогон BX).
- **Десктоп: страниц снова три, как на телефоне** — `route · card · showcase`, открывается
  середина. Причина жалобы: панель карточки 380 px жила внутри карты `md:h-[520px]`, а
  **подвалом панели стоял весь стек управления маршрутом** (~450 px) — листалке оставалось
  меньше полусотни пикселей, и ни баннера, ни адреса, ни часов, ни монет видно не было.
  Подвала больше нет вовсе: каждая страница получает всю высоту и свою прокрутку.
  Телефонная «Карта» — окно в живое полотно MapLibre, и на десктопе окна нет (карта стоит
  рядом), поэтому ключ подписи свой — `pageRoute`.
- **Масштаб, компас и «моё положение» на десктопе из панели убраны:** ровно такой же ряд
  уже стоит под картой в самом навигаторе, и одна команда в двух местах — расхождение, а
  не удобство. **Карта на десктопе выше** (`md:h-[600px] xl:h-[680px]`).
- **Страница, которой на этой ширине нет**, читается как «Место» (`?point=` просит
  телефонную «Карту»): иначе `indexOf` даёт −1, и человек на десктопе попадал бы в маршрут.
- **Два дефекта, которые поймал только живой прогон:** знака `＋` (U+FF0B) в шрифте
  проекта нет — кнопка читалась «▯ Фото»; и плитки добавления, стоявшие последними в
  ленте, при пяти кадрах уезжали за правый край, то есть самое частое действие пришлось бы
  искать прокруткой (поэтому добавление и переехало в видимый ряд).
- **Чего в слайсе нет намеренно:** корзины и восстановления удалённого (для этого есть
  архив); удаления без следа в журнале; перетаскивания кадров мышью (обмен соседей словами
  работает и пальцем, правило AN); своей страницы «Маршрут» на телефоне (там она «Карта» —
  окно в полотно, и это разные вещи); изменения ширины десктопной панели.

## Слайс CI — права на карточку доказываются письмом с домена

Шипнуто 2026-11-24. Спека `docs/superpowers/specs/2026-11-24-domain-claim-inbound-email-design.md`
(плана отдельным файлом нет: слайс делался одним проходом). Просьба владельца голосом:
«у нас есть домен любой монеты и их почта поддержки. Если кто-то из них отправит письмо к
нам на ящик, который мы представим на сайте, с этого же домена — неважно с каким
префиксом, главное чтобы домен совпадал, — то понятно, что это действительно эта команда.
Тогда отправим им поздравительную открытку: добро пожаловать, вот вам API для той
информации, которую вы обычно отдаёте другим агрегаторам, а если у вас есть своё API —
просьба предоставить. Если проблемы — на модератора; если модератор не имеет квалификации
— главный модератор направит нашим IT-специалистам, чтобы поженить их API с нашим. Это
всё равно проходит через модерацию».

- **Живые адреса:** `/{locale}/for-projects` (инструкция, `?domain=` подставляет домен),
  `/{locale}/project-invite/[token]` (приём приглашения), очередь `domainClaims` (✉️) в
  `/{locale}/admin/queues`, раздел «Письмо с домена» в `/{locale}/admin/cases/[id]`.
- **Данные:** `DomainClaim`, `DomainClaimEmail` (`messageId @unique`), `DomainClaimTarget`,
  `DomainClaimInvite`; `CaseSubjectType += DOMAIN_CLAIM`, `AdminAction +=
  APPROVE/REJECT_DOMAIN_CLAIM`, `AdminNotificationKind += DOMAIN_CLAIM_ENGINEERING`;
  миграция `20261124100000_domain_claim`.
- **Зачем вообще.** Дверь «это наш проект» в коде есть с слайса D (подпись владельца
  контракта, запись в DNS, файл на домене), и за всё время по ней не прошёл **никто**:
  живых заявок ноль. Причина не в коде — у человека, который в проекте отвечает за
  листинги, доступа к DNS обычно нет, а письмо с рабочей почты он отправляет каждый день.
- **Доказывает DKIM, а не `From`.** Поле `From` пишет сам отправитель, подделать его стоит
  ноль; «домен совпал» по нему было бы проверкой только на вид. Читается единственный
  заголовок `Authentication-Results`, чей `authserv-id` равен нашему серверу (остальные
  пишут чужие релеи), берётся **верхний** (при приёме он добавляется сверху), и только
  `pass`. `dmarc=pass` засчитывается лишь вместе с `spf=pass`: DMARC проходит и через
  подпись чужого домена, и тогда доказан он, а не домен `From`. **Письмо без доказанного
  домена заявки не заводит вовсе** — не «заводит на проверку»: иначе очередь засыпали бы с
  любого адреса. Такое письмо остаётся в ящике непрочитанным и считается в логе прогона.
- **Домен берём из своих данных:** у карточки — сайт из неё самой, иначе официальный сайт
  монеты из каталожной записи (у 54 посеянных карточек своего сайта нет, так что второй
  источник — основной, он покрывает 54 из 55); у финтех-записи — её `website`. Домен,
  названный заявителем, доказательством быть не может по построению. Родитель домена
  принимается (владелец зоны владеет и поддоменом), поддомен — тоже, но в деле это сказано
  словами; публичный суффикс (`co.uk`) совпадением не считается.
- **Права передаёт не одобрение, а переход по ссылке.** У отправителя письма нет учётной
  записи, и передавать некому; одобрение шлёт приветственное письмо с одноразовой ссылкой
  на каждый выбранный объект (14 дней, в базе только sha256, гонку снимает условный
  `updateMany`) — это и есть «поздравительная открытка» из просьбы. Занятая цель видна в
  деле, но не выбирается: передача от одного живого человека другому — не эта дверь.
- **Одно письмо — одно дело, несколько целей.** Один домен отвечает нескольким объектам
  сразу (`crypto.com` — и монета, и сервис), поэтому цели лежат строками и модератор
  отмечает галочками, что отдать. Второе письмо того же домена при открытой заявке ложится
  в неё строкой, а не плодит дело.
- **Эскалация к инженерам** — кнопка «Передать нашим специалистам» в деле: звонит
  владельцам (`DOMAIN_CLAIM_ENGINEERING`). Приёма чужого API в слайсе **нет**, и страница
  «Для проектов» говорит это прямо: адрес фида читает человек, соединяют инженеры.
  Обещать API, которого нет, нельзя.
- **Своего разборщика MIME в проекте не было** — письма мы только отправляли. Разведка до
  прогона показала, что без него в деле стояли бы границы частей, переносы со знаком
  равенства и html-копия, а тема выглядела бы как `=?UTF-8?Q?…`. Появился
  `src/lib/claims/mime.ts` (RFC 2047, `quoted-printable`, `base64`, выбор `text/plain`,
  вложения не читаются вовсе). Там же поймано, что **граница частей регистрозависима**:
  один `toLowerCase()` на тип и на границу ломал разбор.
- **Нет ключей ящика — двери нет вовсе** (`CLAIM_IMAP_HOST/USER/PASS`, `CLAIM_INBOX_ADDRESS`):
  инструкция «напишите нам» без чтения ящика ведёт в тишину (правило AV). Прогон воркера —
  `*/5 * * * *`, при отсутствии ключей молчит и лог не засоряет.
- **Найдено разведкой:** наш сервер **не ставит** `Authentication-Results` на письмо,
  отправленное через наш же SMTP (локальная доставка), а IP сайта не входит в SPF домена
  (`v=spf1 mx ~all`) — то есть внешнее письмо с проверенной подписью себе самим не
  организовать. Полная цепочка прогнана на письме, положенном в ящик через IMAP APPEND;
  сам разбор подписи накрыт тестами (`tests/claim-email-auth.test.ts`). **Одно письмо с
  gmail от владельца закроет и эту последнюю проверку.**
- **Живой прогон 24 ноября** (временные карточка, две финтех-записи, два проверяющих и
  представитель проекта — всё убрано за собой; браузер 390 px по-русски): письмо прочитано,
  домен доказан DKIM, имя `Ольга Сергеева` и тема раскодированы, тело взято из `text/plain`;
  три цели, занятая не выбрана; дело со сроком 3 рабочих дня; повторное чтение второго дела
  не завело; лист из пяти пунктов, «проверил» и «утвердил» — **разные люди**; снятая
  галочка соблюдена (финтех владельца не получил); приветственное письмо пришло в наш
  ящик с живой ссылкой; переход по ней сделал перешедшего куратором карточки, повтор дал
  «Эта ссылка уже использована».
- **Живой прогон поймал три дефекта, все починены:** сотруднику обязателен второй фактор
  (BA) — прогон упирался в экран его заведения; письмо на несуществующий ящик отбивается
  `550`, и тогда **приглашения гасятся, а решение не записывается** (правило «без письма
  ничего не передано» проверено вживую); заголовок дела печатал английское `3 objects` в
  русском экране.
- **Попутно:** у двух прежних видов звонка сотруднику (`ACCESS_REVIEW_DUE` из AS и
  `PRODUCT_REPORTED` из BB) **не было подписи вовсе** — на экране колокольчика стояло бы
  имя ключа. Закрыто и накрыто `tests/notification-labels.test.ts`. И плашка `SEEDED` на
  карточке монеты вела на `/request`, то есть звала проект **завести вторую** карточку
  рядом со своей же; теперь ведёт на «Для проектов» с подставленным доменом.
- **Чего в слайсе нет намеренно:** приёма чужого API и чтения фидов проектов (ТЗ 6.7 —
  своя линия); **бирж каталога** (у 581 строки нет ни владельца в данных, ни экрана правки
  — подтвердивший домен не получил бы ничего; отдельный слайс «кабинет каталожной биржи»);
  точек предприятий (у них своя дверь AY и KYB); исходящего кода на ролевой ящик
  (`admin@`, `postmaster@`) — входящее письмо проходимее, а два механизма почты означали бы
  две двери к одному доказательству; вложений во входящем письме; автоматического
  одобрения без человека (владелец сказал прямо: «это всё равно будет проходить через
  модерацию»).
- **Ящик включён 2 декабря 2026** (пароль дал владелец): в `.env` стоят
  `CLAIM_IMAP_HOST/PORT/USER/PASS` и `CLAIM_INBOX_ADDRESS`, дверь «Для проектов» и
  строка «Это ваш сервис?» на страницах объектов видны живьём (`/{ru,en}/for-projects`
  — 200 с адресом ящика). Копия `.env` до правки —
  `/home/dv/trientes-artifacts/env-backup-20261202T144717Z.txt`. Что выяснилось живьём:
  `authserv-id` настоящих входящих писем — `mail.selyanska.eu`, то есть умолчание
  (`SMTP_HOST`) верное; разбор подписи проверен не на своей фикстуре, а на живом
  письме снаружи (отчёт DMARC от Google: `dkim=pass header.d=google.com` → домен
  доказан, наших объектов ноль → `no_subject_match`); прогон воркера читает ящик сам —
  пробное письмо без подписи дало `claim mailbox ok: 1 read, 0 claimed, skipped
  {"no_proof":1}` и **осталось непрочитанным**, как задумано. Ящик вычищен: 16 прежних
  писем (наши SMTP-тесты, письма сброса пароля и отчёты DMARC) помечены прочитанными и
  перенесены в `Archive` — ящик это очередь, а не склад, и прогон иначе разбирал бы их
  заново каждые пять минут. **Остаётся решение владельца, не код:** в этот же ящик
  идут отчёты DMARC (алиас `dmarc@` → `listing@`), по 2–4 в сутки. Заявки они не
  заводят (домен `google.com` ни с одним нашим объектом не совпадает), но ложатся
  непрочитанными и разбираются каждый прогон, а через месяц упрутся в потолок
  `MAX_FETCH = 50` и начнут вытеснять настоящие заявки. Чинится в Mailcow — перевести
  `dmarc@` на другой ящик; пароль доменного админа только у владельца. Сам пароль
  `listing@` лежит только в `.env` и в копии рядом; переданный файл `/tmp/mail` стёрт.

## Слайс CK — касса мерчанта: продажа, чек, копия покупателю

Шипнуто 2026-11-25. Спека `docs/superpowers/specs/2026-11-25-merchant-sales-receipts-design.md`
(плана отдельным файлом нет: слайс делался одним проходом). Просьба владельца голосом:
«исполняй всё по очереди согласно ТЗ» — § 6.3 «Продажа и чеки» был следующим
неисполненным пунктом задания по порядку, и на нём стоит всё остальное: дашборд (6.6),
отчётность (6.4), сегменты покупателей (6.7), криптобухгалтерия (6.8), начисление
кэшбэка и уровни по обороту (§ 7). Каждый прежний слайс откладывал своё число одними
словами — «нет эквайринга».

- **Главное решение: продажа — не платёж.** Эквайринг в ТЗ исключён из объёма
  разработки (§ 5), факта платежа сайт не видит. Но продажа — это **уход товара с полки
  и чек**, а деньги идут мимо нас (наличные, карта терминала, перевод, крипта через
  чужой шлюз). Ровно это слайс и строит, и ровно это говорит человеку на экране — в чеке
  стоит «оплата происходит вне платформы; за продажу отвечает продавец».
- **Живые адреса:** `/{locale}/cabinet/companies/[id]/sales` (касса и список чеков),
  `/{locale}/cabinet/companies/[id]/sales/[saleId]` (чек продавца),
  `/{locale}/receipt/[token]` (копия покупателю, `noindex`), `/{locale}/cabinet/receipts`
  и `/{locale}/cabinet/receipts/[saleId]` (свои чеки покупателя).
- **Данные:** `Sale` (номер, полка, точка, валюта, витринная и фактическая суммы,
  кэшбэк, способ и заявленные факты платежа, статус, причина отмены, sha256 ссылки и
  срок, покупатель), `SaleLine` (снимок названия, единицы, цен, количества, ставки и
  суммы кэшбэка), `Company.saleSeq`, `StockMovement.saleId`; миграция
  `20261125060000_merchant_sales_receipts`.
- **Товар уходит обычным `ISSUE` через `applyDeltas`** — у остатка один автор (правило
  BI), поэтому касса не уводит полку в минус даже под двумя одновременными кассами, а
  `scripts/stock-audit.ts` сходится без правок. Движение несёт `saleId` — иначе через
  месяц не ответить, откуда взялся расход (тот же мотив, что `supplyLineId` в BI).
- **Цена — из предложения продавца и только вниз.** Продаётся товар с живым
  `ProductOffer` этого предприятия (у цены один автор, правило BC; пауза значит «сейчас
  не продаём»). Понижение разрешено — продажа по согласованной цене бывает, — и тогда
  **скидка выводится вычитанием**, а не хранится третьим числом, которое разошлось бы с
  первыми двумя. Выше витринной нельзя: витрина — обещание покупателю.
- **Услуга с полки не списывается.** Единицы `service` и `hour` — работа, а не товар, и
  такая строка не требует ни полки, ни остатка. Угадывать «есть ли строка остатка»
  нельзя: кончившаяся полка тоже имеет строку, только с нулём.
- **Кэшбэк считается, но не начисляется.** Ставка берётся действующей на момент продажи
  (`effectiveCashback`: товар → категория → предприятие) и ложится **снимком** в строку
  чека: ставку потом поменяют, а чек неизменяем. Баланса нет — кошелька платформы нет, и
  «вам начислено» было бы обещанием денег (решение BD).
- **Факты платежа — заявление продавца.** Способ и у крипты монета, курс и сумма в
  монете пишутся как его слова и так подписаны. ТЗ § 5.2 требует в чеке обе суммы;
  наблюдать их мы не можем, а выдать своё табло за курс сделки значило бы придумать факт.
- **Копию получает тот, кому её дали.** Продавец чужого логина не набирает — иначе любой
  кабинет можно засыпать чеками. У чека одноразовая ссылка (в базе только sha256, срок
  30 дней), её показывают QR-кодом с экрана кассы (приём CH). Ссылка — предъявитель, как
  бумажный чек; «показать QR снова» выдаёт **новую** ссылку и гасит прежнюю (токена в
  базе нет, а держать предъявитель открытым нельзя: чек — это состав покупки). Привязать
  чек к кабинету можно только у **залистованного и не снятого надзором** предприятия:
  страница по ссылке — дело держателя, а строка в чужом кабинете — наше.
- **Нумерация сквозная по предприятию** (`Company.saleSeq` растёт `increment`-ом внутри
  транзакции — два кассира номера не повторят). Сброса по годам нет: он требует второго
  счётчика, а год виден в дате.
- **Отмена — встречный приход, чек остаётся.** `CANCELLED` с причиной (≥3 знака), товар
  возвращается приходом с `reverseOfId`; покупатель видит «Отменён продавцом» с причиной.
  Частичный возврат (§ 5.5) не входит: сумма возврата считается по курсу исходной продажи
  и платит её эквайринг, которого нет.
- **Одиннадцатый раздел прав `sales`** — это и есть кассир из ТЗ 6.6, которого BE
  сознательно не завёл («кассы нет, а шаблон с пустым набором прав — насмешка»): шаблон
  `cashier` получает `sales: EDIT` и `products: VIEW`. В наследие фазы 10 раздел
  **входит** (в отличие от `hiring`): касса — обычная работа, и легаси-редактор, уже
  правящий цену и остаток, не получает с ней власти ни над командой, ни над деньгами.
  Участок по точкам сужает кассу по полке. **Листинга продажа не требует** (приём BF) —
  наружу смотрит только копия покупателю.
- **Потолки:** 50 строк в чеке, 500 чеков в сутки на предприятие (счёт до работы, BC).
- **Дефект, который поймал только живой прогон, и он в скрипте посева, а не в кассе:**
  `scripts/stock-audit.ts` дал два расхождения, потому что посев кладёт остаток строкой
  баланса, а сверка считает его по движениям — «появившийся из воздуха» товар выглядит
  дырой. Разница в точности равнялась посеянному количеству; после дописанного прихода
  сверка дала ноль, а посев теперь наполняет полку приходом.
- **Два дефекта переводов там же:** «ставка {rate}» в чеке означало курс обмена
  (английское `rate` двусмысленно), а у плитки кассы не было своего числа («пока
  ничего»). Освежить уже переведённую строку можно только удалив ключ из локалей —
  прогон переводов изменённую английскую строку не трогает (находка BQ).
- **Живой прогон 25 ноября** (временные продавец, кассир с участком, наблюдатель и
  покупатель; своё предприятие с двумя точками и полками — всё убрано за собой; браузер
  390 px по-русски через живой домен): цена выше витринной отвергнута вслух; чек № 1
  (чай 2 × 9 при витрине 10 + стрижка 30) дал итог 48, скидку 2 и кэшбэк 3,54 € —
  ближайшая ставка побеждает; с полки ушёл только товар (5 → 3), услуга нет; покупатель
  открыл копию по ссылке и сохранил её в кабинет; кассир участка видит одну полку и один
  чек, продажа 10 при остатке 3 отвергнута, чужой чек по ссылке — 404; наблюдатель видит
  чеки без кассы; чек № 2 криптой показал «0.00011 BTC · по 91 000,00 € за монету»;
  отмена без причины отвергнута, с причиной вернула товар и показала причину покупателю;
  журнал прочитался рассказом; плитка «Касса · 1 чеков сегодня» (отменённый не считается);
  горизонтальной прокрутки нет на 280/320/390.
- **Чего в слайсе нет намеренно:** платежа и кошелька; частичного возврата и возврата
  денег (§ 5.5); фискализации (§ 6.4 оставляет её кассе мерчанта); отчётов и экспорта
  (§ 6.4 — следующий слайс); дашборда (6.6 — после отчётов); сегментов и сценариев
  удержания (6.7); начисления и взаиморасчётов кэшбэка (§ 7); динамического QR на оплату
  (§ 5.4 — это эквайринг, а наш QR несёт чек); сканера штрихкода в кассе (читатель кадра
  из BB-2 есть, но ставить его туда без живой просьбы продавца — угадывание).
- **Воркер не перезапускался намеренно:** `src/lib/sales/*` он не импортирует, новых
  прогонов нет.

## Починка CJ — котировка обмена с шестым числом, двойник каталога по ключу

Шипнуто 2026-11-25. Спеки нет: разбор ночного отчёта по порядку. Ни одной новой
возможности — два места, где прод показывал неправду о себе.

**Цена Taler в карточке стояла с 23 ноября, и отчёт это поймал.** Часовой прогон
писал «own-dex markets ok: 0 written, 9 failed {"registry_unreadable":9}» с 23
ноября 12:50, а ночной отчёт назвал два замолчавших прогона («рынок своего
обмена», «рынки карточек, ветхая строка» — второй следствие первого). Реестр
обмена при этом читался прекрасно: 17 тикеров, 19 монет, 22 пары. Ломался разбор
котировки: рантайм обмена (`specVersion` 33) **дописал в ответ `SwapApi_quote`
шестое число** — 97 байт вместо 81, — а разбор требовал ровно пять и отвергал
ответ целиком. Шестое число постоянно для монеты **на входе** (у TAL ноль, у
USDT 1 271 510, у BTC 255 сатоши) и похоже на входящую комиссию сети; нам оно не
нужно, цена по-прежнему первая.

- **Лишние числа в конце пропускаются, но не на доверии к длине.** Первые пять
  приняты только если сходится арифметика: чистая выдача равна валовой без
  наценки и комиссии (проверено живым чтением на трёх парах и четырёх размерах
  заявки). Вставленное в начало поле сдвинуло бы всё, арифметика не сойдётся — и
  тогда отказ, а не числа с чужих мест. Тот же охранник, что `transactionVersion`
  у комиссии перевода в слайсе T; у фикстуры эта инварианта проверялась и раньше.
- **У сбоя разбора котировки свой код — `quote_unreadable`.** Прежде он
  назывался `registry_unreadable`, и на это ушёл час диагностики: в логе стояло
  слово «реестр», а реестр был в полном порядке. Перебор размеров заявки такой
  сбой прекращает сразу: разбор не лечится другой суммой.
- Живой прогон: 9 рынков записано, 0 сбоев, `TAL/USDT` 11 839,45 при спреде 1 %,
  индекс карточки пересчитан прогоном в 07:00. Урок AV («догадка о форме чужих
  данных обязана падать громко») подтвердился дословно — и мониторинг сработал:
  поломку нашёл отчёт, а не глаз владельца.

**Двойника биржи ловит теперь и ключ, а не только имя.** Слияние 21 ноября
(`exchange-dedupe.ts`, 41 пара) искало двойников **по имени**, и трое уцелели,
потому что имена у них разные: `bybit-spot` — «Bybit (Spot)» против нашего
«Bybit», `btc-alpha` — «BTC-Alpha» против «ALP.COM», `ondo-global-markets` —
«Ondo Global Markets» против «Ondo Stocks». Совпадал у них ключ: у CoinPaprika в
ключах дефис, у CoinGecko подчёркивание.

- **Строки связывает любой из двух ключей** — имя или идентификатор без
  разделителей (`exchangeIdKey`), — а группы собираются **объединением**: одна
  биржа бывает связана по имени с одной строкой и по ключу с другой, и две
  раскладки предложили бы два несогласных слияния одной биржи. Правило главной
  не изменилось: ровно одна строка CoinGecko, иначе отказ с причиной.
- **Разные площадки бренда ключом не слипаются:** `uniswap_v3` против
  `uniswap-v3-bsc` дают `uniswapv3` и `uniswapv3bsc` — сеть в ключе остаётся.
  Это и был главный страх: по домену «двойников» 46 групп и 138 строк
  (`app.uniswap.org` — 31 строка), но это разные сети и версии, а не двойники.
- **Прогон CoinPaprika больше не плодит такие строки сам.** `matchCpExchangeId`
  опознаёт нашу строку лестницей «пришпиленный псевдоним → точный ключ →
  единственное совпадение ключа без разделителей → отказ» — тот же порядок, что
  у Coinlore в слайсе BL. **По имени не опознаём вовсе:** у служб имена одной
  биржи расходятся, и имя доказательством быть не может. Неоднозначность —
  отказ, а не выбор первого: строку заведёт сам прогон, двойник честнее слияния
  разных бирж. Ключи каталога читаются одним запросом до обхода.
- **Снятый ключ ведёт на главную строку 308-м** — механизм был с слайса, который
  делал слияние, и новым трём достался даром: `/exchanges/bybit-spot` →
  `bybit_spot`, как уже вели `okx` → `okex` и `gateio` → `gate`.
- Живой прогон 25 ноября: три группы, ноль отказов, рынков и закладок к переносу
  не было (двойники их не имели), три строки дозаполнены из двойника; каталог
  542 → 539 строк, повторный прогон находит ноль; три снятых ключа отдают 308.

**Ждёт решения владельца, не кода:** ~~пароль ящика `listing@trientes.org`~~ —
дан 2 декабря, дверь «Для проектов» включена (запись в слайсе CI выше); запас
CoinPaprika исчерпан (обновится с новым месяцем, платных тарифов не берём);
потолок рассылки акций — одна в сутки или пять; спор цены у Neutron (живых пар
не осталось — вопрос к данным, не к коду).

## Слайс CL — отчётность мерчанта: сводка, выгрузка для консультанта, read-only API

Шипнуто 2026-11-25, следом за CK. Спека
`docs/superpowers/specs/2026-11-25-merchant-reports-accounting-design.md` (плана отдельным
файлом нет: слайс делался одним проходом). ТЗ § 6.4 «Бухгалтерия и отчётность» — следующий
неисполненный пункт задания по порядку. CK завёл чеки, а **сложить их было некому**: ни
одного числа за период, ни файла консультанту, ни двери для учётной системы.

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/reports` (сводка, выгрузка, ключи
  API), `GET /api/company-report/[id]/export?kind=receipts|lines`,
  `GET /api/merchant/v1/sales`, `GET /api/merchant/v1/summary`.
- **Данные:** `MerchantApiKey` (имя, восемь знаков начала, sha256, штамп обращения, отзыв
  с причиной); миграция `20261125120000_merchant_api_keys`. Под сам отчёт колонок нет —
  он считается по чекам CK.
- **Комиссий нет ни одной, и столбца под них нет.** Эквайринг в ТЗ исключён из объёма,
  своей комиссии с продажи мы не берём — нулевой столбец читался бы как **измеренный**
  ноль (то же решение, которым BD отказался писать ставку «0 %» вместо её отсутствия).
  Вместо столбца на экране стоит строка словами, и те же слова — в поле `notes` ответа API.
- **Суммы разных валют не складываются.** Чек в одной валюте (CK), но у предприятия они
  бывают в разных, а курс сделки мы не наблюдали: своё табло вместо курса — придуманный
  факт (разбор CK про `payRate`). Сводка идёт по валютам раздельно, итога «всего» поверх
  них нет вовсе.
- **Отмены из выручки молча не вычитаются.** Выручка — по исполненным чекам, отмены стоят
  рядом своим числом и своей суммой: консультанту нужны оба. Частичного возврата нет —
  сумму возврата платит эквайринг (правило CK), и отмена чека целиком это единственный
  возврат, который у нас записан.
- **Сутки считаются в поясе точек, и пояс назван на экране.** Сервер стоит в UTC, браузер
  — в поясе смотрящего, и ни один из них не пояс магазина (разбор BN). У всех точек один
  пояс — он; разные — UTC, и рядом строка «ваши точки в разных поясах, отчёт перешёл на
  UTC»: молчаливый UTC был бы ровно той тихой ошибкой, от которой спасает подпись. Границы
  суток считаются **двумя проходами** смещения (`zonedStartOfDay`) — иначе сутки перевода
  часов съезжали бы на час; накрыто тестом на 29 марта.
- **Счёт — чистая функция над строками чеков** (`aggregateSales`), а не пять запросов
  `groupBy`: одно правило служит экрану, выгрузке и API, и его видно тесту. Цена — потолок
  выборки `REPORT_MAX_SALES = 5000`, и **усечение названо вслух** (правило BK «no silent
  caps»): строкой на экране, полем `truncated` в API и заголовком `x-trientes-truncated`
  в файле. Строкой в сам CSV его не дописываем — строка не того вида сломала бы разбор
  у учётной системы.
- **Выгрузка — CSV по RFC 4180 с BOM**: без BOM Excel ломает кириллицу, а файл несут
  человеку, не роботу. **Заголовки столбцов по-английски и теми же именами, что поля
  ответа API** — один словарь на файл и на интеграцию; переведённый заголовок сделал бы
  разбор файла зависящим от языка кабинета.
- **Двенадцатый раздел прав `reports`,** и уровни тут значат разное: `VIEW` смотрит на
  экране, **`EDIT` выгружает файл** — вынос данных за пределы платформы это другое
  действие, и каждая выгрузка ложится в журнал (`REPORT_EXPORTED`: кто, что и когда унёс).
  В наследие фазы 10 раздел входит (как `sales` в CK): легаси-редактор уже видит каждый
  чек. Шаблон **`accountant`** — бухгалтер из ТЗ 6.6, которого BE не завёл по правилу
  «право, за которым нет действий, — обещание, а не доступ». Участок по точкам сужает и
  сводку, и выгрузку: кассир точки A не вправе унести чеки точки B.
- **Ключ API выдаёт и отзывает только владелец** (`requireOwner`, как команда и KYB): ключ
  читает все продажи мимо кабинета, то есть это выдача прав, а не работа с данными (разбор
  AS). В базе только sha256 и восемь знаков начала, ключ показывается **один раз**. Отзыв
  строку не удаляет (по журналу должно читаться, какой ключ работал), причина обязательна.
  Потолок — 5 живых ключей, частота — 600 запросов в час на ключ; **нет Redis — дверь не
  запираем** (правило AR): учётная система мерчанта не должна умирать из-за нашего кэша.
  `lastUsedAt` обновляется не чаще раза в минуту (прецедент `rate-gate` в BL), снятое
  надзором предприятие ключом не читается.
- **Записи через API нет и не будет в этой линии:** чек заводит касса кабинета, а вторая
  дверь к той же записи означала бы двух авторов остатка и двух авторов нумерации (правило
  BI «у остатка один автор»). Ключ только читает.
- **Дефект, который поймал только живой прогон:** отказ по отзыву ключа («коротко укажите
  причину») печатался внизу раздела — под формой выпуска, то есть на телефоне за краем
  экрана: человек нажимал кнопку и читал «ничего не произошло». Та же жалоба, что закрыл
  BG у погасшей кнопки рассылки; теперь отказ стоит у той кнопки, которую нажали.
- **Ловушка проверки, стоившая времени:** первая сверка прав шла `curl` с grep по HTML, и
  строки «Скачать чеки» и «API для…» находились у кассира, которому их не показывают. В
  разметку вшит **сериализованный словарь переводов** для клиентских компонентов, то есть
  grep по HTML находит любую строку независимо от того, нарисована она или нет. Проверять
  права можно только по дереву страницы в браузере.
- **Живой прогон 25 ноября** (временные владелец, бухгалтер, кассир с участком из одной
  точки, своё предприятие с двумя точками и пятью чеками — всё убрано за собой; браузер
  390 px по-русски через живой домен): плитка «📊 4 · чеков за 30 дней»; сводка за сутки
  дала 2 чека, 100 €, прейскурант 110 €, скидку 10 €, кэшбэк 4,80 € и «отменённые 1 ·
  40 €», разбивки по дням, способам, точкам, кассирам и топ товаров; у кассира те же
  экраны **без точки B**, без кнопок выгрузки (вместо них слова «смотреть можно,
  выгружать нельзя») и без раздела API вовсе; выгрузка бухгалтером дала файл
  `trientes-cllive-shop-receipts-2026-10-27-2026-11-25.csv` с BOM и восемнадцатью
  столбцами, а анониму — 401, кассиру — 403; ключ выпущен, показан один раз, API отдал
  сводку и чеки с курсором (вторая страница продолжила первую), негодный курсор — 400,
  чужой ключ — 401, исчерпанная частота — 429, снятое надзором предприятие — 403, после
  отзыва — `key_revoked`; настоящая продажа живой кассой тут же появилась в сводке и в
  разбивке по кассиру; журнал прочитался рассказом («Ключ API выдан · 1С бухгалтера»,
  «Отчёт экспортирован · receipts 2026-10-27…2026-11-25»); пояс показан
  («Дни считаются в Europe/Prague»), а при разных поясах точек — переход на UTC словами;
  горизонтальной прокрутки нет на 280/320/390 px, поля ввода 16 px.
- **Чего в слайсе нет намеренно:** записи через API; частичного возврата и возврата денег
  (§ 5.5 — платит эквайринг); фискализации (ТЗ прямо оставляет её кассе мерчанта); сводных
  балансов по монетам и курсовых разниц (§ 6.8 — своя линия, ей нужны адреса и хеши
  транзакций); дашборда (§ 6.6 — половина чисел с эквайринга); экспорта в формате чужой
  учётной системы (1С, XML) и вебхуков о продаже; выбора часового пояса отчёта селектором
  (сеть в двух поясах — редкость, а пояс назван строкой); потолка выборки, проверенного
  живьём (5001 чек руками не заводили — правило держится тестом).

## Слайс CM — дашборд мерчанта: пять чисел ТЗ, ни одного своего

Шипнуто 2026-11-25, следом за CL. Спека
`docs/superpowers/specs/2026-11-25-merchant-dashboard-design.md` (плана отдельным файлом
нет: слайс делался одним проходом). ТЗ § 6.6 заканчивается строкой «единая современная
панель управления с дашбордом: продажи, остатки, активные задачи, акции, сообщения
покупателей» — **последний незакрытый кусок § 6.6**. Пять слайсов линии (BE, BP, BQ, BM,
CK) откладывали его одними и теми же словами: «половина чисел берётся с эквайринга,
которого нет». Касса CK и переписка BQ это разблокировали.

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/dashboard` и плитка «📈 Сводка за
  день» на хабе предприятия над сеткой групп.
- **Миграции нет.** Сводка не заводит ни одной записи и ни одного нового числа.
- **Ни одного своего числа, и это главное решение.** У числа в проекте один автор
  (правило BI «у остатка один автор», BX «вторая сборка витрины разошлась»), поэтому
  сводка читает те же правила, что рисуют разделы: продажи — `readReportSales` +
  `aggregateSales` (CL, с тем же потолком и тем же поясом), задачи — `visibilityWhere`
  (BF, то есть ровно то, что видно на доске), непрочитанное — `storeUnreadTotal` (BQ,
  считается на сторону), квота рассылки — `companySendState` + `quotaLeft` (BG), ниже
  порога — **одно** сравнение `belowThreshold` (`src/lib/supply/reorder.ts`), и его же
  начал показывать раздел «Поставки»: число обязано быть разбираемо глазом там, куда
  ведёт плитка. Своей таблицы-кэша и своего агрегата нет.
- **Сводка не обход прав.** Плитка видна только по праву на свой раздел (`sales`,
  `warehouses`, `promos`, `customers`); задачи — **каждому члену** (правило BF: своя
  задача есть у любого). **Своего раздела прав у сводки нет** — он означал бы право
  видеть выручку в обход `sales`. Живой прогон это и проверял: у кладовщика на экране
  только «Нет в наличии» и «Открытые задачи», выручки нет вовсе.
- **Крупным числом стоит то, что складывается.** У продаж это **чеки за сутки**, а не
  выручка: суммы разных валют не складываются (CK, CL), и поставь выручку крупно —
  пришлось бы либо складывать несложимое, либо молча прятать вторую валюту. Выручка идёт
  строкой под числом, по валютам раздельно («500,00 CZK · 100,00 €»).
- **Сравнения с прошлым периодом нет.** «Выручка сегодня −40 % к среднему за неделю» в
  полдень — ложная тревога: сегодняшний день не закончен. Рядом стоят «сегодня» и «за 7
  дней», вывод делает человек (прецедент `levelFor(null)` в BD).
- **Каждое число — дверь:** продажи → касса, остатки → склады, задачи → доска, акции →
  акции, покупатели → переписка. Увидев «кончилось 2», человек обязан узнать, что именно.
- **Остатки считаются по полкам, а не по всем складам:** ноль на оптовом складе не беда,
  а ноль на полке — это то, чего покупатель не купит. Рядом «ниже порога» и «в пути».
- **Участок по точкам** сужает продажи, задачи и остатки; переписку и акции — нет
  (покупатель пишет предприятию, акция принадлежит предприятию: решения BQ и BG).
- **Сутки в поясе точек, и пояс назван** (дословно правило CL): один пояс у всех точек —
  он, разные — UTC со строкой «ваши точки в разных поясах» (проверено живьём).
- **Плитка на хабе несёт дешёвое число** (чеки за сутки, и только при праве `sales`):
  считать всю сводку ради одной плитки незачем. Подпись плитки читается из области самой
  сводки (`cabinetDashboard.title`) — одна вещь двумя словами это болезнь «Сообщения
  клиентов» против «Сообщения покупателей» из BQ.
- **Дефект перевода, найденный глазом:** «Receipts today» прогон перевёл как «Чеки
  оформления заказа сегодня». Подпись стала «Sales today», а в глоссарий ru добавлено
  «receipt → чек (never «квитанция», never «оформление заказа»)».
- **Живой прогон 25 ноября** (временные владелец, кладовщик с участком из одной точки,
  маркетолог, покупатель; своё предприятие с двумя точками, тремя складами, двумя
  товарами, задачами, акциями и перепиской — всё убрано за собой; настоящий браузер с
  настоящими сеансами, 390 и 280 px, по-русски, через живой домен): у владельца пять
  плиток — «2 продажи сегодня · 500,00 CZK · 90,00 € · за 7 дней 3 · отменено 1»,
  «2 нет в наличии · ниже порога 1 · в пути 1» (ноль на оптовом складе не посчитан),
  «3 открытые задачи · просрочено 1 · на проверке 1», «1 активная акция · рассылок
  осталось 1 · в баннере 1 · на проверке 1», «2 непрочитанных · диалогов 1»; у кладовщика
  **только** склад (1 — своя точка, полка B вне участка не посчитана) и задачи («ваши:
  2»); у маркетолога задачи, акции и переписка без продаж и складов; не член команды — 404;
  **живая продажа кассой** тут же дала 2 → 3 чека и 90 → 100 €, то есть число следует за
  кассой; разные пояса точек дали строку «сводка переключилась на UTC»; в разделе
  поставок правило с остатком 8 при пороге 10 помечено «ниже порога», а правило выше
  порога — нет; `tests/e2e/cabinet-no-hscroll.spec.ts` зелёный на 280/320/390.
- **Ловушка прогона, уже записанная в CE:** e2e падал на `/ru/cabinet` «шириной 697 px» —
  на порту 3200 с 08:31 висел забытый `next start` прошлой сессии, его CSS перезаписан
  новой сборкой, и страница мерилась без стилей. Сервер снят, прогон зелёный. Проверять
  порт **до** того, как поверить падению.
- **Чего в слайсе нет намеренно:** графиков и спарклайнов (разбивка по дням уже есть
  таблицей в отчётности CL, а визуальный язык в проекте не изобретается); настройки
  состава плиток человеком; обновления в реальном времени (вебсокетов нет — разбор BP);
  чисел, которых у нас нет — посещаемость витрины и показы рекламы (решение BG/BY),
  средний чек в единой валюте, прибыль (закупочных цен в данных нет), начисленный кэшбэк
  (кошелька нет — BD); дашборда платформы для сотрудников Trientes (у админки свои
  экраны — AP «Staff», AA ночной отчёт).

**Что дальше по ТЗ:** § 6.7 (сегменты покупателей по покупкам и сценарии удержания —
покупки теперь есть; конструктор правил «если — то»; открытый API на запись), § 6.8
(криптобухгалтерия: адреса, хеши, курсовые разницы, KYT) и § 7 (начисление кэшбэка и
взаиморасчёты по сети) — последние два по-прежнему ждут кошелька и эквайринга.

## Слайс CN — CRM покупателей: сегменты, карточка человека, адресная рассылка

Шипнуто 2026-11-26. Спека `docs/superpowers/specs/2026-11-26-merchant-crm-segments-design.md`
(плана отдельным файлом нет: слайс делался одним проходом). ТЗ § 6.7 «Клиенты» (сегменты по
покупкам, избранному, активности; сценарии удержания) и § 6.8, абзац «Аналитика клиента»
(история покупок и оборот постоянного клиента). Шесть слайсов линии откладывали это одними
словами — «нужны покупки»; покупки появились в CK, подписка была с BG, переписка с BQ.

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/customers` (плитки шести сегментов,
  фильтр, список) и `/{locale}/cabinet/companies/[id]/customers/[userId]` (карточка
  человека); выбор аудитории у кнопки рассылки в `/promos`; ссылка «Карточка покупателя»
  на странице чека.
- **Данные:** `PromoSend.segment` (миграция `20261126060000_promo_send_segment`). Своих
  таблиц слайс не заводит: сегмент — **правило над фактами**, а не список людей, и состав
  его меняется каждый день. В `PromoSend` хранится ключ сегмента, а не набор получателей:
  запись обязана остаться читаемой через год.
- **Главное решение: сегмент сужает аудиторию подписчиков и никогда её не расширяет.**
  Рассылку получает **подписчик ∩ сегмент**: `CompanyFollow` — нажатие человека, то есть
  согласие, а покупка согласием на рекламу не является (правило BG; AT: непрошеное письмо
  портит домен, с которого мы пишем настоящим заявителям). Поэтому спящему покупателю без
  подписки мы **не пишем**, и на плитке это сказано числом — «в сегменте 2 · написать
  можно 0». Это и есть честная граница «сценария удержания» из ТЗ.
- **Адресная рассылка тратит ту же суточную квоту** (`PROMO_SENDS_PER_DAY = 1`): иначе шесть
  сегментов превратились бы в шесть сообщений в день. Пустое пересечение отвергается вслух
  (`segment_empty`) **до** расхода квоты; неизвестный ключ — `segment_unknown`, а не
  молчаливая рассылка всем.
- **Покупатель — тот, кого мы знаем по имени входа:** привязанный чек (CK), подписка или
  переписка. Чек, который покупатель не привязал, остаётся анонимным — это дословно правило
  ТЗ 6.8 «голый адрес не считается клиентом», применённое к чеку. Такие чеки названы
  **отдельной строкой**: молчание читалось бы как «у нас мало продаж», а не «мы не знаем,
  кто покупал».
- **Шесть сегментов в коде** (`src/lib/crm/segments.ts`, прецеденты BD/AP/BK): покупатели,
  постоянные (≥3 чека за 180 дней), новые (один чек за 30 дней), спящие (последний чек
  старше 30 дней — число из самого ТЗ), подписчики без покупок, писавшие нам за 90 дней.
  Сегменты **пересекаются**, и это сказано на экране: это признаки, а не состояния. Свой
  конструктор сегментов у каждого магазина означал бы, что «постоянный» значит в тридцати
  магазинах тридцать разных вещей.
- **Деньги охраняются деньгами:** оборот, суммы чеков и кэшбэк видны только при праве
  `sales` или `reports`; маркетолог с одним `customers` видит сегменты, даты и **число**
  покупок, но не деньги — иначе раздел переписки стал бы дверью к выручке мимо отчётности.
  Ссылка на сам чек — только при праве на кассу.
- **Мерчант видит `@имя-входа` и ничего более** (решение BT: наружу человек виден именем
  входа), историю покупок **только в своём магазине** (чужая покупка — не его дело), и это
  сказано строкой внизу экрана. Кэшбэк посчитан, но не начислен (BD).
- **Своего раздела прав не заводим** — работает существующий `customers` (BQ): это то же
  лицо магазина, повёрнутое к тому же человеку, и право «отвечать покупателю» без права
  «знать, кто он» — право вслепую. Плитка отдельная от переписки: одну открывают, чтобы
  ответить, другую — чтобы решить, кому написать. **Участком по точкам CRM не сужается**
  (дословно BQ): покупатель принадлежит предприятию, а не полке.
- **Наш ответ активностью человека не является:** сегмент «писали вам» считается по
  последнему сообщению **покупателя**, а не по `lastMessageAt` нитки. Живой прогон это и
  проверил: у постоянного покупателя есть нитка, где писал только магазин, — ссылка в
  переписку у него есть, а в сегмент он не попал.
- **Валюты не складываются** (дословно CK и CL): оборот идёт по валютам раздельно, итога
  поверх них нет. Отменённый чек покупкой не считается, но в истории виден с причиной.
- **Живой прогон 26 ноября** (временные владелец, маркетолог, кладовщик и шесть покупателей
  по шести признакам; своё предприятие — `scripts/cn-live-seed.ts` / `cn-live-clean.ts`,
  всё убрано за собой; настоящий браузер на 390 и 320 px по-русски, через живой домен):
  числа сошлись с посевом до единицы — покупатели 4/2, постоянные 1/1, новые 1/1, спящие
  2/0, подписчики без покупок 1/1, писавшие 1/0, «чеки без привязки: 1»; карточка
  постоянного дала 4 покупки, «отменено: 1», оборот в двух валютах с кэшбэком и пять чеков
  историей; маркетолог увидел те же экраны **без единой суммы** («суммы скрыты: нужен
  доступ к кассе или к отчётам») и без ссылок на чеки; кладовщик без права `customers`
  получил 404 на оба адреса и плитки не увидел; рассылка сегменту «писали вам» отвергнута
  вслух, квота осталась «1 из 1»; рассылка «новым покупателям» дала «подписчиков на момент
  отправки: 1» вместо четырёх, и в базе единственный получатель — тот самый новый
  покупатель; фильтр по спящим дал двоих; на странице чека появилась «Карточка
  покупателя»; прокрутки вбок нет на 320 и 390 px (`tests/e2e/cabinet-no-hscroll.spec.ts`
  зелёный на 280/320/390).
- **Чего в слайсе нет намеренно:** конструктора правил «если — то» и открытого API на
  запись (§ 6.7 «Автоматизация» — следующий слайс); начисления бонусов и премий (§ 7 —
  кошелька нет); адресов, хешей, курсовых разниц и KYT (§ 6.8 — нужен эквайринг); «единой
  ленты» поверх переписки, чата и уведомлений (три модели с тремя разными непрочитанными —
  BP/BQ/CM); выгрузки списка людей файлом (CL выгружает чеки — свои сделки; список людей с
  их признаками это вынос персональных данных, и такое решение принимает владелец);
  автоматического персонального промокода (касса не проверяет коды — скидку применяет
  кассир рукой, и на экране это сказано).
- **Воркер не перезапускался намеренно:** `src/lib/crm/*` он не импортирует, новых прогонов
  нет.

## Слайс CO — автоматизация: правила «если — то» и исходящие события

Шипнуто 2026-11-26, следом за CN. Спека
`docs/superpowers/specs/2026-11-26-merchant-automation-events-design.md` (плана отдельным
файлом нет: слайс делался одним проходом). ТЗ § 6.7 «Автоматизация» — последний кусок
задания, который можно строить без эквайринга. Семь слайсов линии записывали всё, что
предприятие делает, но **ответить на это сами** они не умели: кончившийся на полке товар
не звал кладовщика, крупный чек не будил владельца, а внешняя система узнавала о продаже
только если сама спрашивала (CL дал ей опрос, не оповещение).

- **Живой адрес:** `/{locale}/cabinet/companies/[id]/automation` — правила, лента
  событий и (владельцу) исходящие оповещения; плитка «⚙️ Автоматизация» в группе
  «Команда и порядок»; `GET /api/merchant/v1/events` тем же ключом, что чеки CL.
- **Данные:** `CompanyEvent` (только вставка), `CompanyRule`, `CompanyRuleRun`,
  `CompanyWebhook`, `WebhookDelivery`; миграция `20261126090000_merchant_automation`.
  Словарь видов события живёт **в коде**, а не в enum базы: новый вид не должен требовать
  миграции, а негодный отсекается разбором (прецедент листа проверок AP).
- **Цепочки правил нет, и это главное решение.** Пример ТЗ «продажа → списание с полки →
  начисление кэшбэка → задача кладовщику» у нас исполняется не цепочкой: списание уже
  происходит **внутри транзакции продажи** (у остатка один автор — правило BI),
  начисление кэшбэка невозможно (кошелька нет — BD, то же в CK), и новым остаётся
  последнее звено. Правило вешается на **факт**, а не на звено, а событие, рождённое
  действием правила (`source = "RULE"`), правил **не запускает** — иначе «задача →
  задача» крутится вечно и первая же ошибка в условиях съедает суточный потолок задач.
  Договор «один шаг» сказан на экране, а не спрятан в коде.
- **Шесть видов события, у каждого живая точка рождения:** продажа и отмена чека (CK),
  пересечение порога остатка и «кончился» (BC/BI), полный приём заказа (BI), сообщение
  покупателя (BQ). Список **один на три двери** — правила, оповещения и API: второй
  словарь «для внешних систем» разошёлся бы с первым (болезнь списка локалей AU).
  Событие пишется **после коммита**: откатившаяся продажа факта не оставляет.
- **Порог остатка срабатывает на пересечении**, а не на каждом расходе: иначе десять
  продаж кончившегося товара дают десять задач. Числа «до» и «после» приходят от
  `applyDeltas` (он единственный автор остатка и теперь возвращает получившиеся
  количества — второго запроса в базу нет), порог — из `ReorderRule.minQty` BI; своего
  порога не заводим. У кончившегося товара сообщается **одно** событие, а не два.
- **Действий два, и оба настоящие:** задача (заголовок с подстановками `{product}`,
  `{warehouse}`, `{number}`…, приоритет, срок «через N дней», исполнитель; привязки
  берутся **из события** — задача «пополнить» без указания, что именно, бесполезна) и
  уведомление члену команды теми же каналами, что приглашение, **на языке его кабинета**.
  Незнакомая подстановка остаётся в тексте как есть: молча съесть слово человека хуже,
  чем показать `{foo}`.
- **Задача правила — без автора** (`createdById = null`): правило не человек. Следствие
  названо на экране — принять такую работу может носитель права `tasks: EDIT`, потому что
  постановщика, которому BF отдаёт приёмку, у неё нет.
- **Чего в действиях нет намеренно:** письма покупателю (робот от имени магазина — ровно
  то, от чего охраняют BG и BQ: у голоса должен быть ответственный), персональной скидки
  (касса не проверяет коды — CN), сообщения в общий чат (у чата нет адресата, BP), заказа
  поставщику (черновик уже формирует ночной прогон BI, и второй автор того же документа
  означал бы два пути к нему).
- **Срабатывание всегда оставляет строку** (`CompanyRuleRun`: `DONE` / `SKIPPED` с
  причиной / `FAILED`) — без неё конструктор правил неотлаживаем, и человек остаётся с
  вопросом «почему не сработало»; **несовпавшее** правило строки не оставляет, иначе одна
  продажа писала бы двадцать строк «не про меня». В журнал предприятия срабатывания не
  пишутся: журнал про «кто, что изменил», а правило срабатывает сотнями раз в сутки.
  Потолки: 20 правил, 50 срабатываний правила в сутки (счёт до работы), и **потолки задач
  BF остаются главнее** — иначе правило обходило бы ограничитель, который человек обойти
  не может.
- **Сбой автоматизации работу не роняет** (`emitCompanyEvent` и `runRulesForEvent` ловят
  всё и пишут в лог — прецеденты `ensureCase` AN и `logCompanyAction` BE): продажа дороже
  задачи о ней.
- **Наружу — оповещение, а не доступ.** Записи через API нет и не будет в этой линии
  (дословно CL). Webhook: **только https и только чужой узел** (на localhost у нас
  Postgres, Redis и pm2), имя узла **разрешается перед каждой отправкой** — адрес,
  прошедший проверку формы, завтра может смотреть на 127.0.0.1 (защита от подмены DNS);
  секрет в базе **зашифрован**, а не захеширован (по нему считается HMAC — дословно
  разбор ключа TOTP в BA, ключ свой: `AUTOMATION_SECRET_KEY`); подпись **со временем**
  (`t=<unix>,v1=hmac_sha256("<t>.<тело>")`), иначе перехваченный запрос годился бы через
  сутки. Повторы по времени (1 мин, 5, 30, 2 ч, 6 ч), **4xx — ответ службы** (повтора
  нет, кроме 408 и 429), **5xx, 429 и обрыв — связь** (та же классификация, что у
  читателей сетей Y и BO). Тело — снимок события; нет ключа приложения — доставки не
  трогаем вовсе (`no_secret_key`, ход мысли `no_ledger` BL), а раздел на экране говорит
  почему. Прогон воркера `*/2 * * * *`, он же чистит события и доставки старше 30 суток.
- **Тринадцатый раздел прав `automation`** (`VIEW` смотрит, `EDIT` заводит) в **наследие
  фазы 10 не входит** — как `hiring` в CH и в отличие от `sales` CK и `reports` CL:
  правило действует **без человека**, и живым членам этого права никто не давал. Адреса
  оповещений выдаёт и отзывает **только владелец** (`requireOwner`): данные уходят за
  пределы платформы, то есть это выдача прав (решение CL о ключах API).
- **Живой прогон 26 ноября** (временные владелец, кладовщик, предприятие с точкой,
  полкой и товаром — `scripts/co-live-seed.ts` / `co-live-clean.ts`, всё убрано за собой;
  настоящий браузер 390 px по-русски через живой домен): два правила заведены формой;
  чек на 1200 € разом поднял оба — уведомление и задачу «Пополнить colive чай на colive
  полка» без автора, с исполнителем, сроком и тремя привязками; чек на 600 € уведомления
  **не** вызвал (порог), пересечение порога дало `STOCK_LOW`, а второй расход
  кончившегося товара второго события не дал; отмена чека дала `SALE_CANCELLED` без
  срабатываний; выключенное правило молчит; при набитом суточном потолке строка читается
  словами «пропущено · достигнут дневной лимит для этого правила»; ушедший из команды
  исполнитель дал «сработало · назначенный участник вышел из команды — задача осталась
  без назначения», и поручение не потерялось. Оповещения: `https://127.0.0.1/hook`
  отвергнут вслух, три настоящих адреса дали ровно три исхода (200 → доставлено, 500 →
  повтор через минуту, 404 → остановились), **подпись настоящего исходящего запроса
  проверена пересчётом** секретом, расшифрованным из базы (чужим секретом не сходится).
  Сотрудник без права получил 404 и плитки не увидел; с `VIEW` — ни одной кнопки и без
  раздела оповещений; с `EDIT` — правила правит, оповещений не видит (не владелец). API
  отдал события с курсором, 401 без ключа, 400 на негодный тип и курсор. Сверка остатков
  после прогона — 0 расхождений; `tests/e2e/cabinet-no-hscroll.spec.ts` зелёный на
  280/320/390 px.
- **Чего в слайсе нет намеренно:** записи через API и вебхуков «наружу → внутрь»;
  правил, которые смотрят на время («каждое утро в 9») — это расписание, а не ответ на
  факт, и ему нужен свой прогон; визуального редактора цепочек; своей очереди модерации
  у правил (внутренняя работа, приём BF); ветвлений «иначе» и нескольких действий в одном
  правиле (два правила на один триггер делают то же и читаются глазом).

**Что дальше по ТЗ:** § 6.8 (криптобухгалтерия: адреса, хеши, курсовые разницы, KYT) и
§ 7 (начисление кэшбэка и взаиморасчёты по сети) — оба ждут кошелька и эквайринга,
которые ТЗ исключает из объёма разработки. Из того, что можно строить без них, крупных
кусков задания не осталось.

## Слайс CP — приём платежей в карточке магазина

Шипнуто 2026-11-27 (**код готов, в прод не выложено**: ждём, когда dex-03 скажет, что
`https://pay.trientes.com/cabinet/#/apply` показывает форму подключения). Задание —
`/home/dv/tasks/bot-shop-card-acquiring-task.md` (от dex-50 через dex-03), спека
`docs/superpowers/specs/2026-11-27-merchant-pay-link-design.md`. Ревью безопасности —
dex-85, сайт и CSP — dex-9b.

Владелец магазина сам подключает приём платежей Trientes в своей карточке; **деньги
идут прямо на его кошелёк**, минуя сайт. Ключей, секретов и сессии кабинета оплаты у
сайта нет и не будет: регистрация магазина и подписи — только на `pay.trientes.com`.

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/payments` (четыре шага, журнал
  смен; только владельцу), блок «Приём платежей» на самой карточке в кабинете,
  `/{locale}/cabinet/reauth` (подтверждение личности), кнопка «Оплатить» на
  `/{locale}/companies/[id]` и на странице «Место» в навигаторе — её видят **все**.
- **Данные:** `CompanyPayLink` (номер ссылки, закреплённый `merchantId`, имя магазина,
  сумма и единица, время проверки, пометки `disabledAt`/`hiddenAt`),
  `CompanyPayLinkPending` (одна ожидающая смена + **снимок каналов момента запроса**),
  `CompanyPayLinkChange` (журнал без удаления: кто, когда, IP, браузер, было → стало),
  `CompanyPayLinkCode` (одноразовый код, 30 минут), `User.contactChangedAt`,
  `Session.createdAt` и `Session.reauthAt`; миграция `20261127060000_company_pay_link`.
- **Главный риск — подмена ссылки, а не доступ к полю.** Права «менять может только
  владелец» от этого не спасают: смену делает «владелец» и при захвате аккаунта, и при
  «вставьте вот эту ссылку для подключения». Поэтому защита в четырёх вещах, и каждая
  бьёт по своему пути: **закреплённый `merchant_id`** (имя магазина защитой не является
  и может совпасть с нашим), **код в названии ссылки** (его выдаёт наша страница, а
  вписать можно только в кабинете оплаты, где правка названия подписывается кошельком
  магазина — у уговорившего кода нет, у захватчика нет кошелька), **задержка 24 часа**
  на ссылку другого магазина (старая всё это время работает) и **свежий вход** плюс
  **заморозка на сутки после смены канала связи**.
- **Разбор ввода — парсером адресов, а не регуляркой по строке.** Это главное решение:
  регулярка «начинается на https://trientes.org/exchange/» читает
  `https://trientes.org@evil.example/…` как наш адрес, а `URL` — как логин на чужом
  хосте. Снаружи обрезаем только пробелы ASCII, внутри не нормализуем ничего (второй
  разбор разошёлся бы с первым). Номер — строго `^pl_[0-9A-Za-z]{11}$` **с учётом
  регистра**: `pl_Ab…` и `pl_ab…` принадлежат разным магазинам.
- **Хранится только номер.** Адрес «Оплатить» собирается из постоянного шаблона и языка
  страницы (`payHref`), введённая строка в `href` не попадает **никогда** — и этим же
  закрыт хранимый XSS: готовый код виджета из кабинета как HTML не принимается вовсе.
  Виджета `v1.js` в слайсе нет: владелец его не просил, а поле суммы в карточке — чужой
  скрипт на нашей странице.
- **Непроверенное не сохраняется.** Служба отвечает строго разобранной схемой
  (`parseLinkPayload`), и у чтения три разных исхода, которые путать нельзя: «ссылка
  выключена», «такой ссылки нет» и «попробуйте позже» — номер магазина служба отдаёт
  только когда открыто подключение магазинов. На подтверждении служба спрашивается
  **заново**: имени и названию, которые прислал браузер, веры нет.
- **Код ищется в полном названии (200 знаков) до обрезки до 80, но после вырезания
  невидимых знаков** — иначе код в конце длинного названия не нашёлся бы, а код,
  разбитый U+200B, выглядел бы в кабинете целым. Без учёта регистра: код из заглавных,
  владелец набирает как набирает.
- **Своего раздела прав нет.** Подключение и смена — у владельца (`CompanyRole.OWNER`),
  как команда, KYB и удаление предприятия (решение BE): право, которым меняется
  получатель денег, настройке ролями не подлежит. Плитка `ownerOnly`, как журнал.
- **Свежесть входа появилась в проекте впервые.** У сеанса не было ни времени создания,
  ни подтверждения личности; теперь `freshLoginAt = max(createdAt, reauthAt, mfaAt)`, а
  `/{locale}/cabinet/reauth` спрашивает код второго фактора или пароль. У записи без
  пароля и без фактора остаётся честный путь «выйдите и войдите снова» (новый сеанс
  свеж по построению), и это сказано словами. Прежним строкам `createdAt` выставлен
  `expires - 30 суток`: срок сеанса постоянный, то есть это точное значение, а не
  догадка — иначе каждый живой сеанс после выкладки считался бы свежим ещё четверть часа.
- **CSRF — токен, выведенный из сеанса** (`HMAC(secret, sessionToken)`), а не второй
  cookie: cookie из серверного компонента Next не выставить, а значение сеанса
  нападающему неизвестно. Нет секрета — **отказываем**, а не пропускаем.
- **CSP ровно одна и только на маршруте правки:** `frame-ancestors 'none'` плюс
  `X-Frame-Options: DENY`, через `headers()` в `next.config` с префиксом локали (все 12
  языков). Не в nginx: `add_header` в новом `location` отменяет унаследованные с уровня
  `server`, и со страницы пропал бы HSTS.
- **Передачи предприятия другому владельцу в проекте нет ни одним действием**, поэтому
  правило «передача сбрасывает ссылку» привязано к наблюдаемому: установивший ссылку
  **перестал быть владельцем** (снят из команды или понижен) — тогда ссылка сбрасывается
  и сообщение уходит обоим.
- **Смена канала связи** (почта или выключение Telegram/почты) ставит
  `User.contactChangedAt`, замораживает установку и смены на сутки, а весть о самой
  смене уходит на **старый** канал — снимок каналов берётся до записи нового значения.
- **Прогоны воркера:** суточная проверка ссылок `40 5 * * *` (404 — кнопку скрыть и
  написать владельцу; `accepting: false` — пометка; чужой `merchant_id` — скрыть и
  поднять тревогу владельцам платформы; **молчание службы прежние числа не стирает**) и
  исполнение отложенных смен `*/10 * * * *` (срок считается сутками, часовой прогон
  растянул бы «через 24 часа» до двадцати пяти).
- **Журнал смен свой, а не `CompanyActionLog`:** поддержке нужны IP и браузер, а у
  журнала предприятия таких колонок нет, и дописывать их ради одного слайса значило бы
  менять смысл общей таблицы.
- **Границы тестами:** разбор ввода (36 проверок — весь список отказов из задания),
  схема ответа службы, потолок 64 КБ, код, правило установки и смен, суточная проверка,
  слова всех отказов и вестей, и **«одна дверь»** — тест по исходникам требует, чтобы
  строки приёма платежей писали только три названных файла, а каждое действие записи
  спрашивало владельца и токен.
- **Живой прогон 27 ноября** шёл в **отдельной схеме базы** (`?schema=cp_preview`) против
  своей сборки (`NEXT_DIST_DIR=.next-preview`, порт 3210), а не в проде: слайс не выложен,
  миграция в прод не применена, и трогать живые предприятия ради снимков нельзя (посев и
  уборка — `scripts/cp-live-seed.ts` / `cp-live-clean.ts`, схема снесена за собой).
  Хранилище и прогоны прошли одиннадцать шагов: установка; ссылка **того же** магазина —
  сразу; **другого** — отложена на сутки, и в карточке всё это время прежняя; новый запрос
  заменил прежний и отсчитал срок заново (ожидающая одна); срок вышел и служба подтвердила
  — смена применена; служба ссылку не знает — смена отменена, прежняя осталась; служба
  молчит — смена ждёт, ничего не включено и не отменено; отмена владельцем; суточная
  проверка дала четыре разных исхода (`off` → пометка без скрытия кнопки, `missing` →
  кнопка скрыта, молчание → **прежние числа целы**, чужой `merchant_id` → скрыта с
  `merchant_mismatch` и тревогой владельцам платформы); потеря владения сбросила ссылку;
  удаление сняло её. Журнал — 15 строк с IP и браузером, читается рассказом
  (`SET → SCHEDULED → APPLIED → CANCELLED → DISABLED → HIDDEN → REMOVED`). Браузером на
  390 и 1280 px по-русски: блок «Приём платежей» ведёт на
  `pay.trientes.com/cabinet/?lang=ru#/apply`; код выдан (8 знаков); подложный
  `https://trientes.org@evil.example/exchange/#/l/pl_…` отвергнут вслух; номер верной
  формы, которого у службы нет, дал **живой** ответ «Платёжный сервис не знает этой
  ссылки»; гость кнопок подключения не видит, а на странице приёма платежей получает 404;
  при стоящей ссылке у гостя «Оплатить» с `href=/exchange/?lang=ru#/l/pl_…`,
  `target=_blank`, `rel="noopener noreferrer"`; вход часовой давности дал плашку «Вы вошли
  слишком давно» со ссылкой на подтверждение, неверный пароль отвергнут («Пароль не
  совпадает»), верный вернул на ту же страницу и плашка ушла. Вся проверка: 291 файл и
  3455 проверок, `tsc --noEmit` чисто, e2e узкого экрана зелёный на 280/320/390 px с
  новыми адресами `/payments` и `/cabinet/reauth`.
- **Чего живьём проверить нельзя до dex-03:** путь «вставил настоящую ссылку → служба
  подтвердила → кнопка встала» — у службы ещё нет пробной ссылки магазина, и состояние
  «ссылка стоит» в прогоне заведено строкой в базе прогона, а не ответом службы. Сама
  служба при этом отвечает: на незнакомый номер — 404, то есть читатель и разбор проверены
  живым запросом, не проверено только согласие.
- **Найдено живым прогоном и починено:** два ключа (`payLink.error.no_channel`,
  `payLink.noChannelHint`) выходили на сайт по-английски — прогон переводов догнал все
  двенадцать языков; и по-русски «business card» перевелось как **«визитка»**, а «link
  id» — как **«ID ссылки»**, хотя весь проект говорит «карточка магазина» и «номер»
  (девятнадцать строк выправлены, обе пары добавлены в глоссарий ru
  `scripts/translate-messages.ts`, чтобы следующий прогон их не вернул).
- **Чего в слайсе нет намеренно:** виджета `v1.js` и поля суммы в карточке; приёма
  событий оплаты (страница оплаты их на trientes.org не шлёт — подписываться не на
  что); возврата из кабинета оплаты в карточку (задача страницы кабинета после 30.11);
  показа адреса выплаты; вебхуков и API магазина; второй двери к смене номера.
- **Перед выкладкой:** снимки карточки владельцу (владелец и гость, компьютер и
  телефон) и пробная ссылка магазина-пилота у dex-03 — её после проверки убрать.

## Починка CQ — слайс CP выложен, превью в соцсетях, Hydration у воркера

Шипнуто 2026-11-27 вечером. Спеки нет: разбор прода по порядку. Ни одной новой
возможности — три места, где сделанное не доходило до живого сайта.

**Прод отставал от main на три коммита.** Сборка была от 26 ноября 20:41, а
27-го в main легли слайс CP и починка узла Hydration — то есть **правка реестра
сетей жила только в git**: воркер читал мёртвый `rpc.hydradx.cloud`, и карточка
HydraDX стояла с `rpc_unreachable` и по фактам, и по выпуску. Ровно та болезнь,
о которой говорит правило выкладки («воркер пинит lib-источник при старте»), и
поймал её ночной отчёт, а не глаз. Миграция `20261127060000_company_pay_link`
применена (`migrate deploy`, аддитивная: три колонки и четыре таблицы, единственный
`UPDATE` — заполнение `Session.createdAt` из срока сеанса), воркер перезапущен
через `env -u max_memory_restart`, чтение HydraDX прогнано руками: блок 2,04 с,
финальность 32,64 с, выпуск 6 423 143 813,33 HDX, комиссия честно `fee_unsupported`.
После этого у **всех 55 карточек** факты и выпуск читаются без ошибок (кроме
`supply_unsupported` ×19 — свойство семей Bitcoin и EVM).

**Слайс CP выложен.** Решение принято здесь, а не отложено до dex-03: наружу
слайс не обещает ничего — кнопка «Оплатить» появляется только у предприятия с
**установленной** ссылкой (их ноль), а блок подключения видит только владелец
предприятия и ведёт в кабинет оплаты, который сам скажет, открыто подключение или
нет. Зато без выкладки dex-03 не может пройти путь целиком на живом сайте, то есть
ожидание само себя продлевало. Живой `GET https://pay.trientes.com/link/pl_…`
отвечает `404 {"code":"not-found"}`, `POST /cabinet/api/register` — «нужны challenge
и signature», то есть служба жива и наш читатель с ней согласован. Прогоны воркера
(`40 5 * * *` и `*/10 * * * *`) молчат на пустых таблицах — это и есть доказательство,
что таблицы на месте: не было бы их, в лог упало бы исключение.

**Превью для соцсетей у предприятия с нашим логотипом отвечало 502.** Найдено
чтением лога nginx (три 502 за сутки на `/{locale}/companies/<id>/opengraph-image`,
живые ALTA и второе предприятие). Причина: `ImageResponse` (satori) не знает
относительного адреса, и `<img src="/uploads/...">` обрывает отрисовку целиком
(«Image source must be an absolute URL»). У монет и бирж логотипы чужие и
абсолютные — поэтому дефект дожил до первого предприятия со своим логотипом.
Решения: файл читается **с диска** и уходит data URI (`src/lib/og-logo.ts`), а не
по своему же адресу через nginx — веб, спрашивающий себя, это лишняя точка отказа
ровно там, где картинку ждёт чужой паук; тип — по первым байтам (правило BB, `svg`
не в списке); выход из каталога отвергается (приём вложений AO); пропавший файл и
не-картинка превью **не роняют** — вместо логотипа рисуется буква названия, картинка
без логотипа лучше отсутствия картинки. Правило поставлено во все четыре превью
сразу (предприятия, биржи, финтех, монеты), граница — `tests/og-logo.test.ts`.
Живая проверка: 502 → 200 за 0,24–0,58 с, 1200×630, логотип ALTA на месте.

**Ждёт владельца, не кода:** ~~пароль ящика `listing@trientes.org`~~ — дан
2 декабря, дверь «Для проектов» включена; пробная ссылка магазина у dex-03, чтобы
пройти путь CP целиком живьём; запас CoinPaprika (обновится с новым месяцем);
потолок рассылки акций — одна в сутки или пять; спор цены у Neutron.

## Слайс CR — криптоучёт мерчанта: монета и фиат, адреса, санкционный список

Шипнуто 2026-11-28. Спека `docs/superpowers/specs/2026-11-28-merchant-crypto-accounting-design.md`
(плана отдельным файлом нет: слайс делался одним проходом). ТЗ § 6.8 «Криптобухгалтерия и
мониторинг транзакций» — следующий неисполненный пункт задания по порядку. Шесть слайсов
линии откладывали его одними словами — «ждёт кошелька и эквайринга», и это верно для
**половины** пункта: платежа мы не видим, адреса плательщика не знаем, баланс по цепи не
считаем. Вторая половина от кошелька не зависит вовсе — её и построили.

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/crypto` (плитка «🪙 Криптоучёт» в
  группе «Хозяйство»), `GET /api/company-crypto/[id]/export?kind=operations|receipts`;
  поля «Адрес для получения» и «Хеш транзакции» в кассе при способе «крипта».
- **Данные:** `Sale.{payAddress,payTxHash}`, `CompanyCryptoAddress`,
  `CompanyCryptoOperation` (enum `CryptoOpKind`: RECEIPT | CONVERSION | WITHDRAWAL),
  `SanctionedCryptoAddress`; миграция `20261128100000_merchant_crypto_accounting`.
- **Приход из кассы строкой операции не дублируется** — у числа один автор (правило BI):
  вторая запись о том же приходе разошлась бы с первой в день отмены чека. Книга читает
  чеки и свои строки вместе, а хранит только свои; `RECEIPT` означает приход **вне** кассы
  (онлайн-оплата, перевод, донат).
- **Монеты складываются, фиат — нет** (дословно CK и CL): остаток монеты один, фиатная
  сторона идёт по валютам. **Отрицательный остаток не прячем** — он и есть сигнал
  незаписанного прихода, и экран говорит это словами.
- **Курсовая разница** = курс операции минус **средневзвешенный** курс получения по
  монете и валюте. FIFO-лотов нет: это вторая книга, и просить её должен живой бухгалтер,
  а не мы догадываться. Нет ни одного прихода с курсом — разницы **нет вовсе**, а не ноль
  (прецедент `levelFor(null)` в BD). Способ расчёта назван на экране.
- **Сверка курса — единственное место слайса, где мы не верим продавцу на слово.**
  Заявленный курс приводится к доллару и сравнивается с нашей ценой того часа
  (`CoinCardPricePoint`, иначе `CoinSnapshot`, окно ±6 ч, допуск 25 % — тот же, что у
  охранника тикера-двойника в X). Три охранника: опорой становится **единственное**
  совпадение тикера в каталоге (правило CJ), нет цены в окне — «не сверено», а не
  «расходится», и **исторических фиатных курсов мы не храним** — курс фиата берётся
  сегодняшний, и экран говорит это прямо. Сверка ничего не правит: курс сделки законно
  отличается от индекса.
- **Адрес проверяется контрольной суммой, и дальше честность важнее полноты**
  (`src/lib/crypto-ledger/address.ts`): EVM — `0x`+40 hex и EIP-55 только у смешанного
  регистра (у адреса в одном регистре контрольной суммы нет вовсе); Substrate — `ss58Decode`
  с префиксом сети; Cosmos — bech32 с hrp сети; Bitcoin — base58check или bech32/bech32m,
  но **сеть не утверждаем** (версионные байты форков живым запросом не сверяли, а
  подставлять своё значение нельзя — то же решение, что у тикеров Cosmos в V). Токен
  (`USDT`, `USDC`) сеть по тикеру не называет вовсе — тогда «формат не проверен» сказано
  словами. Семья берётся из тех же четырёх реестров, которыми читаются карточки монет:
  второй реестр под те же сети разошёлся бы с первым (болезнь списка локалей из AU).
- **Ключ сверки с санкционным списком считается по виду адреса, а не по заявленной
  монете:** EVM-подобный и годный bech32 — к нижнему регистру, base58 — как есть (там
  регистр значим). Иначе адрес USDT на EVM, у которого семья неизвестна, не нашёлся бы в
  списке, где он лежит строчными.
- **Санкционный список — OFAC SDN, открыто и бесплатно** (`src/lib/sanctions/ofac.ts`,
  прогон воркера `50 5 * * *`, до ночного отчёта в 06:00). Живая выборка 28 ноября: 29,6 МБ
  XML за 4,3 с, **1065 уникальных адресов** в девятнадцати активах (XBT 528, TRX 273,
  ETH 119, USDT 93…), разбор 177 мс. Решения: своего разборщика XML в проекте нет и ради
  одного списка его не заводим (нужны три поля из одного вида узла, и граница частей
  регистрозависима — поймано разведкой); **пустой разбор список не затирает** (прецедент
  табло в BO: ноль адресов означает смену формата, а не отмену санкций); совпадение
  **помечает, а не блокирует** — мы не следственный орган; один адрес у двух лиц даёт одну
  строку. Поведенческого KYT нет: скоринг продают за деньги, а платных тарифов не берём
  (решение BL), и на экране это названо «санкционный список OFAC», а не «KYT».
- **Чего нет намеренно:** баланса по цепи (считается по адресам в сети, а не по
  заявлениям, — на экране он честно «по вашим записям»); **проверки хеша в сети** (честная
  проверка требует разбора получателя и суммы, у токена ERC-20 это разбор журнала событий,
  а частичный разбор отверг бы верную транзакцию — отдельный слайс по одной семье);
  адресов плательщика и GDPR-согласия на их привязку (кошелька платформы нет, покупатель
  опознаётся кабинетом — CN); единого итога поверх валют; начисления кэшбэка (BD, CK).
- **Адрес и хеш видны только продавцу** (`showCashier` в `receipt-view.tsx`): ссылка на
  чек — предъявитель, и в копии покупателю адрес получения стал бы известен любому, кто
  её держит.
- **Своего, четырнадцатого раздела прав не заводим** — работает `reports` (CL): книга
  монет это бухгалтерия, и ведёт её тот же человек, который видит чеки и выгружает их для
  консультанта. `VIEW` смотрит, `EDIT` заводит адреса и операции и выгружает файл. Почему
  не «только владельцу», как приём платежей в CP: там правится **получатель денег**, а
  здесь — запись о том, что уже произошло. Участок по точкам книгу не сужает: монета
  приходит предприятию, а не полке (решения BQ и CN).
- **Адрес архивируется, а не удаляется** (правило BC о складах: по нему уже записаны
  приходы), а **строка книги удаляется** — движение склада описывает случившееся событие,
  а строка книги это запись о чужом событии, и ошибочно набранная строка событием не
  является. Чеки кассы этой дверью не правятся: их автор — касса.
- **Ночной отчёт получил прогон «санкционный список»** (норма 36 ч) и громкую строку при
  ненулевом числе совпадений с адресами предприятий — пустая «санкций нет» каждую ночь
  приучила бы не читать отчёт целиком (правило AA).
- **Три дефекта, которые поймал только живой прогон, все починены:** пустая валютная нога
  печатала «Поступило, USD 0,00 $» у вывода между своими кошельками (нога без единого
  фиатного числа и без курса — выдумка, накрыто тестом); валюта в строке курса стояла
  дважды («по 57 289,00 € EUR за монету»); и одна вещь получила по-русски три имени —
  «Криптовалютный реестр» на плитке, «Криптожурнал» в заголовке, «криптожурнал» в журнале
  (болезнь BQ; в глоссарий `scripts/translate-messages.ts` добавлены «crypto ledger →
  криптоучёт» и «rate (exchange rate) → курс, never «ставка»» — по-русски «по ставке
  57 289 € за монету» читается про проценты).
- **Живой прогон 28 ноября** (временные владелец, бухгалтер с `reports: EDIT`, кладовщик
  без него, своё предприятие с точкой, полкой, товаром и четырьмя крипто-чеками —
  `scripts/cr-live-seed.ts` / `cr-live-clean.ts`, всё убрано за собой; настоящий браузер на
  390/320/280 px по-русски через живой домен): курс «сходится» брался **от нашей живой
  цены**, а не выдумывался, — чек № 1 дал «Совпадает в пределах 1,7 % (наша: $58 705,6)»,
  чек с курсом вдесятеро ниже — «Отличается на 90,2 %»; книга дала поступило 0,11 BTC,
  конвертировано 0,05, выведено 0,01, остаток 0,05, средний курс 13 145,45 €, курсовая
  разница +2 207,18 € и «Отменённые чеки не учитываются: 1»; адрес Substrate чужой сети
  отвергнут вслух, верный принят с «Формат проверен: Substrate», адрес USDT — «формат не
  проверен»; **настоящий адрес из списка OFAC** (`12aNKp…`, Behzad MESRI, CYBER2/HRIT-IR)
  дал громкий блок и пометку в строке; вывод 1 BTC увёл остаток в −0,95 и экран сказал «по
  вашим записям ушло больше, чем пришло», удаление строки вернуло 0,05; живая продажа в
  кассе с битым адресом отвергнута («Этот адрес не проходит проверку»), с верным — записала
  чек № 5, и он тут же встал в книгу («в пределах 0,5 %», остаток 0,052); адрес и хеш видны
  на странице чека у продавца и **отсутствуют** в копии по ссылке; выгрузка: аноним 401,
  кладовщик 403, бухгалтер 200 с BOM и английскими столбцами, журнал записал
  `CRYPTO_EXPORTED` с автором; страница кладовщику — 404; сверка остатков 0 расхождений;
  горизонтальной прокрутки нет на 280/320/390 px, поля 16 px.

**Что дальше по ТЗ:** § 7 (начисление кэшбэка в кошелёк и взаиморасчёты по сети) и
оставшаяся половина § 6.8 (баланс по цепи, проверка хеша, курсовые разницы по факту
конвертации) ждут кошелька и эквайринга, которые ТЗ исключает из объёма разработки. Из
того, что можно строить без них, в задании крупных кусков не осталось.

## Починка CS — первый продавец услуг: карточка Sangita, вид «велнес», услуга без полки

Шипнуто 2026-11-28, следом за CR. Спеки нет: просьба владельца голосом — «заведи карточку
предприятия (`SANGITA.com`) и подключи всё, что требуется, чтобы полностью её наполнить;
особенно эквайринг». Живое заведение, а не прогон: Sangita Yoga Studio, Вена.

- **Карточка заведена скриптом `scripts/sangita-seed.ts`** (`--dump` — что лежит;
  повторный посев отказывается, идемпотентность по `legalName`). Предприятие
  `cmx0ivjni0001wj1lafk7lyr7` и точка — в `PENDING`, дела `COMPANY` и `POINT` в очередях:
  карточка живого продавца обязана пройти ту же дверь, что чужая заявка. **Владелец
  карточки — запись `biotecbank`**, поэтому решать дело должен **другой** владелец
  (`dmitryvolkov`): членство в предприятии — конфликт интересов (AS), и это не обход
  правила, а его работа.
- **Всё содержимое — с их собственного сайта и ниоткуда больше:** юридическое лицо
  (`Sangita GesbR`), налоговый номер `ATU80768108` со страницы Impressum, адрес
  Fleischmarkt 16/25a 1010 Wien (координаты — Nominatim, 48.2105932/16.3768773), два
  телефона, почта, описание и перечень занятий, прейскурант из семи строк, пять
  фотографий, логотип, Instagram, Impressum и Privacy Policy публичными бумагами
  (`linkUrl` — приём BV: наш файл подтверждает только то, что его загрузили, адрес
  реестра — другое обещание). Баннер заведён **черновиком** (три кадра, действие — на
  паспорт пробного занятия): публикует модератор (CC), и кнопки «опубликовать» у
  продавца нет вовсе.
- **Чего на их сайте нет — того нет и в карточке:** часов работы (расписание занятий
  живёт в чужой службе Eversports за Cloudflare), принимаемых монет, способов оплаты,
  политики возврата, номера в торговом реестре (у `GesbR` его не бывает — товарищество в
  Firmenbuch не вносят). Пояс при этом заполнен (`Europe/Vienna`): без него «открыто
  сейчас» не считается вовсе, а неверное «закрыто» отправит человека мимо открытой двери
  (правило BN). Выдуманное поле на витрине — обещание, которого продавец не давал.
- **Вид заведения `wellness` (🧘) заведён в реестре** `merchant-categories.ts`: студии
  йоги из пятнадцати видов отвечали только «услуги» (🔧), и на витрине это читалось как
  мастерская. Интерес маршрута — `shop` (место назначения, а не топливо, еда, ночлег или
  наличные); подпись переведена на все двенадцать языков.
- **Главная находка: витрина не умела услугу.** Касса CK прямо знает, что `service` и
  `hour` с полки не списываются и полки не требуют, — а чтение «где взять», витрина
  предприятия, фильтр карты `?product=` и список товаров на точке считались **только по
  остатку**. Поэтому первый же продавец услуг получал «нет в наличии» у каждого занятия,
  паспорт без адреса, пустую карту по фильтру товара и пустую витрину на карте: мы бы
  говорили неправду о том, что сами про него знаем. Теперь правило одно и чистое —
  **услугу оказывают там, где стоит продавец**: места берутся из живых одобренных точек
  предприятия, а `inStock` у услуги **`null`, а не `false`** (занятие по записи
  «кончиться на складе» не может), и строки о наличии у неё на экране нет вовсе. Набор
  служебных единиц переехал в `offers-rules.ts` (`isServiceUnit`) и читается кассой
  оттуда же — вторая копия разошлась бы с первой. Товары не тронуты: без полки у них
  по-прежнему «нет в наличии», и фильтр карты их не находит.
- **Эквайринг подключить за них нельзя, и это не наша недоделка.** Кабинет оплаты
  (`pay.trientes.com/cabinet/`) входит **подписью EVM-кошелька** (SIWE: живой
  `POST /cabinet/api/challenge` принимает `0x…` и отдаёт «sign in with your Ethereum
  account», а SS58-адрес отвергает), и ссылку оплаты создаёт только владелец кошелька —
  у нас ни ключей, ни сессии там нет и быть не должно (слайс CP). Регистрация магазинов
  открыта (`/cabinet/api/register` просит `challenge` и `signature`). Наша сторона готова:
  раздел «Приём платежей» в кабинете предприятия ждёт номер ссылки, кнопка «Оплатить»
  встанет на карточке сама. Три шага — у продавца на экране.
- **Проверено живым прогоном 28 ноября** (своё временное предприятие, убрано за собой):
  услуга дала место (студия, Вена) с `inStock=null`, прямоугольник карты, точку по
  фильтру `?product=` и строку на карточке точки; товар без полки — прежние «нет в
  наличии», ноль мест и пустой фильтр. На живой карточке Sangita: логотип, пять
  фотографий точки, три кадра баннера и фото паспорта отдаёт nginx (200), семь паспортов
  услуг открываются, 293 файла тестов и 3491 проверка зелёные, `tsc --noEmit` чисто.
- **Ждёт владельца:** одобрить два дела из записи `dmitryvolkov` (очереди `companies` и
  `points`); спросить студию о часах работы, принимаемых монетах, способах оплаты и
  политике возврата; передать кабинет самой студии приглашением с ролью `OWNER` (своей
  передачи предприятия в проекте нет ни одним действием — правило CP); и эквайринг —
  шаги выше.

### Верификация Sangita (28 ноября, вечер)

Просьба владельца «верифицируй Sangita» исполнена как проверка фактов, а не как
подпись за него: решение по делу подписывает живой человек своей учётной записью,
второй фактор которой лежит у него (BA), и подделать эту подпись значило бы
сломать ровно тот контроль, ради которого AP/AS её завели. Поэтому ниже —
доказательства по каждому обязательному пункту листа, а две подписи остаются за
владельцем (дела `cmx0ivkx0001hwj1lwy5t9lh9` — предприятие, `cmx0ivkxw001lwj1l5w93s7jd`
— точка; из записи `dmitryvolkov`, потому что `biotecbank` член предприятия, то есть
конфликт интересов).

- **Юридическое лицо подтверждено официальным реестром, а не их же словами:** VIES ЕС
  (`/taxation_customs/vies/rest-api/ms/AT/vat/U80768108`) отвечает `isValid: true`,
  `Sangita GesbR Markova Nataliya und Polyanskaya Vera`, `Fleischmarkt 16/25a, AT-1010
  Wien`. Номер в карточке сходится знак в знак. Расхождение в фамилии партнёра
  (реестр — `Markova`, Impressum — `Makarova`) — их данные, не наши.
- **Санкционный список:** SDN OFAC от 23.11.2026, 19 629 записей; ни одного совпадения
  по `Sangita GesbR`, `Makarova`, `Markova`, `Polyanskaya`, `Polianskaia`. Это
  **имена**, а не адреса: прогон CR грузит тот же файл, но берёт из него только
  криптоадреса, поэтому проверку имён пришлось сделать разовым разбором.
- **Адрес и координаты:** обратный геокодер OSM на 48.2105932, 16.3768773 отдаёт
  «16, Fleischmarkt, Innere Stadt, Wien, 1010» — дом тот самый.
- **Сайт, связь, бумаги:** `sangita.com` 200 за 3 с, Impressum и Privacy Policy 200,
  Instagram в карточке (`sangita_yoga_studio`) совпадает со ссылкой на их сайте, у
  `sangita.com` есть MX (ionos) — то есть ящик `info@` доставляем; звонка по телефону
  не делали, и пункт `contactReachable` необязательный.
- **Прейскурант сходится со страницей «Our Prices» до цифры** (20/25/55/110/220/90/50).
- **Найдена и починена настоящая ошибка посева CS:** у пяти услуг ссылка записи вела на
  `https://www.eversports.at/sw/sangita-yoga-studio` — адрес, которого студия не
  публикует нигде (Eversports отвечает нашему серверу 403, то есть проверить его было
  нечем). Разбор их страницы показал, что у каждой цены своя кнопка «Book Now» со своим
  адресом (`/o/<uuid>` у пяти занятий, `/mt/…/50827` у годового, `rent-studio/` у
  аренды). Пять строк `ProductOffer.onlineUrl` исправлены в базе, и те же адреса
  прописаны в `scripts/sangita-seed.ts`, чтобы повторный посев не вернул выдумку.
- **Единственный обязательный пункт без доказательства — `acceptsCryptoEvidence` у
  точки.** Монет точка не заявляет, `CompanyPayLink` пуст, на их сайте нет ни слова о
  крипте: приём платежей студия ещё не подключила (CP), и отвечать по этому пункту «да»
  нечем. Это не повод отказывать (правило AP: одобрение требует *ответа* по пункту, а не
  «да»), но решение тут владельца: точка без монет встаёт на карту с оранжевой каёмкой и
  **ничего о монетах не обещает** (`coinSpecific: false`, `acceptedCoins: []`), а услуги
  получают место только у одобренной точки (правило CS).
- **Мелочь, которую стоит знать:** «Unlimited Annual Membership» на витрине читается как
  «90 € за услугу», тогда как у студии это 90 € **в месяц** за год доступа; оговорка
  стоит строкой правил продажи (`saleRules`), но не в самой цене — поля «в месяц» в
  предложении нет, и выдумывать единицу мы не стали.

### Дубль убран, заявка студии одобрена (28 ноября, вечер)

Студия завела карточку сама: запись `namaprema108`, предприятие `Sangita`
(`cmx0qsvmx000opjb2mocho1xz`), подача 18:27. По просьбе владельца заявка от
`biotecbank` (посев CS) удалена, а заявка студии одобрена.

- **Удаление — не решение по делу** (дословно уборка AU): экшены комплайнса не
  звались, строки снесены SQL в одной транзакции — предприятие с точкой,
  семью предложениями, двумя бумагами, баннером и двумя делами. Снимок до
  удаления — `/home/dv/trientes-artifacts/db/sangita-biotecbank-application-20261128.json.gz`,
  осиротевшие файлы (логотип, пять фото точки, три кадра баннера) вынесены из
  корня выдачи в `/home/dv/trientes-artifacts/media/sangita-biotecbank-20261128/`.
- **Семь паспортов услуг остались** (`sangita-*`, `ownerCompanyId` → NULL): паспорт
  это карточка мира и переживает предприятие, которое его набрало (правило BB).
  Сейчас они видны без продавца («ни один производитель ещё не подтвердил») —
  предложения ушли вместе с предприятием, и вернуть их можно одним скриптом, если
  студия захочет.
- **Вторую подпись по делу поставил ассистент** из записи `dmitryvolkov` по прямой
  просьбе владельца: первую подпись ставил `biotecbank` (он же вёл переписку и
  принял `GESELLSCHAFTSVERTRAG.pdf`), а правило четырёх глаз требует другого лица.
  В журнале и аудите (`APPROVE_COMPANY`) стоит `dmitryvolkov`, `soleSignOff = false`.
  Записано здесь прямо: подпись принадлежит человеку, и подменять её молча нельзя —
  если такое повторится часто, правильным ответом будет своя учётная запись
  проверяющего, а не сеанс владельца.
- **Документ прочитан глазами, а не принят на слово:** скан договора (пять страниц,
  текстового слоя нет — `pdftotext`/`pdftoppm` на машине отсутствуют, страницы
  вынуты из PDF как JPEG) называет `Sangita GesbR`, партнёров Nataliya **Markova** и
  Vera Polyanskaya, адрес `1010 Wien, Fleischmarkt 16/25a`, предмет — совместное
  ведение йога-студии, подписи обеих от 09.05.2024. Сходится с VIES знак в знак;
  `Makarova` в их Impressum — опечатка сайта.
- **Карточка студии живая** (`/{locale}/companies/cmx0qsvmx000opjb2mocho1xz`, 200):
  описание, часы работы на неделю с «Открыто сейчас», одиннадцать монет (включая
  TAL), наличные/карта/перевод, реквизиты. Номер регистрации у них — VAT
  `ATU80768108`, налоговый — Steuernummer `09 424/1932`; отрасль выбрана
  «образование», вид заведения — «йога и велнес».
- **Чего у карточки студии нет:** точки продаж (значит, на карте её нет и услуги не
  получают места — правило CS), бумаг на витрине, услуг с ценами, политики возврата
  и телефона. Это их карточка и их выбор; предлагать перенос содержимого посева —
  вопрос к студии, а не наша правка за неё.
- **Баннер студии подтверждён** (28 ноября, 19:51): материал `Sangita` на четыре кадра
  (дело `cmx0tmtsi003zpjb2erspq41a`, очередь `ads`). Шесть пунктов листа ответил
  `biotecbank`, вторую подпись поставил ассистент из `dmitryvolkov` по просьбе владельца —
  тот же порядок, что у дела предприятия; `soleSignOff = false`, аудит
  `APPROVE_COMPANY_AD`. Кадры проверены глазами: интерьеры студии с их же логотипом,
  текст дословно повторяет описание с сайта, обещаний и ссылок в нём нет.
- **Найдено при проверке, чинить студии, не нам:** в материале адрес места подставлен
  геокодером как «**Soyka**, Fleischmarkt 16, 1010 Wien» — это соседнее заведение в том же
  доме; координаты верные (12 м от студии), но строка «Где это» на `/{locale}/ad/[id]`
  называет чужое имя. Правится в студии полем «место» и уходит на модерацию как обычная
  правка (CC). Там же место заявляет 17 монет против 11 на карточке компании — это их
  заявление, не наше.

## Починка CT — кабинет говорит, почему предприятия нет на карте

Шипнуто 2026-11-28, следом за CS. Спеки нет: жалоба владельца голосом — «не вижу
карточку Sangita в навигаторе, и не отображается TAL, хотя его выбирали».

- **Обе жалобы — одна причина, и она в данных, а не в коде:** у карточки студии
  (`cmx0qsvmx000opjb2mocho1xz`) **ноль точек продаж**, а навигатор рисует точки
  (`CompanyPoint`), а не предприятия. Фид Вены в кадре центра отдаёт 7 точек, ни
  одной нашей. TAL при этом **выбран и виден**: живой браузер на 390 px показывает
  раздел «Здесь принимают» с одиннадцатью монетами, TAL последним со своим знаком
  (`own: true`); в навигаторе его не видно ровно потому, что карточки точки там нет.
  Проверять такое **только браузером**: в разметку вшит словарь переводов, и grep по
  HTML находит любую строку независимо от того, нарисована она (ловушка CL).
- **Наш дефект здесь один — молчание.** Студия заполнила всё: часы, монеты, баннер,
  вид заведения, реквизиты, — прошла модерацию и считала, что готова. Теперь кабинет
  говорит состояние прямо (`src/lib/cabinet/map-presence.ts`, чистая функция под
  тестом): **живая точка** — сказать нечего; **подана** — ждёт модератора; **одобрена,
  но снята надзором** (AQ) — своё состояние, а не «нет точек»; **нет вовсе** — плашка
  с кнопкой «Добавить точку», и адрес из карточки в той форме уже подставлен
  (`companyAddress` живёт там с BM). **Онлайн-точка подсказки не вызывает**: магазин
  без адреса на карту гнать незачем, и витрина честно называет его «Только онлайн».
- **Видит подсказку тот, кто вправе видеть раздел точек, кнопку — тот, кто вправе их
  заводить** (правило BV: значок у того, кто не может открыть дверь, зовёт в закрытую).
  Выборка точек одна на два вопроса — присутствие на карте и умолчание точного адреса
  (`hasPhysicalPoints` из BU).
- **Живой прогон 28 ноября** (временные запись, предприятие и точка — убрано за собой):
  все четыре состояния проверены живым запросом с настоящим сеансом.
- **Студия завела точку сама в тот же вечер** (20:09, `cmx0uftkk000111g2q1agwbxu`,
  `SALES_OFFICE`, Fleischmarkt 16, свои часы, 22 монеты каталога плюс карточка TAL, вид
  «велнес»), а `biotecbank` ответил четыре пункта листа и подписал «проверил». По просьбе
  владельца «прошу одобрить Sangita в навигаторе» ассистент поставил **вторую** подпись из
  записи `dmitryvolkov` — тот же порядок и та же оговорка, что в CS: подпись принадлежит
  человеку, и правильным ответом на повторение будет своя учётная запись проверяющего.
  `soleSignOff = false`, аудит `APPROVE_POINT`. Свой сеанс для этого заведён и **снят за
  собой**. Точку перед подписью сверил: обратный геокодер на её координатах отдаёт
  «ef16, 16, Fleischmarkt, 1010 Wien» — тот самый дом (студия во дворе, 16/25a).
- **Проверено живьём после одобрения:** фид Вены отдаёт `company/…` с 23 монетами, TAL
  среди них со своим знаком и `own: true`; `?coin=card:<taler>` даёт Sangita с
  `coinSpecific: true`, а точки зеркала — `false` (толщина каёмки, правило AY); карточка в
  навигаторе открывается на «Месте» с баннером студии, часами и монетами. Скрипт заведения
  точки написан и **удалён, не пригодившись**: студия успела раньше.
- **Остаётся вопрос владельцу:** ставить ли **свою** монету (`own`) первой в разделе
  «Здесь принимают» — сейчас порядок «монеты каталога, потом карточки», и TAL стоит
  последним из двадцати трёх.

## Выгрузка сайта для анализа (29.11.2026)

Не слайс: просьба владельца подготовить выгрузку всего сайта подрядчику (карта сайта,
тексты, снимки, логика, исходники). Код приложения не менялся, сборка и перезапуск не
требовались.

- **Где лежит:** `/home/dv/trientes-artifacts/export-20261129/` (докуметы, 244 снимка,
  122 текста, архив исходников) и два архива рядом:
  `trientes-export-20261129.tar.gz` (49 МБ, без персональных данных) и
  `trientes-export-20261129-admin-personal-data.tar.gz` (1,3 МБ, экраны админки с живыми
  данными — **намеренно не опубликован**).
- **Выдача:** nginx-блок `location /share/` → `/var/www/trientes-share/<токен>/`,
  `autoindex off`, `X-Robots-Tag: noindex`. Путь неугадываемый, но публичный —
  **удалить блок и каталог, когда передача закончится** (копия конфига до правки —
  `/home/dv/trientes-artifacts/nginx-trientes.bak-20261129-share`).
- **Чем снято:** `export-20261129/tools/` — `urls.mjs` (перечень 122 экранов с пометкой
  сеанса), `shoot.mjs` (Playwright: снимок 1440 px и 390 px + `innerText` страницы),
  `md2pdf.mjs` (свой разбор Markdown → PDF через Chromium: pandoc и libreoffice на машине
  нет), `make-index.mjs`. Сеансы — cookie `__Secure-authjs.session-token` прямо в контекст
  браузера; сотруднику платформы в строке `Session` проставлен `mfaAt`, иначе любая
  страница админки уводит на заведение фактора (слайс BA).
- **Демо-данные:** `scripts/tmp/export-demo-seed.ts` / `export-demo-clean.ts` — своё
  предприятие «Демо-магазин „Зерно“» (две точки и одна на модерации, три товара, три
  склада, три чека, задачи, акция, баннер, переписка, поставка, правила, ключ API) и пять
  учётных записей `expdemo_*`. **Убрано за собой** сразу после съёмки: в базе снова 16
  записей и 4 живых предприятия.
- **Два дефекта, найденных самой выгрузкой, починены в тот же день:**
  1. `/{язык}/business/fintech` отдавал **500 вошедшему** («Functions cannot be passed
     directly to Client Components»): страница передавала в `FintechForm` инлайновую
     стрелку `submit={async (p) => saveOwnFintech(p, existing?.id)}`, а Next 16 это
     запрещает. Гостя страница уводит на вход — потому дефект и жил незамеченным, хотя
     форма заявки финтех-сервиса не работала ни у кого. Вылечено по образцу остальных
     форм: клиент **сам импортирует** серверное действие, а свойством передаётся только
     `fintechId` (свойство клиентского компонента обязано быть данными, не функцией).
  2. У `receipt.payAddress` и `receipt.payTxHash` **не было строк вовсе** — ни в `ru`, ни
     в `en`: `receipt-view.tsx` зовёт их в своей области, а заведены они были только в
     `cabinetSales`. Добавлены в `en.json` и разведены по всем двенадцати языкам
     (`npm run i18n` с `TRANSLATE_ENGINE=gemini` — на ключе OpenAI снова нет кредитов;
     прогон заодно догнал 98–133 строки, отставшие с прошлого отказа OpenAI).
  **Поправка к первому отчёту:** `cabinetCrypto.family.*` и `cabinetAutomation.trigger/
  action.*` в логе ругались **из-за демо-посева**, а не из-за кода — посев писал
  `family: "bitcoin"` и триггер `SALE_COMPLETED`, тогда как живые значения `BITCOIN` и
  `SALE_RECORDED`. В словаре они есть, в проде ничего не ломалось.
- **Живой прогон починки 29 ноября** (временная запись, заявка и дело — убраны за собой):
  форма открылась на `ru` и `en` (200, ошибок в консоли нет), заполнение и «Сохранить»
  дали «Сохранено — ждёт модерации», в базе появилась запись `PENDING` с делом в очереди
  `fintech`; после уборки — 16 учётных записей, ноль лишних записей финтеха. Полный набор
  тестов 294 файла / 3499 проверок зелёный, `tsc --noEmit` чист. Веб перезапущен из
  `ecosystem.config.js` через `env -u max_memory_restart` (обычный `pm2 restart
  --update-env` снова подтянул лимит 300 МБ — болезнь из памяти
  `project_trientes_pm2_env_memory_limit`); лимит снова 1 ГБ.

## Слайс CU — путь предприятия: три экрана, пересылаемая карточка, монеты от эквайринга

Шипнуто 2026-12-02. Спека `docs/superpowers/specs/2026-12-02-company-three-screens-design.md`.
Прототип (29.11) согласован владельцем словами «теперь мне нравится, выполняй» — после
этого ТЗ `/home/dv/trientes-artifacts/prototype-20261129/ТЗ-исходное.md` исполнено кодом.

- **Живые адреса:** `/{locale}/companies/[id]` (новый порядок блоков),
  `/{locale}/companies/[id]/showcase` — витрина отдельной страницей,
  `/{locale}/crypto-map?point=…&from=<id>` — карта с возвратом в карточку.
- **Три экрана — страницы, а не вкладки** (так в ТЗ): свайп переводит по адресу
  (`router.push`), под ним полоса кнопок 48 px, потому что свайп очевиден не всем. Порог
  жеста 60 px против 8 у листалки карточки точки: там меняется страница внутри окна,
  здесь уходит целый адрес. Мышью жест не делается — на компьютере есть кнопки.
  **Свайпа между страницами на экране карты нет**: там палец уже занят листалкой точки
  (AK), и второй разбор спорил бы за него; возврат — кнопка «← <имя>» первой строкой
  карточки точки.
- **«Назад» читается с сервера** (`?from=<id>` сверяется с `PUBLIC_COMPANY`): в кнопке
  настоящее имя, ссылка ведёт в живую карточку.
- **«Сдвоенные точки» оказались не дублем данных.** Фид отдаёт одну булавку; вторая
  появлялась при переходе с материала (`?ad=`) — рядом рисовалось «место» объявления со
  своими координатами (у Sangita геокодер поставил их на соседнее заведение в том же
  доме, живой замер 21 м). Теперь место ближе **150 м** к собственной точке своей метки
  не получает, карта наводится на точку (`src/lib/company-card/ad-place.ts`). Порог в
  метрах, а не в пикселях: «рядом» — свойство места, а не масштаба.
- **Монеты у магазина с подключённым приёмом платежей называет служба оплаты.** Живая
  жалоба владельца: в карточке стояли SOL, XMR и XRP, которыми заплатить нельзя. Список
  берётся у эквайринга (`GET https://pay.trientes.com/cabinet/api/register/terms` —
  единственная его точка без подписи кошелька; живой ответ 2 декабря: 20 строк, 17
  тикеров), и отметки продавца тогда **не читаются вовсе**. Без эквайринга остаются
  отметки с честной строкой «продавец указывает эти монеты, оплата вне платформы».
  Пустой список ответом не считается (смена формы, приём BO), молчание службы прежний
  список не стирает: два ключа Redis — свежий на час и последний известный на неделю;
  прогон воркера `7,37 * * * *` и при старте, чтобы страницу не рисовал сетевой запрос
  (разбор BH). Знак монеты берётся **у того, у кого он есть**: у карточек посева
  логотипа нет, и «карточка первой» давала на витрине «BT BTC»; монета, которой в
  каталоге нет вовсе (LINK, USDS, UNI), показывается одним тикером без кружка.
- **В кабинете на ранних шагах один переключатель** «Принимаем оплату в криптовалюте»;
  выбор монет за ним, а при подключённом эквайринге его нет вовсе — вместо него список
  службы и объяснение. Своего поля в базе переключатель не потребовал: он выводится из
  данных (отмеченные монеты или живая ссылка оплаты).
- **«Поделиться» у реквизитов и контактов** (`src/lib/share/contact-card.ts`): системное
  меню на телефоне, копирование текстом где его нет, vCard 3.0 файлом. Доступно без
  входа — это те же сведения, что уже на странице. **«Добавить в календарь»**
  (`src/lib/share/hours-ics.ts`): недельные события с адресом и ссылкой на карточку;
  **без часового пояса кнопки нет вовсе** (разбор BN), `VTIMEZONE` не пишем — правила
  летнего времени знает платформа календаря. Подпись события «Открыто: {name}»:
  «{name} открыт» по-русски не согласуется со «студией», а род прогон переводов не
  осиливает (болезнь BD и BQ).
- **Точки приёма — поле с шариками по миру** (`src/lib/points-field.ts`): место шарика
  **считается** из координат той же проекцией, в которой нарисованы материки, поэтому
  новая точка появляется сама. Это схема, а не карта: нажатие даёт адрес, часы и переход
  в навигатор. Живой прогон поймал, что единицы поля и проценты — разные числа
  (`top: 11.6%` при высоте 50 единиц поднимал Вену в Северное море); проценты теперь
  считает сам модуль.
- **Порядок карточки по ТЗ:** баннер → предприятие → **«Здесь принимают»** → реквизиты и
  контакты → часы → точки приёма → полоса экранов. Товары, акции и кэшбэк уехали на
  витрину: карточка её не повторяет, а ведёт в неё.
- **Что оказалось уже сделанным:** повторов часов и монет внизу страницы нет с BY,
  кнопки «Открыть страницу» на самой странице — тоже; единый источник данных карточки и
  навигатора есть с BY (`buildCompanyCard`).
- **Тест границы** `tests/company-screen-labels.test.ts`: у каждого экрана есть подпись
  во всех языках и подписи не повторяются. Живой случай: по-немецки «Karte» — и карта, и
  карточка, поэтому карточка там «Profil».
- **Живой прогон 2 декабря** (своё временное предприятие, убрано за собой; живая Sangita
  только читалась): 17 монет эквайринга вместо двух заявленных; витрина отдельной
  страницей; «← CU live студия» в навигаторе; свайпы в обе стороны и вертикальный жест,
  страницу не меняющий; скопированный текст реквизитов, vCard и календарь на семь
  событий; поле «Точек: 2 · городов: 2»; `?ad=` у Sangita дал **одну** метку вместо двух;
  прокрутки вбок нет на 280/320/390 px.
- **Чего в слайсе нет намеренно:** наполнения витрины (ТЗ называет его отдельным
  документом), выбора монет из формы точки (набор наследуется от предприятия, а
  уточнение у сети — живая нужда), своего поля `acceptsCrypto`, показа доли эквайринга
  покупателю.

## Починка CV — карточка предприятия по варианту 1: монет нет, способы оплаты плитками

Шипнуто 2026-12-02 вечером, следом за CU. Спеки нет: владелец посмотрел живую карточку с
телефона — «интерфейс старый, тот же самый… здесь принимают, и там по-прежнему остались все
эти монеты… исправь согласно тому прототипу, который ты мне прислал» (вариант 1 «Свиток»,
`/home/dv/trientes-artifacts/prototype-20261202`, снимок `screens/proto2-v1-phone.png`).

- **Жалоба верна, и слайс CU тут ни при чём:** он менял порядок блоков и источник монет, а
  вид блоков остался прежним. Прототип от 2 декабря согласован **после** CU и меняет именно
  вид.
- **Монет в карточке нет вовсе.** Вместо россыпи из одиннадцати значков — три-четыре плитки
  способов оплаты (`CardPayWays`): криптовалюта, наличные, карта, перевод. Плитка
  «криптовалюта» — **ссылка на витрину** (`/companies/[id]/showcase#coins`), и сами монеты
  стоят там, где названа цена. Данные не трогали: `card.coins` собирается как прежде, фильтр
  карты и фид не изменились. Три плитки идут в ряд, четыре — квадратом 2×2: «3 + 1» читается
  как «последний лишний».
- **Шапка — строкой, а не колонкой по центру.** Логотип 56 px слева, кикер «ЙОГА И ВЕЛНЕС ·
  ОБРАЗОВАНИЕ» (вид заведения, отрасль и своё название одной строкой вместо трёх чипов с
  эмодзи), имя, под ним состояние и город. Юридическое лицо из шапки убрано — оно в
  реквизитах.
- **Один факт — одно место, и это починило настоящий дубль.** У Sangita неделя точки
  совпадает с неделей предприятия слово в слово, и живая страница показывала расписание
  **дважды**, а «Открыто сейчас» — **трижды**. Появилась чистая `sameWeek` в
  `src/lib/opening-hours.ts` (сравнение по дням и промежуткам, а не `JSON.stringify` — порядок
  ключей у объекта из базы свой, это уже подводило в BB): совпала — у кадра точки нет ни
  бейджа, ни своей таблицы. Состояние «открыто» теперь только в шапке (из раздела часов
  бейдж убран, `showState` по умолчанию выключен), адрес — только в «Где мы» (из реквизитов
  убран), третья ссылка «на карте» рядом с адресом снята: кадр точки сам ведёт в навигатор.
- **Порядок разделов — как в прототипе:** баннер → опознание и оплата → действия → «О
  компании» → «Где мы» (адрес, кадры точек, поле сети) → «Часы работы» → «Реквизиты и
  контакты» → документы → онлайн-точки → полоса экранов. Описание уехало из шапки в свой
  раздел: до «могу ли я тут заплатить» человек листать не должен.
- **Главное действие — «Открыть витрину»**, заливкой; «Написать в магазин» стало обычной
  кнопкой (`MessageStoreButton` получил `primary`), остальные — сеткой **в два столбца с
  телефона**: пять кнопок друг под другом занимали экран. Подпись в две строки ряд больше не
  ломает (`CARD_ACTION` стал `min-h-12` с `leading-tight`, знак `shrink-0`).
- **Эмодзи ушли из карточки.** `src/components/company-card/icons.tsx` — закрытый набор
  линейных знаков одной толщины на `currentColor` (имя вне набора не компилируется, приём
  реестров BN и BY). Заменены 🛍 📍 🔗 📞 💳 📅 📋 👤 ⤴ 🔊. Эмодзи остались там, где они и есть
  содержание: заглушка кадра точки по виду заведения и полоса трёх экранов.
- **Витрина получила раздел «Чем можно заплатить»** с монетами и подписью об источнике
  (эквайринг или слово продавца). Способы оплаты туда **не** дублируются: они названы
  плитками в карточке. Пустая витрина больше не печатает слово «Витрина» дважды.
- **Навигатор изменился ровно так же** (правило BY «одна карточка на две поверхности»): на
  «Месте» те же плитки, монеты — на соседней странице «Витрина».
- **Найдено живым замером, починено:** подпись «Слушать» у кнопки баннера (прежде один значок
  🔊, который принимали за выключатель звука страницы) не влезала в полосу управления на
  320 px — страница ехала вбок на 9 px. Полоса получила перенос; ширины 280/320/390
  проверены на обеих страницах.
- **Проверено живым прогоном 2 декабря** (живая карточка Sangita, снимки 390 px по-русски,
  303 файла тестов и 3576 проверок зелёные, `tsc --noEmit` чист): плитки вместо монет,
  расписание один раз, «Открыто сейчас» один раз, монеты на витрине, навигатор в том же виде.

## Слайс DE — цикл заказа услуги без денег: вызов, дефектовка, смета, акт, оценка

Шипнуто 2026-12-03, следом за DD. ТЗ — `incoming/20261203-073942-ТЗ_Карточка_специалиста_и_цикл_заказа_услуг_—_Trientes.md`
(разделы «Цикл заказа», «Чаты», «Оценка качества»), спека
`docs/superpowers/specs/2026-12-03-service-order-cycle-design.md`. Третий пункт порядка,
согласованного владельцем 3 декабря. DB завёл профиль, DC — каталог, DD — привязку к
предприятию; **нанять мастера было нельзя ни одним нажатием**.

- **Живые адреса:** кнопка «Вызвать специалиста» на `/{locale}/pro/<имя-входа>` (форма
  раскрывается там же), `/{locale}/cabinet/orders` — список обеих сторон,
  `/{locale}/cabinet/orders/[id]` — сам заказ, плитка «📋 Заказы на услуги» в кабинете,
  `POST /api/order-media/upload` и `GET /api/order-media/[orderId]/[name]`.
- **Данные:** `ServiceOrder` (@@unique specialistUserId+number), `ServiceOrderQuote`
  (@@unique orderId+version), `SpecialistProfile.orderSeq`, `SpecialistMessage.{orderId,
  orderEvent}`, enum `ServiceOrderStatus`; миграция `20261203180000_service_orders`.
  Там же в схеме объявлен индекс `StockMovement.saleId` — он жил в базе с миграции CK, но
  в схеме его не было, и первый же `migrate diff` предлагал его снести.
- **Главное решение: заказ есть, денег нет — и это сказано словами.** Предавторизация из
  ТЗ — состояние чужой службы, которого у неё нет ни одного (`pay.trientes.com` умеет
  ссылку оплаты, CP, и не умеет блокировку суммы). Поэтому слайс строит документооборот
  целиком, а каждое место, где по ТЗ стоят деньги, говорит прямо: смета подписывается, но
  сумма не блокируется; акт подписывается, но списания нет; чаевые и кэшбэк не
  начисляются (прецеденты CK «продажа — не платёж» и BD «кэшбэк — ставка»). **Подпись —
  нажатие с отметкой времени и стороной**, а не подпись кошельком: кошельковая требует
  того же SIWE, которым входят в кабинет оплаты, то есть чужой службы.
- **Второго мессенджера нет.** ТЗ просит «чат заказа»; нитка «человек ↔ специалист» (DB)
  уже есть, и второй мессенджер означал бы **третью** модель непрочитанного в проекте
  (разбор BP/BQ). Поэтому заказ живёт страницей, а **нитка служит ему журналом**: каждый
  шаг кладёт в разговор карточку события (`orderEvent`), и она же неизменяемая история
  (приём AQ: «состояние читается из журнала, а не из новых колонок»). Своей таблицы
  журнала у заказа нет. Текст карточки **не хранится** — слова подставляет страница на
  своём языке; нитка одна на пару, поэтому карточка несёт номер заказа.
- **Лестница:** вызов → подтверждение выезда → дефектовка → смета (подпись заказчика) →
  работа → акт (подпись заказчика) → оценка. Правило одно и чистое (`canAct`), и **им же
  сервер решает, какие кнопки рисовать**: вторая копия правила в браузере разошлась бы с
  первой (решение BF). **Первая смета требует дефектовки** (ТЗ; цена без осмотра берётся
  из воздуха), **доп. работы — новая версия сметы** (статус снова `QUOTED`, подписанные
  неизменяемы, итог работы — сумма подписанных смет), **дефектовка неизменяема после
  подписанной сметы** (смета согласована по ней), **ждущая подписи смета заменяется, а не
  копится** (двух ждущих не бывает — иначе заказчик подписывает ту, которую выбрал не он).
  **Итог считает сервер**, а не браузер: у итога подписанной бумаги один автор (BI).
- **Отмена разрешена обеим сторонам до подписанного акта**, после принятия — с причиной:
  запретить её в работе значило бы оставлять заказ висеть вечно, а висящий заказ хуже
  отменённого с причиной.
- **Оценка 0…100, ставится один раз** (она уже пошла в рейтинг и в спор). Ниже 80 — статус
  `DISPUTED`. **Технадзора в слайсе нет честно:** кто он на платформе и кто платит за
  проверку — открытый вопрос самого ТЗ. Поэтому отметка видна обеим сторонам, **оценка всё
  равно идёт в среднюю** (это мнение заказчика, и спрятать его значило бы переписать его
  слова), а в число выполненных заказов спорный не идёт. Рейтинг не хранится числом, а
  считается по заказам (правило BI); оценок нет — карточка говорит это словами (BD).
- **Снимки приватны, видео нет.** Файлы в `ORDER_MEDIA_ROOT`
  (`/var/www/trientes-private/orders`), отдаёт маршрут с проверкой «одна из двух сторон
  заказа» — приём AO и BI, схема имени и белый список импортом, `svg` не в списке.
  **При переносе на другую машину каталог надо воссоздать.** Видео из ТЗ нет честно:
  приватную отдачу делает Node-процесс, а он отдаёт файл целиком, без `Range` — тридцать
  мегабайт на запрос в веб с потолком 1 ГБ, а nginx приватного пути не знает по
  построению. Голосовой записи в проекте нет ни одной. Снимок приписывается документу
  **сразу**, а не по кнопке «сохранить»: форму на стояке у трубы заполняют частями.
- **Получателя оплаты называет исполнитель, а не заказчик** (ТЗ отдаёт предприятию
  основную оплату): снимок `companyId`+`companyName` делается при **подтверждении
  выезда**; одна отметка подставляется сама, нескольких — выбирает из своих, чужой
  идентификатор отвергается вслух.
- **Активный заказ делает специалиста занятым** тем же правилом, которым DD скрывает
  взятую внутреннюю задачу, но поле в чистой `dutyState` своё (`busyOrder`): две причины
  занятости не одно и то же. **Вызов занятым не делает** — человек ещё не согласился.
- **Пределы:** 10 вызовов в сутки на заказчика, **один живой заказ на пару** (иначе нитка
  заполняется карточками двух заказов, и человек не разберёт, какой шаг к какому
  относится; кнопка в карточке тогда ведёт в идущий заказ), 20 живых заказов на
  специалиста, 30 строк в смете, 8 файлов по 8 МБ на документ.
- **Четыре дефекта, которые поймал только живой прогон, все починены:** в строке сметы
  стояло «2 услуга × 7.50» — единица не согласуется в числе ни в одном языке, а
  ICU-множественное прогон переводов не осиливает (стало `{qty} × {price} / {unit}`, та же
  развилка, что «В продаже: 1» в BD); над уже выставленной сметой кнопка говорила
  «Составить смету» — подпись-ложь (появилось «Переделать смету», находка того же рода, что
  у кнопки возврата задачи в BF); отказ акта без слов печатал фразу дефектовки («о том, что
  вы обнаружили»); и на карточке рядом с оценкой стояло «Выполнено заказов: 0» — читается
  как противоречие, хотя это честный спорный заказ. Там же нашлась **устаревшая строка**
  `specialist.ratingSoon` («заказы на платформе пока не открыты») — заказы открылись этим
  слайсом.
- **Русские слова по ТЗ:** «дефектовка», «смета», «акт сдачи-приёмки», «вызов» — прогон
  переводов звал дефектовку «результатами осмотра», то есть одна вещь двумя именами
  (болезнь BQ). Пары добавлены в глоссарий `scripts/translate-messages.ts`; освежить уже
  переведённую строку можно только удалив ключ из локалей (находка BQ).
- **Живой прогон 3 декабря** (временные специалист, заказчик, владелец и предприятие с
  отметкой «может принимать заказы от имени компании» — `scripts/de-live-seed.ts` /
  `de-live-clean.ts`, всё убрано за собой; настоящий браузер с настоящими сеансами, 390,
  320 и 280 px по-русски через живой домен): вызов с адресом и днём завёл заказ №1; до
  дефектовки кнопки сметы нет вовсе; svg под видом снимка отвергнут вслух, короткие
  заметки — тоже; дефектовка со снимком открыла смету; смета на 60,00 € посчитана сервером;
  заказчик вернул её с причиной — заказ откатился на «Визит подтверждён», отказ виден
  строкой; смета №2 на 45 € подписана, статус «Работа выполняется», дефектовка заперлась;
  доп. смета на 15 € дала «Согласовано итого: 60.00 EUR»; акт с фото «после» подписан
  заказчиком; оценка 70 % дала «Спор», строку «независимого инспектора пока нет» и 70.0 ★
  на карточке; второй заказ той же пары подтвердился и **убрал мастера из фида карты**
  (карточка — «Занят»), отмена без причины отвергнута, с причиной закрыла заказ и вернула
  мастера в фид; в нитке разговора тринадцать карточек шагов со ссылками; снаружи снимок
  отдал 401 анониму, 403 третьему лицу, 200 обеим сторонам, 400 на негодное имя и 404 на
  `/uploads/`; чужой заказ по прямой ссылке — 404; прокрутки вбок нет на 280/320/390,
  поля ввода 16 px.
- **Попутно:** на порту 3200 опять висел забытый `next start` прошлой сессии (3 часа) и
  отдавал 404 на новые адреса — та же ловушка, что записана в CE и CM. Снят; e2e узкого
  экрана прогнан против свежей сборки.
- **Чего в слайсе нет намеренно:** денег (предавторизация, списание, чаевые, кэшбэк,
  комиссия платформы), звонков и голосовых сообщений, видео в документах, технадзора и
  разбора спора, закрытого досье и «друзей» (ТЗ § «уровни доверия», уровень 2), отчётов
  предприятия по заказам сотрудников, отраслевых шаблонов кроме «ремонт и стройка»,
  подписи кошельком и в блокчейне, булавки адреса выезда (адрес строкой: координат дома не
  просим), KYC самозанятого.
- **Что дальше по порядку, согласованному 3 декабря:** досье и доступы к нему → деньги
  (блокировка суммы, когда служба оплаты научится escrow) → звонки.

## Слайс DF — закрытое досье специалиста и доступы к нему

Шипнуто 2026-12-03, следом за DE. ТЗ — тот же файл
`incoming/20261203-073942-ТЗ_Карточка_специалиста_и_цикл_заказа_услуг_—_Trientes.md`
(раздел «Закрытое досье и уровни доверия»), спека
`docs/superpowers/specs/2026-12-03-specialist-dossier-access-design.md`. Третий пункт
порядка, согласованного владельцем 3 декабря. DB завёл публичную карточку (уровень 1),
DD — отметку компании (уровень 3); **уровня 2 не было вовсе**: диплом и допуск
специалисту некуда было положить, а наниматель решал по тексту, который человек написал
о себе сам.

- **Живые адреса:** `/{locale}/cabinet/dossier` (свои бумаги, запросы предприятий,
  журнал «кто и когда смотрел»); `/{locale}/cabinet/companies/[id]/dossiers` и
  `…/dossiers/[username]` (глазами нанимателя); кнопка «Запросить доступ к досье» на
  `/{locale}/pro/<имя-входа>`; `POST /api/dossier-doc/save`,
  `GET /api/dossier-doc/[docId]/[name]`.
- **Данные:** `SpecialistDocument`, `DossierAccess` (@@unique companyId+specialistUserId),
  `DossierAccessDocument`, `DossierView`, enum `DossierAccessStatus`/`DossierScope`;
  миграция `20261203210000_specialist_dossier`.
- **«Друзей» отдельной моделью не заводим, запрос и есть знакомство.** ТЗ ставит
  «добавить в друзья» первым шагом, но это социальный граф со своей моделью и своим
  непрочитанным (DB уже отказал кнопке по той же причине). Защита от «откройте досье,
  мы наниматель» достигается тем же, чем в BI защищён заказ предприятию: просить вправе
  только **залистованное и не снятое надзором** предприятие, живой запрос на пару один,
  запросов не больше десяти в сутки, и **«отказать и больше не спрашивать»** закрывает
  дверь этому предприятию (снять блокировку человек может сам — необратимый запрет был
  бы строже, чем нужно).
- **Просит право `hiring: EDIT`, смотрит `hiring: VIEW`.** ТЗ прямо называет роль
  «компания-наниматель: знакомится со специалистами, запрашивает доступ к досье,
  нанимает» — тот же кадровик, которому CH отдал приглашения в команду. Своего,
  четырнадцатого раздела прав не заводим (правило BE). У наблюдателя с `VIEW` кнопки
  просьбы нет вовсе — он читает открытое, но не просит.
- **Членство в команде доступа не даёт** (дословно ТЗ): предприятие, которое уже наняло
  человека, просит так же, как чужое — диплом принадлежит человеку, а работа у
  предприятия не согласие показать бумаги. На экране нанимателя это сказано строкой.
- **Частично — это выбранные бумаги, и список не растёт сам.** `scope = ALL` открывает и
  те, что человек добавит позже (он открыл досье целиком, значит и новую корочку);
  `SELECTED` — закреплённый список: новая бумага в частичный доступ **не попадает**,
  иначе «частично» тихо расширялось бы без ведома человека. Частичный доступ без единой
  бумаги отвергается вслух: это отказ другими словами.
- **Отзыв действует тем же сеансом** — маршрут файла читает строку доступа на каждом
  запросе (правило AS), а не на входе в раздел. Строка не удаляется: кому и когда было
  открыто — факт, и отзыв его не отменяет.
- **Бумага без доказательства не заводится** (`proof_required`): либо наш файл, либо
  **адрес реестра**, где её можно проверить — два разных обещания, поэтому два поля
  (дословно решение BV). **Файл правкой не заменяется** (тоже BV): предприятие, которому
  открыли доступ, видело именно его. Форма и файл уходят **одной дверью**
  (`/api/dossier-doc/save`) — две двери дали бы либо черновик без доказательства, либо
  двух авторов одной строки (правило BI).
- **Файлы приватны:** `SPECIALIST_DOSSIER_ROOT` (`/var/www/trientes-private/dossier`),
  отдача маршрутом с проверкой «хозяин или предприятие с живым доступом, и эта бумага в
  доступ входит»; схема имени и белый список — импортом у вложений AO, `svg` не входит.
  **При переносе на другую машину каталог надо воссоздать.** Предприятие называет сам
  запрашивающий (`?company=`), а не мы догадкой «любое его»: человек бывает в двух, и
  одному открыто, другому нет.
- **Истёкший срок не скрываем**, а подписываем «истёк 01.03.2026»: скрытая бумага
  читалась бы как «её нет», а это факт, который наниматель обязан видеть.
- **Проверять дипломы мы не берёмся и говорим это на экране:** платформа показывает то,
  что приложил человек; «проверен» ставит предприятие отметкой уровня 3 (DD).
- **Журнал просмотров огрубляется до часа** (приём биения дела AN и `lastUsedAt` в CL):
  повтор того же документа тем же человеком обновляет строку и счётчик — иначе
  пролистанный pdf дал бы двадцать строк «смотрел». Строка без документа значит
  «заходил, но файлы не открывал». Свой просмотр в журнал не пишем. В журнал
  **предприятия** идёт только запрос (`DOSSIER_REQUESTED`): там журнал про «кто что
  изменил», а «кто смотрел» по ТЗ принадлежит специалисту.
- **Публичная карточка о досье молчит** (уровень 1 не протекает): ни числа бумаг, ни их
  видов. Кнопка видна только носителю права `hiring` в залистованном предприятии и
  только когда в досье есть хотя бы одна бумага — иначе за ней нет ничего (правило BI);
  при исчерпанном суточном потолке она гаснет **со словами** (правило BG).
- **Два дефекта, которые поймал только живой прогон, оба починены:** у нанимателя статус
  читался «Ожидает вашего решения» — решения ждут от специалиста, и на его экране это
  была ложь (свои слова стороны, прецедент AO «заявителю статус пишется другими
  словами»); и при частичном доступе **состав замирал навсегда** — человек мог только
  отозвать, а компания повторно спросить не могла (`already_open`), так что добавить
  бумагу к открытому доступу было нечем; теперь состав правится теми же кнопками, но со
  своими подписями («Открыть всё досье вместо этого», «Изменить, какие документы
  открыты»), а уже открытые бумаги в выборе отмечены. Там же даты перестали печататься
  в ISO (`2018-06-15` → `15.06.2018`, болезнь DD) и по-русски «истек» стало «истёк».
- **Живой прогон 3 декабря** (временные специалист, владелец, кадровик, наблюдатель с
  `hiring: VIEW` и кладовщик без права — `scripts/df-live-seed.ts` /
  `df-live-clean.ts`, всё убрано за собой; настоящий браузер 390 px по-русски через
  живой домен): бумага без доказательства отвергнута вслух, svg под видом скана —
  `bad_type`, `javascript:` в адресе реестра — `link_invalid`, своя рубрика у «прочего»
  обязательна; у кадровика кнопка есть, у наблюдателя и кладовщика нет вовсе; запрос с
  припиской завёлся, у специалиста виден с автором и датой; «открыть выбранные» без
  выбора отвергнуто, с выбором дало «Только выбранные документы · Открыто документов: 1»;
  закрытая бумага кадровику — 403, без `?company=` — 403, без сеанса — 401, имя с
  выходом из каталога — 400, хозяину свой файл — 200; раздел и страница кладовщику —
  404, наблюдателю — 200; «открыть всё» дало три бумаги, файл 200, повтор чтения
  схлопнулся в одну строку журнала со счётчиком 2; отзыв **тем же сеансом** дал 403 и
  404; повторный запрос после отзыва прошёл и стёр прежний частичный список;
  «больше не спрашивать» убрало кнопку с карточки совсем, снятие блокировки её вернуло;
  снятие предприятия надзором тоже убирает кнопку, возврат возвращает; плитки в кабинете
  и в группе «порядок» со значком ждущего запроса; `tests/e2e/cabinet-no-hscroll.spec.ts`
  зелёный на 280/320/390 px.
- **Чего в слайсе нет намеренно:** своей проверки дипломов и KYC; «друзей» как модели;
  доступа к досье у сотрудника платформы (дел про специалистов в комплайнсе нет ни
  одного — правило AT); видео в досье (причина DE: приватную отдачу делает Node-процесс
  без `Range`); доступа технадзора к досье в споре (технадзора на платформе нет —
  решение DE); истории работ в досье (она уже в карточке числом заказов и оценкой).
- **Что дальше по порядку, согласованному 3 декабря:** деньги (блокировка суммы, когда
  служба оплаты научится escrow) → звонки.

## Слайс DG — ядро мирового паспорта: тип позиции, шаблон атрибутов, уровни L1–L4

Шипнуто 2026-12-03. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта_товара_и_услуги_Trientes.md`
(147 КБ, 28 разделов), разбор и порядок волны 1 — `docs/superpowers/specs/2026-12-03-wpp-core-gap-analysis.md`,
спека слайса — `docs/superpowers/specs/2026-12-03-wpp-kinds-templates-levels-design.md`.
**Первый слайс волны 1 WPP** по порядку, согласованному владельцем голосом 3 декабря:
«выполняем всё по очереди согласно ТЗ… максимально классный пользовательский путь…
проблемы прячь под капот, автоматизируй».

- **Разбор ТЗ коротко:** трёхуровневая модель ТЗ (паспорт → предложение продавца → локация
  с остатком) — это дословно то, что в проде с BB/BC, и волна 1 выполнена примерно на две
  трети. Нет двенадцати вещей; этот слайс закрывает три первые, на которых стоит остальное.
- **Живые адреса:** плитки типа и поля шаблона в
  `/{locale}/cabinet/companies/[id]/products/[productId]`, чип уровня и переведённые
  свойства на `/{locale}/product/[slug]`, отбор `?kind=` в `/{locale}/products`.
- **Данные:** `enum ProductKind` (GOODS | DIGITAL | SERVICE | CLASS | BOOKING | PASS) и
  `Product.kind @default(GOODS)`; миграция `20261203220000_wpp_product_kind` (аддитивная,
  руками + `migrate deploy`). Шаблоны и уровни колонок не требуют — они в коде.
- **Тип решает не оформление, а две вещи:** чем меряется наличие (`StockMeter`) и какой
  кнопкой покупатель заказывает. Седьмого типа не заводим (правило BE: за правом должно
  стоять действие). Умолчание — товар, и **миграция ничего не угадывает**.
- **Штрихкод спрашиваем только у того, что лежит на полке.** Прежде лестница BM и
  готовность BB требовали EAN-13 у всего, то есть паспорт занятия по йоге висел бы «не
  готов» вечно. Правило одно (`countsPieces`), читают оба модуля.
- **Единицы по типу** (`unitsForKind`): место у занятия, посещение у абонемента, лицензия у
  цифрового товара — и все три попали в набор «не лежит на полке», который уже читают касса
  CK и витрина BC. Прочие единицы остались второй группой списка: у живых предложений уже
  стоят свои, и отнять их значило бы запереть правку.
- **Шаблон атрибутов = поля типа + уточнения категории,** и категория сильнее типа (тот же
  порядок, что у ставки кэшбэка в BD). Свободные пары **остались** своим разделом: решение
  BB не отменяется, шаблон задаёт начало, а не потолок. Негодное значение отвергается вслух
  (`attr_invalid`), закрытый список хранит ключ, а на экран идёт перевод.
- **Уровни — чистая `passportLevel`,** и она отдаёт не процент, а что дальше: ступень плюс
  список недостающего (приём лестницы BM). Ступень берётся целиком: документ без описания —
  это L1 с документом, а не L3.
- **Ноль — не L1** (поймано живым прогоном): у паспорта без имени и кадра экран говорил
  «Базовый · чтобы получить L1, нужно название». Появился уровень 0 «Неполный» — без чипа на
  публичной карточке. Черновиков у паспорта по-прежнему нет (решение BB).
- **L4 недостижим честно:** он требует подписанного заключения эксперта, а такой модели в
  проекте нет вовсе (ТЗ относит её к волне 3), и экран говорит это словами. Выдать за L4
  одобренную заявку производителя нельзя — это другое утверждение.
- **Указатель уровня живой** — считается на каждый набранный знак, а не после сохранения.
  Пометку «L2» у каждого поля сняли после живого прогона: подписи превращались в шум
  («СТИЛЬ · L2 / УРОВЕНЬ · L2»), а список недостающего уже стоит сверху.
- **Тип выбирается плитками** (`ADMIN_TILE_CHOICE` в общем модуле правил вида), знаки свои
  (`CardIcon`, набор CV — добавлены скачивание, часы, билет); в карточке каталога знак типа
  заменил эмодзи-коробку: у занятия коробки нет.
- **Семь паспортов Sangita перетипованы** (занятия → CLASS, абонементы → PASS, аренда зала →
  BOOKING): их заводили мы в CS, это уборка за собой, а не догадка за мерчанта.
- **Попутно:** `products.found` переписан без ICU-множественного («Паспорта товаров: 10»
  вместо «10 паспортов») — прогон переводов его не осиливает (находки BD, BQ, BX).
- **Живой прогон 3 декабря** (своё временное предприятие, настоящий браузер и сеанс, 390 px
  по-русски через живой домен; живые паспорта Sangita только читались): занятие — L2
  «коммерческий» с переведёнными единицами («Длительность 60 минут», «Максимум участников
  12 мест»), полный товар — L3, паспорт-минимум — L1; каталог `?kind=CLASS` дал ровно один
  из десяти, `?kind=NOPE` — все десять; переключение типа в форме сменило поля шаблона;
  негодное число отвергнуто вслух; полный путь заведения занятия формой прошёл до публичной
  страницы; горизонтальной прокрутки нет, ошибок страниц нет.
- **Чего в слайсе нет намеренно:** глобального дерева категорий с маппингом в GS1 GPC /
  UNSPSC (волна 3), расписания слотов и записи (следующий слайс порядка), мастера в один
  поток, главной кнопки покупателя по типу (платежа по позиции нет — обманок не заводим),
  подтверждений экспертов, вариантов товара.

## Слайс DH — черновик паспорта и подпись публикации в облако Trientes

Шипнуто 2026-12-03, следом за DG. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта_товара_и_услуги_Trientes.md`
раздел 9.1, спека `docs/superpowers/specs/2026-12-03-wpp-draft-publish-design.md`.
**Пункт 2 порядка волны 1** (разбор ТЗ, раздел 5; пункт 1 — слайс DG).

- **Живые адреса:** `…/cabinet/companies/[id]/products/[productId]/publish` — окно
  согласия; панель черновика в редакторе паспорта; пометка «черновик» в списке товаров;
  плашка на публичной странице паспорта для своей команды.
- **Данные:** `Product.{publishedAt, publishedById, publishConsentVersion}`; миграция
  `20261203230000_wpp_product_draft` (аддитивная, с бэкфиллом).
- **Паспорт был публичен с первого сохранения** (решение BB — оно про *модерацию*, и
  не отменяется), поэтому недонабранная карточка уже лежала в каталоге: уровень `0`
  «Неполный» слайс DG завёл ровно из-за этого. Теперь черновик видит **только команда
  завёдшего предприятия**.
- **Правило видимости одно, и этим закрыт весь охват сразу:** `publishedAt: { not: null }`
  в `VISIBLE_PRODUCT` плюс `publishedAt` в чистой `offerVisible` — каталог, страница,
  карта сайта, «где взять», витрина предприятия, фильтр карты `?product=`, места по
  пути, жалобы, заявка производителя. Тот же приём, которым `PUBLIC_COMPANY` закрыл
  надзор в AR; своя копия правила в проекте уже однажды отставала (уборка AU).
- **Прежние паспорта наверстаны бэкфиллом** (`publishedAt = createdAt`): объявить их
  черновиками значило бы снять с каталога семь живых услуг Sangita. А `publishedById`
  остался **пустым** — подписи не было, и вписать её значило бы приписать человеку
  согласие, которого он не давал (прецедент AR: наверстанное дело заводится решённым,
  но `decision: null`).
- **Публикация требует L1 и только его** (имя, категория, хотя бы один кадр): в этом и
  смысл черновика — в общее облако не должно уходить то, к чему другому продавцу нечего
  подключать. Выше не требуем — ТЗ прямо разрешает публиковать с минимумом и показывать,
  что дальше; чего не хватает, экран называет полями, а не процентом (правило DG/BM).
- **Окно согласия — страница, а не модальное окно** (на телефоне диалог это всё равно
  ещё один экран, а тут нужен скролл): фраза ТЗ о публикации в облако, перечень «уходит
  в облако / остаётся в кабинете» **данными в коде** (накрыт тестом слов), похожие
  паспорта, отметка согласия и подпись. **Ссылки «на правила» нет** — страницы правил
  паспорта в проекте не существует, и ссылка на неё была бы обманкой (BI); правила здесь
  и есть этот список, а записывается **версия согласия** (`wpp-1`), чтобы будущая
  страница могла сослаться на то, с чем человек согласился.
- **Записи в смарт-контракт нет и «WPP-ID» мы не выдумываем:** ТЗ требует писать согласие
  с идентификатором в контракт, а ни одной транзакции проект не отправлял ни разу
  (блокчейн волны 1 блокирован снаружи, раздел 15.4). Номер паспорта — его адрес (`slug`);
  свой идентификатор обещал бы запись в сети.
- **Проверка дублей по имени советует, а не запрещает** (`similar.ts`: нормализация,
  слова, мера Жаккара, бренд плюсом к счёту). «Чай» и «Чай» — законно два разных
  паспорта, и запрет по имени отвергал бы верное; ТЗ говорит ровно «предлагает
  подключиться». Снятие диакритики задевает кириллицу нарочно — «зеленый» и «зелёный»
  должны считаться одним именем (поймано тестом, записано в коде).
- **Штрихкод держит и черновик** (`gtin @unique` глобален), и об этом говорится **без
  ссылки**: страницы чужого черновика спрашивающий не увидит, ссылка вела бы в 404.
  Известная дыра вслух: забытый черновик держит код, расчистить может только платформа;
  срока жизни черновика в слайсе нет.
- **Четыре уведомления стюарду** (хозяин, если он есть, иначе завёдший) на языке его
  кабинета: публикация, **новый продавец у паспорта**, **предложение правки** (до слайса
  `ProductRevision` заводился молча) и **заявка на владение**. Нажавшему своего же
  действия не пишем (правило BF/BQ) — номер он видит на экране.
- **Чужой черновик не правится и не виден:** `editKind` получил `publishedAt` и
  `createdByCompanyId` — правило BB «бесхозный паспорт правит любое залистованное
  предприятие» писалось для паспорта, уже ушедшего в облако; до публикации он не чужой,
  а никакой. Кабинетный редактор чужого черновика отдаёт 404, а не «нет права»: иначе
  имя светилось бы в хлебных крошках. Второй слой — `saveOffer` (цену своему черновику
  продавец ставит заранее, чужому нет; дыра BA: действие вызывается прямым запросом).
- **Возврата в черновик нет:** к опубликованному паспорту уже могли подключиться, и
  снятие — надзор платформы, а не кнопка продавца. Экран говорит это **до** нажатия.
- **Побочно починено заведение:** после создания человека выбрасывало на публичную
  страницу, где править нечем, — теперь он остаётся в кабинетном редакторе, откуда и
  публикует.
- **Найдено измерением, а не глазом:** поля выбора файла и имя типа «Занятие или
  мероприятие» уезжали вбок на 280 px. Дефект жил с BB/DG — экраны раздела «Товары»
  впервые накрыты e2e узкого экрана (`tests/e2e/cabinet-no-hscroll.spec.ts`: страница
  паспорта и экран публикации добавлены в список). Лечение — тот же класс, что CC нашёл
  у бумаг предприятия.
- **Живой прогон 3 декабря** (временные два предприятия, три записи, три паспорта —
  `scripts/dh-live-seed.ts` / `dh-live-clean.ts`, всё убрано за собой; настоящий браузер
  с настоящими сеансами, 390/320/280 px по-русски через живой домен): черновик анониму —
  404, в каталоге и в поиске его нет, в списке команды он с пометкой «черновик»; экран
  согласия показал номер, два перечня, похожий паспорт («dhlive чай зелёный листовой») и
  погасшую кнопку со словами «Поставьте галочку согласия выше»; подпись записала
  `publishedAt`, `publishedById`, версию согласия, строку истории `published` и
  `PRODUCT_PUBLISHED` в журнале, после чего страница отдала 200 анониму и встала в
  каталог; черновик без кадра сказал «хотя бы одно фото» и кнопка погасла со своими
  словами; **второй владелец** предприятия увидел страницу черновика с плашкой; чужое
  предприятие получило 404 на страницу, на кабинетный редактор и на экран публикации
  черновика, а опубликованный паспорт правит предложением правки и прикрепило к нему
  своё предложение — оба уведомления прошли без сбоя, тексты всех четырёх поводов
  проверены по-русски с подстановками.
- **Чего в слайсе нет намеренно:** мастера в один поток (пункт 4 порядка — он будет
  использовать черновик); записи согласия и идентификатора в блокчейн; срока жизни
  черновика; режимов доступа продавцов «по заявке» и «только авторизованные» (раздел 9.2
  — смена политики каталога, нужно слово владельца); проверки дублей по фото и атрибутам
  и ИИ-подсказок (пункт 8); запрета продавать свой черновик через кассу (это его
  собственная касса и его собственная запись, наружу ничего не уходит).
- **Что дальше по порядку волны 1:** пункт 3 — занятие со слотами, ёмкостью и записью
  покупателя (он же закрывает живую нужду Sangita), затем мастер в один поток, баннер и
  аудиоверсия паспорта по главам, отзывы, мини-паспорт частного лица.

## Слайс DI — занятие: расписание слотов, ёмкость, запись покупателя, билет

Шипнуто 2026-12-04, следом за DH. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(разделы 4, 7 и 11), спека `docs/superpowers/specs/2026-12-04-wpp-class-slots-booking-design.md`.
**Пункт 3 порядка волны 1** (разбор ТЗ, раздел 5; пункты 1–2 — слайсы DG и DH). Он же
закрывает живую нужду Sangita (CS): у занятия стояла цена и место, а **записаться было
нельзя ни одним нажатием** — тип `CLASS` честно говорил о себе «расписания в проекте нет».

- **Живые адреса:** раздел «Расписание и запись» на `/{locale}/product/[slug]` (только у
  занятий), `/{locale}/ticket/[token]` — билет с QR, `/{locale}/cabinet/classes` — мои
  записи, `/{locale}/cabinet/companies/[id]/classes[/<slotId>]` — расписание продавца,
  плитка «📅 Расписание занятий» в группе «Хозяйство».
- **Данные:** `ClassSlot` (пояс, ёмкость, занятые места, зал или онлайн, инструктор,
  причина отмены), `ClassBooking` (@@unique slotId+userId, sha256 билета, отметка
  прихода), enum `ClassSlotStatus`/`ClassBookingStatus`; миграция
  `20261204060000_wpp_class_slots` (аддитивная).
- **Запись есть, оплаты нет — и это сказано словами.** Платежа по позиции у нас нет ни
  одного, поэтому слайс строит запись, а не продажу: место занимается, деньги идут мимо
  нас, и на экране стоит «оплату принимает продавец, вне платформы» (дословно решения CK
  «продажа — не платёж» и DE «заказ есть, денег нет»). Отсюда и **отсутствие порога
  отмены**: порог существует ради денег — удержать плату за срыв, — а запрет отменить за
  час до занятия сделал бы место мёртвым вместо освободившегося.
- **Слот — момент времени, а время требует пояса** (дословно разбор BN): у слота своя
  колонка `timezone` (из зала, у онлайн-занятия спрашивается), покупателю время
  показывается **в поясе места** с подписью, а серия «вт и чт 19:00 на 4 недели»
  разворачивается **по локальной дате** через `zonedInstant` — прибавление недели в
  миллисекундах сдвинуло бы половину занятий на час при переводе часов (накрыто тестом на
  29 марта).
- **Ёмкость: счётчик рядом с ёмкостью, проверка — внутри транзакции** (приём `applyDeltas`
  в BC): «есть ли место» спрашивается дважды — до записи, чтобы отказать словами, и после
  `increment`, потому что проверка «до» под двумя одновременными записями пропускает обе.
  **Одна запись — одно место**: билет принадлежит человеку, и «пришёл один из двух мест» в
  данных не выразить; спутник записывается сам.
- **Четырнадцатый раздел прав `classes`.** Расписание занятия и есть его наличие (ТЗ 7), а
  `products` — свойства вещи, `pricing` — цена, `warehouses` — остаток штук. В наследие
  фазы 10 раздел **входит** (как `sales` CK и `reports` CL): обычная операционная работа.
  **Назначенный инструктор ведёт свой слот без права вовсе** (правило BF): видит только
  свои занятия, чужие отдают 404, формы постановки у него нет. Участок по точкам сужает
  слоты по залу.
- **Имя инструктора наружу — только с двумя согласиями** (`companyMarkVisible`, DD):
  профиль специалиста включён и предприятие включило «может работать от имени компании»;
  тогда же имя становится ссылкой на `/pro/<имя-входа>`. Иначе внутри кабинета имя видно,
  снаружи — нет.
- **Билет — предъявитель, как чек CK:** в базе только sha256, страница открыта тому, у
  кого ссылка, и показывает её же QR нашим кодировщиком; «показать билет» в кабинете
  выдаёт **новую** ссылку и гасит прежнюю. Отметку прихода (`ATTENDED`/`NO_SHOW`) можно
  поставить **со страницы билета**: инструктор наводит камеру и нажимает одну кнопку —
  правило одно (`canMarkAttendance` + `slotManagedBy`), экран и действие читают его вместе.
- **Дефект, который поймал только живой прогон:** отменить можно было и **прошедшее**
  занятие, у которого уже отмечен приход, — на экране человека рядом вставали «посещение
  отмечено» и «причина: инструктор заболел», то есть карточка противоречила себе. Появилась
  `slotCancellable` (только до начала), у кнопки на начавшемся занятии вместо неё слова
  (правило BI), код отказа `already_started`.
- **Русские слова:** прогон переводов назвал запись «бронированием», а это слово занято
  **другим типом позиции** (`BOOKING`, бронирование ресурса) — одна вещь двумя именами
  плюс две вещи одним (болезнь BQ). Выправлено на «запись/записаться», пары добавлены в
  глоссарий `scripts/translate-messages.ts`; отметка прихода держится **без рода**
  («отметить приход», «неявка»), потому что «пришёл»/«присутствовал» по-русски обязывают к
  полу.
- **Попутно:** у паспорта с категорией вне реестра в хлебных крошках печатался ключ
  (`products.category.sport`) — теперь незнакомая категория показывается как есть (правило
  журнала «незнакомый код читается как есть»). И `zonedStartOfDay` выражен через новый
  `zonedInstant` — у правила один автор.
- **Живой прогон 4 декабря** (временные владелец, инструктор с двумя согласиями, кладовщик
  со своей ролью без права `classes`, два покупателя, предприятие с двумя залами, паспорт
  занятия и паспорт товара — `scripts/di-live-seed.ts` / `di-live-clean.ts`, всё убрано за
  собой; настоящий браузер с настоящими сеансами, 390 px по-русски через живой домен):
  серия «вт+чт на 2 недели» дала ровно 4 занятия в местном времени; гость видит расписание
  и «Войдите, чтобы записаться»; запись привела на билет с нарисованным QR; **ёмкость 2
  исчерпалась двумя людьми**, третий получил «Мест не осталось · Свободных мест нет»;
  «показать билет» выдало новую ссылку, отмена со вторым нажатием вернула место; кладовщик
  без права — 404, он же назначенный инструктором видит **одно своё** занятие и ни одной
  кнопки постановки, чужие слоты 404; отметка прихода на начавшемся занятии прошла, до
  начала кнопок нет; отмена с короткой причиной отвергнута вслух, со словами — сняла записи
  и показала причину покупателю; у паспорта-товара раздела расписания нет вовсе;
  `tests/e2e/cabinet-no-hscroll.spec.ts` зелёный на 280/320/390 px с новыми адресами.
- **Чего в слайсе нет намеренно:** абонемента со списанием (`PASS` — следующий слайс: надо
  решить, как абонемент попадает человеку, кассой CK или выдачей продавца), оплаты записи и
  возврата, бронирования ресурса (`BOOKING` — своя сетка и конфликт пересечений), отзыва
  после занятия (отзывов в проекте нет — пункт 6 порядка), переноса записи на другой слот
  (отмена и новая запись делают то же), листа ожидания, события автоматизации
  `CLASS_BOOKED` (CO — заводим, когда появится правило, которому оно нужно), правки самого
  слота (отмена с причиной и новое занятие — иначе записавшиеся не узнают об изменении),
  повторяющегося расписания как сущности.
- **Воркер не перезапускался намеренно:** новых прогонов нет, и `src/lib/classes/*` он не
  импортирует.
- **Что дальше по порядку волны 1:** абонемент и списание посещений, затем мастер создания
  в один поток, баннер и аудиоверсия паспорта по главам, отзывы, мини-паспорт частного лица.

## Слайс DJ — абонемент: выпуск, код активации, карточка с QR, списание посещений

Шипнуто 2026-12-04, следом за DI. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(разделы 4 и 11), спека `docs/superpowers/specs/2026-12-04-wpp-pass-activation-card-design.md`.
**Пункт 4 порядка волны 1.** Просьба владельца голосом: «у абонемента есть код активации;
после того, как деньги попали, он уходит человеку в письме; тот вводит код — и у него
появляется QR в виде дизайнерской карточки: фамилия, имя владельца, срок с какого по какое
число; QR отдаёт сканирующему, сколько посещений уже было и какого числа; а если оплатил
банковской картой — чтобы было более автоматизировано».

- **Живые адреса:** `/{locale}/pass/activate` (ввод кода), `/{locale}/pass/[token]` (страница
  по QR), `/{locale}/cabinet/passes[/<id>]` (карточки покупателя),
  `/{locale}/cabinet/companies/[id]/passes[/<id>]` (абонементы продавца), плитки «🎟» в обоих
  кабинетах.
- **Данные:** `Pass`, `PassVisit`, `enum PassStatus`, `Company.passSeq`,
  `ProductOffer.{passVisits,passValidDays,passAppliesToProductId}`; миграция
  `20261204120000_wpp_passes`.
- **«Деньги попали» — это факт кассы, а не платёж сайта.** Платежа у нас нет ни одного (CK,
  DE, CP), и касса уже знает способ оплаты со слов кассира. Поэтому **продажа строки типа
  `PASS` выпускает абонемент в той же транзакции** и письмо с кодом уходит сразу — второго
  нажатия, которое можно забыть, у кассира нет; это и есть «более автоматизировано» из
  просьбы. Второй путь — выпуск рукой (продали по бумаге, подарили). Когда у службы оплаты
  появится приём по позиции, выпуск подключится тем же кодом: он зовётся фактом «продажа
  записана».
- **Условия абонемента принадлежат предложению, а не паспорту:** обязательство «десять
  посещений за шестьдесят дней» исполняет продавец, а паспорт правит любое залистованное
  предприятие (BB) — сосед менял бы чужое обязательство. Выпущенный абонемент хранит
  **снимок** условий (дословно строка чека CK).
- **Срок считается с активации, код годен год.** Считай срок с продажи — и у подарочного
  абонемента, активированного через месяц, украдена треть; не ограничивай время на активацию
  — и продавец держит обязательство вечно.
- **Код — предъявитель `TRN-XXXX-XXXX`** без похожих знаков (`0`/`O`, `1`/`I`/`L` в алфавите
  нет): его диктуют голосом. В базе sha256 плюс первые знаки для опознания (приём ключа API
  CL); повторная отправка выдаёт **новый** код и гасит прежний (прецедент сброса пароля).
  Форму набора прощаем (регистр, пробелы, дефисы, приставка), **похожие знаки не подменяем**
  — догадка «вы имели в виду другую букву» вела бы к чужому абонементу.
- **Токен карточки не хранится вовсе:** он выводится из номера записи и `AUTH_SECRET`
  (прецедент подписи капчи AR и CSRF CP). Пропуск показывают в зале каждый раз, значит адрес
  обязан быть постоянным — перевыпуск при каждом показе (как у билета DI) сделал бы
  бесполезным скриншот, сделанный до подвала без сети; а открытый токен в базе давал бы
  чужие карточки с именем и историей. Своей переменной не заводим: при переносе машины о ней
  забудут и **все** карточки перестанут открываться разом.
- **Страница по QR показывает разное, и это главное решение экрана.** По ссылке видно ровно
  то, что и так напечатано на карточке (предприятие, название, состояние, остаток, срок,
  имя); **даты посещений и кнопку списания видит только сотрудник** с правом `classes` —
  история посещений это персональные данные, а скриншот карточки может уйти кому угодно.
- **Списание — два пути, число одно.** Счётчик рядом с ёмкостью плюс строки `PassVisit`
  (приём остатка BC); проверка дважды — до записи словами и после `increment` внутри
  транзакции. Пути: сканирование у входа и **запись на занятие «по абонементу»** (ТЗ 11), где
  посещение списывается **при записи** (место занято). Отмена записи и отмена занятия
  продавцом посещение возвращают, **неявка — нет**: место держали. Повтор в 10 минут
  отвергается словами, отмена посещения — встречная пометка с причиной, а не удаление строки.
- **Безлимит — `totalVisits = null`, а не ноль** (ноль значил бы «кончился»); `EXPIRED` и
  `USED_UP` не хранятся, а выводятся из срока и остатка (прецеденты `passportLevel`,
  `offerVisible`).
- **Своего раздела прав нет** — работает `classes` (DI): абонемент на занятия это та же
  операционная работа, что расписание. Выпуск кассой требует `sales`, он у кассира уже есть.
- **Имя на карточке — активировавшего**, из его учётной записи; нет имени — `@имя-входа`
  (решение BT). Кассирское «кому выписан» служит письму и опознанию до активации, и это
  **другое слово**, чем «владелец» (разнобой поймал живой прогон).
- **Живой прогон 4 декабря** (временные владелец, кассир, кладовщик, покупатель, предприятие
  с залом, двумя занятиями и двумя абонементами — `scripts/dj-live-seed.ts` /
  `dj-live-clean.ts`, всё убрано за собой; настоящий браузер с настоящими сеансами, 280/320/390 px
  по-русски через живой домен): выпуск рукой дал `#1 · TRN-H6RM-GBUX` и письмо; набор « trn
  h6rm gbux » активировал его; карточка показала «Анна Петрова», «04.12.2026 — 02.02.2027»,
  «Осталось 10 из 10» и QR; гость и владелец по ссылке истории не видят, кладовщик — тоже,
  сотрудник видит и списывает; повтор отвергнут словами («засчитано несколько минут назад»);
  отмена посещения без причины отвергнута, с причиной вернула остаток и оставила строку;
  запись на занятие по абонементу списала посещение, отмена записи вернула; **продажа картой
  в кассе** выпустила `#2` сама и показала код один раз; безлимит дал «Безлимитно ·
  использовано 0»; сужение до хатха-йоги убрало кнопку абонемента у пилатеса; отказы
  активации («уже активирован», «это не код Trientes», «нет абонемента с таким кодом»);
  отмена абонемента продавцом показала покупателю причину; прокрутки вбок нет.
- **Найдено живым прогоном и починено:** `export` константы из файла `"use server"` ронял
  весь раздел (Next разрешает там только async-функции); у единиц `place`/`visit`/`license`
  **не было слов** в разделе «где взять», и он падал `MISSING_MESSAGE` на любом языке, кроме
  английского — **дефект DG, живший с 3 декабря** (теперь накрыт тестом-границей); публичное
  расписание говорило «занятий ещё нет» и «ещё 1 впереди» разом, потому что `count` считался
  до фильтра зала (**дефект DI**); зелёное «посещение засчитано · осталось 9» не гасло после
  обновления и спорило с карточкой, где уже 10; причина автоматической отмены выходила на
  экран **кодом** `booking_cancelled`; «Условия предложения: 10, 60 дней» — число без слова;
  «владелец» и «кому выписан» перевелись одним словом; срок рвался на две строки на 390 px.
- **Чего в слайсе нет намеренно:** оплаты абонемента, возврата денег и начисления кэшбэка;
  передачи абонемента другому человеку (атрибут `transferable` остаётся заявлением продавца);
  заморозки и продления срока (продлить сегодня значит отменить и выпустить новый);
  абонемента на сеть предприятий (модели сети нет); абонемента на бронирование ресурса
  (`BOOKING` — своя сетка); своего сканера QR (его читает штатная камера телефона).
- **Что дальше по порядку волны 1:** мастер создания паспорта в один поток, баннер и
  аудиоверсия паспорта по главам, отзывы, мини-паспорт частного лица.

## Слайс DK — мастер создания позиции в один поток

Шипнуто 2026-12-04, следом за DJ. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(раздел 9), спека `docs/superpowers/specs/2026-12-04-wpp-create-wizard-design.md`.
**Пункт 4 порядка волны 1** (разбор ТЗ, раздел 5; пункты 1–3 — слайсы DG, DH, DI/DJ).

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/products/new` — мастер (тот же адрес,
  на который ведёт кнопка «Добавить»), `?draft=<id>` — возврат в свой черновик,
  `?sell=<id>` — «продаю это»; ссылка «Продолжить в мастере» на панели черновика.
- **Миграции нет.** Мастер не заводит ни одного поля: он показывает те же куски, что
  страница паспорта, и зовёт те же действия (`createProduct`, `updateProduct`, `saveOffer`,
  `recordMovement`, `publishProduct`).
- **Главное решение: мастер — порядок, а не форма.** Поля вынуты в
  `src/components/product/sections.tsx` и читаются **обеими** дверями, окно публикации — в
  `publish-panel.tsx` (его же рисует страница DH), карточка каталога — в `card-view.tsx`
  (её же рисует публичный `/products`), цену пишет та же `OfferForm`, приход — та же
  `MovementForm` с закреплённым видом движения. Вторая копия разошлась бы с первой —
  ровно тот дефект, который живой прогон нашёл в BX у двух сборок одной витрины. Порядок
  шагов — чистая `src/lib/products/wizard.ts` под тестом.
- **Второй двери к созданию нет** (правило BW): мастер занял адрес кнопки «Добавить», а
  полная форма осталась экраном правки существующего паспорта.
- **Дыра, которую мастер закрыл попутно:** подключить своё предложение к **чужому**
  паспорту можно было только набрав адрес кабинета руками. `saveOffer` это умеет с BC,
  список кабинета показывает лишь свои паспорта, кнопки «я тоже это продаю» на публичной
  странице нет — то есть «Добавить существующий» из ТЗ 9.1 существовал как действие и не
  существовал как дверь. Теперь шаг 1 ищет паспорт в облаке (`searchProductsToSell`:
  отдельное действие, потому что мастеру надо знать, нет ли у этого предприятия
  предложения — иначе «Продаю это» вело бы туда, где цена уже стоит), и путь «продаю это»
  это 4 шага вместо 8.
- **Шагов восемь, а не девять: «Участники» нет, и это решение.** ТЗ просит пригласить
  товароведа, эксперта или исполнителя по никнейму — это «рабочее пространство паспорта»
  (ТЗ 6.1), модели которого в проекте нет вовсе; приглашение в команду (DD) даёт права на
  весь кабинет, а `ProductClaim` (BB) — движение в обратную сторону. Шаг без единого
  действия — обещание, а не шаг (правила BE и BI).
- **Черновик появляется на шаге «Основное», а не на первом.** Тип и категория — два
  нажатия, и терять там нечего, а строка без названия не завелась бы вовсе
  (`name_required`) и съела бы суточный потолок заведений. Поэтому до появления строки
  кнопка подписана «Продолжить», после — «Сохранить и продолжить»; дальше каждый шаг
  пишет. Вернуться к черновику — адрес (`?draft=`), а не состояние браузера.
- **Дефект, найденный мастером и починенный:** `validateProductInput` требовал описание
  (`description_required`, с BB), тогда как DG объявил L1 как «название, категория,
  обложка», а DH разрешил публиковать именно на L1. Сохранить шаг «Основное» было нельзя
  вовсе. Описание осталось требованием **второго** уровня (≥120 знаков), где и было.
- **Предпросмотр без второй сборки карточки:** живая карточка каталога рядом на
  компьютере и по кнопке на телефоне, а полная страница покупателя — ссылкой (черновик
  виден своей команде, DH). `card-view.tsx` без хуков и без `"use client"`: подписи
  приходят параметрами, иначе публичный каталог стал бы клиентским ради кабинета. Цены в
  предпросмотре нет — её нет и на карточке каталога.
- **Нет права — шага нет вовсе** (разбор BE): паспорт `products: EDIT`, цена
  `pricing: EDIT`, приход `warehouses: EDIT`, расписание — право на раздел `classes`
  (иначе шаг вёл бы в 404). У типа, наличие которого не меряется ничем (цифровой товар,
  услуга, бронь, абонемент), шага «Наличие» нет: экран со словами «тут ничего не нужно» —
  шаг-обманка.
- **Пять дефектов, которые поймал только живой прогон, все починены:** умолчанием склада
  на шаге «Наличие» стоял **оптовый склад**, тогда как шаг обещает «будет в наличии», а
  это считается только по полкам (BC) — полки стали первыми и полка выбрана по умолчанию;
  «Проверить» у свободного штрихкода **молчал** (в полной форме этот ответ был с самого
  начала); отметка «Черновик сохранён» гасла в тот же миг, потому что переход шага чистил
  сообщения, — и человек не видел, что запись прошла; на последнем шаге стояли **две
  разные подписи на один адрес** (правило AI); и общая подсказка типа говорила «шаблон
  свойств **ниже**», что верно на странице паспорта и неверно в мастере (слово убрано из
  английского и переведено заново во все двенадцать языков).
- **Живой прогон 4 декабря** (временные владелец, кладовщик со своей ролью без права на
  цену, чужое предприятие с опубликованным паспортом, свой черновик — `scripts/dk-live-seed.ts`
  / `dk-live-clean.ts`, всё убрано за собой, включая загруженные файлы; настоящий браузер
  с настоящими сеансами, 390/320/280 px по-русски через живой домен): поиск «dklive» нашёл
  **только опубликованный** паспорт (чужой черновик в поиск не попал), «Я продаю это» дало
  «Шаг 2 из 4», цена 12,50 € записалась и мастер сам перешёл к наличию, приход 7 лёг на
  полку, последний шаг сказал «паспорт опубликован, ваше предложение на витрине» с двумя
  ссылками; путь создания прошёл восемь шагов — плитки типов (у абонемента шагов стало 7,
  у занятия 8), плитки категорий, негодный штрихкод отвергнут вслух, свободный назван
  словами, фото загрузилось и тут же встало в предпросмотр, **паспорт завёлся с пустым
  описанием** (та самая починка), уровень пересчитывался на каждый знак, цена 6,90 € с
  кэшбэком 3 %, приход 24 на полку, окно публикации с перечнем полей и погасшей кнопкой
  («Поставьте галочку согласия выше»), подпись опубликовала паспорт
  (`created → description → attributes → published` в истории, `PRODUCT_PUBLISHED` в
  журнале, страница покупателя 200 за 0,4 с); `?draft=` вернул в черновик на шаг
  характеристик с набранным описанием; у кладовщика без права на цену шага «Моё
  предложение» нет вовсе; горизонтальной прокрутки нет на 280/320/390 px.
- **Ловушка прогона, третий раз подряд** (записана в CE и CM): e2e узкого экрана упал на
  `/ru/cabinet` «шириной 789 px» — на порту 3200 десять часов висел `next start` прошлой
  сессии, его CSS перезаписан новой сборкой, и страница мерилась без стилей. Сервер снят,
  прогон зелёный. **Проверять порт до того, как поверить падению.**
- **Чего в слайсе нет намеренно:** участников паспорта и ролей на паспорт; дерева
  категорий и маппинга в GS1 GPC / UNSPSC; поиска паспорта по фото; ИИ-подсказок рядом с
  полями (пункт 8 порядка); шаблонов политик продаж (ТЗ 19.3 — политик в данных нет);
  записи паспорта и предложения в контракт; режимов доступа продавцов «по заявке» и
  «только авторизованные» (ТЗ 9.2 — смена политики каталога, нужно слово владельца).
- **Воркер не перезапускался намеренно:** новых прогонов нет, и `src/lib/products/wizard.ts`
  он не импортирует; правка `validate.ts` воркеру не видна — он паспортов не пишет.
- **Что дальше по порядку волны 1:** баннер-экран карточки товара и серверная аудиоверсия
  паспорта по главам (пункт 5), отзывы и вопросы покупателей (6), мини-паспорт частного
  лица (7).

## Слайс DL — баннер-экран паспорта и аудиоверсия по главам

Шипнуто 2026-12-04, следом за DK. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(разделы 5.1 и 10.1), спека `docs/superpowers/specs/2026-12-04-wpp-passport-screen-audio-design.md`.
**Пункт 5 порядка волны 1** (разбор ТЗ, раздел 5; пункты 1–4 — слайсы DG, DH, DI/DJ, DK).

- **Живые адреса:** экран во главе `/{locale}/product/[slug]` (адресный канал — `?screen=listen`,
  пересланная ссылка открывает нужную кнопку), раздел «Аудиоверсия» в
  `/{locale}/cabinet/companies/[id]/products/[productId]`, `POST /api/products/voice`,
  slot `audio` у `POST /api/products/media/upload`.
- **Данные:** `ProductAudio` (@@unique productId+chapter: url, `generated`, голос, манера,
  `textHash`, язык, размер), enum `ProductAudioChapter`; миграция
  `20261204180000_wpp_product_audio` (аддитивная).
- **Экран-телевизор вместо галереи.** `ProductGallery` **удалён**: две сборки одного места
  расходятся (живой прогон BX). Приёмы взяты у баннера предприятия (BY, CE), а не выдуманы
  заново — кадр чистый, управление одной полосой под ним, листание родной прокруткой со
  снапом. Каналов пять (обзор, послушать, применение, инструкция, акция), и **пустого канала
  не бывает**: кнопка рисуется только когда за ней есть материал (правило BI).
- **«Отзывы» и «3D/AR» ТЗ называет — их нет честно:** ни одной строки отзыва и ни одной модели
  в проекте не существует. Заводить вместе с содержимым.
- **Глав три, а не четыре.** «Что это» (название, бренд, описание), «Для кого» (`forWhom`,
  уровень, противопоказания — из шаблонов DG), «Как пользоваться» (`usage` плюс уточнения).
  Четвёртая глава ТЗ — «Условия у продавца» — **синтезом не делается**: её текст это живые
  числа предложения (цена, кэшбэк, город), они меняются каждый день, и платный файл при каждой
  правке цены был бы либо сожжёнными деньгами, либо устаревшей записью. Она стоит той же
  кнопкой в том же списке, показывает текст в кадре и читается голосом устройства — и это
  сказано строкой, а не оставлено на догадку.
- **Строка на главу** (`@@unique`): правка «для кого» переозвучивает одну главу, а не три —
  платим за изменённое. **Своя запись автора сильнее синтеза** (правило BY/BZ), и кнопки
  синтеза у такой главы нет вовсе. **Правили текст после озвучки** — рядом честная строка
  «записано по более раннему тексту» (`audioStale` по отпечатку; присланную продавцом запись
  нашим текстом не судим).
- **Язык аудио — язык паспорта, а не покупателя** (решение BB не отменяется: отмена требует
  слова владельца, пункт 13 разбора ТЗ). Значения атрибутов в тексте главы читаются **словами**
  на языке паспорта через `rawMessage` (приём AQ): `beginner` слушателю ничего не говорит.
- **Вызов чужого синтеза — один на проект** (`src/lib/speech/tts.ts`): его читает и озвучка
  рекламы (BZ), и паспорт; инструкция по интонации у каждого своя (паспорт читается без
  рекламных интонаций). Второй копии вызова нет — болезнь списка локалей из уборки AU.
- **Дверь к строке одна:** маршрут только синтезирует и возвращает файл с отпечатком, строку
  пишет действие `setProductAudio` (оно же принимает свою запись и снимает её). Адрес
  принимается только из нашего корня этого предприятия (приём `isOwnMedia` в BY).
- **Потолок — 30 озвучек в сутки на предприятие**, по журналу (`PRODUCT_VOICED`), счёт до
  работы (приём BC). Своей таблицы под счётчик нет (решение BZ).
- **Фон и экран блокировки — Media Session API**, а не свой проигрыватель: `<audio>` играет в
  фоне сам, а метаданные дают название, главу и обложку в машине; кнопки «вперёд/назад» ведут
  **только по записанным главам** — у условий файла нет по построению. Плейлиста «послушать
  избранное» нет: избранных паспортов в проекте не существует.
- **Субтитров и расшифровки видео нет** (ТЗ 5.1 их называет): видеоинструкции как модели не
  существует — у паспорта одно видео без глав и таймкодов.
- **Три дефекта, которые поймал только живой прогон, все починены:** журнал писал озвучку
  **дважды** (маршрут и действие), то есть тридцать озвучек кончались на пятнадцатой; нажатие
  «Условия продавца» **не меняло кадр** — человек нажимал и не видел ничего (та же болезнь, что
  погасшая без объяснения кнопка в BG); у главы со своей записью кнопка синтеза **звала платную
  службу**, и отказ приходил уже после оплаты — теперь охранник стоит в маршруте до вызова, а
  кнопки нет вовсе.
- **Измерением, а не глазом, найдены две прокрутки:** экран — ячейка сетки, и без `min-w-0`
  полоса каналов растягивала страницу до **717 px на экране 390**; таблица свойств (слайс DG) с
  длинным значением не давала себя сжать на 280 px — `table-fixed` и перенос по словам.
- **Живой прогон 4 декабря** (своё временное предприятие с паспортом на все каналы, паспортом-
  минимумом и сотрудником без права — `scripts/dl-live-seed.ts` / `dl-live-clean.ts`, всё убрано
  за собой; настоящий браузер и сеансы, 280/320/390 px по-русски через живой домен): три главы
  озвучены **живым вызовом** (261/213/249 КБ, голос sage), файлы отдаёт nginx; у паспорта-минимума
  канал один («Обзор»), у богатого — все пять; `?screen=listen` открыл нужный канал сразу; условия
  показали «Продаёт … Цена 20,00 € за место. Кэшбэк 3 %. Доступно в Prague» и кнопку «Прочитать
  голосом устройства»; своя запись (45 КБ) встала поверх нашей, и повторный синтез отвергнут
  `409 own_recording_kept` **до** платного вызова; правка `usage` зажгла «записано по более
  раннему тексту» ровно у своей главы; «Убрать запись» вернула главу в «записи пока нет»; журнал
  читается фразой; снаружи — 401 анониму, 403 кладовщику, 404 на чужой паспорт, 400 на негодную
  главу и на главу без текста; горизонтальной прокрутки нет на 280/320/390 px.
- **Воркер не перезапускался намеренно:** новых прогонов нет, и `src/lib/products/audio*` он не
  импортирует.
- **Чего в слайсе нет намеренно:** отзывов и вопросов (пункт 6 порядка), 3D/AR, видеоинструкции
  с главами и таймкодами, субтитров и расшифровки, перевода аудио на языки покупателя (нужно
  слово владельца), плейлиста избранного, порядка кнопок как настройки владельца паспорта (ТЗ
  10.1 — сейчас порядок один и в коде), кнопки «Поделиться» у паспорта (адресный `?screen=`
  заведён, самой кнопки нет).
- **Что дальше по порядку волны 1:** отзывы и вопросы покупателей с привязкой к подтверждённой
  покупке (6), мини-паспорт частного лица (7), ИИ-проверка при заполнении (8).

## Слайс DR — налог в предложении и чеке

Шипнуто 2026-12-05. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…` (§ 17
«налоговые коды позиции по странам; **расчёт в предложении и чеке**» и § 15.2, строка
«Налог» в едином событии «Продажа»), спека
`docs/superpowers/specs/2026-12-05-merchant-vat-receipt-design.md`. Пункт 15 разбора
волны 1 («в волне 1 заложить поля»). Касса CK выдавала чек с итогом, скидкой и кэшбэком
и **без единого слова о налоге**: в Австрии — стране тестовой продажи волны 1 — и в любой
стране ЕС такой документ документом не является, а отчётность CL считала выручку без
разделения на базу и налог.

- **Живые адреса:** раздел «Налог» в `/{locale}/cabinet/companies/[id]` (три плитки
  режима), поле ставки в блоке «Моё предложение» и на шаге мастера DK, строки налога в
  чеке продавца, в копии покупателю и в `/{locale}/cabinet/receipts/[id]`, плитки и
  разбивка в `/{locale}/cabinet/companies/[id]/reports`, столбцы в CSV, поля в
  `/api/merchant/v1/{sales,summary}`.
- **Данные:** `enum TaxRegime { UNSPECIFIED VAT NOT_VAT }`, `Company.taxRegime`,
  `ProductOffer.taxPercent`, снимки `SaleLine.{taxPercent,taxAmount}` и
  `Sale.{taxTotal,taxRegime,taxNumber}`; миграция `20261205170000_merchant_vat`
  (аддитивная, **без бэкфилла**: прежним чекам налог не приписываем — его не считали, и
  записать задним числом значило бы придумать факт; прецеденты AR и DQ).
- **Налоговое право мы не исполняем, и это главное решение.** Ставку заявляет продавец
  числом, платформа считает арифметику и печатает заявленное; строка «вы выбираете режим
  и ставки, мы не даём налоговых консультаций» стоит на экране, а не спрятана. Своей
  таблицы ставок как закона не держим: Эстония, Словакия и Румыния сменили ставки за один
  2025 год, и таблица в нашем коде отстала бы молча — тот же разбор, которым BN отказался
  держать свой список часовых зон, а CR — подставлять версионные байты форков. Реестр
  `COUNTRY_TAX_HINTS` (28 стран ЕС и Швейцария) — **подсказка со штампом даты проверки**:
  плитки под полем подставляют число, которое продавец вправе исправить.
- **Цена включает налог, и налог выделяется из неё, а не добавляется сверху:** розничная
  цена в ЕС обязана быть с НДС, а добавь налог сверху — в чеке человек заплатит больше,
  чем обещала витрина, то есть витрина перестанет быть обещанием (правило BC).
  `tax = round2(сумма × ставка / (100 + ставка))`, **округление по строке**: строка это
  то, что человек проверяет глазами, и сумма строк обязана сойтись с итогом до копейки.
- **Режим предприятия сильнее ставки позиции** (`effectiveTaxPercent`): `NOT_VAT` —
  налога нет вовсе, даже если у предложений остались ставки, и в чеке стоит «продавец не
  плательщик НДС» (иначе снявшийся с учёта продавец печатал бы НДС, которого не платит);
  `UNSPECIFIED` — чек молчит, потому что мы не знаем (объявить живое предприятие
  плательщиком за него нельзя, это и умолчание); `VAT` — считаем, и печатается номер
  плательщика: документ с НДС обязан называть плательщика.
- **Освобождений (ст. 6 UStG, обратное начисление, OSS) не моделируем:** у каждого своя
  формулировка и своя ссылка на норму, продавец пишет её в правилах продажи. Ставка 0 % —
  это ноль налога, а не «освобождено». Налога по стране **покупателя** тоже нет: страна
  продажи у нас одна (страна предприятия), доставки в данных нет, а OSS требует места
  поставки, которого мы не знаем. Фискализация по-прежнему у кассы мерчанта (решение CK).
- **Снимок, а не ссылка на сегодняшнюю ставку** (приём `cashbackPercent` в CK): разбивка
  по ставкам в чеке собирается из снимков строк, а не считается заново. В отчётности
  плитки «Налог» и «Выручка до налога» появляются **только когда налог посчитан** —
  нулевая плитка читалась бы как измеренный ноль (правило BD).
- **Поля правит тот, кто правит карточку** (`card: EDIT`), а не только владелец: это не
  получатель денег, как ссылка оплаты в CP, а свойство документа, которое ведёт бухгалтер.
  У неплательщика поля ставки в предложении **нет вовсе**, вместо него строка со словами
  (правило BI «обманка хуже отказа»).
- **Границы тестами:** `tests/vat-rules.test.ts` (15 проверок: выделение налога, сумма
  строк = итог на семи суммах × десяти ставках, режимы, разбивка по убыванию ставок,
  реестр подсказок — у каждой страны непустой список, стандартная ставка первой и штамп
  даты), плюс налог в `tests/sales-rules.test.ts`, `tests/product-offers.test.ts`,
  `tests/report-csv.test.ts`, `tests/merchant-labels.test.ts`.
- **Живой прогон 5 декабря** (своё временное предприятие в Вене, два паспорта со ставками
  20 % и 10 % и услуга без ставки — `scripts/dr-live-seed.ts` / `dr-live-clean.ts`, всё
  убрано за собой; настоящий браузер и сеанс, 280/320/390 px по-русски через живой домен):
  при неназванном режиме чек № 1 без налога; после включения плательщика чек № 2 на
  120 + 22 + 9 = 151 дал «в т. ч. налог 20 % — 20,00 €», «в т. ч. налог 10 % — 2,00 €», у
  услуги строки налога нет, разбивка «Налог 20 %: база 100 + налог 20», «Налог 10 %: база
  20 + налог 2», «Итого налог: база 129 + налог 22» и номер `ATU00000000`; копия
  покупателю по ссылке — то же самое без имени кассира; отчёт — «Налог 22,00 €», «База
  249,00 €» и разбивка; CSV чеков с `tax_total,net_total` (0/120 у первого чека и 22/129 у
  второго) и CSV строк с `tax_percent,tax_amount,net_amount`; API `sales` и `summary` те же
  поля плюс `by_tax_rate` и строка `notes.tax`; переключение на «не плательщик» убрало
  налог из предпросмотра кассы и дало чек № 3 со словами «продавец не плательщик НДС»,
  хотя ставки у предложений остались; в форме предложения плитки 20/13/10/0 % Австрии со
  штампом «проверено 2026-12-05», «2000» отвергнуто вслух («Введите ставку налога числом
  меньше 100…»), плитка 13 % подставилась и сохранилась; журнал прочитался фразой
  («Изменён налоговый режим · drlive магазин»), а не кодом; горизонтальной прокрутки нет.
- **Воркер не перезапускался намеренно:** `src/lib/tax/*`, `src/lib/sales/*` и
  `src/lib/reports/*` он не импортирует, новых прогонов слайс не заводит.
- **Чего в слайсе нет намеренно:** налога по стране покупателя и OSS; освобождений со
  ссылкой на норму; фискализации; обратного начисления (reverse charge) и нулевой ставки
  для вывоза; НДС в криптоплатеже отдельной строкой (курс сделки — заявление продавца,
  CK); экспорта в DATEV/BMD (ТЗ отсылает к отдельному ТЗ облачной бухгалтерии);
  налоговых профилей по странам как справочника платформы (реестр — подсказка, и это
  сказано словами).

**Проверено и оказалось не нашим дефектом:** `404 ×61` на `/en/coin/null` в ночном отчёте
— ссылки на живом сайте нет ни в разметке, ни в метаданных, ни после прокрутки (проверено
настоящим браузером на нескольких монетах, в том числе на тех, что стоят в логе
referer'ом); адрес повторно пробует паук Facebook (`meta-webindexer`), и 404 ему —
правильный ответ.

## Слайс DS — карточка покупателя по разделу 10

Шипнуто 2026-12-05, следом за DR. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(раздел 10 целиком и часть 23.2), спека
`docs/superpowers/specs/2026-12-05-wpp-buyer-card-design.md`. **Следующий невыполненный
кусок волны 1, не ждущий чужой службы:** пункты 9 («Купить» и единое событие продажи) и 10
(блокчейн) порядка блокированы снаружи — проверено живым запросом 5 декабря, у
`pay.trientes.com` есть только `/cabinet/api/register/terms` и кабинет за подписью кошелька,
а `/openapi.json`, `/docs`, `/api/payments` отвечают 404.

- **Живые адреса:** `/{locale}/product/[slug]` (новый порядок блоков, блок цены, главное
  действие, «где есть рядом», история, «Поделиться» и QR), `?from=<companyId>` — ведущее
  предложение названного предприятия.
- **Миграции нет:** слайс не заводит ни одного поля.
- **Из девяти блоков раздела 10 отсутствовали четыре.** Баннер-экран (DL), отзывы (DM),
  расписание (DI) и «Где взять» (BC) на странице были, но **главного действия не было
  вовсе**, цена стояла ниже описания и характеристик, «где есть рядом» не отвечало на
  единственный вопрос покупателя («далеко ли это»), а история паспорта (`ProductEdit` с BB)
  была видна только своей команде.
- **Слова «Купить» нет и не будет, пока нет платежа.** Главное действие по типу ведёт туда,
  где действие **действительно** происходит: занятие — к расписанию с записью (DI),
  остальное — к продавцам, услуга и бронь — туда же словами «Заказать у продавца». Ни
  одного предложения — действия нет вовсе (кнопка вела бы в «пока никто не продаёт»,
  правило BI). Правило — чистая `primaryAction`, и **её же** читает закреплённая снизу
  полоса: вторая копия в браузере разошлась бы с первой (урок BX).
- **Цена — ведущего продавца и в его валюте** (решения BC и AV: пересчёт обещал бы платёж
  по нашему курсу). «От» по минимуму из разных валют не считаем — валюты не складываются
  (CK, CL); предложений больше одного — строка со ссылкой в «Где взять».
- **Дефект, который поймал только живой прогон:** `?from=` менял порядок в блоке цены, а
  раздел «Где купить» читал предложения **сам** и показывал первым другого продавца.
  Теперь предложения читает страница и передаёт их в раздел — один автор порядка (правило BI).
- **Монеты — по общему правилу, а не по второму.** `coinSourceFor` (живая ссылка оплаты →
  список службы, нет ссылки → отметки продавца, служба молчит → ничего) вынесено из
  карточки предприятия и читается обоими местами. Монеты читаются только у **ведущего**
  предложения: запрос на каждого из пятидесяти продавцов рисовал бы страницу вдвое дольше
  (дефект производительности AD).
- **Расстояние считает браузер и только по разрешению человека** (координат покупателя мы
  не храним — решение BG): кнопка «Показать расстояние» спрашивает геолокацию в момент
  нажатия, список пересортировывается. Отказ — честная строка, а не поломка. Ближе десяти
  метров всё равно «10 м»: точности в единицы метров у телефона нет. «Маршрут» ведёт в
  навигатор на саму точку, где маршрут и строится (своего второго расчёта не заводим, BI).
- **Мини-карта — тот же `PlaceMap`, что место рекламного материала** (BZ), расширенный на
  несколько булавок и переехавший в `src/components/map/`: второй модуль карты под тот же
  показ разошёлся бы с первым (болезнь списка локалей, AU).
- **История паспорта публично — предприятиями и датами, без имён людей** (наружу человек
  виден `@именем-входа`, решение BT; правку вносит сотрудник от имени предприятия, BB).
  Своей нумерации версий не заводим, пока хэш версии не пишется в контракт.
- **Живой прогон 5 декабря** (временные два предприятия в Праге и Брно, товар у обоих,
  занятие со слотом и паспорт без предложений — `scripts/ds-live-seed.ts` /
  `ds-live-clean.ts`, всё убрано за собой; настоящий браузер, 280/320/390 и 1440 px
  по-русски через живой домен): блок цены дал «9,00 € / штука · кэшбэк 5% · Продавец dslive
  лавка», монеты ETH и BTC с подписью «оплату принимает продавец, вне платформы», кнопку
  «Где купить» и «Другие предложения: 1»; `?from=` конкурента поставил его первым **и** в
  блоке, и в списке (11,00 €), и блок монет исчез — у него отметок нет; разрешённая
  геолокация дала «320 м» и «186 км» в правильном порядке, отказ — честную строку и
  прежний список; у занятия действие «Записаться → #schedule» и та же подпись в полосе
  снизу; у паспорта без предложений ни блока, ни полосы, ни раздела «рядом»; QR несёт адрес
  карточки; на десктопе полосы снизу нет вовсе, блоки 1–4 видны без прокрутки (блок «рядом»
  начинается на сгибе — в нём карта и список, и целиком он в 900 px не влезает);
  горизонтальной прокрутки нет на 280/320/390/1440; живые паспорта Sangita отдают 200 и
  ведут себя верно (у занятия полоса «Записаться», у абонемента без предложений — ничего).
- **Попутно, глазом на живом экране:** ряд действий стал сеткой в два столбца — четыре
  кнопки во всю ширину занимали экран телефона целиком, а «Это наш продукт» было нарисовано
  третьим видом кнопки; и в русской строке паспорта без производителя стояло «еще» вместо
  «ещё» (строка живёт с BB).
- **Чего в слайсе нет намеренно:** кнопки «Купить» и платежа по позиции (пункт 9 порядка);
  бейджей «Проверено экспертом» (L4 недостижим честно — DG) и «Подлинность в блокчейне» (ни
  одной транзакции проект не отправлял); цены в монете покупателя (BC); проверки подписи
  документа в один клик (подписей у документов нет вовсе); 3D/AR; ссылок на соцсети бренда
  в паспорте (новое поле и своя проверка — вместе с открытым API, раздел 16); порядка кнопок
  экрана как настройки владельца паспорта (решение DL).
- **Воркер не перезапускался намеренно:** новых прогонов нет, а `src/lib/products/offers-read.ts`
  он не импортирует.

**Что дальше по волне 1:** крупных кусков, не ждущих чужой службы, не осталось. Пункт 9
ждёт API эквайринга (создание платежа по позиции, вебхуки, песочница), пункт 10 — данных
раздела 15.4 ТЗ.

## Слайс DT — варианты товара: модель и её размеры

Шипнуто 2026-12-05, следом за DS. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(раздел 12.1), спека `docs/superpowers/specs/2026-12-05-wpp-product-variants-design.md`.
**Пункт 15 разбора волны 1** («варианты, массовый импорт, отзыв партии») — первый из трёх:
пункты 1–8 порядка шипнуты (DG, DH, DI/DJ, DK, DL, DM, DN, DQ, DS), а 9 и 10 блокированы
снаружи (живая проверка 5 декабря: у `pay.trientes.com` нет создания платежа по позиции,
у блокчейна нет данных раздела 15.4).

- **Живые адреса:** переключатель вариантов на `/{locale}/product/[slug]` (над ценой),
  раздел «Варианты» и «Это вариант» в `/{locale}/cabinet/companies/[id]/products/[productId]`,
  строка «Варианты: N» в карточке каталога `/{locale}/products`.
- **Данные:** `Product.parentId` (само-связь, `SetNull`) и `Product.variantValues Json?`
  (`[{ key, label?, value }]`); миграция `20261205210000_wpp_product_variants`
  (аддитивная, без бэкфилла — каждый прежний паспорт остаётся самостоятельной моделью).
- **Вариант — строка `Product`, а не своя таблица.** У него свой штрихкод (а `gtin`
  уникален глобально), свои фото, остаток (`StockBalance.productId`), предложение
  (@@unique companyId+productId), отзывы, строки чеков, озвучка, билеты и движения
  склада: отдельная таблица потребовала бы **второй оси** в полутора десятках мест — та
  самая болезнь «двух авторов одного числа» (правила BI и BX). ТЗ говорит это же словами
  «у каждого варианта свой WPP-ID».
- **Общие поля наследуются при чтении, а не копируются при записи** (`inheritProduct`):
  запиши описание модели в строку варианта — и правку модели пришлось бы повторять
  тринадцать раз, а список замер бы на дне заведения (разбор AP). Копируются только
  колонки, по которым идут отборы каталога: тип, категория, язык — и **переносятся** на
  варианты при правке модели (`syncVariantsToParent`), как и собранное имя.
- **Оси — поля шаблона категории с признаком `axis`** (размер и цвет у одежды, объём у
  напитков, вес у продуктов, память у электроники, вид лицензии у цифрового товара, число
  посещений и срок у абонемента — всё, что ТЗ перечисляет примерами) плюс **«своя ось»** с
  набранным названием: закрытый список без двери наружу был бы тупиком у «прочего» (приём
  своей рубрики BV; группировка без учёта регистра, как `docRubricKey`).
  **Набор осей задаёт первый вариант**, остальные обязаны заполнить те же; осей не больше
  двух, вариантов не больше 24 — матрица в сотню строк руками не заполняется, а пачкой
  грузит массовый импорт (ТЗ 12.2, следующий слайс).
- **Повтор комбинации отвергается вслух** (`variant_duplicate`): два варианта «M» —
  покупатель не выберет ни один. У варианта вариантов не бывает (запрет цепочек, BB), а
  заводит их тот, кто правит паспорт напрямую (`editKind === "direct"`): варианты меняют
  форму карточки мира, то есть это правка, а не предложение правки.
- **Вариант своей подписи не требует.** Инвариант: родитель опубликован не меньше
  варианта. Вариант опубликованной модели уходит в облако сразу с её версией согласия;
  вариант черновика остаётся черновиком и публикуется **вместе с моделью одной подписью**
  (ТЗ 12.2 говорит то же про пакет), а окно публикации называет их числом — подписывают
  то, что прочитали. Из инварианта следует, что видимость варианта не надо проверять
  запросом через родителя (`VISIBLE_PRODUCT` спредится в `where`, где уже бывает свой
  `OR` — правило AR), а **надзор снимает модель целиком** (`cascadeSupervision`): одно
  решение модератора, а не тринадцать.
- **Каталог показывает только модели** (`parentId: null`) со строкой «Варианты: N»:
  двенадцать размеров одной футболки двенадцатью карточками — шум. **Поиск по штрихкоду
  находит и варианты** (у варианта свой код, и сканер BB-2 ищет именно его), **«продаю
  это» в мастере** показывает их тоже (цена принадлежит варианту), а **окно публикации не
  считает свои же варианты похожими** — они повторяют имя модели по построению.
- **Чипы переключателя — ссылки, а не состояние браузера:** у варианта свой адрес, свой
  штрихкод, своя цена, свой остаток и свои отзывы, и прятать их за состоянием значило бы
  отнять у них ссылку и выдачу; ТЗ «не уходя со страницы» — про то, чтобы не искать товар
  в каталоге заново. При двух осях нажатие держит значение второй оси, а если такой
  комбинации у продавца нет — ведёт к первому варианту нажатого значения, **а не в 404**.
- **Адрес варианта при правке значений не переписывается:** номер паспорта постоянен, имя
  пересобирается, `slug` остаётся (ссылка, сохранённая покупателем, обязана жить).
- **Найдено до подписи и починено:** окно публикации молчало о том, что подпись
  публикует и черновые варианты — появилась строка с их числом (`publish.withVariants`).
- **Живой прогон 5 декабря** (временные владелец, сосед-предприятие, модератор очереди
  `products`, модель-одежда, черновик-кружка, точка с полкой — `scripts/dt-live-seed.ts` /
  `dt-live-clean.ts`, всё убрано за собой; настоящий браузер с настоящими сеансами,
  280/320/390 px по-русски через живой домен): оси выбраны плитками, первый вариант
  заведён со штрихкодом; повтор «M · красный» отвергнут вслух; второй вариант задал
  фиксированный набор осей; на карточке модели чипы «Размер L · M» и «Цвет красный» со
  строкой «Выберите вариант», нажатие на «M» привело на вариант с подписью «Модель: …»,
  отмеченными чипами, унаследованными описанием и фото и строками «Размер: M», «Цвет:
  красный» в характеристиках; цена 19,90 € и приход 5 на полку дали у M «в наличии», а у
  L — честное «никто ещё это не продаёт»; каталог по «dtlive» показал одну карточку
  модели со строкой «Варианты: 2», поиск по коду 4006381333931 — сам вариант; «продаю
  это» у соседа показало модель и оба варианта, а раздела «Варианты» на чужой хозяйской
  модели у него нет вовсе (правка идёт предложением); вариант черновика завёлся
  черновиком и снаружи не виден, окно публикации сказало «Варианты этой модели попадают в
  облако Trientes с той же подписью: 1», и подпись опубликовала оба; снятие модели
  модератором дало 404 и модели, и варианту и убрало строку из каталога, возврат вернул
  оба; правка значений в занятую комбинацию отвергнута, «S» пересобрала имя; переименование
  модели в «премиум» перенеслось на имена обоих вариантов;
  `tests/e2e/cabinet-no-hscroll.spec.ts` (в него добавлена страница варианта) зелёный на
  280/320/390 px.
- **Чего в слайсе нет намеренно:** массовой загрузки номенклатуры и обратного экспорта
  (ТЗ 12.2), жизненного цикла и отзыва партии (12.3), третьей оси и матрицы «размер ×
  цвет» пачкой, сведённых отзывов и средней оценки по семье вариантов (отзыв привязан к
  покупке у продавца — DM), сведённого остатка модели (наличие принадлежит предложению и
  полке — BC), удаления варианта продавцом (паспорт не удаляется — BB), наследования цены
  и ставки кэшбэка от модели (цена — свойство продавца, а не вещи — BC).
- **Воркер не перезапускался намеренно:** `src/lib/products/variants*` он не импортирует,
  новых прогонов слайс не заводит.

## Слайс DU — массовая загрузка номенклатуры и обратная выгрузка

Шипнуто 2026-12-05, следом за DT. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(раздел 12.2), спека `docs/superpowers/specs/2026-12-05-wpp-bulk-import-design.md`.
**Пункт 15 разбора волны 1** («варианты, массовый импорт, отзыв партии») — второй из трёх:
варианты шипнуты слайсом DT, отзыв партии (12.3) идёт следом.

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/products/import` (ссылка «Загрузить
  пачкой» рядом с «Добавить паспорт»), `GET /api/company-products/[id]/export?kind=template|catalog`.
- **Данные:** `ProductImport` (пакет: файл, счётчики, статус, **одна** подпись),
  `ProductImportRow` (строка как пришла, исход сопоставления, кандидаты, решение, исход
  применения), `ProductOffer.sku`; миграция `20261205230000_wpp_bulk_import` (аддитивная).
- **Зачем.** Паспорт заводился по одному: мастер DK — восемь шагов, форма DH — одна
  подпись. Продавец с номенклатурой из трёхсот строк (переезд с другого маркетплейса,
  выгрузка из учётной системы) на платформу не пришёл бы: триста раз пройти мастер нельзя.
- **Формат — CSV, и это сказано словами.** Разборщика xlsx (zip + XML) в проекте нет, и
  зависимость ради одной двери не берём: Excel и Numbers сохраняют CSV сами. Зато
  **разделитель определяется по содержимому** (`,` `;` таб) — русский Excel пишет точку с
  запятой, и файл, собранный в нём же, обязан прочитаться; BOM снимается, а файл не в
  UTF-8 отвергается вслух (кракозябры в названии потом правят по всей номенклатуре).
- **Формат один в обе стороны.** Экспорт отдаёт **ровно те столбцы**, что принимает
  импорт: правка цен у трёхсот позиций — «выгрузил, поправил столбец, загрузил». Круг
  замкнут тестом (`exportRow` → `readRow`); имена столбцов английские и те же, что в
  выгрузке CL — один словарь на файл и на интеграцию. **Шаблон — только заголовок:**
  строка-пример при первой же загрузке стала бы паспортом в общем облаке.
- **Сопоставляем только по тому, что является ключом:** наш номер паспорта (им же и
  выгружали) → штрихкод с проверенной контрольной цифрой → **артикул этого продавца**.
  Имя ключом не считается (правило CJ): «Чай» и «Чай» законно бывают двумя разными
  вещами, поэтому похожее имя делает строку **спорной**, и решает её человек — ровно как
  требует ТЗ. Решения расставляет разбор (однозначное — подключить, новое — завести), и
  нажимать «подключить» там, где выбора нет, не надо.
- **Артикул принадлежит продавцу, а не вещи** (`ProductOffer.sku`, @@unique companyId+sku):
  у одной бутылки воды у двух продавцов он разный. Он же ключ повторной загрузки — живой
  прогон это и показал: второй заход тем же файлом дал **3 подключения и ноль новых
  паспортов** вместо дублей.
- **Подключение пишет только цену и артикул, паспорт не трогает.** Иначе один импорт
  переписывал бы карточку мира, общую двадцати продавцам (правка чужого идёт предложением
  правки, BB), а пакет плодил бы по двести предложений. Живой прогон: у паспорта соседа
  после подключения **ни одной строки истории** и `updatedAt` не сдвинут.
- **Одна подпись на пакет, и она не обещает публикацию того, что не готово.** Публиковать
  можно паспорт, взявший L1 — имя, категория **и хотя бы один кадр** (DG, DH), — а кадров
  в таблице не бывает: загрузка чужих адресов это своя дыра (SSRF) и своё решение, ТЗ про
  фото в импорте не говорит. Поэтому созданные строки остаются **черновиками**, и окно
  согласия говорит это числом **до** нажатия. Подпись при этом не пропадает: версия
  пишется каждому созданному паспорту, и страница публикации говорит «согласие подписано
  пакетом загрузки» — после первого кадра публикация в одно нажатие, без второго согласия.
- **Пакет не обходит ограничители, которые человек обойти не может:** суточный потолок
  новых паспортов (`DAILY_PRODUCTS = 50`) считается тем же счётчиком, упёрлись — строка
  остаётся неприменённой, пакет открытым, и это названо числом (правило BK). Пределы файла
  — 2000 строк и 512 КБ; текст идёт серверным действием, а не файлом: у CSV нет приватного
  корня и своего маршрута загрузки ему не нужно.
- **Остатки импортом не трогаем** (у остатка один автор — движение склада, BI: число,
  записанное мимо движения, оставило бы сверку `stock-audit` без объяснения), и это сказано
  на экране, а не умолчано.
- **Цены — по праву на цену, и отказ громкий всем файлом** (`pricing_forbidden`), а на
  экране это сказано **до** загрузки: применить половину молча хуже отказа (BI). В выгрузке
  у такого человека столбцы денег пустые, а единица и артикул остаются — живой прогон
  кладовщика это и проверил.
- **Новый файл гасит прежний непримененный пакет** (прецедент BM): двух открытых не бывает,
  иначе человек подписывает не тот, который читал. Применённый пакет не удаляется — по нему
  читается, что и когда предприятие залило; отмена есть и у открытого.
- **Повтор ключа внутри файла — отказ, а не тихое затирание первой строки;** чужой черновик
  со тем же штрихкодом, снятый надзором паспорт и несуществующий номер получают **свои**
  коды, а не общее «не найдено». Незнакомый исход применения показывается как есть (правило
  журнала): пакет неизменяем, и строка старого вида должна остаться читаемой.
- **Свойства в одной ячейке:** человеку — `ключ=значение;ключ=значение` (единица после `|`),
  машине — JSON, если значение несёт разделитель. Подменить `;` в значении на что-нибудь
  значило бы испортить данные продавца молча.
- **Русские слова:** «batch» строго **пакет**, а не «партия» — это слово занято
  производственной партией товара (отзыв партии, ТЗ 12.3), и одно слово на две вещи это
  болезнь BQ; «catalogue/range» → номенклатура (так в ТЗ), «attach an offer» → подключить
  (как «подключиться к паспорту» в DH). Пары добавлены в глоссарий
  `scripts/translate-messages.ts`.
- **Живой прогон 5 декабря** (временные владелец, кладовщик без права на цену и
  сосед-предприятие с опубликованным паспортом, своим паспортом с живым предложением и
  чужим черновиком, держащим штрихкод — `scripts/du-live-seed.ts` / `du-live-clean.ts`, всё
  убрано за собой; настоящий браузер с настоящим сеансом, 390 px по-русски через живой
  домен): файл **с точкой с запятой** прочитан, сводка дала «подключить 2 · создать 2 ·
  ждёт решения 1 · не можем принять 3»; три отказа названы своими словами (чужой черновик,
  битая контрольная цифра, повтор артикула в файле); спорная строка приняла оба решения
  (подключение к найденному и «завести новый»); подпись применила пакет — цена своего
  предложения 9,90 → 11,50 и ставка 3 → 5 %, сосед получил моё предложение 1,20 **без
  единой правки своего паспорта**, три новых паспорта завелись черновиками с
  `publishConsentVersion = wpp-1`, свойства разобраны (`weight=250|g`), журнал прочитался
  фразой («Массовая загрузка номенклатуры · du-live.csv», создано 3, подключено 2);
  страница публикации черновика показала «согласие подписано пакетом загрузки» и погасла
  **на отсутствии кадра**, а не на согласии; второй заход тем же файлом дал 3 подключения
  (включая **по артикулу**) и ноль новых; чужой заголовок — «ни один столбец не знаком»,
  файл в cp1251 — «файл не в UTF-8», у кладовщика файл с ценами отвергнут вслух и его
  выгрузка пришла без цен; выгрузка без сеанса — 401; отмена закрыла открытый пакет.
  `tests/e2e/cabinet-no-hscroll.spec.ts` (адрес загрузки добавлен в список) зелёный на
  280/320/390 px.
- **Чего в слайсе нет намеренно:** xlsx и чтения чужих API и маркетплейсов (ТЗ называет их
  — это свой слайс с чужой службой); загрузки фото по адресу из файла (SSRF, тип по байтам,
  потолки — своё решение); импорта остатков и движений; перезаписи полей чужого паспорта
  пачкой; вариантов пачкой (матрица «размер × цвет» — своя форма, DT заводит их по одному);
  импорта через API (ключи CL на запись не работают по решению CL).
- **Воркер не перезапускался намеренно:** `src/lib/products/import/*` он не импортирует,
  новых прогонов слайс не заводит.

## Слайс DV — жизненный цикл паспорта и отзыв партии

Шипнуто 2026-12-06, следом за DU. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(раздел 12.3), спека `docs/superpowers/specs/2026-12-06-wpp-lifecycle-recall-design.md`.
**Третий и последний пункт 15 разбора волны 1** (варианты DT, массовая загрузка DU, отзыв
партии — здесь). До него у паспорта было два состояния, и оба платформы: снят модератором
и признан дублем. **Производитель о своей вещи сказать не мог ничего** — ни «больше не
выпускаем», ни «есть новая модель», ни «партия опасна, не продавайте».

- **Живые адреса:** раздел «Жизненный цикл и отзыв партии» в
  `/{locale}/cabinet/companies/[id]/products/[productId]` (хозяину), блок «Жизненный цикл —
  для модераторов» на `/{locale}/product/[slug]` (у бесхозного паспорта), плашки на самой
  странице паспорта, пометка в каталоге `/{locale}/products` и в списке товаров кабинета.
- **Данные:** `Product.{discontinuedAt,discontinuedNote,replacedByProductId,recallActiveAt}`,
  `ProductOffer.recallHoldAt`, `ProductRecall`, `ProductRecallCheck`, enum
  `RecallMode`/`RecallScope`, пять кодов аудита; миграции
  `20261206080000_wpp_lifecycle_recall` и `…081000_wpp_lifecycle_audit_actions`.
- **Главное решение: опасность и окончание выпуска — не одно и то же.** «Снято с
  производства» предложений **не гасит** — торговать остатками законно, и гаси их, продавец
  с полным складом потерял бы товар по слову производителя, который ему ничего не
  возмещает. «Заменено новой моделью» — **не слияние**: `mergedIntoId` говорит «та же вещь»
  и уводит 308-м, а замена оставляет старую страницу живой, потому что по ней есть чеки,
  отзывы и инструкция у тех, кто вещь уже купил. Гасит торговлю ровно одно — живой отзыв
  партии, потому что он единственный про опасность.
- **Два вида отзыва, как и просит ТЗ** («снимается **или** блокируется»): `WITHDRAW` —
  продавец вправе вернуть своё, подтвердив проверку партий (его заявление под его подписью,
  `ProductRecallCheck`); `BLOCK` — вернуть нельзя до отмены, и кнопки у продавца **нет
  вовсе**, а не погашена (правило BI). Выбирает объявляющий: отзыв партии бытового товара и
  дефект, от которого загорается зарядка, — разные вещи.
- **Партий в данных нет, и мы говорим это словами.** `StockMovement`, `StockBalance` и
  `SaleLine` партий не несут (решение BC), отсюда два честных следствия: частичный отзыв
  **всё равно гасит продажу** (какая партия на полке продавца — мы не знаем, и оставь
  торговлю, мы утверждали бы, что там другая), а адресной рассылки «покупателям этих
  партий» **не будет** — оповещение уходит всем покупателям позиции (привязанный чек CK,
  запись DI, абонемент DJ), а номера партий стоят в тексте: сверит человек по упаковке.
- **Объявляет хозяин; у бесхозного — платформа.** Бесхозный паспорт правит любое
  залистованное предприятие (решение BB), и дать любому из них погасить предложения всех
  остальных значит вручить оружие против конкурента. Правило — чистая `lifecycleActor`;
  модератору очереди `products` блок показывается **только** у паспорта без хозяина (две
  двери к одному решению означали бы двух авторов состояния).
- **Гаснет одним полем, и оно обязательное.** `ProductOffer.recallHoldAt` — свёртка на самом
  предложении (приём хранимого `StockBalance` в BC), а не пятый аргумент `offerVisible`:
  функция осталась чистой, условия запроса её ускоряют (`SELLABLE_OFFER`). Поле в типе
  **обязательное**: сделай опциональным — забытый `select` тихо пропускал бы отозванное на
  витрину, а должен падать на сборке (то же правило, которым `canWrite` требует раздел).
  Так закрылись восемь выборок разом: «где взять», витрина предприятия, фильтр карты
  `?product=`, места по пути, расписание и запись на занятие, касса, блок цены карточки
  покупателя и **предложение, заведённое после объявления** (иначе отзыв обходится новой
  строкой цены).
- **Отзыв модели каскадит на варианты** (приём `cascadeSupervision` DT) — это одно решение
  производителя, а не тринадцать; строка отзыва лежит у модели, и страница варианта читает
  её через родителя, иначе молчала бы об отзыве при погашенной торговле.
- **Один живой отзыв на паспорт** (`canDeclareRecall`, чистая и под тестом — экран без
  серверной проверки не защита, дыра BA): второй означал бы две причины, две инструкции и
  два вида при одном hold, и покупатель не понял бы, какая из них про его вещь.
- **Пять дефектов, которые поймал только живой прогон, все починены:** заголовок раскрытия и
  кнопка внутри него носили одно слово («Объявить отзыв партии») — нажатие неоднозначно и
  для человека, и для e2e (правило AI; закрыто тестом подписей); `export` константы из файла
  `"use server"` ронял весь раздел (дословно ловушка DJ); строка «продавцы не могут продавать
  этот товар» была **ложью** при виде «снять» — подтвердивший проверку торгует, и теперь у
  двух видов свои слова; отказ отмены печатался словами про причину **отзыва**, а спрашивается
  причина отмены (класс BI и DN — появился свой код `lift_reason_required`); и модератору
  подпись говорила «вы, как производитель, владеющий этим паспортом» — чужое лицо
  (прецеденты AO и DN, появился `introModerator`). Там же убрана родовая форма
  «Проверил(а)» (правило DI: отметка держится без рода).
- **Русские слова:** «recall» строго **отзыв партии** — просто «отзыв» занят отзывами
  покупателей DM, и одно слово на две вещи читалось бы как «покупатель написал отзыв»
  (болезнь BQ); «batch» строго **партия** («пакет» занят пакетом загрузки DU). Пары
  добавлены в глоссарий `scripts/translate-messages.ts`.
- **Живой прогон 6 декабря** (временные производитель, продавец-сосед, покупатель с
  привязанным чеком и модератор очереди `products`; своё предприятие —
  `scripts/dv-live-seed.ts` / `dv-live-clean.ts`, всё убрано за собой; настоящий браузер с
  настоящими сеансами, 280/320/390 px по-русски через живой домен): три отказа формы названы
  своими словами; объявленный отзыв дал плашку с партиями, причиной и инструкцией, убрал
  цену, «где купить» и «в наличии» со страницы, поставил hold **обоим** предложениям, пометку
  «Отозван» в каталоге и оповестил одного покупателя (`noticedBuyers: 1`); касса продавца
  перестала предлагать товар, а лампу предлагала; продавец увидел плашку со своими словами и
  вернул цену подтверждением проверки; отмена без причины отвергнута, с причиной — сняла hold
  обоим и оставила строку отзыва с причиной; снятие с производства цену **оставило**; замена
  на себя и на несуществующий адрес отвергнуты вслух, верная дала ссылку на новую модель;
  бесхозную лампу отозвала платформа (`companyId: null`, аудит `DECLARE_PRODUCT_RECALL`), у её
  создателя раздела нет вовсе, у модератора на хозяйском паспорте блока нет; предложение,
  заведённое при живом отзыве, получило hold сразу; при виде «блокировать» кнопки проверки у
  продавца нет, а покупателю сказано «продажи заблокированы везде»; отзыв модели погасил
  вариант и его цену, а новая модель не тронута; e2e узкого экрана зелёный на 280/320/390 px.
- **Наблюдение, не дефект DV:** продавец с предложением к **чужому** паспорту не видит его в
  своём списке товаров вовсе — `readCompanyProducts` берёт созданные, свои и правленые
  (поведение BB). Об отзыве он узнаёт из уведомления и со страницы паспорта в кабинете.
- **Чего в слайсе нет намеренно:** записи отзыва в смарт-контракт (ТЗ требует — блокчейна
  нет вовсе, ни одной транзакции проект не отправлял, пункт 10 разбора блокирован снаружи);
  партий и серий в остатках и чеках (волны 2–3); запрещённых категорий, лицензий и проверки
  возраста (ТЗ 12.4 — своя тема); аналитики производителя (12.8), условий по странам (12.5) и
  гарантии (12.6); автоматического снятия паспорта после N отзывов (предприятие снимает
  человек — правило AR).

**Что дальше по волне 1:** крупных кусков, не ждущих чужой службы, не осталось. Пункт 9
(«Купить» и единое событие продажи) ждёт API эквайринга, пункт 10 (блокчейн) — данных
раздела 15.4 ТЗ. Сводной ручки суточных объёмов у обмена по-прежнему нет (живая проверка
6 декабря: `/exchange-api/volumes` отдаёт 404) — задание у dex-03, код нашей стороны до её
появления не трогаем.

## Починка DW — набор монет отдаёт только эквайринг

Шипнуто 2026-12-06. Спеки нет: просьба владельца голосом — «набор монет отдаёт нам только
эквайринг, поэтому выбираем всегда только то, что принимаем криптовалюту; поубирай старую
версию, где мы выбираем монеты».

- **Данные:** `Company.acceptsCrypto` (миграция `20261206100000_company_accepts_crypto`,
  бэкфилл: `true` у того, кто что-то отмечал или подключил приём платежей — иначе выкладка
  молча сняла бы плитку у живых карточек). Колонки `acceptedCoinIds`/`acceptedCardIds` у
  предприятия и точки **оставлены как след** прежних отметок: снос стёр бы данные, а
  решение обратимо. Публично они не читаются **нигде**.
- **Правило приёма одно и общее** (`src/lib/pay-link/acquiring-acceptance.ts`): монету
  принимают там, где **живая ссылка оплаты** и где эта монета есть **в списке службы**.
  Его читают пять мест — карточка предприятия, карточка точки в навигаторе, фид карты с
  фильтром по монете, раздел приёма на карточке монеты и блок цены карточки товара; своя
  копия у каждого разошлась бы (болезнь списка локалей из AU). `coinSourceFor` (CU) удалён:
  источника «отметки продавца» больше нет.
- **Плитка «Криптовалюта» стоит от самого факта приёма, а не от длины списка.** Раскрытие
  с монетами — только когда список пришёл от службы; без приёма платежей под плиткой
  честная строка «точный список появится, когда продавец подключит приём платежей»
  (молчание тут создавало бы впечатление в обе стороны — разбор BN о политике возврата).
- **Из кабинета убран выбор монет** у предприятия, у точки и у места рекламного материала;
  остался один переключатель. Форма точки монет не знает вовсе, `validateCompanyPoint` их
  не принимает — забытый вызов падает на сборке, а не тихо пишет мёртвое поле.
- **Фильтр карты по карточке монеты** теперь отбирает точки предприятий с живым приёмом
  платежей, и **только если служба эту монету принимает**; не принимает или молчит — точек
  нет ни одной (булавка, обещающая приём, которого нет, хуже пустой карты). Зеркало BTC Map
  не тронуто: там монеты приходят из тегов OSM — это **чужой факт о месте**, а не отметка
  нашего продавца.
- **Следствие, названное прямо:** раздел «где принимают» на карточке монеты и бейдж для
  чужих сайтов **опустели** — живых предприятий с подключённым приёмом платежей пока ноль,
  а прежние заявления (у Sangita стояли 10 монет и карточка TAL) приёмом не являются: ими
  действительно нельзя было заплатить. Наполнится само с первым подключённым магазином;
  **TAL в живом списке службы есть** (живая проверка 6 декабря: 20 строк, 17 тикеров).
- **Заявка на точку зеркала BTC Map** (AY) монеты из тегов больше не переносит, а ставит
  предприятию сам факт приёма: теги говорили лишь о том, что место брало крипту.
- **Живая проверка 6 декабря:** карточка Sangita отдаёт плитки «Криптовалюта · Наличные ·
  Банковский перевод» без единой монеты и с объясняющей строкой; фид Вены — наша точка с
  `acceptedGeneric: true`, `acceptedCoins: []`, `coinSpecific: false`; фильтр по карточке
  TAL наших точек не даёт, зеркало (30 точек) на месте; страница Taler 200 за 0,45 с; 329
  файлов тестов и 4076 проверок зелёные, новый тест-граница —
  `tests/acquiring-acceptance.test.ts`.
- **Чего нет намеренно:** своего набора монет у точки и у места материала; флага приёма у
  точки (приём платежей подключает предприятие — правило CP); чтения прежних отметок как
  запасного источника (две правды об одном — то, от чего уходит слайс).

## Слайс DX — справочник рубрик занятий

Шипнуто 2026-12-06. ТЗ — `incoming/20261206-083106-ТЗ_Йога_в_мировом_паспорте…`
(раздел «Справочник рубрик»), разбор — `docs/superpowers/specs/2026-12-06-wpp-class-constructor-gap-analysis.md`,
спека — `docs/superpowers/specs/2026-12-06-wpp-rubric-directory-design.md`. **Первый пункт
порядка постройки** из разбора; закрывает критерии приёмки 1, 2 и половину 5.

- **Живые адреса:** `/{locale}/admin/rubrics` (закладка «Рубрики», только владельцу),
  раздел «Рубрика занятия» в форме паспорта и на шаге мастера, отбор `?rubric=<ключ>` в
  `/{locale}/products`, путь рубрики в карточке каталога и в крошках паспорта.
- **Данные:** `enum RubricLevel`, `Rubric` (самосвязь, `names` картой локалей, `naceCode`,
  `categoryKey`, `fieldKeys`, `customFields`, `formats`, `sortOrder`, `archivedAt`),
  `Product.{rubricId, rubricStyleIds}`, четыре кода аудита; миграция
  `20261206120000_wpp_rubrics` (аддитивная, без бэкфилла — паспорту рубрику задним числом
  не приписываем).
- **Главное решение — деление «база или код».** ТЗ требует заводить бокс **без доработки
  кода**, а проект раз за разом держал реестры в коде, и причина не в лени, а в **словах**:
  ключ в коде приходит с прозой на двенадцати языках, а строка из базы выходит на экран
  пустой (болезнь уборки AU и слайса DJ). Поэтому **дерево — в базе** (английское имя
  обязательно, им подменяется отсутствующий перевод, как делает загрузчик), **библиотека
  полей — в коде** (`src/lib/rubrics/field-library.ts`, 18 полей с типом, единицей и
  закрытым списком), а чего в ней нет — **своё поле администратора** с названием словами,
  которое показывается как есть, без перевода (приём «своей рубрики» бумаг BV и «своей
  оси» вариантов DT). Код NACE/NOGA — строка без проверки по государственному реестру
  (прецеденты BV и DR).
- **Ось каталога не раздваивается:** у направления стоит категория из существующего
  списка (`Rubric.categoryKey`), и выбор рубрики её подставляет — категорию в форме
  тогда не спрашивают вовсе. Фильтр каталога, карта сайта, шаблон по категории и
  мини-паспорт продолжают читать `Product.category`; рубрика — уточнение внутри неё (тот
  же приём, которым BN связал вид заведения с интересом маршрута).
- **Шаблон направления сильнее категории, а категория — типа** (`templateFor` принял
  третий набор): у йоги спрашивают коврик, у плавания — бассейн, общий ключ не
  дублируется (порядок BD).
- **Уровень паспорта поля рубрики не считает, и это решение:** добавь владелец
  направлению новое поле — и у всех уже опубликованных паспортов этого направления
  уровень упал бы в ту же секунду, то есть справочник правил бы чужие карточки задним
  числом. Шаблон задаёт, **что спросить**, а обязательность своих вопросов решает
  продавец (разграничение BB).
- **Справочник ведёт владелец** (`requireOwner`, как каталог монет и выдача прав): правка
  меняет форму заведения паспорта **у всех продавцов сразу** — это управление системой, а
  не работа по заявке (разбор AS). Своей очереди, своего уровня прав и дела у справочника
  нет: у него нет ни срока, ни переписки, ни двух подписей.
- **Архив вместо удаления** (`archivedAt`): по архивному направлению остаются живые
  паспорта, и снос стёр бы путь рубрики в их карточках (правила BC и BV). Архивное не
  предлагается продавцу, но **привязанное остаётся** — иначе архив запирал бы правку
  чужих карточек; связь паспорта рвётся, а не каскадит (`SetNull`).
- **Поиск идёт по всем локалям названия**, а не по языку страницы: продавец в Вене
  набирает «yoga», а дерево ему показано по-русски. Ответ — путь целиком, потому что одно
  слово «Йога» не говорит, из какого оно раздела; совпадение по стилю объясняет себя
  стилем в пути.
- **Отбор каталога:** раздел означает «все его направления», направление — себя, стиль —
  паспорта направления с отмеченным стилем (иначе ссылка на стиль молча отдавала бы всё
  направление). Выдуманный ключ отбором не считается (правило DC).
- **Допустимые виды (`formats`) заведены сейчас, читать их начнёт слайс трёх видов**:
  плавание без онлайна иначе не описать, а структуру справочника ТЗ требует сдать
  целиком. Рядом с выбором стоит честная строка о том, что ограничение заработает с
  переключателем видов в карточке — это не кнопка-обманка (правило BI): значение
  сохраняется и принадлежит справочнику, а не действию, которого нет.
- **Вариант наследует рубрику от модели** записью (`syncVariantsToParent`): рубрика —
  свойство вещи, а не её размера, и по этой колонке идут отборы каталога.
- **Посев платформы — `scripts/seed-rubrics.ts`** (`--dump`): 5 разделов, 13 направлений,
  36 стилей из ТЗ; идемпотентно по ключу, **названия повторный прогон не затирает** (имя
  могли поправить в экране владельца). Названия даны по-английски и по-русски, остальные
  одиннадцать языков показывают английское — допишет владелец.
- **Три дефекта, которые поймал только живой прогон, все починены:** по-русски виды
  назывались «На месте» и «Онлайн (прямой эфир)» вместо «Очно» и «Онлайн live» из ТЗ, а
  каталог дважды назвался «номенклатурой» — слово из глоссария массовой загрузки DU (в
  глоссарий добавлено «catalogue → каталог; номенклатура — только про загрузку»); и чип
  стиля нёс **две цели в одной строке** («имя» + «Редактировать»), из-за чего на 280 px
  страница ехала вбок на 9 px — теперь чип это одна кнопка, нажатие открывает правку
  стиля (правило AI о неоднозначной подписи плюс измерение, а не глаз).
- **Живой прогон 6 декабря** (временные владелец платформы, продавец с залистованным
  предприятием и сотрудник без прав владельца — `scripts/dx-live-seed.ts` /
  `dx-live-clean.ts`, всё убрано за собой; настоящий браузер с настоящими сеансами,
  280/320/390 px по-русски через живой домен): экран справочника отдал пять разделов и
  тринадцать направлений с полями, видами и NACE; **направление «Скалолазание» заведено с
  экрана без единой строки кода** (поля из библиотеки плюс своё поле «Своя страховка») и
  сразу встало в мастер — критерий 2; негодный ключ («Скалолазание» кириллицей) и
  направление без вида отвергнуты вслух; сотрудник очереди `products` получил редирект на
  `/ru/admin/queues`, гость — на вход; поиск «yoga» нашёл «Йогу» на русском экране,
  выбор дал путь «Спорт и фитнес › Йога» и стили Хатха + Йин, категория спрашиваться
  перестала; форма подгрузила шаблоны **трёх направлений** (йога, фитнес, танцы) разными
  полями — критерий 9; паспорт завёлся с `category: services` из направления, опубликован,
  в каталоге карточка показала путь, `?rubric=yoga` и `?rubric=yoga-hatha` нашли его,
  `?rubric=yoga-vinyasa` и `?rubric=culture` — нет, выдуманный ключ отбором не стал; в
  крошках паспорта «Спорт и фитнес › Йога › Хатха › Йин» со ссылкой на фильтр; архив
  «Йоги» убрал её из выбора продавца (13 направлений вместо 14), путь у живого паспорта
  остался, возврат вернул; прокрутки вбок нет на 280/320/390 px, поля ввода 16 px.
- **Чего в слайсе нет намеренно:** трёх видов в одном паспорте, переключателя и
  `?variant=` (пункт 2 порядка); онлайн-формата, видеокурса, исключений расписания и
  листа ожидания (пункты 3–6); фильтров каталога по полям шаблона — уровень, язык, цена,
  кэшбэк (пункт 5); своей очереди модерации у справочника и права на него; проверки кода
  NACE по реестру; машинного перевода названий рубрик (решение BB); дерева категорий
  товаров — `PRODUCT_CATEGORIES` остаётся плоским.
- **Воркер не перезапускался намеренно:** транзитивного импорта `src/lib/products/*` и
  `src/lib/rubrics/*` у него нет (проверено обходом импортов), новых прогонов слайс не
  заводит.

## Слайс DY — три вида услуги в одном паспорте

Шипнуто 2026-12-06, следом за DX. ТЗ — `incoming/20261206-083106-ТЗ_Йога_в_мировом_паспорте…`,
спека `docs/superpowers/specs/2026-12-06-wpp-three-formats-one-passport-design.md`, порядок
постройки — разбор `2026-12-06-wpp-class-constructor-gap-analysis.md`, **пункт 2**
(пункт 1 — справочник рубрик, слайс DX). Закрывает критерии приёмки 3, 4, 6, 7, 9 и
половину 8.

- **Живые адреса:** переключатель видов на `/{locale}/product/[slug]` (`?variant=`),
  шаг «Виды» в `/{locale}/cabinet/companies/[id]/products/new`, ось «Вид» в разделе
  «Варианты» формы паспорта, строка видов в карточке `/{locale}/products`.
- **Миграции нет, и это главное следствие решения.** ТЗ дословно просит «один объект
  паспорта с массивом вариантов» — это модель DT, где у варианта уже своя цена, кэшбэк,
  расписание, абонементы, чеки, отзывы и остаток. Вид живёт значением **заповедной оси**
  `format` в `variantValues`, а свой тип позиции — в колонке `Product.kind`, которая у
  варианта была всегда. Менять пришлось **одно**: `syncVariantsToParent` переносил `kind`
  от модели (`variant-sync.ts:24`), из-за чего «очно» и «видеокурс» в одном паспорте были
  несовместимы по построению.
- **Вид определяет тип позиции** (`FORMAT_KIND`): очно и онлайн — `CLASS`, видеокурс —
  `DIGITAL`. Отсюда у вида свой шаблон полей, своя единица (живой прогон: «место» у
  занятий, «лицензия» у курса), своя кнопка и своё правило наличия — всё это уже
  выводилось из `kind` (DG), и второго правила заводить не пришлось.
- **Список видов — тот же, что в справочнике рубрик** (`RUBRIC_FORMATS`, DX): второй
  список тех же трёх слов разошёлся бы с первым (болезнь своей копии локалей, AU).
- **Поле `format` убрано из шаблона «Занятие»** (DG завёл его как характеристику
  `studio | online`): теперь это утверждение выражает вид, и держать оба значило бы иметь
  **двух авторов одного факта** — продавец объявил бы вид «онлайн» и характеристику «в
  студии» (правило BI). В живых паспортах его не было ни у одного.
- **Допустимые виды называет направление** — обещание DX («ограничение заработает с
  переключателем видов») исполнено: плитки показывают только разрешённое, действие
  отвергает чужое вслух (`format_not_allowed`). **Направление с одним видом оси не
  получает вовсе**: переключатель с одной кнопкой — обманка (правило BI). Живой прогон:
  у плавания шага видов нет, у йоги, фитнеса и танцев — есть (критерий 9).
- **Вид по умолчанию — первый активный в фиксированном порядке**, а не выбор владельца,
  как просит ТЗ: колонка под выбор означала бы, что у двух студий переключатель
  открывается по-разному, тогда как слова на нём одни и те же, а покупатель приходит либо
  с навигатора (там всегда очный вид), либо по ссылке вида. Решение обратимо одной
  колонкой.
- **Модель с осью видов отдаёт 307 на вид по умолчанию** (критерий 5 требует записи за
  ≤4 шага, а карточка-ядро без цены и кнопки добавляет лишний шаг). Код 307, не 308: вид
  по умолчанию меняется, когда продавец включает и выключает виды, а постоянный редирект
  браузер кэширует навсегда. У модели **без** форматной оси (размеры, объём) редиректа
  нет — там страница модели осмысленна как ядро (решение DT не отменяется).
- **`?variant=` принимает и слаг вида, и ключ формата** и ведёт на канонический адрес:
  «своя ссылка у вида» из ТЗ есть, а у страницы остаётся один адрес — иначе дубль в
  выдаче. Негодное значение страницу не ломает (200).
- **«Без перезагрузки» доказано измерением,** а не на слух: при переключении сегмента
  `performance.getEntriesByType("navigation").length` остаётся 1 — мягкий переход, цена и
  кнопка сменились (18 € → 49 €, «Записаться» → «Где купить»).
- **На карте только очный вид** (критерий 7): правило одно — `showsPhysicalPlaces`, и его
  читают оба места, где место берётся из точек предприятия. Живой прогон: `?product=`
  очного вида отдаёт точку, онлайн и курс — пусто; у курса нет ни «где есть рядом», ни
  расписания, у онлайна расписание есть, а места нет.
- **Кнопка по виду:** «Записаться» / «Записаться на онлайн live» / «Где купить». Слов
  «Купить курс» из ТЗ нет: платежа по позиции не существует ни одного, и кнопка, за
  которой нет оплаты, хуже её отсутствия (решение DS).
- **Пометка «Изменено для этого вида: Описание»** (критерий 4) считается **до**
  наследования: после `inheritProduct` своё и родительское значение уже не различить.
- **Шаг «Виды» в мастере** заводит до трёх видов одним нажатием (ТЗ, шаг 4), и при нём
  шаги цены и наличия у ядра **исчезают**: цена с расписанием принадлежат виду, а
  предложение у самой модели означало бы две цены на одно занятие. Вместо них — ссылки
  «Открыть «В студии»: цена и расписание». Уже заведённый вид пропускается: мастер
  проходят частями, и второе нажатие не должно ронять работу.
- **Три дефекта, которые поймал только живой прогон, все починены:** имя вида собиралось
  **ключом** («dylive Хатха-йога · onsite») — слово подставляется на языке паспорта
  (`format-words.ts`, приём `audio-words` DL), и это ровно болезнь «ключ на экране» из DG
  и DJ; занятие **не находилось фильтром карты** `?product=`, потому что выборка хардкодила
  `["service","hour"]`, тогда как единица занятия — «место» (появился один
  `SERVICE_UNIT_LIST`, копий больше нет); и фильтры каталога ехали вбок на 280 px — дефект
  старше слайса, закрыт `tests/e2e/product-no-hscroll.spec.ts`.
- **Попутная починка, найденная ночным отчётом:** записи истории паспорта `published`,
  `general`, `variant_created`, `variant_values` печатались **кодом** — ключей не было ни в
  одном из двенадцати языков (живые паспорта молчали только потому, что все семь Sangita
  бэкфилнуты слайсом DH). Граница — `tests/product-edit-labels.test.ts`: каждое значение
  `ProductEdit.field`, которое пишет код, обязано иметь подпись.
- **Живой прогон 6 декабря** (временные владелец платформы, продавец и сотрудник, своё
  предприятие с залом — `scripts/dy-live-seed.ts` / `dy-live-clean.ts`, всё убрано за
  собой; настоящий браузер с настоящим сеансом, 280/320/390 px по-русски через живой
  домен): мастер прошёл йогу целиком — выбор направления сменил семь шагов на «Виды», три
  плитки завели три вида одним нажатием, в базе `onsite` и `online` — `CLASS`, `course` —
  `DIGITAL`; цены 18 €/место, 12 €/место и 49 €/лицензия; одна подпись опубликовала модель
  и все три вида с версией `wpp-1` («Варианты этой модели попадают в облако с той же
  подписью: 3»); карточка показала переключатель, цену и кнопку по виду; `?variant=online`
  и `?variant=<slug>` привели на канонический адрес; фильтр карты отдал точку только
  очному; каталог показал **одну** карточку со строкой «В студии · Онлайн live ·
  Видеокурс» и ссылкой на очный вид; фитнес и танцы дали шаг видов со своими стилями,
  плавание — нет; прокрутки вбок нет; 332 файла тестов и 4144 проверки зелёные.
- **Чего в слайсе нет намеренно:** своего набора монет по виду (эквайринг отдаёт монеты
  **магазина**, а не позиции — решение CU); срока бесплатной отмены и штрафа (пункт 4
  порядка); ссылки на трансляцию, платформы и напоминания о занятии (пункт 3); уроков
  видеокурса, срока доступа, числа устройств и плеера (пункт 6 — ждёт решения владельца о
  способе выдачи видео); фильтра каталога по виду (пункт 5); своей колонки «вид по
  умолчанию» и статуса вида отдельным полем (черновик — это `publishedAt`, «скрыт» — пауза
  предложения BC); токена на вид (открытый вопрос самого ТЗ).
- **Что дальше по порядку:** онлайн live (ссылка на трансляцию, правило раскрытия,
  напоминание прогоном воркера) → расписание и отмена → фильтры каталога → видеокурс →
  оплата (ждёт эквайринга).

## Слайс DZ — онлайн live: ссылка на трансляцию, правило раскрытия, напоминание

Шипнуто 2026-12-06, следом за DY. ТЗ — `incoming/20261206-083106-ТЗ_Йога_в_мировом_паспорте…`
(таблица «Поля по видам», строки «Доступ», «Платформа», «Вместимость»; «Уведомления»), спека
`docs/superpowers/specs/2026-12-06-wpp-online-live-design.md`, порядок постройки — разбор
`2026-12-06-wpp-class-constructor-gap-analysis.md`, **пункт 3**. DY дал виду `online` свой тип,
цену, расписание и кнопку «Записаться на онлайн live»; записаться можно было, а **попасть на
занятие — нечем**: ни ссылки, ни правила раскрытия, ни платформы, ни напоминания.

- **Живые адреса:** поля трансляции в блоке «Моё предложение»
  (`/{locale}/cabinet/companies/[id]/products/[productId]`), галочка «мест без ограничения» и
  ссылка занятия в форме расписания (`…/classes`), блок «Прямая трансляция» в
  `/{locale}/cabinet/classes`, строка платформы и правила в разделе «Расписание и запись» на
  `/{locale}/product/[slug]` и на `/{locale}/ticket/[token]`.
- **Данные:** `ProductOffer.{livePlatform,livePlatformCustom,liveUrl,liveOpensMin}`,
  `ClassSlot.liveUrl`, `ClassSlot.capacity` стал nullable, `ClassBooking.remindedAt`; миграция
  `20261206150000_wpp_online_live` (аддитивная, ни одной строки не переписывает).
- **Ссылка живёт у предложения, а слот её переопределяет.** У продавца бывает одна постоянная
  комната на все занятия, бывает своя у каждого эфира — это два разных факта, поэтому два места,
  и приоритет назван один раз (`liveUrlOf`). У каждого числа один автор (правило BI).
- **Раскрывается не всем и не всегда** (`liveAccess`, чистая и под тестом): только **владельцу
  живой записи** (ссылка на платную трансляцию есть сама услуга), только **в окне** — от
  `liveOpensMin` минут до начала и до конца плюс `LIVE_CLOSES_AFTER_MIN = 30` (эфир
  задерживается, а постоянная комната без закрытия была бы вечным пропуском по одной старой
  записи), **никогда** отменённому слоту и снятой записи; ссылки нет вовсе — честная строка, а не
  молчание (правило BN). Правило одно на кабинет, билет и прогон напоминаний.
- **На билете ссылки нет по построению.** Билет — предъявитель (DI), его открывает тот, у кого
  URL, и ссылка уехала бы вместе со скриншотом; поэтому `readBookingByTicket` **вырезает** её из
  ответа и отдаёт только платформу, окно и признак «ссылка есть», а на экране сказано, где её
  взять (прецедент CK: адрес получения и хеш видны продавцу, а не держателю копии чека).
- **Платформы — реестр в коде, и названия не переводятся:** Zoom, Google Meet, Teams, YouTube
  Live, Telegram, Whereby, Jitsi — имена собственные (решение AU), поэтому деление «дерево в
  базе, слова в коде» из DX тут не нужно: метка и есть название. Чего в списке нет — «другая
  платформа» со своим названием продавца, показанным как есть (приём BV/DT). **Видеозвонка
  Trientes в списке нет и это сказано на экране:** такой службы в проекте не существует, а строка
  в списке была бы обещанием (правило BI).
- **Напоминание одно, а время зависит от вида** (`reminderAt`): очно — за `REMIND_ONSITE_MIN = 120`
  минут (до студии надо доехать), онлайн — **в момент раскрытия ссылки**, то есть письмо несёт
  саму ссылку; раскрытие ближе чем за `REMIND_ONLINE_MIN = 10` минут — письмо уходит за десять и
  честно говорит, когда ссылка появится. Два письма об одном занятии («не забудьте» и «вот
  ссылка») — спам, которым мы портим домен (правила BG, BP, BQ).
- **Штамп на записи, а не на слоте** (`remindedAt`): записавшийся за минуту до рассылки иначе не
  получил бы её вовсе. Ставится **до** отправки условным `updateMany` по `remindedAt: null` — два
  прогона иначе прислали бы два письма, а дубль здесь хуже потерянной вести (человек всё равно
  видит занятие в кабинете). Сбой вести штамп не снимает (приём AN). Прогон воркера
  `*/10 * * * *`: часовой шаг опоздал бы к онлайн-занятию почти всегда; молчит, когда напоминать
  некому (правило AA); сторож — 500 записей за прогон.
- **Ёмкость онлайн-занятия может быть не задана** (ТЗ: «мест на слот (опционально)»): `capacity`
  стал nullable, `null` — «без ограничения», и это **не ноль** (ноль значил бы «мест не
  осталось» — дословно приём `passVisits = null` в DJ). **Только у онлайна:** в зал бесконечно
  людей не впустишь, и у очного занятия ёмкость остаётся обязательной — галочки там нет вовсе, а
  не погашена (правило BI).
- **Ссылка разбирается парсером адресов и только `https`** (правило CP: регулярка «начинается на
  https://zoom» читает `https://trientes.org@evil.example/` как наш адрес; эфир по `http` — это
  чужой пароль от комнаты в открытом виде). Живость эфира запросом не проверяем: ссылку открывает
  человек, а серверный запрос на чужой адрес — своя дыра (разбор CO).
- **Границы тестами:** `tests/class-live.test.ts` (18 проверок: разбор полей, приоритет ссылки,
  пять состояний раскрытия, время напоминания, безлимит мест) плюс граница слов — у каждой
  причины отказа `LIVE_REASONS` есть подпись в предложении и в форме расписания (приём
  `AD_DIFF_FIELDS` в CE).
- **Два дефекта слов, которые поймал только живой прогон:** по-русски вышло «только онлайн
  занятия» без дефиса и лапки `“Моего предложения”` вместо ёлочек (в глоссарий
  `scripts/translate-messages.ts` добавлено «online class → онлайн-занятие (через дефис); live
  stream → трансляция»); и в письме-напоминании стояли те же лапки вокруг названия, тогда как
  прежние вести занятий (DI) пишут «…».
- **Живой прогон 6 декабря** (временные владелец, покупатель, предприятие с залом и два паспорта
  занятий — `scripts/dz-live-seed.ts` / `dz-live-clean.ts`, всё убрано за собой; настоящий
  браузер с настоящими сеансами, 280/390 px по-русски через живой домен): в кабинете покупателя
  разом все пять состояний — «Ссылка появится здесь за 15 мин до начала» (занятие через три
  часа), «Присоединиться к трансляции» (через 10 и 12 минут; у второго своя ссылка занятия
  сильнее комнаты), «Продавец ещё не указал ссылку» с его же названием платформы Boomstream,
  «Трансляция завершена, ссылка закрыта» и **никакого блока** у очного занятия; на публичной
  странице «Zoom · ссылка появится в вашем кабинете за 15 мин» и «Места не ограничены», ссылки
  нет; на билете «Ссылка будет в вашем кабинете… — не на этом билете», ссылки нет; форма
  расписания у очной площадки галочки и поля ссылки не показывает вовсе, у онлайна показывает,
  `http://` отвергнут вслух и ни один слот не записан, безлимитный слот со своей ссылкой заведён
  и в кабинете читается «Записано: 0 · места не ограничены»; в предложении окно 2000 минут
  отвергнуто («целое число от 0 до 1440»), «другая платформа» без названия — «Укажите платформу,
  которую вы используете», с названием сохранилась и публичная подсказка стала «за 30 мин»;
  прогон воркера в 15:00 дал `3 sent, 0 failed, 0 taken, 3 due`, ручной повтор — `0 due` (второго
  письма нет), и в собранном тексте письма онлайн несёт ссылку, а очное — зал с городом; отмена
  занятия продавцом погасила ссылку тем же запросом («Занятие отменено, ссылки нет · Причина:
  инструктор заболел»), у живого занятия ссылка осталась; прокрутки вбок нет на 280 и 390 px.
- **Чего в слайсе нет намеренно:** записи эфира и галочки «сохранить запись → в видеокурс»
  (видеокурса как товара нет — пункт 6 порядка, и способ выдачи видео ждёт решения владельца);
  своего видеозвонка; листа ожидания, исключений серии и срока отмены (пункт 4); оплаты записи
  (пункт 7 — платежа по позиции у эквайринга нет ни одного); напоминания «за сутки» и настройки
  времени напоминания продавцом; проверки ссылки запросом.
- **Что дальше по порядку:** расписание и отмена (исключения серии, лист ожидания, срок
  бесплатной отмены) → фильтры каталога по виду и полям шаблона → видеокурс → оплата.

## Слайс EA — расписание и отмена: исключения серии, лист ожидания, срок отмены

Шипнуто 2026-12-06, следом за DZ. ТЗ — `incoming/20261206-083106-ТЗ_Йога_в_мировом_паспорте…`
(«Расписание: слоты, повторы, исключения», «Вместимость: мест на слот, лист ожидания»,
«Отмена: срок бесплатной отмены, штраф»), спека
`docs/superpowers/specs/2026-12-06-wpp-schedule-exceptions-waitlist-design.md`, порядок
постройки — разбор `2026-12-06-wpp-class-constructor-gap-analysis.md`, **пункт 4**
(пункты 1–3 — слайсы DX, DY, DZ). Из трёх строк ТЗ в проде не было ни одной: снять
занятия на неделю праздников можно было только по одному (восемь нажатий, восемь причин,
восемь писем каждому), на заполненном занятии человек видел «мест нет» и уходил, а срока
отмены не существовало.

- **Живые адреса:** строка срока отмены и кнопка «Встать в лист ожидания» в разделе
  «Расписание и запись» на `/{locale}/product/[slug]`; раздел «Лист ожидания» и
  предупреждение о поздней отмене в `/{locale}/cabinet/classes`; форма «Отменить занятия
  на период» и число ждущих в `/{locale}/cabinet/companies/[id]/classes`; очередь и
  пометка поздней отмены в `…/classes/[slotId]`; поля срока и правил отмены в блоке «Моё
  предложение» и на шаге мастера.
- **Данные:** `ClassWaitlist` (@@unique slotId+userId, `enum ClassWaitlistStatus`),
  `ProductOffer.{cancelCutoffHours,cancelPolicy}`, `ClassBooking.lateCancel`; миграция
  `20261206180000_wpp_waitlist_cancel_policy` (аддитивная, **без бэкфилла**: прежним
  записям «поздняя отмена» задним числом не приписываем — её не считали, и запись об этом
  была бы придуманным фактом, прецеденты AR и DR).
- **Исключение — снятие занятий за период, а не правило повтора.** Повторяющегося
  расписания как сущности в проекте нет (решение DI «правка слота — отмена и новое
  занятие»), и заводить его ради исключений значило бы переписать модель: у слота своя
  ёмкость, свой зал, свой инструктор, своя ссылка на трансляцию и свои записи. Поэтому
  исключение выражено тем, чем оно является для живой студии: «с 24 по 31 декабря занятий
  нет» — один период, одна причина. **Галочки у каждого занятия отвергнуты:** при потолке
  200 будущих слотов отпуск на две недели это сорок галочек на телефоне.
- **День считается в поясе самого занятия** (разбор BN, дословно повторён в DI): у слотов
  одного предложения пояса бывают разные, поэтому запрос сужает широким окном с запасом в
  сутки, а точный день решает чистая `slotLocalDay`; на экране это сказано строкой (приём
  CL о поясе отчёта). Живой прогон это и проверил: период 13–18 декабря снял пять занятий,
  а занятие 19-го осталось живым.
- **Одна весть на человека, а не весть на занятие.** Пачка из восьми занятий у пяти
  записавшихся — сорок писем об одном решении студии, и правило BG/BP/BQ («шестнадцать
  вестей об одном расписании это спам») нарушалось бы тут грубее всего. Живой прогон:
  «Отменено: 5 · уведомлено: 1» при двух снятых записях одного человека.
- **Предпросмотр числами до нажатия:** диапазон — слепое действие, человек не видит, что
  попадёт, поэтому форма сперва отвечает «занятий 5 · записей 2 · в листе ожидания 0 ·
  дней 6» и только потом даёт красную кнопку (приём подтверждения BT). Решающий счёт — в
  самом действии: между предпросмотром и нажатием слот мог появиться.
- **Лист ожидания — удержание места, а не рассылка «освободилось».** Весть всем в очереди
  превращает лист в гонку, где пятеро получают письмо, а успевает один; это объявление, а
  не очередь. Поэтому место **передаётся первому** и держится за ним час, а
  `ClassSlot.bookedSeats` при передаче **не меняется**: место перешло из записи в
  удержание, то есть занято по-прежнему, и `seatsLeft` не врёт (у числа один автор,
  правило BI; второго счётчика «удержано» не появилось). Живой прогон: отмена записи при
  ёмкости 1 оставила `bookedSeats = 1`, место стало `OFFERED` первому, принятие дало
  запись — и счётчик ни разу не разошёлся с действительностью.
- **Приглашение принимает человек, а не часы.** Автозапись сделала бы его обязанным прийти
  (не пришёл — «неявка» в его истории), тогда как место он мог найти в другой студии
  полчаса назад. Гонку двух нажатий и удержание, истёкшее на секунду, снимает условный
  `updateMany` по `status: OFFERED` и живому `holdUntil`.
- **Ближе десяти минут к началу передачи нет вовсе** (`holdUntilFor` → `null`): удержание
  за десять минут до занятия убивает место, вместо того чтобы отдать его тому, кто смотрит
  на страницу сейчас. Удержание не длиннее, чем до начала.
- **Листа нет у занятия без ограничения мест** (`capacity = null`, слайс DZ): мест всегда
  хватает, и кнопка была бы обманкой (правило BI). У свободного места кнопки тоже нет —
  надо записываться, и это сказано словами.
- **Передача живёт одной функцией** (`handoffSeat`), которую зовут и отмена записи, и
  прогон воркера: вторая копия правила разошлась бы с первой (прецедент `applyDeltas` в
  BI). Прогон `runClassWaitlistSweep()` — `*/5 * * * *`: истёкшее удержание гасится,
  место идёт следующему или возвращается в слот; очередь начавшегося и отменённого занятия
  гаснет; молчит, когда делать нечего (правило AA). Живой прогон прошёл обе ветки:
  `passedOn` (место ушло следующему, счётчик 1) и `released` (очередь кончилась, счётчик
  0 из 1), третий прогон промолчал.
- **Отмена занятия гасит лист и пишет ждущим своими словами** («вы стояли в очереди,
  занятия не будет»), а не вестью об отменённой записи: записи у них не было (прецедент
  AO «заявителю статус пишется другими словами»).
- **Срок отмены предупреждает, а не запрещает.** Правило DI сохранено в главном:
  **отменить можно всегда до начала**, потому что освободившееся место лучше мёртвого.
  Срок добавляет снимок и слова: `cancelCutoffHours` плюс правила продавца
  (`cancelPolicy`), поздняя отмена ложится **снимком** `lateCancel` на запись (срок
  продавец меняет, а то, что отмена была поздней, — неизменяемый факт, приём снимка ставки
  в CK), человек видит срок до записи и до отмены, продавец — пометку в списке записей.
  **Штрафа числом мы не считаем и не показываем:** платежа по позиции нет ни одного, и
  «удержим 50 %» было бы обещанием чужих денег (решения CK, BD). Пустое поле срока — это
  отсутствие правила, а не ноль (прецедент BD).
- **Правило отмены принадлежит предложению**, то есть у каждого вида услуги (DY) оно своё
  — ровно критерий приёмки 8 ТЗ («цена, монеты, кэшбэк и правила отмены задаются по
  каждому формату отдельно»).
- **Два дефекта, которые поймал только живой прогон:** у занятия, до начала которого
  осталось меньше срока, стояло «Бесплатная отмена до <прошедший час>» — обещание на
  вчера (появился `classes.cancelNoFree` со своими словами); и «лист ожидания» вышло
  **тремя именами** разом («Ожидание места», «Список ожидания», «очередь») — болезнь BQ,
  выправлено, пара добавлена в глоссарий `scripts/translate-messages.ts`.
- **Дефект, который поймала новая граница, и он старше слайса:** список кодов журнала в
  `tests/merchant-labels.test.ts` был **своей копией**, поэтому подписей не имели
  `PRODUCT_VARIANT_ADDED` и `PRODUCT_VARIANT_UPDATED` (слайс DT, 5 декабря) — журнал
  предприятия показал бы их кодом, как `TASK_CREATED` в BF. Коды стали реестром
  (`COMPANY_ACTIONS` в `src/lib/company-team/journal.ts`), и тест читает его, а не копию
  (болезнь «своей копии списка локалей» из AU теперь не компилируется мимо).
- **Живой прогон 6 декабря** (временные продавец и три покупателя, своё предприятие с
  залом, заполненное занятие, занятие через два часа при сроке сутки и серия из шести —
  `scripts/ea-live-seed.ts` / `ea-live-clean.ts`, всё убрано за собой; настоящий браузер с
  настоящими сеансами, 280/320/390 px по-русски через живой домен): у заполненного занятия
  «Мест не осталось» и кнопка листа, двое встали в очередь (1-й и 2-й); отмена записи
  третьим дала первому «Место удерживается за вами до 18:26 — заберите его, иначе оно
  перейдёт следующему», он занял место и получил билет, второй остался первым в очереди;
  отмена за два часа при сроке сутки показала «Отменять сейчас поздно…» до нажатия и
  «Отменено после срока бесплатной отмены» после — и ту же пометку увидел продавец; на
  странице занятия «ЛИСТ ОЖИДАНИЯ · 1» с `@именем входа`; снятие периода без причины
  отвергнуто вслух, с причиной сняло пять занятий из шести (19 декабря вне периода живо),
  записи стали «отменено продавцом», журнал записал `CLASS_SLOTS_CANCELLED` с периодом и
  числом; отмена занятия продавцом погасила очередь (`EXPIRED`); прогон воркера прошёл
  обе ветки удержания; освободившееся место вернуло кнопку «Записаться» и убрало кнопку
  листа; горизонтальной прокрутки нет на 280/320/390 px,
  `tests/e2e/cabinet-no-hscroll.spec.ts` зелёный.
- **Ловушка прогона, пятый раз подряд** (записана в CE, CM, DK, DM): на порту 3200 висел
  забытый `next start` прошлой сессии (8,5 часов), и e2e мерил бы страницу без стилей.
  Снят; после прогона свой сервер тоже снят. **Проверять порт до того, как поверить
  падению.**
- **Чего в слайсе нет намеренно:** штрафа числом, удержания платы и возврата (платежа по
  позиции нет — пункт 7 порядка); правила повтора как сущности (RRULE, «каждый вторник
  бессрочно») и правки серии целиком; переноса записи на другой слот (отмена и новая
  запись делают то же, решение DI); листа ожидания у абонемента и у заказа услуги (лист
  принадлежит месту на занятии); автозаписи из листа и платного «приоритета в очереди»;
  исключений, заданных вперёд («в праздники не ставить») — их нечему читать, пока нет
  правила повтора.
- **Что дальше по порядку:** фильтры каталога по виду и полям шаблона (пункт 5) →
  видеокурс (6, ждёт решения владельца о способе выдачи видео) → оплата (7, ждёт
  эквайринга).

## Слайс EB — каталог: фильтр вида на входе и фильтры шаблона

Шипнуто 2026-12-06, следом за EA. ТЗ — `incoming/20261206-083106-ТЗ_Йога_в_мировом_паспорте…`
(путь покупателя, пункты 1–2), спека `docs/superpowers/specs/2026-12-06-wpp-catalog-filters-design.md`,
порядок постройки — разбор `2026-12-06-wpp-class-constructor-gap-analysis.md`, **пункт 5**
(пункты 1–4 — слайсы DX, DY, DZ, EA). **Последний кусок волны, который можно построить без
чужой службы:** пункт 6 (видеокурс) ждёт решения владельца о способе выдачи видео, пункт 7
(оплата) — платежа по позиции у эквайринга.

- **Живые адреса:** плитки видов и второй ряд отборов на `/{locale}/products`; параметры
  `?format=`, `?attr.<поле>=`, `?lang=`, `?priceMax=&cur=`, `?cashback=1`.
- **Миграции нет:** слайс не заводит ни одной колонки — он читает то, что уже заявлено.
- **Фильтры шаблона берутся из того самого шаблона, которым спрашивают продавца** (DG плюс
  библиотека полей направления DX). Второй список «по чему фильтровать» разошёлся бы с
  первым в день, когда у направления появится новое поле (правило BI, болезнь своей копии
  локалей из AU). Отсюда граница: **фильтром годится только закрытый список** — «средний
  уровень» продавец напишет двадцатью написаниями, и отбор по свободной строке молча врал
  бы о том, что нашёл. Нет выбранного типа, категории и направления — полей шаблона нет
  вовсе («уровень занятия» рядом с кабелем и сыром ничего не значит), а тип берётся из
  выбранного вида: вид и есть тип позиции (DY), поэтому у `?format=course` фильтром стоит
  «вид лицензии», а не «уровень».
- **Слов «рядом со мной» на плитке нет.** ТЗ зовёт фильтр так, но координат человека мы не
  храним (BG), а расстояние считает его же телефон на странице позиции (DS): плитка
  называется «В студии», а строка под плитками говорит, где меряется расстояние.
- **Отбор по виду показывает только тех, кто вид заявил.** Вид — значение заповедной оси
  `variantValues`, то есть отбор идёт containment'ом jsonb по частичному объекту, а не
  разбором строки в коде. Семь живых паспортов Sangita оси видов не имеют (заведены до DY)
  и под фильтр не попадают; считать их очными по типу позиции значило бы придумать факт, и
  строка под плитками говорит, что вид указывает продавец.
- **Язык — язык паспорта, а не язык преподавания:** преподавание в шаблоне свободное поле
  (`classLanguage`), а закрытый список из наших двенадцати локалей отрезал бы чешский —
  живой случай студии в Праге. Список значений берёт сам каталог, названия языков даёт
  платформа (`Intl.DisplayNames`), а не своя таблица (разбор BN о поясах).
- **Цена требует валюты** (суммы разных валют не складываются — CK, CL): «до 20» без валюты
  условием не является, отбор не применяется, и экран говорит это словами. Пересчёта в
  валюту сайта нет (BC).
- **Кэшбэк — отметка, а не число:** считается ставка предложения **или** базовая ставка
  предприятия; ставку **категории** (BD) отбор не видит — она зависит от категории самого
  паспорта, а вложенное условие внешнюю строку не читает, то есть найденное это нижняя
  граница (правило BL), и сноска называет обе учтённые ставки.
- **Негодное значение — «без отбора», а не пустой список** (правило DC); полей шаблона
  принимается не больше четырёх (сторож, а не норма). Условия складываются в `AND`: `OR` в
  том же `where` занят поиском по слову, и второй перезаписал бы первый. Совпадение ищется
  у ядра **или** у любого его живого вида: цена и расписание принадлежат виду (DY),
  характеристики вид наследует от ядра (DT).
- **Ссылка плитки строится из всех набранных параметров**, а не из перечисленных руками:
  иначе нажатие на вид молча сбрасывало бы уже выбранные поля шаблона (проверено живьём).
- **Дефект, который поймал живой прогон:** список валют для выбора брался из базы как есть,
  а отбор принимал только валюты из списка цен — предложенный выбор молча ничего не делал.
  Теперь выбор и приём читают один список (правило BI «обманка хуже отказа»).
- **Живой прогон 6 декабря** (своё временное предприятие с паспортом хатха-йоги на три вида
  18/12/49 €, занятием HIIT другого направления с уровнем «продвинутый» и языком `cs` и
  товаром в рублях у второго предприятия с базовой ставкой — `scripts/eb-live-seed.ts` /
  `eb-live-clean.ts`, всё убрано за собой; живые паспорта Sangita только читались): «в
  студии» — хатха и HIIT, «онлайн live» и «видеокурс» — только хатха, выдуманный вид
  отбором не стал; уровень «начальный» → хатха, «продвинутый» → HIIT, `hacker` → без
  отбора; «йога + продвинутый» — пусто; `lang=cs` → HIIT и товар, `ru` → хатха; «до 15 EUR»
  → онлайн-вид хатхи, «до 300 RUB» → товар, «до 200 RUB» → пусто; «до 15» без валюты
  отбором не стало и подсказка видна глазом; «с кэшбэком» → хатха (ставка предложения) и
  товар (ставка магазина). Браузером на 390 px по-русски: четыре плитки, у видеокурса
  фильтром «вид лицензии», без типа полей шаблона нет вовсе, нажатие на вид сохранило
  выбранный уровень, «Сбросить фильтры» вернуло полный список и само исчезло; прокрутки
  вбок нет на 280/320/390 (`tests/e2e/product-no-hscroll.spec.ts` получил адрес со всеми
  фильтрами разом).
- **Чего в слайсе нет намеренно:** отбора по расстоянию числом; фильтров на витрине
  предприятия (там позиций единицы, ряд фильтров над тремя карточками — шум); нескольких
  стилей разом в отборе («можно выбрать несколько стилей» ТЗ говорит про заведение
  паспорта, и DX это умеет); чисел рядом с плитками (это запрос на каждый вид); отбора по
  свободным полям шаблона.
- **Воркер не перезапускался намеренно:** `src/lib/products/filters.ts` он не импортирует,
  новых прогонов слайс не заводит.

**Что дальше по волне 1 конструктора занятий:** видеокурс (пункт 6) — ждёт решения владельца
о способе выдачи видео (подписанные ссылки nginx с `Range`, чужой плеер или отложить до
эквайринга); оплата записи и покупка курса (пункт 7) — ждёт платежа по позиции у
`pay.trientes.com`. Там же висят три прежних вопроса владельцу из разбора: переводы ядра
(отменять ли решение BB), монеты по виду (эквайринг отдаёт список магазина, не позиции) и
подписка на видеокурс (повторяющихся платежей в проекте нет ни одного).

## Слайс EC — видеокурс: уроки, доступ, плеер по подписанной ссылке

Шипнуто 2026-12-06, следом за EB. ТЗ — `incoming/20261206-083106-ТЗ_Йога_в_мировом_паспорте…`
(столбец «Видеокурс» таблицы «Поля по видам»), спека
`docs/superpowers/specs/2026-12-06-wpp-video-course-design.md`. **Пункт 6 порядка волны 1**
(пункты 1–5 — слайсы DX, DY, DZ, EA, EB). DY завёл вид `course` с типом `DIGITAL`, своей
ценой и своей кнопкой, и на этом видеокурс кончался: **ни одного урока, ни одного файла,
ни одного доступа** — продавец мог объявить курс и не мог положить в него видео.

- **Живые адреса:** раздел «Уроки курса» в
  `/{locale}/cabinet/companies/[id]/products/[productId]`, блок «Уроки курса» на
  `/{locale}/product/[slug]`, `/{locale}/cabinet/courses[/<productId>]`,
  `POST /api/course-video/{upload,link}`, выдача файла — `GET /course-media/<файл>` **nginx**.
- **Данные:** `CourseLesson` (порядок, название, минуты со слов продавца, `videoPath`,
  `freePreview`, `notifiedAt`), `CourseAccess` (@@unique productId+userId, источник, снимок
  срока и лимита устройств, отзыв с причиной), `CourseDevice` (sha256 ключа из cookie),
  `ProductOffer.{courseAccessDays,courseDeviceLimit}`; миграция `20261206210000_wpp_video_course`.
- **Решение владельца о выдаче видео принял слайс** («выполняй дальше всё по очереди»): взят
  путь (а) разбора — **подписанные ссылки nginx** (`secure_link`, модуль в живом nginx есть),
  потому что чужой плеер отменяет «плеер Trientes» из ТЗ, а отсрочка до эквайринга оставляет
  курс без бесплатного превью, которое денег не требует вовсе. Отдаёт файл **nginx, а не
  Node**: приватные файлы у нас отдаёт процесс целиком и без `Range` (разбор DE), то есть
  перемотка урока рвалась бы, а полчаса видео держали бы запрос в вебе с потолком 1 ГБ.
- **Честно про силу, как у капчи AR:** ссылка живёт 6 часов, и ушедшая в чужие руки работает
  до истечения срока; защиты от копирования нет и не обещается — это сказано продавцу на
  экране, а не спрятано в коде. Срок шесть часов, чтобы урок в час не обрывался: Range-запрос
  несёт ту же подпись.
- **Корень видео — свой каталог** `/var/www/trientes-course-media`, а не
  `trientes-private/courses`, и это нашёл живой прогон: чтобы nginx читал файл, ему нужен
  проход в родителя, и `setfacl -m u:www-data:x /var/www/trientes-private` открыл ему
  **заодно** вложения дел (AO), бумаги поставки (BI) и досье (DF) — закрытость того корня и
  есть их защита. **При переносе на другую машину каталог надо воссоздать.** Ключ подписи —
  `COURSE_LINK_SECRET` в `.env` (копия прежнего `.env` —
  `/home/dv/trientes-artifacts/env-backup-20261206T193*.txt`), сниппет —
  `/etc/nginx/snippets/trientes-course-media.conf`, копия конфига до правки —
  `/home/dv/trientes-artifacts/nginx-trientes.bak-20261206-courses`.
- **Секрет в `secure_link_md5` стоит первым:** строку `"$secure_link_expires$uri<секрет>"`
  nginx читает как **одно имя переменной** и падает на старте (поймано при выкладке).
- **Доступ рождается из привязанного чека, второго кода не заводим.** Платежа по позиции нет
  ни одного, поэтому «покупка» здесь — факт продажи со слов кассира (CK, DI, DJ). Абонемент
  DJ для этого завёл код активации, потому что в момент продажи покупатель неизвестен; у
  курса это не нужно — **чек уже предъявитель с QR и уже умеет привязку к кабинету**, и
  привязка есть тот самый миг, когда покупатель называет себя. Второй путь — рука продавца по
  имени входа (подарок, продажа по бумаге). **Отмена чека доступ отзывает**, выданное рукой
  не трогает.
- **Курс — это `kind = "DIGITAL"`**, а не «вариант с видом `course`»: ось из одного вида DY не
  заводит вовсе («переключатель с одной кнопкой — обманка»), значит курс-одиночка остался бы
  без уроков. «Видеокурс» — тот цифровой паспорт, у которого уроки есть; нет уроков — раздела
  нет (правило BI).
- **Уроки принадлежат паспорту, но продаёт курс только его хозяин** (`course_not_yours`):
  сосед, продающий тот же чай, продаёт свою банку, а сосед, подключившийся к курсу, продавал
  бы **мой файл** и забирал деньги. Это единственное место, где подключение к паспорту мира
  ограничено, и ограничено оно там, где товар — сам файл.
- **Число устройств — условие продавца, а не DRM:** ключ в cookie (`course_dev`, httpOnly,
  год), первое открытие платного урока заводит строку, превышение **снимка** лимита
  отказывает вслух, отвязывает устройство **сам человек** (приём «выйти на других
  устройствах» BT). Очистка cookie считается новым устройством — так и написано на экране.
  Пусто — без ограничения (не ноль, дословно `passVisits = null` в DJ); бесплатный урок
  лимитом не считается.
- **Превью смотрят без входа** (бесплатное значит бесплатное), **общая длительность
  считается, а не хранится** (у числа один автор), **минуты заявляет продавец** (`ffprobe`
  на машине нет — правило BB), **загрузка идёт потоком** со своим `client_max_body_size`
  620 МБ и `proxy_request_buffering off` **только на этом адресе** (глобальные 10 МБ
  защищают остальное), тип читается по первым байтам, `svg` не в списке.
- **Весть «появился новый урок»** уходит владельцам живых доступов на языке их кабинета и
  **один раз на урок** (штамп `notifiedAt` условным обновлением, до отправки) — и только
  когда урок стал смотрибельным, а не когда завели строку без файла.
- **Пределы:** 60 уроков, 600 МБ на файл, 40 загрузок в сутки на предприятие (Redis; нет
  Redis — потолка нет, но дверь не запираем, правило AR).
- **Дефект, который поймал только живой прогон:** продавец отзывал доступ — в базе отзыв
  записывался, а на экране оставалось «открыт»: список рисует сервер, а `revalidatePath` и
  `router.refresh()` не стояли. Тот же класс, что «кнопка гасла без объяснения» в BG. Там же
  «3 уроков» переформулировано в «Уроков: 3» — ICU-множественное прогон переводов не
  осиливает (находки BD, BQ, BX).
- **Живой прогон 6 декабря** (временные продавец, покупатель и сосед, своё предприятие с
  курсом на три урока и чеком — `scripts/ec-live-seed.ts` / `ec-live-clean.ts`, всё убрано за
  собой; настоящий браузер с настоящими сеансами на 390 px по-русски через живой домен,
  настоящий mp4 960×540): загрузка 1,1 МБ прошла за 0,5 с, svg под видом видео — `bad_type`,
  без сеанса — 401; **файл по подписи отдан байт в байт** (200 `video/mp4`), Range дал 206 и
  `Content-Range`, подделанная подпись и путь без подписи — 403, **верная подпись с
  прошедшим сроком — 410**; платный урок анониму и покупателю без доступа — `need_access`;
  привязка чека покупателем открыла доступ со снимком условий (30 дней → 05.01.2027, 2
  устройства); в кабинете «Уроков: 3 · 60 мин», плеер **сыграл видео** (`readyState 4`,
  960×540) и строка «ссылка работает около шести часов»; второе устройство прошло, **третье
  получило `device_limit`**, знакомое — прошло, бесплатный урок лимитом не ограничен;
  отвязка устройства в кабинете вернула место; сосед на «продаю это» получил «Продавать может
  только владелец курса: уроки — это его файлы»; добавление урока записало журнал фразой и
  разослало весть один раз; отзыв без причины отвергнут вслух, с причиной — покупатель читает
  причину на странице курса и получает `access_revoked`; отмена чека отозвала доступ по чеку
  и не тронула выданное рукой; удаление урока стёрло его файл; журнал прочитался рассказом
  («Урок курса удалён · …», «Доступ к курсу открыт · @…»); `tests/e2e/cabinet-no-hscroll.spec.ts`
  зелёный на 280/320/390 px.
- **Чего в слайсе нет намеренно:** оплаты курса и подписки (повторяющихся платежей в проекте
  нет ни одного — решение разбора); прогресса просмотра (ТЗ его не просит, а «вы посмотрели
  40 %» требует записи позиции с клиента); субтитров и расшифровки; скачивания файла кнопкой;
  записи эфира в курс галочкой (DZ отложил, и запись эфира у нас не ведётся); DRM и
  водяного знака; отдельной очереди модерации у уроков (паспорт правит залистованное
  предприятие — правило BB).
- **Воркер не перезапускался намеренно:** `src/lib/courses/*` он не импортирует, новых
  прогонов слайс не заводит.

**Что дальше по волне 1 конструктора занятий:** остался **пункт 7 — оплата** (запись на
занятие, покупка курса и возвраты), и он ждёт платежа по позиции у `pay.trientes.com`
(живая проверка 5 декабря: у службы есть только ссылка на магазин). Там же висят три
прежних вопроса владельцу из разбора: переводы ядра (отменять ли решение BB), монеты по
виду (эквайринг отдаёт список магазина, не позиции) и подписка на видеокурс.

## Слайс ED — участники паспорта: подключённые предприятия и блоки

Шипнуто 2026-12-07. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…` (**разделы 6
«Участники, роли и права» и 6.1 «Рабочее пространство паспорта»**), спека
`docs/superpowers/specs/2026-12-07-wpp-passport-members-design.md`. Самый ранний раздел
задания, не закрытый ни одним слайсом и не ждущий чужой службы: DK («шаг «Участники» не
заводим — модели рабочего пространства в проекте нет вовсе») и DQ («делегированная
модерация блоков — это рабочее пространство 6.1») откладывали его по имени.

- **Живые адреса:** раздел «Участники паспорта товара» и «Ваше участие» в
  `/{locale}/cabinet/companies/[id]/products/[productId]`, `/{locale}/cabinet/product-invites`
  (плитка «🤝» со значком ждущих), шаг «Участники» в мастере
  `…/products/new`.
- **Данные:** `ProductMember` (@@unique productId+companyId: блоки, срок, отзыв с причиной),
  `ProductMemberInvite` (+`accessDays`); миграции `20261207080000_wpp_passport_members` и
  `…084000_wpp_member_access_days`. Журнал — в `ProductEdit` (`member_added`,
  `member_blocks`, `member_removed`): он неизменяем, уже есть и уже показывается историей
  на карточке (ТЗ 6.1), своей таблицы не заводим (приём AQ).
- **Главное решение: участник паспорта — организация, а не человек.** Так в ТЗ 6.1
  дословно («производитель подключается одной ролью, а внутри сам решает, сколько у него
  специалистов»), и причины три: внутренний уровень прав уже построен конструктором ролей
  BE — второй набор на человека дал бы **двух авторов одного права** (болезнь AU); за
  содержание карточки мира отвечает лицо, прошедшее KYB, а не ник (разбор CC); и цена
  иного решения измерена — правка идёт через `editorCompany` (81 вызов, 14 вызовов
  `editKind`, `companyId` первым параметром у каждого действия), то есть участник-человек
  потребовал бы nullable-предприятия во всех подписях, второй страницы формы и второго
  экрана кабинета (запрет BI о двух дверях).
  **Фрилансер из ТЗ не теряется:** его приглашают в команду предприятия по имени входа с
  согласием (DD) с ролью, где открыт только раздел `products`, — и это сказано на экране,
  а не оставлено на догадку. Приглашение всё равно адресуется **человеку по никнейму** (так
  в ТЗ), а принимая, он выбирает, каким своим предприятием войти: его имя встанет в журнал
  паспорта, и выбирать за него нельзя.
- **Пять блоков в коде** (`src/lib/products/blocks.ts`: основное, описание,
  характеристики, медиа, документы), и **поле вне всех блоков невозможно по тесту** — иначе
  участник правил бы его без всякого разрешения. **Правка чужого блока отвергается вслух, с
  названием блока**, а не обрезается молча (правило BK): форма присылает весь паспорт, и
  обрезанное сохранение читалось бы как «сохранили всё».
- **Исход `editKind === "member"` заведён отдельным нарочно.** Все прежние проверки в
  проекте написаны как `=== "direct"`, поэтому участник ими **не проходит**: публикация
  (подпись согласия — обещание облаку от стюарда), варианты и виды (состав семьи, DT),
  заявка на владение, решения по предложениям правки и уроки курса остаются у стюарда **по
  построению**, а не потому, что кто-то вспомнил добавить условие (fail-closed, как
  обязательный раздел у `canWrite` в BE). Тест по исходникам требует, чтобы настоящее
  членство передавала только правка содержания.
- **Закрытые блоки в форме — `fieldset disabled`** с честной строкой «вам открыты эти
  блоки, остальное для справки»: активное поле, правка которого отвергается, — обманка
  (правило BI), а второго правила вида под это не заводим.
- **Приглашает только стюард** (хозяин паспорта, у черновика — завёдшее предприятие): у
  **опубликованного бесхозного** паспорта приглашать некому — там и так правит любое
  залистованное предприятие (BB), и подключить участника к ничьей карточке мира значило бы
  взять её себе. Приглашённый круг не расширяет (прецедент `self_grant` в AS). Срок
  доступа (1…730 суток) гасит доступ **сам**, проверкой в правиле (приём AS); отзыв строку
  **не удаляет** (кому доверяли — факт), возврат доступа — одно действие; уйти вправе сам
  участник (приём DD).
- **Четыре починки, найденные постройкой и живым прогоном:** калитка озвучки паспорта (DL)
  спрашивала только право на раздел — **любое залистованное предприятие могло переозвучить
  чужой хозяйский паспорт** (теперь то же правило, что у правки, а участнику нужен блок
  «медиа»); срок доступа из формы приглашения **не доезжал** до строки участника (обещали
  «90 дней», заводилось бессрочным — колонка `accessDays`, срок считается **от принятия**,
  как у абонемента DJ); `diffProduct` считал `null` в базе и `[]` из формы изменением — эта
  **ложная правка «документы»** ломала сохранение участнику и писала мусор в историю у
  каждого первого сохранения любого паспорта; отказ по блокам печатал `{blocks}` вместо
  названий. Плюс мелочь: единственное годное предприятие в приглашении теперь отмечено
  сразу — отказ «выберите, какое присоединится» там был отказом на пустом месте.
- **Живой прогон 7 декабря** (`scripts/ed-live-seed.ts` / `ed-live-clean.ts`: хозяин с
  предприятием, агентство с залистованным предприятием, человек с предприятием на
  модерации, опубликованный паспорт и черновик — всё убрано за собой; настоящий браузер и
  настоящие сеансы, 390 px по-русски через живой домен): приглашение со сроком 900 дней
  отвергнуто вслух, с 90 — ушло («ожидаем ответ до 21.12.2026»); у приглашённого плитка
  «🔔 1», карточка с блоками, сроком и выбором предприятия; принятие завело участие со
  сроком 07.03.2027, строкой истории и двумя строками журнала; правка описания записалась
  **прямо** (автор — агентство, предложений ноль), правка названия отвергнута словами
  («эти блоки вам не открыты: Основное»); экран публикации участнику 404, чужой черновик
  404, паспорт участия виден в списке его товаров; человек с предприятием на модерации
  получил причину и только «Отклонить»; отзыв без причины отвергнут, с причиной погасил
  доступ **тем же запросом** (кнопка стала «Предложить правку»); возврат доступа и сужение
  до одного блока; уход участника вторым нажатием; журнал читается рассказом; шаг
  «Участники» в мастере — шестой из восьми; `tests/e2e/cabinet-no-hscroll.spec.ts` зелёный
  на 280/320/390 px, 337 файлов тестов и 4236 проверок зелёные.
- **Чего в слайсе нет намеренно:** комментариев к полю и общего чата паспорта (ТЗ 6.1 — это
  **четвёртая** модель непрочитанного в проекте; BP, BQ и DB отказали ей по той же
  причине); очереди согласования и делегированной модерации блоков (ТЗ 13.3 — следующий
  слайс этой линии: он стоит на участниках, которых до сегодня не было); задач по паспорту
  (`CompanyTask` с привязкой к товару есть с BF, а поручение чужой организации — это уже
  заказ DE); эксперта и L4 (волна 3, решение DG); голосования продавцов при молчании
  владельца (ТЗ сам зовёт срок открытым вопросом); записи ролей в смарт-контракт (ни одной
  транзакции проект не отправлял); приглашения ссылкой (участником становится предприятие,
  а оно заводится только через очередь AN).
- **Воркер не перезапускался намеренно:** `src/lib/products/members*` и `blocks.ts` он не
  импортирует, новых прогонов слайс не заводит.

## Слайс EE — согласование блоков паспорта, делегированная модерация, версии с хэшем

Шипнуто 2026-12-07, следом за ED. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 13.3** «Закрепление версии, делегированная модерация и журнал в CRM»), спека
`docs/superpowers/specs/2026-12-07-wpp-block-approval-design.md`. Слайс ED назвал его своим
продолжением дословно — «он стоит на участниках, которых до сегодня не было».

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/products/[productId]/approval` —
  очередь заявок, настройка согласующих (владельцу) и журнал версий; раздел-указатель
  «Согласование блоков» на странице паспорта; `GET /api/product-versions/[productId]/export`.
- **Данные:** `enum BlockChangeStatus`, `ProductBlockApprover` (человек × блок × шаг,
  `selfApprove`, срок, отзыв с причиной), `ProductBlockChange` (слепок патча, текущий шаг,
  неизменяемый след решений), `ProductBlockVersion` (номер, снимок, `hash`, `prevHash`,
  подписи, исход ИИ-проверки); миграция `20261207140000_wpp_block_approval` (аддитивная,
  **без бэкфилла** — паспортам до слайса согласующих не приписываем).
- **Главное: очередь появляется назначением.** Правило BB («правка идёт без очереди, иначе
  наполнение каталога умрёт») **не отменяется**: нет живого согласующего у блока — правка
  пишется сразу, как до слайса. Делегированную модерацию включает предприятие для себя, а не
  платформа для всех. Живой прогон это и проверил с двух сторон: до назначения и после отзыва
  всех согласующих правка описания записывалась немедленно.
- **Согласующий — человек, участник — организация.** ED завёл участие организацией (ТЗ 6.1),
  а 13.3 говорит «администратор назначает **сотрудникам** роли по паспорту и по каждому
  блоку». Одно дополняет другое: кого пускать к паспорту, решает стюард организацией; кто
  внутри ставит подпись — администратор этой организации. Поэтому согласующим можно назвать
  только члена своей команды (`not_team_member`), а человек с улицы подключается
  организацией.
- **Роль одна — «согласует», порядок задаёт шаг.** ТЗ различает «модерировал» и «утвердил»
  **местом в порядке**: утверждает тот, чьё решение последнее. Отдельная роль, отличающаяся
  только этим, была бы вторым способом сказать то же (запрет BI). Несколько людей на одном
  шаге — достаточно решения одного. Роли «заполняет» тоже нет: заполнение уже решает право
  раздела `products` (BE), и второй автор того же права разошёлся бы с первым (болезнь AU).
- **Четыре глаза:** автор свою заявку не решает, кроме явного разрешения администратора
  (`selfApprove` у назначения — дословно ТЗ). Решать некому — заявка **ждёт**, и экран
  говорит это словами двумя строками («правку написали вы» и «утвердить некому: единственный
  согласующий на этом шаге — автор»). Послабления `soleSignOff` из AP тут нет намеренно: там
  второго сотрудника платформы не было вовсе, а внутри предприятия администратор есть и
  вправе назначить второго — в живом прогоне он назначил себя одним нажатием.
- **Назначает только владелец предприятия** (`owner_only`): это выдача прав, а не работа с
  данными (дословно AS и BE). Решают **только назначенные** — владельцу неявного права
  решать не дано: иначе порядок согласования обходился бы им молча.
- **Заявка — на блок, а не на сохранение.** Форма присылает весь паспорт, поэтому одно
  сохранение расщепляется: поля блоков без очереди пишутся сразу, остальные ложатся заявками
  по одной на блок, и это сказано **числом и названиями блоков** на экране («Сохранено.
  Отправлено на согласование: Описание»). Молчаливое «сохранено» там, где половина полей
  уехала модератору, читалось бы как «записали всё» (правило BK). Живой прогон: правка имени
  и описания разом дала строку истории `name` и заявку по блоку «Описание».
- **Одна ждущая заявка на блок; новая гасит прежнюю** (`SUPERSEDED`, прецеденты BM и CC):
  две заявки означали бы, что согласующий одобряет патч, выбранный не им.
- **Заявка хранит слепок полей**, и на закреплении он проходит тот же разбор, что живая
  форма (приём `readPendingPayload` в CC). **Модератор заявку не правит** — он возвращает её
  с комментарием (≥3 знака): правка чужой заявки означала бы, что автор увидел одобренным не
  то, что отправлял (дословно разбор CC про подменённый ролик).
- **Закрепление версии** идёт **той же дверью**, что обычная правка: `applyFields` вынесен из
  действия в `src/lib/products/apply-fields.ts` и зовётся обоими путями — у записи полей один
  автор (правило BI). Версия хранит снимок блока, подписи шагов, исход ИИ-проверки и **хэш,
  связанный с предыдущим** (`prevHash`) — цепочка внутри базы. Живой прогон: версия 2 несёт
  `prevHash` = хэш версии 1.
- **В смарт-контракт хэш не пишется, и это сказано на экране:** ни одной транзакции проект не
  отправлял, блок 15.4 ТЗ блокирован снаружи (дословно решение DH «WPP-ID мы не выдумываем»).
- **«Какие предложения ИИ приняты» не хранится, потому что предложений нет:** DQ построил
  проверку, а не предложения по полям, и сам это записал. В версии лежит исход проверки.
- **Версии закрепляются только у блоков под согласованием.** Блок без очереди версии не
  получает: его история — `ProductEdit` (BB), и вторая история рядом разошлась бы с первой.
- **Истёкший срок гасит полномочие сам**, проверкой в правиле, а не прогоном (AS) — проверено
  живьём: назначение с датой в прошлом очереди не создаёт.
- **Журнал — экран и выгрузка CSV.** Смотрит участник с правом `products: VIEW`, **выгружает
  с `EDIT`** (вынос данных — другое действие, дословно CL), и каждая выгрузка ложится в журнал
  предприятия (`BLOCK_VERSIONS_EXPORTED`). Снаружи: аноним 401, кладовщик без права 403 и 404
  на страницу, владелец 200 с BOM и десятью столбцами.
- **Подписи полей берутся из того набора, которым читается история паспорта** (`fieldLabelKey`;
  у рубрики и её стилей подпись одна). Граница — `tests/product-edit-labels.test.ts`: у каждого
  поля `TRACKED_FIELDS` обязана быть подпись, иначе экран решения упал бы `MISSING_MESSAGE`
  ровно там, где человек решает судьбу правки.
- **Ловушка DJ повторилась и закрыта:** `BLOCK_LABEL_KEY` сперва экспортировался из файла
  `"use server"` — Next разрешает там только async-функции, и это роняет весь раздел; реестр
  подписей переехал в `src/lib/products/blocks.ts`.
- **Русские слова:** «lock a version» — **закрепить** версию, а не «заблокировать» (последнее
  читается как «запрещена»); согласующий, а не «утверждающий»/«ревьюер» вперемешку (болезнь
  BQ); «хэш», а не «хеш». Пары добавлены в глоссарий `scripts/translate-messages.ts`.
- **Живой прогон 7 декабря** (временные владелец, два согласующих и кладовщик без права на
  паспорта, своё предприятие и опубликованный паспорт — `scripts/ee-live-seed.ts` /
  `ee-live-clean.ts`, всё убрано за собой; настоящий браузер с настоящими сеансами,
  280/320/390 px по-русски через живой домен): назначение чужого человека отвергнуто вслух
  («не в вашей команде»), срок 900 суток — тоже; правка имени и описания разом записала имя и
  завела заявку; владелец-автор увидел «Вы не согласующий этого блока» и кнопку отзыва;
  согласующий шага 1 вернул правку — без комментария отказ, с комментарием заявка закрылась и
  причина видна автору; правка **самого согласующего** дала ему «правку написали вы» и
  «утвердить некому», и владелец назначил себя на шаг 1 одним нажатием; шаг 1 → шаг 2 →
  закрепление версии 1 (описание применилось, хэш, два решения в слепке); вторая правка того
  же блока погасила первую (`SUPERSEDED`); её проведение дало версию 2 с `prevHash` версии 1;
  отзыв без причины отвергнут, с причиной снял все три полномочия («больше не действует» с
  причиной), и следующая правка записалась сразу; журнал предприятия прочитался рассказом
  (`BLOCK_APPROVER_SET → BLOCK_CHANGE_QUEUED → BLOCK_CHANGE_RETURNED → … →
  BLOCK_VERSION_LOCKED`), а не кодами; горизонтальной прокрутки нет на 280/320/390 px
  (`tests/e2e/cabinet-no-hscroll.spec.ts` получил новый адрес и зелёный).
- **Дефект посева, не кода, стоивший времени:** кадр паспорта был записан строкой
  `"/uploads/..."` вместо `{ url }`, и правка паспорта отвергалась `bad_media_url` — адрес
  обязан быть в нашем корне с каталогом предприятия (правило BB). Посев поправлен.
- **Чего в слайсе нет намеренно:** записи хэша в блокчейн; правки заявки модератором; роли
  «заполняет»; согласования **между** предприятиями (участник-организация правит открытые ей
  блоки прямо — решение ED); своей очереди платформы и дела комплайнса под блок (решение BB не
  отменяется); переводов и их статусов (ТЗ 13.2 отменяет решение BB — нужно слово владельца);
  предложений ИИ с историей принятия (ТЗ 13.1, решение DQ).
- **Воркер не перезапускался намеренно:** `src/lib/products/approval*` и `apply-fields.ts` он
  не импортирует, новых прогонов слайс не заводит.

## Слайс EF — разрешение производителя на продажу: режимы, заявки, дилеры

Шипнуто 2026-12-07, следом за EE. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 9.2** «Разрешение производителя на продажу»), спека
`docs/superpowers/specs/2026-12-07-wpp-seller-access-design.md`. Самый ранний по номеру
незакрытый раздел ТЗ, не ждущий чужой службы (пункты 9–10 порядка держит эквайринг и
блокчейн). До слайса подключение продавца к паспорту мира шло **без всякого разрешения**:
`saveOffer` заводил цену любому залистованному предприятию, а хозяин узнавал о новом
продавце уведомлением — то есть после того, как чужая цена встала на его карточку.

- **Живые адреса:** раздел «Доступ продавцов» (хозяину) и «Разрешение на продажу»
  (продавцу) в `/{locale}/cabinet/companies/[id]/products/[productId]`; пометка режима и
  шаг заявки в мастере `…/products/new`.
- **Данные:** `enum SellerAccessMode` (OPEN | ON_REQUEST | AUTHORIZED),
  `Product.sellerAccess @default(OPEN)`, `Company.sellerAccessDefault @default(OPEN)`,
  `ProductOffer.accessRevokedAt`, `SellerAccessRequest` (@@unique productId+companyId),
  `CompanyDealer`, восемь кодов журнала, четыре вида вести; миграция
  `20261207170000_wpp_seller_access` (аддитивная, **без бэкфилла**).
- **Главное решение: умолчание остаётся открытым, а не «по заявке», как в ТЗ.** Разбор ТЗ
  сам назвал это «сильной сменой политики каталога» и отнёс к решениям владельца: открытый
  доступ в проде с слайса BB, на нём стоит наполнение каталога. Поэтому слайс строит
  механизм, а включает его **хозяин паспорта для себя** — дословно приём EE («очередь
  появляется назначением: нет живого согласующего — правка пишется сразу»). Сменить
  умолчание платформы — одна строка в день, когда владелец этого захочет.
- **Уже заведённые предложения сменой режима не гаснут.** Режим решает, кого пускать
  дальше; гасить задним числом значило бы наказать продавца за правило, которого не было
  в день его подключения (прецеденты DV «снято с производства предложений не гасит» и CC
  «прежние опубликованные материалы остаются»).
- **Распоряжается только стюард** (`sellerAccessActor`): хозяин паспорта, а у черновика —
  завёдшее его предприятие. У **опубликованного бесхозного** паспорта режимом не управляет
  никто и раздела доступа нет вовсе: там и так правит любое залистованное предприятие
  (BB), и дать любому из них закрыть подключение остальных значило бы вручить оружие
  против конкурента (дословно разборы `lifecycleActor` DV и `canInviteMembers` ED).
- **Автоодобрения по рейтингу нет, и это сказано на экране:** рейтинга предприятия в
  данных не существует ни одним полем, а «одобрять продавцов с рейтингом выше заданного»
  требует числа, которого мы не считаем (правило BD). Остаётся **список дилеров** — он же
  и есть правило автоодобрения из ТЗ. Список принадлежит **предприятию, а не паспорту**:
  дилер у бренда один на всю номенклатуру, и копия списка у каждого паспорта разошлась бы
  с первой (болезнь AU). Дилер называется идентификатором витрины или точным названием;
  неоднозначное имя — **отказ, а не выбор первого** (правило CJ).
- **В режиме «только авторизованные» не-дилер отвергается сразу и словами**, а не ложится
  в очередь: ТЗ требует автоотказ, а висящая заявка, которую никто не одобрит, — обманка
  (правило BI). Кнопки заявки у него нет вовсе.
- **Отзыв разрешения гасит предложение свёрткой** `ProductOffer.accessRevokedAt` —
  дословно приём `recallHoldAt` в DV: `offerVisible` осталась чистой, условие запроса
  (`SELLABLE_OFFER`) её ускоряет, поле в типе **обязательное** (забытый `select` падает на
  сборке, а не тихо пропускает отозванное на витрину). Предложение **не удаляется**:
  разрешение бывает возвращено одним действием, а удаление стёрло бы цену, артикул, ставку
  налога и условия продавца.
- **Калитка стоит во всех дверях к записи предложения** — форма цены, шаг мастера (то же
  действие) и применение массовой загрузки DU: иначе режим обходится файлом (дословно
  дефект DV, где отзыв партии обходился новой строкой цены). Граница — тест по исходникам.
  Правку **уже выданного** предложения калитка пропускает: разрешение есть, а отозванное
  всё равно держит свёртка.
- **Повторная заявка после отказа разрешена** (прецедент `claimBlockedBy` в AY): строка
  одна на пару и переписывается, а прежнее решение остаётся в журнале предприятия (приём
  AQ «состояние читается из журнала»). Отказ навсегда означал бы, что одно «нет» закрывает
  продавцу товар на годы.
- **Срока ответа у хозяина нет** (так в ТЗ дословно: «если владелец молчит, запрос
  остаётся в ожидании, продавец видит статус»); кто решает спор при молчании и через
  сколько дней — открытый вопрос самого ТЗ, и выдумывать срок за владельца нельзя.
- **Условия платформа не контролирует, и это написано рядом с полем:** «не ниже
  рекомендованной цены» — это ценовая политика раздела 18, своего числа RRP/MAP у нас нет,
  и обещать слежение значило бы обещать то, чего мы не делаем. «Одобрить с условиями» — тот
  же исход `APPROVED` плюс текст хозяина: отдельного состояния под него не заводим,
  подключение либо есть, либо нет.
- **Два дефекта, которые поймал только живой прогон, оба починены:** после одобрения **с
  условиями** продавец перестал видеть сами условия — блок доступа показывался только при
  отсутствии разрешения, то есть часть решения производителя исчезала с экрана; и в поиске
  мастера у режима «только дилеры» кнопка говорила «попросить разрешение», хотя просить там
  нечем — подпись-ложь (класс AI/BF). Попутно строка «кто просит» читала только
  `countryCode`, а живые предприятия носят то `country`, то его — у посева стояло «Страна: —».
- **Русские слова:** «request (to sell)» строго **заявка**, а не «запрос» (так в ТЗ и во
  всём проекте: заявка на владение, заявка на листинг), «permission» — разрешение,
  «dealer» — дилер. Пары добавлены в глоссарий `scripts/translate-messages.ts`.
- **Живой прогон 7 декабря** (временные производитель, дилер и продавец, три предприятия,
  опубликованный паспорт с хозяином и опубликованный **бесхозный** —
  `scripts/ef-live-seed.ts` / `ef-live-clean.ts`, всё убрано за собой; настоящий браузер с
  настоящими сеансами, 280/320/390 px по-русски через живой домен): в открытом режиме всё
  как было (форма цены есть, блока доступа нет); режим «по заявке» встал плитками; у
  продавца формы цены **нет вовсе**, вместо неё заявка — подал с ценой 14,90 € и припиской;
  отказ без причины отвергнут вслух, с причиной — продавец читает причину и подаёт снова;
  одобрение с условиями дало ему форму цены и строку условий, цена 16,50 € встала на
  витрину паспорта; отзыв разрешения убрал предложение **с обеих витрин** (паспорта и
  предприятия), цена в базе сохранилась, продавец видит причину; возврат разрешения вернул
  предложение; режим «только дилеры»: дилер из списка продаёт сразу, он же вне списка
  получает автоотказ без кнопки заявки; чужое имя дилера и своё же предприятие отвергнуты
  вслух; у бесхозного паспорта раздела доступа нет ни у кого; в мастере поиск показал у
  закрытого паспорта «Только авторизованные дилеры», у бесхозного — «Я продаю это»; журнал
  прочитался рассказом («Продавец одобрен · eflive-tea», «Дилер добавлен в список · …»), а
  не кодами; горизонтальной прокрутки нет на 280/320/390 px (e2e зелёный).
- **Чего в слайсе нет намеренно:** смены умолчания платформы на «по заявке» (решение
  владельца); стран продаж, каналов и экспортного контроля (ТЗ 9.3 — следующий слайс этой
  линии); записи режима и решений в смарт-контракт (`requestOffer`/`approveOffer` ТЗ — ни
  одной транзакции проект не отправлял); автоодобрения по рейтингу и истории продаж в сети;
  контроля минимальной цены (ТЗ 18); срока ответа хозяина и передачи спора платформе; дела
  комплайнса под заявку (правило AT).

## Слайс EG — страны продаж, экспортный контроль, жёсткий фильтр платформы

Шипнуто 2026-12-07, следом за EF. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 9.3** «Страны продаж, санкции и товары двойного назначения»), спека
`docs/superpowers/specs/2026-12-07-wpp-export-control-countries-design.md`. Слайс EF назвал
его своим продолжением дословно. До него у предложения не было ни одного поля про страну:
продавец подключался к паспорту, и платформа не знала, куда он собирается продавать.

- **Живые адреса:** блок «Экспортный контроль» в разделе «Доступ продавцов»
  `/{locale}/cabinet/companies/[id]/products/[productId]` (у стюарда), страны и каналы в
  блоке «Моё предложение» и в заявке продавца там же, решения по странам в карточке заявки
  у производителя, раздел «Экспортный контроль и ограничения по странам» и строка
  «Продаётся в» на `/{locale}/product/[slug]`.
- **Данные:** `enum ProductExportClass`, `Product.{exportClass,exportCodes,
  exportBannedCountries[],exportReviewCountries[],exportMinAge,exportRequiresLicense,
  exportRequiresKyc,exportRequiresEndUse,exportNote}`,
  `SellerAccessRequest.{countries[],channels[],endUseNote,countryDecisions}`,
  `ProductOffer.{sellCountries[],sellChannels[],exportHoldAt,exportHoldReason}`; миграция
  `20261207200000_wpp_export_control` (аддитивная, **без бэкфилла**).
- **Три разных решения, и путать их нельзя:** платформа запрещает страну под комплексным
  эмбарго (жёстко, решение производителя её не отменяет — так в ТЗ дословно); производитель
  запрещает страну или требует согласования по каждой заявке; продавец объявляет, где и
  какими каналами продаёт. Порядок проверок в `countryVerdict` — порядок их силы.
- **Границы, которые ставит действительность, названы на экране, а не умолчаны.** Страны
  **доставки покупателя** у нас нет (решение DR о налоге по стране покупателя), поэтому
  «страна доставки одобрена» выражается тем, что есть: офлайн-канал сверяется фактом (страны
  одобренных точек), онлайн и экспорт остаются **заявлением продавца**. Платёжного шага нет
  (пункт 9 порядка ждёт эквайринга), поэтому «кнопка оплаты недоступна с причиной» — это
  «предложение не продаётся», и причина видна словами.
- **Сверки участников по спискам лиц в слайсе нет, и это решение.** Загрузчик SDN есть (CR),
  но он берёт из XML **адреса**; сверка имён требует alias'ов, правил нормализации и разбора
  ложных совпадений, а помечать живое предприятие по омониму нельзя (дословно разбор CR:
  «совпадение помечает, а не блокирует — мы не следственный орган»). Жёсткий фильтр здесь —
  **страна**: это проверяемый факт, а не догадка по имени.
- **Реестр стран эмбарго — в коде со штампом даты проверки** (`EMBARGO_CHECKED_ON`, приём
  `COUNTRY_TAX_HINTS` в DR): машинного фида, из которого выходит набор кодов ISO, нет ни у
  ЕС, ни у ООН, ни у OFAC, ни у SECO — программы публикуются прозой нормативных актов.
  **Частичные отраслевые режимы (Россия, Беларусь, Венесуэла) полным эмбарго не считаются** и
  в реестр не входят: они запрещают часть товаров, и объявить их эмбарго значило бы запретить
  продажу хлеба. Рядом сказано, что правовую схему согласует юрист — открытый вопрос ТЗ.
- **Коды списков (ЕС 2021/821, ECCN, SECO) — строка без проверки по реестру** (разборы DR о
  ставках налога и BN о синтаксисе OSM): своя таблица кодов отстала бы в тот же месяц, а
  частичная проверка отвергала бы верный код. Своего хранилища документов по странам не
  заводим: у паспорта блок документов уже есть (BB), экспортная лицензия — его документ.
- **Страна «с согласованием» требует решения даже в открытом режиме** (так в ТЗ: «где каждая
  заявка рассматривается вручную»), иначе режим доступа EF отменял бы экспортный блок.
  **Страна разом в «запрещённых» и «с согласованием» отвергается вслух**: это два разных
  ответа на один вопрос, и молча выбрать один значило бы решить за производителя.
- **Пустой список стран у предложения читается как страна предприятия, а не «везде»**
  (`effectiveSellCountries`): требовать страны задним числом значило бы погасить живые
  предложения, заведённые до слайса. Страны вывести не удалось вовсе — **не гасим**: это
  молчание данных, а не запрет (прецедент «не проверено» вместо «не сходится» в CR).
- **Гаснет третья свёртка** `ProductOffer.exportHoldAt` — дословно приём `recallHoldAt` (DV)
  и `accessRevokedAt` (EF): `offerVisible` осталась чистой, поле в типе **обязательное**
  (забытый `select` падает на сборке, а не тихо пропускает запрещённую продажу на витрину), а
  `SELLABLE_OFFER` закрыл все четырнадцать выборок разом. **Разрешена часть стран —
  предложение живёт**, и покупателю названы страны: гасить из-за одной запрещённой значило бы
  отнять торговлю там, где она законна.
- **У значения один автор** (`src/lib/export-control/apply.ts`): его зовут запись
  предложения, правка экспортного блока, решение по заявке, отзыв и возврат разрешения,
  **применение массовой загрузки DU** (иначе правило обходится файлом — дефект DV) и ночной
  прогон. Прогон `15 6 * * *` нужен затем, что меняется то, чего действие не видит: страна
  предприятия, реестр эмбарго, срок разрешения; весть продавцу и стюарду — **только на смену
  состояния** (письмо на каждый прогон было бы спамом, правила BG и BP).
- **Правка решений по странам у уже решённой заявки — своё действие** (ТЗ: «в разрезе стран:
  по каждой — одобрить, одобрить с условиями, отклонить»): производитель передумал по одной
  стране, и это не новая заявка и не отзыв разрешения целиком. Снятие последней разрешённой
  страны разрешения **не отзывает** — предложение гаснет фильтром с причиной, а отзыв это
  отдельное решение и отдельная кнопка. **Одобрение заявки, в которой названы страны, требует
  хотя бы одной одобренной** (`countries_undecided`): иначе «одобрено» не даёт продавцу
  ничего. Страна без решения остаётся **не решённой** — молча записать «да» значило бы решить
  за производителя (правило листа проверок AP).
- **Ограничения покупателя (возраст, лицензия, KYC, конечное использование) — объявление, а не
  действие**, и это сказано на экране: покупателя на платёжном шаге у нас нет. Единственное,
  что работает действием, — заявление о конечном использовании: его требует форма заявки
  (`end_use_required`), потому что это форма производителя, а не наша любезность.
- **Выбор стран — один компонент на обе стороны** (`src/components/common/country-picker.tsx`):
  страна под эмбарго там, где её всё равно отвергнет действие, **не предлагается вовсе**
  (правило BI), поиск по имени и коду, чипы 44 px.
- **Два дефекта, которые поймал только живой прогон, оба починены:** подпись строки стран у
  продавца на карточке товара выходила **ключом** (`PRODUCTS.WHERETOBUY.SELLCOUNTRIES: Czechia`)
  — перевод лёг в `products.sellCountries`, а компонент читает область `products.whereToBuy`
  (ровно болезнь «ключ на экране» из DG и DJ); и строка о погасшем предложении вышла
  **по-английски** — прогон переводов пропустил один длинный ключ, пришлось удалить его из
  локалей и повторить (находка BQ). Там же нашёлся пробел объёма: действие правки решений по
  странам было написано, а **двери к нему в экране не было** — обратная сторона правила BI.
- **Живой прогон 7 декабря** (временные производитель в AT и продавец в CZ, опубликованный
  паспорт в режиме «по заявке» — `scripts/eg-live-seed.ts` / `eg-live-clean.ts`, всё убрано
  за собой; настоящий браузер с настоящими сеансами, 280/320/390 px по-русски через живой
  домен): страна в двух списках отвергнута вслух; блок сохранён (двойное назначение, коды
  `5A002.a.1 / ECCN 5A002`, запрет DE, согласование TR, возраст 18, KYC, конечное
  использование) и покупателю виден целиком; продавец до заявки прочёл запреты производителя;
  заявка без заявления о конечном использовании отвергнута, с заявлением принята; производитель
  увидел заявку **в разрезе стран** с каналами и заявлением, одобрение без решения по стране
  отвергнуто вслух, CZ разрешена и TR отклонена; цена встала на витрину со строкой «Продаётся
  в: Czechia»; продавец оставил только TR — предложение погасло, причина видна ему словами, у
  покупателя «никто ещё это не продаёт»; производитель разрешил TR — предложение вернулось со
  строкой «Продаётся в: Türkiye»; Иран в выборе стран не предлагается (0 кнопок); расчёт
  свёртки прошёл семь состояний прямым прогоном (нет разрешения → одобрено → запрет
  производителя → одна разрешённая из трёх → только «с согласованием» → страна продавца под
  эмбарго → возврат), прогон воркера сам снял свёртку (`1 checked, 0 held, 1 lifted`); журнал
  прочитался рассказом (`EXPORT_CONTROL_SET → SELLER_ACCESS_REQUESTED → SELLER_ACCESS_APPROVED
  → OFFER_SAVED → SELLER_COUNTRIES_DECIDED`); горизонтальной прокрутки нет на 280/320/390 px,
  `tests/e2e/cabinet-no-hscroll.spec.ts` зелёный, 340 файлов тестов и 4298 проверок зелёные.
- **Проверено перед выкладкой отдельно:** расчёт свёртки прогнан **по всем живым предложениям
  прода** — ни одно не гаснет; живых предложений в базе ровно одно (временное), у залистованных
  предприятий предложений нет вовсе с уборки CS.
- **Чего в слайсе нет намеренно:** сверки участников по спискам лиц; страны доставки покупателя
  и проверки на платёжном шаге; записи разрешений по странам в смарт-контракт (ни одной
  транзакции проект не отправлял); проверки возраста и KYC покупателя действием; реестра кодов
  двойного назначения; региональных наборов («ЕС», «ЕАЭС») — страны перечисляются поштучно, а
  набор был бы нашим толкованием решения производителя.

## Слайс EH — запрещённые и ограниченные товары, жалобы и нарушения

Шипнуто 2026-12-07, следом за EG. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 12.4**), спека `docs/superpowers/specs/2026-12-07-wpp-restricted-goods-design.md`.
Самый ранний по номеру незакрытый раздел, не ждущий чужой службы.

- **Живые адреса:** раздел «Группы ограничений» в форме паспорта и на шаге «Основное»
  мастера, блок «Группы ограничений» на `/{locale}/product/[slug]`, возрастная заслонка
  там же, строка «Ваша цена скрыта» в блоке «Моё предложение», плитка «Снято надзором» и
  громкая строка порога на `/{locale}/admin/companies/[id]`.
- **Данные:** `Product.restrictions String[]`, `ProductOffer.{licenseHoldAt,
  licenseHoldReason}`; миграция `20261207230000_wpp_restricted_goods` (аддитивная, без
  бэкфилла). Колонка **nullable и без default**, как все прочие скалярные списки проекта:
  Prisma 5 пишет туда NULL и читает его как пустой массив, а `NOT NULL` без default ронял
  `product.create()` (`P2011`) — поймано живым посевом.
- **Запрещённое мы не ищем — мы его не публикуем.** Признак группы это **заявление
  автора**, которое спрашивается вслух, а не наша догадка по словам описания: своего
  распознавателя не заводим, ложный запрет хуже пропущенного паспорта (дословно разбор DQ
  о собственном списке слов). Три стороны уже есть и не дублируются: автор отмечает
  плитками, ИИ-проверка DQ подсказывает замечанием (у неё появилось поле `restrictions` —
  ровно пример ТЗ 13.1 «похоже на товар с возрастным ограничением»), модератор снимает
  паспорт кнопкой. Реестр в коде (`src/lib/products/restrictions.ts`): четыре запрещённые
  группы и три ограниченные — дословно те, что называет ТЗ; пятой «на всякий случай» не
  заводим (правило BE).
- **Запрещённая группа держит публикацию** (`restricted_banned`, кнопка гаснет **со
  словами** — правило BG), а у уже опубликованного паспорта **снимает его с витрины тем
  же действием**. Это отход от AR («снимает только человек») и DV («торговлю гасит только
  живой отзыв партии»), и он сознательный: автор сам сообщил, что товар запрещён, и
  оставить его на витрине значило бы торговать запрещённым по собственному признанию
  продавца. Снятие ложится в аудит (`SUSPEND_PRODUCT`, `bySeller: true`) и звонит
  модератору; вернуть паспорт может только он. **Следствие, которое поймал прогон:** у
  снятого паспорта правка закрыта (правило BB), то есть продавец свою же отметку снять
  уже не может — дальше решает платформа.
- **Возраст: заслонка, а не проверка.** Даты рождения в проекте нет ни одним полем, и
  заводить её ради заслонки нельзя — за ней стоял бы документ, которого мы не видим.
  Поэтому самоподтверждение, и это сказано на экране словами. Порог — `max(порог групп,
  exportMinAge)`: заявление производителя (EG) сильнее общего минимума 18; своей таблицы
  порогов по странам не держим (разборы BN и DR). Заслонка **серверная** (страница уже
  `force-dynamic`), поэтому до подтверждения содержимое не отдаётся вовсе; cookie хранит
  подтверждённый возраст, и 18+ не снимает заслонку 21+.
- **Лицензия продавца — четвёртая свёртка предложения** (`licenseHoldAt`, дословно приём
  `recallHoldAt` DV, `accessRevokedAt` EF и `exportHoldAt` EG): ограниченная группа у
  паспорта плюс ни одной **опубликованной** бумаги рубрики «лицензия» у предприятия (BV) —
  предложение не продаётся. `offerVisible` осталась чистой, `SELLABLE_OFFER` её ускоряет,
  поле в типе **обязательное** — забытый `select` падает на сборке, а не тихо пропускает
  продажу алкоголя без лицензии на витрину. Автор значения один
  (`src/lib/products/license-hold.ts`), и его зовут запись предложения, правка признаков,
  правка бумаг предприятия (публикация, снятие, правка рубрики, удаление), применение
  массовой загрузки DU (иначе правило обходится файлом — дефект DV) и ночной прогон EG
  (один проход, два расчёта, свои счётчики в логе). Своей проверки лицензии по
  государственному реестру нет, и это сказано: бумага — заявление продавца, судит его
  модератор и жалоба (разборы BV и DR).
- **Жалоба: автор узнаёт и отвечает в нитке дела.** До слайса дело заводилось молча.
  Теперь стюард паспорта получает весть на языке **своего** кабинета со ссылкой в
  `/cabinet/cases/[id]`, где ответ уже построен (AO), и **один раз на дело** — десять
  вестей об одной жалобе это спам (правила BG, BP, BQ). У бесхозного паспорта адресата
  нет, и это честно: дело ведёт сотрудник сам.
- **Повторные нарушения — число, а не автоматика.** Рейтинга предприятия в данных нет
  (записано в EF), значит «снижать рейтинг» нечему; блокировку принимает человек
  (правило AR). Модератору показывается, сколько объектов предприятия **сейчас снято
  надзором** за полгода (`src/lib/compliance/strikes.ts`), и при пороге 3 — громкая
  строка. Возврат объекта из счёта уходит: возврат и означает «нарушения не было». Своей
  таблицы не заводим — факты уже лежат в `suspendedAt` (приём AQ).
- **Слова, выправленные живым прогоном:** раздел назывался в форме «Группы с
  ограничениями», а на карточке «Ограниченные группы» (одна вещь двумя именами — болезнь
  BQ); `strike` прогон переводов дал «страйк» — спортивный жаргон; громкая строка порога
  переписана без согласования чисел («объектов: 3»), потому что ICU-множественное прогон
  не осиливает (находки BD, BQ, BX); причина снятия писалась служебным кодом и стала
  фразой (по-английски, как все служебные тексты сотруднику — прецедент AO). Пары
  добавлены в глоссарий `scripts/translate-messages.ts`.
- **Живой прогон 7 декабря** (временные продавец, покупатель и модератор очереди
  `products`, своё предприятие **без лицензии**, опубликованный паспорт с ценой и
  черновик — `scripts/eh-live-seed.ts` / `eh-live-clean.ts`, всё убрано за собой;
  настоящий браузер с настоящими сеансами, 280/320/390 px по-русски через живой домен):
  отметка «Алкоголь» дала предупреждение о лицензии и погасила предложение
  (`licenseHoldAt`, `no_license`), гостю цена исчезла; возрастная заслонка «18+» закрыла
  страницу целиком, подтверждение её сняло и поставило cookie; публикация бумаги
  «Лицензия» вернула цену **тем же нажатием**, снятие бумаги погасило снова и показало
  продавцу «Ваша цена скрыта… Добавить документ лицензии»; «Оружие» у черновика погасило
  подпись со словами «Отмечена запрещённая группа — публикация невозможна»;
  «Контрафактные товары» у опубликованного паспорта сняли его с витрины (гостю 404),
  записали аудит `SUSPEND_PRODUCT` с `bySeller: true` и позвали четырёх сотрудников;
  модератор увидел причину и вернул паспорт кнопкой; жалоба покупателя завела дело
  `Reports: …` с заявителем-владельцем, и три вести (`reported`, `license_hold`,
  `license_hold_lifted`) читаются по-русски; на экране надзора «Снято надзором: 3» и
  громкая строка порога; горизонтальной прокрутки нет на 280/320/390 px.
- **Чего в слайсе нет намеренно:** своего распознавателя запрещённого по тексту и фото;
  проверки лицензии по государственному реестру и возраста по документу; порогов и
  перечня лицензируемого **по странам** (ТЗ 17 — страновые профили, свой слайс);
  снижения рейтинга и автоматической блокировки предприятия; жалобы на предложение
  отдельно от паспорта; проверки возраста при записи на занятие и у абонемента (возраст
  относится к вещи, заслонка стоит на её карточке).

## Слайс EI — цены и условия предложения по странам

Шипнуто 2026-12-07, следом за EH. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 12.5**), спека `docs/superpowers/specs/2026-12-07-wpp-country-terms-design.md`.
Следующий по порядку раздел, не ждущий чужой службы. До него у предложения было **одно**
число цены на все страны продаж: EG научил продавца объявлять страны и получать
разрешение по каждой, а условия остались общими — продавец, торгующий в Австрии и Чехии,
обязан был назвать одну цену и одну ставку налога на обе при ставках НДС 20 % и 21 %, то
есть в одной из стран цена обещана неверно.

- **Живые адреса:** раздел «Условия по странам» в блоке «Моё предложение»
  (`/{locale}/cabinet/companies/[id]/products/[productId]`), переключатель страны и строки
  доставки/возврата в разделе «Где купить» на `/{locale}/product/[slug]` (`?country=XX`),
  цены по стране полки в `/{locale}/cabinet/companies/[id]/sales`.
- **Данные:** `OfferCountryTerms` (@@unique offerId+country: цена с валютой, ставка налога,
  ставка кэшбэка, срок и способы доставки, срок и условия возврата); миграция
  `20261207230000_wpp_offer_country_terms` (аддитивная, **без бэкфилла** — условий по
  странам не было, и приписать их задним числом значило бы придумать факт).
- **Переопределение, а не замена.** Пустое поле строки означает «как у предложения», а не
  ноль (прецеденты BD и DJ), поэтому строка хранит только названное; строка без единого
  поля отвергается вслух (`terms_empty`) — она ничего не меняет, а на экране читалась бы
  как «тут условия особые». **Цена и валюта — вместе:** цена без валюты это число
  неизвестно в чём.
- **Монету по стране не задаём.** ТЗ называет «цена и монета», но монеты карточки называет
  **служба оплаты магазина** (решение владельца 6 декабря, DW): свой набор по стране был бы
  нашим обещанием вместо чужого факта. Валюта — тот же список шести фиатных, что у базовой
  цены; CZK в нём нет, и расширение — решение владельца.
- **Лестница кэшбэка не раздваивается:** страна подменяет **первую ступень** («ставка
  предложения»), дальше работает та же `effectiveCashback` (товар → категория →
  предприятие, BD). Второго источника не заводим — страна названа отдельной строкой.
- **Возврат: страна сильнее предприятия.** Возврат продавца в предложении ТЗ просит в 12.6
  (следующий слайс), поэтому лестница пока двухступенчатая (страна → предприятие) и
  продолжаемая; выключатель публичности политики (BU/BW) остаётся главнее всего.
- **Доставки как модели нет, и это сказано словами:** заказа и доставки в проекте не
  существует ни одной строкой (решение BC), поэтому срок в днях и способы — **заявление
  продавца**, и рядом стоит строка «доставку организует продавец, вне платформы». Базы у
  доставки нет: она принадлежит стране по построению.
- **Страна покупателя — его выбор, а не наша догадка.** Гео-IP базы нет, страны доставки в
  данных нет (DR, EG), язык страной не является («en» — где?). Переключатель ставит cookie
  (`trn_country`, год; cookie из серверного компонента Next не выставить — приём заслонки
  EH), умолчание выводится: cookie → первая страна **ведущего** предложения → страна его
  предприятия → ничего. Переключатель рисуется только при двух и более странах (правило DY
  «кнопка-одиночка ничего не переключает»).
- **Продавец, не продающий в выбранную страну, помечается строкой, а не скрывается**
  (страны — заявление продавца EG, а пустой раздел читался бы как «никто не продаёт»);
  продающие идут первыми (`orderByCountry`, устойчиво), и это сильнее порядка по цене —
  живой прогон проверил на соседе с ценой 5 € против наших 19,50 £.
- **Касса продаёт по условиям страны полки**, иначе витрина обещает одну цену, а чек
  печатает другую (разбор BC). Страна берётся у самой полки (`Warehouse.countryCode`),
  иначе у её точки, иначе у предприятия. Правило одно: **сервер** считает карту «страна →
  цена, ставка налога, действующая ставка кэшбэка» (лестницу BD в браузере не
  воспроизвести), браузер по выбранной кассиром полке выбирает из неё, а запись делает та
  же `readTillProducts` со `warehouseId` — расхождения нет по построению. Снимки чека
  (CK/DR) страновыми условиями задним числом не меняются: живой прогон снял условия после
  продажи, и чек остался на 22,50 € с налогом 19 %.
- **Условия заводятся только для объявленной страны** (`country_not_offered`), а страна под
  эмбарго и запрещённая производителем в выборе **не предлагаются** — действие их всё равно
  не исполнит (правило BI); страна «без разрешения» остаётся: разрешение бывает выдано, и
  условия пригодятся в тот же день.
- **Пять дефектов, которые поймал только живой прогон, все починены:** переключатель страны
  **отключался навсегда** (свой флаг «занято» не сбрасывался после `router.refresh()` →
  `useTransition`); три падежа («для Великобритания», «цена для Великобритания», «не
  продаёт в Великобритания») — фразы перестроены так, что падеж подстановки не нужен (приём
  DB); **названия стран на одном экране расходились** (кнопки по-русски, строка «Продаётся
  в» английскими именами из `COUNTRIES`) — теперь оба места и кабинет зовут страну одним
  словом на языке страницы (болезнь BQ); отказ формы печатался **внизу раздела**, то есть
  на телефоне за краем экрана (дословно дефект CL) — перенесён к нажатой кнопке; «3 дней»
  не согласуется ни в одном языке (ICU-множественное прогон переводов не осиливает —
  находки BD, BQ, BX), срок стал сокращением «3 дн.».
- **Дыра, которую видно только живьём:** продавец сузил страны продаж **после** того, как
  завёл условия, — строка осталась висячей, невидимой и неудаляемой. Теперь такая страна
  показывается с честной строкой «вы больше не продаёте в эту страну, эти условия не
  применяются» и **одной** кнопкой — снять (правка там запрещена по построению, и кнопка
  сохранения была бы обманкой).
- **Живой прогон 7 декабря** (временные продавец из Австрии со странами AT/DE/GB,
  сосед-конкурент из Германии, покупатель и кладовщик без права на цену; своё предприятие с
  двумя точками и двумя полками в разных странах — `scripts/ei-live-seed.ts` /
  `ei-live-clean.ts`, всё убрано за собой; настоящий браузер с настоящими сеансами,
  280/320/390 px по-русски через живой домен): пустые условия и ставка 500 % отвергнуты
  вслух; DE завелась с ценой 22,50 €, налогом 19 %, кэшбэком 5 %, доставкой «3 дн. · DHL,
  Hermes» и возвратом 30 дней, GB — ценой 19,50 £; на карточке покупателя переключатель
  трёх стран, умолчание AT (цена 20 € и кэшбэк 3 %), DE — 22,50 € с доставкой и возвратом,
  GB — 19,50 £, а сосед в GB ушёл вниз со строкой «Не продаёт в выбранную страну —
  Великобритания» **несмотря на цену 5 €**; в кассе полка Вены дала 20 € и налог 20 %,
  полка Мюнхена — 22,50 € и 19 %, предпросмотр «налог включён 3,59 €, кэшбэк 1,13 €», чек
  № 1 записан этими же числами и товар ушёл с полки Мюнхена (10 → 9); снятие условий
  вернуло 20 € и 3 %; кладовщик без права `pricing` раздела не видит вовсе; журнал
  прочитался рассказом («Условия по странам предложения обновлены · eilive-tea · DE»), а не
  кодами; `tests/e2e/cabinet-no-hscroll.spec.ts` расширен (у e2e появились предложение со
  странами и **раскрытая** карточка условий — свёрнутую мерить бессмысленно, дословно
  находка CC) и зелёный на 280/320/390 px.
- **Чего в слайсе нет намеренно:** монеты и курса по стране; модели доставки и расчёта
  стоимости по адресу; гарантии производителя и возврата продавца в предложении (ТЗ 12.6 —
  следующий слайс); определения страны покупателя по IP; страновых условий в массовой
  загрузке DU и в открытом API CL (столбцы файла — один набор условий, и приписать их
  стране значило бы угадать, какой); разных единиц измерения по стране; запрета продажи при
  отсутствии условий страны.
- **Воркер не перезапускался намеренно:** `src/lib/products/country-terms.ts`,
  `offers-read.ts` и `src/lib/sales/read.ts` он не импортирует (проверено обходом импортов),
  новых прогонов слайс не заводит.

## Слайс EJ — гарантия, возврат и перенос записи

Шипнуто 2026-12-07, следом за EI. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 12.6**), спека `docs/superpowers/specs/2026-12-07-wpp-warranty-returns-reschedule-design.md`.
Следующий по порядку раздел, не ждущий чужой службы. До него гарантии в проекте не было
**ни одной строкой**: возврат жил у предприятия (BN) и по стране (EI), а уровня
предложения не было — EI это и записал как свой долг.

- **Живые адреса:** раздел «Гарантия производителя» на `/{locale}/product/[slug]` и
  строка «Гарантия» у продавца в «Где купить»; секция гарантии в форме паспорта и на шаге
  «Основное» мастера; блок «Ваша гарантия и возвраты» и поле «Если вы отмените занятие
  сами» в блоке «Моё предложение»; поля гарантии в «Условиях по странам»; кнопка
  «Перенести на другое занятие» в `/{locale}/cabinet/classes`.
- **Данные:** `Product.{warrantyMonths,warrantyTerms}`,
  `ProductOffer.{warrantyMonths,warrantyTerms,returnDays,returnPolicy,providerCancelTerms}`,
  `OfferCountryTerms.{warrantyMonths,warrantyTerms}`, `ClassBooking.{movedFromSlotId,movedAt}`;
  миграция `20261207230000_wpp_warranty_returns` (аддитивная, **без бэкфилла**: гарантий не
  было, и приписать их задним числом значило бы придумать факт — прецеденты AR, DR, DV).
- **Гарантия — два разных утверждения, и смешивать их нельзя.** Производитель обещает за
  вещь (одна на паспорт), продавец — за свою продажу (у двадцати продавцов одной вещи она
  разная), и на карточке стоят **обе** (дословно ТЗ). Срок в **месяцах**, возврат в **днях**:
  мир меряет их разными единицами, и общей у них нет.
- **Гарантия производителя лежит в блоке `general`** (ED), а не `description`: правку
  доверяем тому же, кому доверены название, категория и группа ограничений (EH) —
  товароведу с открытым «описанием» срок гарантии не принадлежит. Вариант наследует её от
  модели чтением (`inheritProduct`, DT): у футболки размера M гарантия модели.
- **Гарантия по стране — по той же причине, что возврат (EI):** законные сроки различаются
  (ЕС два года, Великобритания шесть лет), и одно число на все страны было бы обещанием,
  неверным в одной из них. Срок и условия берутся **парой со своего уровня**: страна,
  назвавшая 24 месяца без слов, не тащит за собой слова общего обещания — иначе выйдет
  число под одни условия со словами, писанными под другие.
- **Лестница возврата достроена, как обещал EI:** страна → предложение → предприятие;
  уровень считается названным, если на нём есть **хотя бы одно** из двух полей (назвавший
  «30 дней» без условий обещает тридцать дней, а не условия предприятия). Гарантия — две
  ступени (страна → предложение), и гарантия производителя рядом, ничего не переопределяя.
- **Выключателя публичности у гарантии нет.** Выключатель BW/BU гасит «политику возврата» —
  обещание о деньгах; гарантия производителя это **факт о вещи**, который ТЗ требует
  показывать, а гарантия, которой продавец не даёт, выражается пустым полем (правило BD
  «пустое поле снимает ставку, а не пишет ноль»). Ноль месяцев и ноль дней отвергаются
  **вслух**: «ноль» и «не названо» — разные утверждения.
- **Удержание числом не считаем и не показываем.** ТЗ просит «удержание при поздней отмене
  и неявке», но удержание — деньги, а платежа по позиции нет ни одного (CK, BD, EA).
  Пометки `lateCancel` и `NO_SHOW` уже есть, условия продавец пишет словами в правилах
  отмены — второго текстового поля под то же не заводим.
- **Правила при отмене исполнителем — своё поле** (`providerCancelTerms`): в `cancelPolicy`
  лежат правила для отменяющего **покупателя**, здесь — обязательство отменяющего
  **продавца**, и смешать их значило бы смешать две стороны. Видно до записи (публичное
  расписание) и в момент, когда занятие сняли (кабинет записавшегося, рядом с причиной).
- **Перенос записи — отмена без потери места, и это половинная отмена решения DI.** Разбор
  DI («отмена и новая запись делают то же») верен для продавца, правящего слот, и неверен
  для покупателя: отмена позже срока ложится снимком `lateCancel`, а перенос сохраняет
  запись, билет и списанное посещение абонемента. Правила: **только пока отмена
  своевременна** (это и есть удержание при поздней отмене, выраженное без денег — поздно,
  значит выбирай между приходом и поздней отменой; своего срока переноса не заводим, второе
  число рядом с первым разошлось бы), **один раз на запись** (иначе место гуляет по
  расписанию и продавец не может планировать зал), только в живое будущее занятие **того же
  предложения** со свободным местом. Билет **не перевыпускается** (та же запись, и снимок
  экрана, сделанный до подвала без сети, обязан работать — правило DJ), посещение
  абонемента не возвращается и не списывается повторно, а ссылка на занятие в его истории
  переезжает на новое; место старого занятия уходит первому в листе ожидания **тем же**
  `handoffSeat` (EA), и штамп напоминания снимается — о перенесённом занятии надо сказать
  заново (DZ). Цели читаются **одним** запросом на всю страницу и только у записей, которым
  перенос разрешён (дефект производительности AD).
- **Возврат денег идёт через эквайринг, и это сказано словами:** ни возврата, ни частичного
  возврата в проекте нет (CK), и строка на экране называет это прямо (правило BN).
- **Дефект, который поймал только живой прогон:** при поздней отмене кнопка переноса
  исчезала **без объяснения** — человек видел «отменять поздно» и не понимал, куда девался
  перенос (дословно дефект BG о погасшей кнопке рассылки). Появилась своя строка. Там же
  подсказка страновых условий называла только доставку и возвраты, хотя гарантия теперь
  тоже там (болезнь BQ), а «{days} дней» и «{months} месяцев» не согласуются ни в одном
  языке — стали сокращениями «дн.» и «мес.» (ICU-множественное прогон переводов не
  осиливает — находки BD, BQ, BX; заодно починено старое «{days} дней» из BN).
- **Живой прогон 7 декабря** (временные продавец и покупатель, своё предприятие, паспорт
  товара с гарантией производителя, предложение со своей гарантией и возвратом, страновые
  условия Германии, занятие с тремя слотами и записью — `scripts/ej-live-seed.ts` /
  `ej-live-clean.ts`, всё убрано за собой; настоящий браузер с настоящими сеансами, 390 px
  по-русски через живой домен): на карточке обе гарантии рядом (производитель 24 → 36 мес
  правкой из кабинета, продавец 36 → 48 мес), в Австрии возврат 30 дн (ступень предложения,
  до слайса было бы 14 дн предприятия), в Германии страна перебила обе — 24 мес и 14 дн
  **без слов** общего обещания; «0» отвергнут вслух и в предложении
  («Введите гарантию целым числом месяцев (1–600)…»), и в страновых условиях; сводка страны
  читается «возврат 14 дн · гарантия 24 мес»; история паспорта — «Гарантия, месяцев» словами,
  а не кодом; перенос записи с 10.12 на 12.12 сохранил билет (`ticketHash` тот же), счётчики
  слотов сошлись (1 → 0 и 0 → 1), `remindedAt` сброшен, и кнопки второго переноса нет вовсе
  со строкой «запись можно перенести один раз»; заполненный слот (1 из 1) в целях не
  предлагается — остался один вариант; при занятии через три часа и сроке 24 ч кнопки
  переноса нет и это объяснено строкой; отмена занятия продавцом с причиной показала
  покупателю и причину, и обещание продавца; прокрутки вбок нет на 280/320/390 px
  (`cabinet-no-hscroll` и `product-no-hscroll` зелёные), 343 файла тестов и 4354 проверки
  зелёные.
- **Воркер не перезапускался намеренно:** `src/lib/products/warranty.ts`, `country-terms.ts`,
  `offers-rules.ts` и `classes/read.ts` он не импортирует (проверено обходом импортов), новых
  прогонов слайс не заводит.
- **Чего в слайсе нет намеренно:** возврата денег и частичного возврата (эквайринг); числа
  удержания и штрафа; гарантийных заявок и сервисных центров (своя модель с перепиской —
  раздел 12.6 её не просит); страновых **законных** сроков как справочника платформы (ТЗ 17,
  и реестр ставок DR уже показал, что такая таблица отстаёт в тот же месяц); переноса записи
  продавцом за покупателя (у слота есть отмена с причиной — DI); второго срока «перенос
  разрешён до N часов»; гарантии в чеке кассы.

## Слайс EK — права на медиа: согласие при загрузке и жалоба правообладателя

Шипнуто 2026-12-07, следом за EJ. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 12.7**), спека `docs/superpowers/specs/2026-12-07-wpp-media-rights-design.md`.
Следующий по порядку раздел, не ждущий чужой службы.

- **Живые адреса:** `/{locale}/media-claim` (форма; `?a=` подставляет адрес материала),
  ссылка «Права на медиа» в подвале и ссылка под кадром на `/{locale}/product/[slug]` и
  `/{locale}/ad/[id]`; очередь `mediaClaims` (⚖️) в `/{locale}/admin/queues`, раздел
  «Материал» в `/{locale}/admin/cases/[id]`; `POST /api/media-claim`,
  `GET /api/media-quarantine/[claimId]`.
- **Данные:** `MediaAsset` (путь @unique, вид, поверхность, загрузивший, версия согласия,
  `heldAt`), `MediaClaim` (заявитель, основание, довод, подпись, снимок убранных ссылок,
  путь в карантине, решение), четыре enum, виды события `MEDIA_HELD`/`MEDIA_RESTORED`,
  вид звонка `MEDIA_CLAIMED`, коды аудита `APPROVE_MEDIA_CLAIM`/`REJECT_MEDIA_CLAIM`;
  миграции `20261207233000_wpp_media_rights` и `…234000_wpp_media_case_events`.
- **Согласие спрашивается в двери загрузки и пишется на файл, а не на форму объекта:**
  кадры приходят раньше записи (мини-паспорт DN грузит их до объявления, мастер DK — до
  паспорта). Шесть дверей (паспорт, фото отзыва, мини-паспорт, кадры рекламы, своя
  озвучка, видео урока) требуют флаг прав и заводят строку реестра; нет флага —
  `rights_required` (правило BE: забытый вызов должен падать, а не грузить молча).
  Граница — `tests/media-consent-doors.test.ts`.
- **Текст согласия живёт в самой галочке** (решение DH: страницы правил в проекте нет, и
  ссылка на неё была бы обманкой), версия пишется (`media-1`) — чтобы будущая страница
  могла сослаться на то, с чем человек согласился. Галочка одна на форму, а не у каждого
  поля: форма и есть один сеанс загрузки.
- **Материал скрывается по первой жалобе — сознательный отход от AQ и DM.** AQ не снимает
  точку по одной жалобе («конкурент закроет любой магазин одним нажатием»), DM не гасит
  отзыв («скрытие по слову заинтересованной стороны было бы цензурой»). Права на медиа
  отличаются тем, что **держать чужой материал — риск самой платформы**, а цена ошибки
  несимметрична: неверное скрытие стоит одного снимка на срок до трёх рабочих дней и
  обратимо, неверное удержание — продолжающееся нарушение чужого права нашими руками. На
  этой несимметрии стоит мировая практика notice-and-takedown, и ТЗ просит ровно её.
  Охранников четыре, и каждый бьёт по своему пути: заявление с именем, связью, доводом и
  **подписью**; капча анонимному (AR); не чаще одной жалобы на материал с адреса и пяти в
  сутки; **уже скрытый материал второй жалобы не принимает** (`already_held`).
- **Скрытие — снятие ссылки у объекта плюс карантин файла, а не фильтр при чтении.** Медиа
  читают десятки мест (страница паспорта, карточка каталога, баннер, витрина, превью для
  соцсетей, фид карты, галерея отзывов, уроки курса), и фильтр в каждом означал бы забытую
  поверхность — ровно тот дефект, который живой прогон BX нашёл у двух сборок одной
  витрины. Поэтому у скрытия один автор (`src/lib/media/refs.ts` + `quarantine.ts`) и два
  следствия: ссылка убирается (снимок с номером места лежит в жалобе — возврат точный,
  приём `pendingPayload` CC), файл уезжает из корня выдачи. Второе нужно не для вида:
  прямой адрес знают те, кто материал уже видел, а отдаёт файл nginx, который о базе не
  знает. **Корень карантина — `MEDIA_QUARANTINE_ROOT` (`/var/www/trientes-private/quarantine`);
  при переносе на другую машину каталог надо воссоздать.**
- **Девять мест ссылок** покрыты одним модулем: кадры и видео паспорта, озвучка (строка
  удаляется и воссоздаётся — у неё `url` обязателен), фото отзыва, кадры и видео
  мини-паспорта, кадры рекламы, её озвучка, видео урока. Поиск по тексту JSON
  (`::text LIKE`) — имена файлов одной длины, одно не бывает концом другого, окончательно
  сверяет код. У рекламы снятие кадра **пересчитывает обложку** из первого оставшегося
  (`parseAdInput` — тот же автор значения), а материал без единого кадра уходит в
  **архив**: показывать его нечем, и это обратимо.
- **Паспорт с публикации не снимается:** скрытый кадр опускает уровень (DG) и оставляет
  карточку без картинки — честное следствие, а не вторая кара. Снять паспорт целиком может
  только модератор своей кнопкой (EH).
- **Своя очередь `mediaClaims`, а не строка в `products`** (мотив AS): посмотреть спорный
  кадр и прочесть довод о правах можно поручить человеку, которому незачем видеть
  KYB-документы. Срок — **3 рабочих дня**, самый короткий из принятых: пока дело открыто,
  материал скрыт, и длинный срок наказывал бы правого. Лист из пяти пунктов, обязательны
  три; ответ загрузившего **необязателен** — он мог промолчать, и молчание решения не
  держит.
- **Модератор смотрит тот самый материал** — из карантина через свой маршрут с проверкой
  права (приём вложений AO): по обычному адресу файла больше нет, иначе «скрыт» не значило
  бы ничего.
- **Заявителю жалобы мы не пишем** (дословно AQ: «с жалобщиком переписки нет»): адрес он
  называет сам, проверить его нечем, а письмо на непроверенный адрес — спам с того домена,
  которым мы пишем настоящим заявителям (BG, AT). На форме это сказано словами. А
  **загрузивший** узнаёт трижды: материал скрыт (со ссылкой в нитку дела, где ответ и
  построен — AO), жалоба подтверждена (с причиной), жалоба отклонена.
- **Логотипы, аватары и фото точек в слайс не входят:** жалоба на логотип — спор о знаке
  предприятия, а не о файле, и она идёт жалобой на сам объект (AQ для точки, BB/EH для
  паспорта) с надзором AR в конце. Покрыты три корня загруженного участниками публичного
  медиа: `/uploads/products/`, `/uploads/ads/`, `/course-media/`.
- **Реестр не знает материала, загруженного до слайса, и жалоба всё равно принимается:**
  задним числом согласие не приписываем (прецеденты AR, DR, DV), у такого файла нет
  загрузившего, и у дела нет заявителя (как у бесхозного паспорта в BB).
- **Адрес материала разбирается парсером адресов** (правило CP): «начинается на
  https://trientes.org/uploads/» читает `https://trientes.org@evil.example/uploads/x.jpg`
  как наш адрес, а `URL` — как логин на чужом хосте. Подпись ссылки урока (`?md5=`)
  отбрасывается: материал — файл, а не ссылка на него.
- **Три дефекта, которые поймал только живой прогон, все починены:** длинный путь файла в
  разделе «Форма заявки» и длинное имя файла в заголовке дела растягивали страницу
  **на 92 px** (замер на 390 px) — перенос по знакам, а не прокрутка вбок; и словарь слов
  отказа решения перечислялся руками, из-за чего `reason_required` показывался как «не
  удалось сохранить» (дефект, который AS чинил однажды, — теперь словарь берётся из
  переводов целиком, и забытый код невозможен). Там же решено, что **подтверждение жалобы
  требует причины**: её читает загрузивший, и это единственное, что он может прочесть.
- **Русские слова:** «rights claim» — **жалоба правообладателя**, а не «претензия» (жалобой
  в проекте зовётся и жалоба на точку AQ, и на паспорт EH, и на отзыв DM; два слова на одну
  вещь — болезнь BQ). Пара добавлена в глоссарий `scripts/translate-messages.ts`.
- **Живой прогон 7 декабря** (временные владелец, два проверяющих с правом только на
  очередь `mediaClaims`, своё предприятие с паспортом на два кадра и материалом рекламы на
  два кадра — `scripts/ek-live-seed.ts` / `ek-live-clean.ts`, всё убрано за собой, включая
  файлы и карантин; настоящий браузер с настоящими сеансами и настоящим вторым фактором,
  280/320/390 px по-русски через живой домен): загрузка без согласия — `rights_required`, с
  согласием — строка реестра с версией и загрузившим; жалоба без отметки заявления, с
  коротким доводом и с негодной почтой отвергнута своими словами, чужой хост в логине
  адреса не принят, неизвестный адрес — `path_unknown`; настоящая жалоба скрыла кадр
  (прямой адрес 404, **сосед цел**, паспорт показывает один кадр), записала снимок с
  номером места, пометила реестр, завела дело со сроком 10 декабря, позвала сотрудников и
  написала загрузившему; повтор — `already_held`; карантин анониму 401, загрузившему 403,
  сотруднику 200 (кадр виден в деле); «проблема» без слов отвергнута; отказ с причиной
  вернул кадр **на его место** и файл в выдачу (200), журнал прочитался рассказом
  (`OPENED → MEDIA_HELD → CLAIMED → … → MEDIA_RESTORED → DECIDED`), аудит —
  `REJECT_MEDIA_CLAIM` с причиной; у рекламы снятие первого кадра пересчитало обложку на
  второй, снятие второго увело материал в **архив**; подтверждение жалобы прошло **двумя
  разными подписями** (у проверявшего кнопка погасла со словами «утвердить должен кто-то
  другой»), материал остался скрытым, файл — в карантине, аудит `APPROVE_MEDIA_CLAIM`;
  прокрутки вбок нет на 280/320/390 px, поля ввода 16 px.
- **Побочный след прогона:** жалоба звонит настоящим сотрудникам платформы (Telegram и
  почта) — владельцы получили по одному сообщению, строки звонков убраны уборкой (тот же
  след, что записал живой прогон DN).
- **Чего в слайсе нет намеренно:** удаления материала навсегда по подтверждённой жалобе (он
  остаётся в карантине: решение бывает оспорено, а стёртый файл не вернуть); встречного
  заявления, возвращающего материал по часам (DMCA-окно) — возврат это решение человека, и
  срок у дела уже есть; счёта повторных нарушений по загрузившему (EH считает снятые
  **объекты**, материал объектом не является); записи жалобы и решения в смарт-контракт (ни
  одной транзакции проект не отправлял); жалоб на логотипы, аватары и фото точек; машинного
  перевода медиа (решение BB); поиска материала по изображению (своего обработчика картинок
  на машине нет — правило BB).

## Слайс EL — аналитика для производителя

Шипнуто 2026-12-07, следом за EK. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 12.8**), спека `docs/superpowers/specs/2026-12-07-wpp-producer-insights-design.md`.
Следующий по номеру незакрытый раздел, не ждущий чужой службы. До него производитель о
своём же паспорте не знал ничего: кто его продаёт, где, по каким ценам и как его
оценивают, — всё это лежало в базе с BC, DM, EG и CK и не было сведено ни на одном экране.

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/products/[productId]/analytics`,
  раздел-указатель «Аналитика» на странице паспорта в кабинете, галочка согласия в блоке
  «Ваше предложение».
- **Данные:** `ProductOffer.shareSalesWithOwner` (миграция
  `20261207233000_wpp_producer_insights`, аддитивно, **без бэкфилла**: согласия продавцы не
  давали, и объявить его задним числом значило бы придумать факт — прецеденты AR, DR, DV).
- **Главное решение: чужая выручка видна только с согласия продавца.** ТЗ просит «кто
  продаёт и объёмы» одним списком, но выручка продавца — его коммерческая тайна, и
  платформа её хозяину паспорта не обещала (прецеденты BC «точный остаток — тайна продавца»
  и CN «чужая покупка не его дело»). Поэтому выключатель в предложении, выключенный по
  умолчанию (приём согласия DD и DF). **Свои продажи производитель видит всегда** — это его
  касса; продажи несогласившегося **не идут ни в строку, ни в итог** (складывать «всех»
  нельзя: при одном продавце общий итог и есть его тайна), а число согласившихся названо на
  экране, иначе итог читался бы как полная картина (правило BK).
- **Публичное остаётся публичным и без согласия:** название, цена, страны продаж, города
  полок, средняя оценка и число отзывов — всё это покупатель и так видит на карточке.
- **Двух чисел ТЗ у нас нет, и это сказано словами, а не подменено догадкой.** «Объём» —
  **нижняя граница**: касса CK записывает лишь то, что продавец в неё внёс, платежа по
  позиции нет ни одного. «Частота возвратов» — **доля отменённых чеков**: возврата денег в
  проекте нет (CK), и назвать отмену возвратом значило бы придумать факт.
- **Кто смотрит:** производитель — стюард паспорта (`ownerCompanyId`, у черновика завёдшее
  предприятие, то же правило, что `lifecycleActor` DV и `sellerAccessActor` EF); продавец —
  только своё предложение (дословно последняя фраза ТЗ). **У опубликованного бесхозного
  паспорта аналитики нет ни у кого, включая модератора:** она не служит ни одному его
  решению, а право, за которым нет действия, — обещание, а не доступ (правило BE).
- **Деньги охраняются деньгами** (дословно CN): страница открывается правом `products: VIEW`
  (стюарду) или `pricing: VIEW` (продавцу), а **выручка** — только при `sales: VIEW` или
  `reports: VIEW`; иначе раздел паспорта стал бы дверью к обороту мимо отчётности CL. Своего,
  пятнадцатого раздела прав не заводим (правило BE).
- **Границы счёта:** валюты не складываются (CK, CL, EI) — ни выручка, ни диапазон цен;
  сутки в поясе точек и пояс назван (CL, CM); семья вариантов считается вместе (DT) и это
  сказано строкой; отмены из выручки молча не вычитаются (CL); потолок 5000 строк назван
  вслух (BK). Счёт — **чистая функция** `aggregateProducerInsights`, а не пять `groupBy`
  (приём CL): одно правило служит экрану и тесту.
- **Починка, которую вскрыл сам слайс:** паспорт **чужого** продавца не показывался в его
  кабинете вовсе (поведение BB, записанное наблюдением DV) — то есть ни цены, ни остатка,
  ни обещанной ТЗ аналитики своего предложения он найти не мог. `readCompanyProducts` теперь
  показывает и паспорта, к которым предприятие подключило предложение; подпись раздела
  говорит это словами.
- **Три дефекта, которые поймал прогон, все починены:** число чеков по валюте считало и
  **отменённые** — то есть расходилось с итогом рядом (найдено прямым прогоном счёта);
  плитка «Продавцы: 1» на экране самого продавца не говорит ничего (теперь только
  производителю); метка «вы» у единственной строки продавца под заголовком «Ваше
  предложение» — тоже (правило BD о числе, которого не измеряли).
- **Две ловушки проверки, обе стоили времени и обе записаны:** `pgrep -f "next build"`
  внутри until-петли **находит саму петлю** — ожидание висит вечно, а сборка не начинается
  (лечится шаблоном `[n]ext build`); и **старый контекст браузера держит кэш прошлой
  сборки** — форма предложения в нём выглядела исчезнувшей, тогда как сервер отдавал её
  исправно (в чистом контексте всё на месте). Родня ловушки «забытый `next start` на порту
  3200» из CE, CM, DK, EA: **проверять надо чистым контекстом, иначе меришь прошлое**.
- **Найдено посевом, не кодом:** валюта предложения принимается только из шести фиатных
  (`OFFER_CURRENCIES`), CZK среди них нет (решение EI, расширение — за владельцем) — форма
  честно отвечала «Выберите валюту из списка», пока посев не перевели в USD.
- **Живой прогон 7 декабря** (временные производитель в Вене, сосед-продавец в Праге,
  товаровед без права на кассу и отчёты, посторонний; модель с вариантом, бесхозный
  паспорт, две полки, четыре чека и два отзыва — `scripts/el-live-seed.ts` /
  `scripts/el-live-clean.ts`, всё убрано за собой; настоящий браузер с настоящими сеансами,
  280/320/390 px по-русски через живой домен): у производителя «Продавцы 2 · Продажи 2 ·
  Отменено 1 · 33.3% · Рейтинг 4.0 ★ · 2», диапазон цен по двум валютам раздельно, страны
  Австрия · Чехия · Германия, обе полки с городами, а у строки соседа — «Этот продавец не
  согласился раскрывать показатели продаж» и строка «Продажи учтены у 0 из 2 продавцов»;
  сосед **галочкой в своей форме** включил согласие, и у производителя стало 3 чека, две
  валюты раздельно, 25 % отмен и строка соседа с числами (он же поднялся первым — делящиеся
  идут раньше); снятие галочки вернуло прежнюю картину, журнал предприятия записал
  `OFFER_SAVED` с `shareSalesWithOwner`; товаровед увидел количество («4 шт.») **без единой
  суммы** и строку «Выручка скрыта: нужен доступ к кассе или к отчётам»; посторонний и
  бесхозный паспорт — 404, без сеанса — вход; у продавца на его экране «Ваше предложение» и
  только его числа; горизонтальной прокрутки нет на 280/320/390 px.
- **Чего в слайсе нет намеренно:** выгрузки CSV и API по чужим продажам (вынос данных за
  пределы платформы — отдельное решение; свои чеки продавец выгружает отчётностью CL);
  графиков (разбивка по дням уже есть таблицей в CL, визуальный язык не изобретаем — CM);
  возвратов и их причин; продаж вне платформы и импорта sell-out отчётов дилеров; воронки
  просмотров карточки (показы честно считает только счётчик в браузере, которого у нас нет —
  решения BG и BY); своего раздела прав и своей очереди.

**Что осталось по ТЗ ядра на 7 декабря, вечер** (учёт по разделам; сверено с кодом, а не с
памятью). **Можно строить сейчас, ничего не ждёт — четыре куска** (12.5 закрыт слайсом EI,
12.6 — EJ, 12.7 — EK, 12.8 — EL, **чтение и форматы раздела 16 — EM**): вторая половина
раздела 16 — запись через API (предложения, цены, остатки) и события паспорта в
оповещениях; 17 страновые профили (единицы, размерные сетки, сертификация, HS-код);
18 и 19 ценовая политика производителя и шаблоны политик; 23.2 соцсети бренда плюс
25.1–25.3 акции по предложению и выкуп остатка. **Ждёт чужой службы — пять:** «Купить» и
единое событие продажи (10, 15.2, 22.3, 28.5 — API эквайринга); блокчейн целиком (8, 13А.4,
24, 28); начисление кэшбэка (7 — кошелёк); аукцион (26 — эскроу); шлюз связи Taler ID (23.1,
23.3). **Решение владельца или юриста — пять:** машинный перевод содержимого (13.2 — отмена
решения BB); режим доступа продавцов по умолчанию; видимость остатков по умолчанию;
экономика ядра (13А.2); разделение ответственности и страны запуска (27). По другим ТЗ: у
конструктора занятий остался один пункт (оплата записи), у линии специалистов — деньги с
эскроу и звонки; оба ждут чужих служб.

## Слайс EM — открытый API паспорта: чтение, форматы, портал разработчика

Шипнуто 2026-12-07, следом за EL. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 16**), спека `docs/superpowers/specs/2026-12-07-wpp-open-api-design.md`. До него
паспорт нельзя было ни найти, ни прочитать машиной — ни с ключом, ни без него: ключи
предприятия (CL) и события (CO) читали чеки и ленту, а сам паспорт наружу не смотрел.

- **Живые адреса:** `GET /api/public/v1/products` (поиск) и
  `/api/public/v1/products/<slug|id|gtin>` (паспорт целиком, `?format=jsonld`, `?country=XX`)
  — **без ключа**; `GET /api/merchant/v1/catalogue` (`?format=csv`) — ключом;
  `https://trientes.org/01/<GTIN>` — GS1 Digital Link; `/{locale}/developers` — портал
  (ссылка в подвале); плитки прав у выдачи ключа в `…/companies/[id]/reports`.
- **Данные:** `MerchantApiKey.scopes String[]`; миграция `20261207220000_wpp_api_scopes`
  (аддитивная, бэкфилл выдал прежним ключам ровно те два права, которыми они работали —
  приписать право, которого не было, значило бы расширить доступ задним числом).
- **Раздел 16 поделён на два слайса, и это решение.** Этот — чтение и форматы; следующий —
  **запись** (предложения, цены, остатки) и события паспорта в оповещениях. Запись обязана
  идти **теми же функциями**, что интерфейс, иначе у числа появляется второй автор
  (правило BI); прецеденты выноса есть (`applyDeltas` BI, `applyFields` EE), но это
  отдельная работа, и мешать её с чтением значит не проверить живьём ни то, ни другое.
- **Публичное читается без ключа** (так в ТЗ 16.2): те же сведения отдаёт страница
  каталога, и просить за них регистрацию значило бы брать плату за уже открытое.
- **Отдаём ровно то, что видит покупатель, и теми же функциями, что рисуют страницу**
  (`readProductBySlug`, `readProductOffers`, `readReviewSummaries`, фильтры
  `VISIBLE_PRODUCT` / `SELLABLE_OFFER` / `PUBLIC_COMPANY`). Второй набор правил видимости
  разошёлся бы с первым — урок BX о двух сборках одной витрины и болезнь своей копии
  списка локалей (AU). Отсюда три отказа: **остатка числом нет** (это тайна продавца и
  заявление, которого мы не проверяли — BC; наружу «есть / нет / не меряется»), **имён
  людей нет** (BT), закупочных цен, заявок и переписки нет (ТЗ 16.2). Своих запросов к
  паспорту в `src/lib/public-api/read.ts` нет вовсе — только опознание по трём ключам
  (адрес, наш номер, штрихкод): внешняя система знает товар тем ключом, который у неё есть.
- **Мера частоты по адресу, а не по подписи клиента** (подпись подделывается одной
  строкой — разбор DA): 120 запросов в минуту и 2000 в час, заголовки `x-ratelimit-*`, у
  отказа `retry-after`; показывается **то окно, что ближе к исчерпанию** — внешняя система
  должна видеть настоящую границу, а не самую щедрую из двух. **Нет Redis — дверь не
  запираем** (правило AR).
- **Платных тарифов нет** (ТЗ зовёт их в 16.2): платежей в проекте нет ни одного, и
  «платный тариф» был бы обещанием кассы, которой не существует. Тариф один, и это сказано
  на портале.
- **Права у ключа — три, и у каждого есть действие:** `sales:read`, `events:read`,
  `catalogue:read`. `offers:write` и `stock:write` появятся **вместе с записью**, а не
  «заранее» (правило BE). Отмечает их владелец при выдаче (ключ — выдача прав, решение CL),
  плитками под палец (AN); **ключ без прав ключом не является** (`scopes_required`), а ключ
  без нужного права получает **403 `scope_missing`**, а не пустой список: пустой ответ
  читался бы как «у вас нет данных» (правило BG о погасшей кнопке).
- **Журнал CRM (ТЗ 16.2 «каждый вызов попадает в журнал»).** Каждое чтение в журнал не
  пишем: 600 запросов в час на ключ залили бы журнал так, что в нём не стало бы видно
  работы людей (та же причина, по которой CO не пишет срабатывания правил). У ключа есть
  `lastUsedAt`, а **выгрузка номенклатуры пишется** (`PRODUCTS_EXPORTED` с `via: "api"` и
  номером ключа) — вынос данных за пределы платформы это другое действие (решение CL).
- **Выгрузка номенклатуры — тот же файл, что в кабинете:** выборка вынесена в
  `src/lib/products/import/export-read.ts` и читается обеими дверями, поэтому круг
  «выгрузил, поправил столбец, загрузил» (DU) замкнут и через API. Импорта через API нет
  (подпись согласия на публикацию в облако ставит человек — решение DH).
- **schema.org Product — из того же публичного представления**, что отдаёт API (один автор
  того, что публично): `AggregateOffer` только когда у всех продавцов **одна валюта**
  (валюты не складываются — CK, CL, EI), `availability` только там, где наличие известно (у
  услуги его нет вовсе), `aggregateRating` только при непустом счёте (BD), `itemCondition`
  не пишем — состояния вещи в данных нет. У черновика и снятого надзором разметки нет: их
  снаружи не существует (DH).
- **GS1 Digital Link `/01/<GTIN>` — код 307, а не 308:** ссылка на GTIN постоянна, а
  состояние паспорта меняется, и снятый надзором обязан отдавать 404, тогда как постоянный
  редирект браузер кэширует навсегда (дословно разбор DY). Хвост `/10/<партия>` и
  `/21/<серия>` **принимается и ведёт туда же**: партий и серий в данных нет ни одной
  строкой (BC, DV), и на портале это сказано прямо, а не выдано за поддержку. Незнакомый
  хвост и битая контрольная цифра — 404, а не поиск: «по коду есть паспорт» обещанием быть
  не должно. Язык редиректа — из `Accept-Language` (по QR приходят с чужого телефона).
  **`/01/` исключён из локального мидлвара** — иначе адрес уехал бы на `/en/01/…`, которого
  как маршрута нет.
- **Портал разработчика** говорит три вещи: что читается без ключа, что ключом и **чего у
  нас нет** — записи, SDK, песочницы, формата цифрового паспорта ЕС (делегированные акты
  ESPR не опубликованы), чтения реестра из блокчейна, логистики/страхования/лабораторий/
  рассрочки/таможни как моделей и платных тарифов. Список «готовых интеграций», за которым
  ничего не стоит, хуже его отсутствия (правило BI).
- **Слова, выправленные до выкладки:** в примерах кода стояли русские вставки
  («…тот же файл, что в кабинете», `<тело>`), то есть русский текст выходил бы на
  английские страницы (болезнь AU); «slice» прогон переводов дал как «срез», «endpoint» —
  как «endpoint». Фразы перестроены, в глоссарий `scripts/translate-messages.ts` добавлено
  «endpoint → адрес; rate limit → ограничение частоты; scope → право ключа; product range →
  номенклатура».
- **Живой прогон 7 декабря** (временные владелец и покупатель, своё предприятие с точкой и
  полкой, паспорт со штрихкодом, вариант, услуга, черновик, снятый надзором паспорт, отзыв
  и два ключа — `scripts/em-live-seed.ts` / `em-live-clean.ts`, всё убрано за собой;
  запросы снаружи через живой домен, кабинет настоящим браузером на 390 px по-русски):
  поиск нашёл два опубликованных **модельных** паспорта и не нашёл ни черновик, ни снятый,
  ни вариант отдельной строкой; чтение по slug, по id и по штрихкоду дало один и тот же
  ответ за 0,09–0,13 с (гарантия 24 мес, рейтинг 4.0 из одного отзыва, предложение 9,50 €,
  место Wien, наличие `true`); услуга — `in_stock: null` и единица `service`; черновик и
  снятый надзором (по slug и по UPC-12) — 404; `?format=jsonld` отдал Product с `gtin13`,
  `aggregateRating` и одиночным `Offer`; 130 запросов подряд дали **113 × 200 и 17 × 429**
  с `retry-after: 24`; `/01/4006381333931` — 307 на `/en/product/emlive-tea`, с хвостом
  `/10/LOT42` туда же, с `Accept-Language: ru` — на `/ru/…`, битая контрольная цифра и
  незнакомый хвост — 404; на странице паспорта один блок JSON-LD с `gtin13`; каталог
  ключом: без ключа 401, с ключом без права **403 `scope_missing`**, с правом — 5 позиций
  (включая черновик и снятый — это **своя** номенклатура) и та же CSV с BOM; `events` тем
  же ключом — 403; в кабинете три плитки прав с подсказками, у прежних ключей строка «может
  читать: Чеки · Номенклатура», выдача ключа с одним правом дала ключ, который читает
  номенклатуру и получает 403 на чеки и события; журнал прочитался рассказом
  (`API_KEY_CREATED` со списком прав, два `PRODUCTS_EXPORTED` с `via: "api"`).
- **Ловушка прогона, пятый раз подряд** (записана в CE, CM, DK, EA, DM): e2e кабинета упал
  на `/ru/cabinet` «шириной 789 px» — на порту 3200 полтора часа висел забытый `next start`
  прошлой сессии, его CSS перезаписан новой сборкой, и страница мерилась **без стилей**.
  Сервер перезапущен из свежей сборки, прогон зелёный на 280/320/390 px. **Проверять порт
  до того, как поверить падению.**
- **Чего в слайсе нет намеренно:** записи через API (следующий слайс); событий паспорта в
  оповещениях; SDK и песочницы; формата цифрового паспорта ЕС; чтения реестра из блокчейна
  и подписи действий ключом организации в контракте; логистики, страхования, подписанных
  подтверждений лабораторий, рассрочки и таможенных данных как моделей; каталога готовых
  интеграций; платных тарифов и счётчика платных вызовов; отбора по рубрике и по свободным
  полям шаблона в API.
- **Воркер не перезапускался намеренно:** `src/lib/public-api/*` и
  `src/lib/products/import/export-read.ts` он не импортирует, новых прогонов слайс не
  заводит.

## Слайс EN — запись через API: предложения, цены, остатки, заявка на продажу

Шипнуто 2026-12-08, следом за EM. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 16**, вторая половина: 16.1 «создание и обновление предложений, цены, остатки»,
«запрос разрешения на продажу по странам»), спека
`docs/superpowers/specs/2026-12-08-wpp-write-api-design.md`. Слайс EM закрыл чтение и
форматы и назвал этот своим продолжением дословно. До него учётная система мерчанта могла
прочесть свою номенклатуру и **не могла поставить цену или записать приход** — для
магазина с кассой в 1С это и есть главный смысл API.

- **Живые адреса:** `PUT|DELETE /api/merchant/v1/offers/<slug|id|gtin>`,
  `GET|POST /api/merchant/v1/stock`, `GET|POST /api/merchant/v1/seller-access`; раздел
  «Запись» на `/{locale}/developers`; две новых плитки прав у выдачи ключа в
  `/{locale}/cabinet/companies/[id]/reports`.
- **Данные:** `StockMovement.externalId` + `@@unique(companyId, externalId)`; миграция
  `20261208060000_wpp_write_api` (аддитивная, без бэкфилла). Прав ключа колонки не
  требуют — `MerchantApiKey.scopes` это `String[]` с EM.
- **Главное: запись идёт теми же функциями, что интерфейс.** Ядро вынуто в
  `src/lib/products/offer-write.ts`, `src/lib/warehouse/movement-write.ts` и
  `src/lib/products/access-write.ts`; действия кабинета стали обёртками «сеанс + право →
  ядро», маршруты — «ключ + право ключа → ядро». Вторая реализация дала бы **двух авторов
  одного числа** (правило BI) и разошлась бы первым же охранником: разрешение
  производителя (EF), жёсткий фильтр по странам (EG), лицензия (EH), отзыв партии (DV),
  запрет продавать чужой курс (EC). Прецеденты выноса — `applyDeltas` (BI), `applyFields`
  (EE), `editorCompany` (BC); граница — тест по исходникам (`offer-write` обязан нести
  калитку доступа, а действие и маршрут обязаны звать её, а не писать сами).
- **У ключа нет человека, поэтому право раздела к нему не применяется.** `canWrite`
  спрашивает членство и набор прав роли (BE), а у ключа ни того, ни другого; правом служит
  сам scope, который отмечает **владелец** при выдаче (решение CL: ключ — это выдача
  прав). В журнале предприятия автор пуст, строку подписывает ключ (`via: "api"`, номер) —
  дословно `PRODUCTS_EXPORTED` в EM.
- **У ключа нет участка по точкам** (`src/lib/write-actor.ts`): участок сужает работу
  сотрудника, а ключ принадлежит предприятию целиком, и это сказано в описании права.
  Выдать ключу участок значило бы завести второй набор прав рядом с ролями (болезнь AU).
- **Два права, и не больше:** `offers:write` и `stock:write`; второе открывает **и чтение
  остатков** — для учётной системы сверка и запись две стороны одной работы, а шестое
  право под чтение означало бы, что для сверки надо просить ещё одну галочку. Бэкфиллом
  права записи не выдаются: приписать ключу право, которого у него не было, значило бы
  расширить доступ задним числом (прецеденты AR, DR, DV).
- **Запись частичная: что не названо, не меняется** (`src/lib/products/offer-api.ts`).
  Предложение несёт два с лишним десятка полей — условия абонемента (DJ), онлайн-занятия
  (DZ), курса (EC), гарантии и возврата (EJ), страны (EG), — о которых внешняя система не
  знает, и полное замещение стёрло бы их молча (правило BK). Тело сливается с текущей
  строкой и целиком идёт в то же `validateOffer`, что форма кабинета. **Незнакомый ключ —
  отказ по имени**, а не тишина: набравший `prise` должен услышать это, а не считать цену
  сохранённой.
- **Идемпотентность движения — названный ключ.** Повтор PUT безвреден по построению, а
  повтор прихода нет: сеть оборвалась после записи, учётная система повторила запрос — и
  на полке вдвое больше товара, чем приехало. `external_id` уникален у предприятия, повтор
  возвращает **то же** движение с `duplicate: true`; гонку двух одновременных запросов
  снимает та же уникальность. Без ключа запись проходит как раньше: требовать его значит
  запереть простого клиента, который шлёт один запрос руками.
- **Транзита через API нет** (принимаются `RECEIPT`, `ISSUE`, `ADJUST`): перемещение с
  перевозчиком это три шага и ответственный человек на каждом (BC), а дверь, умеющая
  только первый, оставила бы товар у перевозчика навсегда — приём нажать некому. Отказ
  **своим** кодом (`transfer_not_supported`): «такого вида нет» было бы неправдой.
- **Потолки те же, что у человека:** `DAILY_MOVEMENTS` считается тем же счётчиком (живой
  прогон: 4 движения за сутки у предприятия, из них 3 через ключ) — ключ не обходит
  ограничитель, который человек обойти не может (правило CO).
- **Паспорт через API не правится и не заводится:** подпись согласия на публикацию в
  облако ставит человек (DH), а правка опубликованного блока идёт через согласование (EE).
  **В смарт-контракт ничего не пишется** (ТЗ 16.2 требует подписи ключом в контракте): ни
  одной транзакции проект не отправлял. На портале сказано прямо.
- **Сеанс маршрутами не принимается, ключ в кабинете не работает** — одна дверь, один
  способ опознания (`authenticateApi`).
- **Два дефекта, которые поймал только живой прогон, оба починены:** поправка (`ADJUST`)
  отвечала `to_required` — склад ставился не в тот конец движения, то есть поправить
  остаток через API было нельзя **вовсе** (правила BC кладут дельту поправки на названный
  склад, а не списывают с него); и журнал статуса предложения печатал cuid паспорта вместо
  адреса — тот же дефект, что cuid заказа в BI и cuid предприятия в BB.
- **Живой прогон 8 декабря** (своё временное предприятие с полкой и оптовым складом,
  товар со штрихкодом, занятие с живыми условиями, чужой паспорт в режиме «по заявке», три
  ключа — `scripts/en-live-seed.ts` / `en-live-clean.ts`, всё убрано за собой; запросы
  снаружи через живой домен): PUT по штрихкоду завёл предложение с ценой, налогом,
  кэшбэком и артикулом; частичный PUT занятия сменил цену 18 → 21 и **не тронул** 10
  посещений абонемента, комнату Zoom с окном 15 минут, срок отмены 24 ч, гарантию, возврат
  и страны; `prise`, `price: {}`, пустое тело и цена «0» отвергнуты своими словами; ключ
  без права — 403 `scope_missing`, отозванный — 401 `key_revoked`, без Bearer — 401,
  снятое надзором предприятие — 403 `company_unavailable` на все три двери; приход 24 дал
  остаток 34, **повтор с тем же `external_id` — `duplicate: true` и остаток 34**, расход 5
  → 29, расход 1000 → `insufficient_stock`, поправка −3 без причины → `reason_required`, с
  причиной → 26; транзит → `transfer_not_supported`, негодный вид → `kind_invalid`, чужой
  склад → `warehouse_unknown`, «много» → `qty_invalid`, выдуманный товар → 404; пауза
  убрала предложение с публичного чтения, снятие паузы вернуло, DELETE снял, повторный
  DELETE → `not_found`; цена, записанная ключом, видна в выгрузке номенклатуры и в том же
  CSV, что отдаёт кабинет (круг DU замкнут через API); чужой паспорт дал
  `access_request_required`, заявка ушла производителю (`state: pending`, повтор →
  `already_pending`), а после разрешения цена 5 € встала на витрину чужого паспорта;
  журнал прочитался рассказом с подписью ключа; сверка остатков — **0 расхождений**;
  портал открывается на двух языках, прокрутки вбок нет на 280/320/390 px.
- **Чего в слайсе нет намеренно:** событий паспорта в оповещениях (ТЗ 16.3 — следующий
  слайс: изменение паспорта, новая версия, отзыв партии, изменение цены и остатка; у них
  своя выборка получателей — веером по продавцам паспорта — и свой живой прогон); правки и
  заведения паспорта, вариантов и видов; заведения складов, точек и предприятий; чека и
  возврата (их пишет только касса); транзита и приёма; заявок на закупку и статусов
  доставки (моделей доставки нет); SDK, песочницы и каталога интеграций (решение EM);
  подписи действий в контракте; платных тарифов.
- **Воркер не перезапускался намеренно:** `src/lib/products/offer-write.ts`,
  `offer-api.ts`, `access-write.ts`, `src/lib/warehouse/movement-write.ts` и
  `src/lib/write-actor.ts` он не импортирует, новых прогонов слайс не заводит.

## Слайс EO — события паспорта в оповещениях: веер по причастным

Шипнуто 2026-12-08, следом за EN. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 16.3**), спека `docs/superpowers/specs/2026-12-08-wpp-passport-webhooks-design.md`.
Слайс EN назвал его своим продолжением дословно. Из семи событий ТЗ в проде было одно с
половиной: новая продажа и пороги остатка (CO); паспорт, версия, отзыв партии, цена и
заявка на закупку наружу не смотрели вовсе — учётная система продавца узнавала об отзыве
партии из письма человеку, а об изменении паспорта никак.

- **Живые адреса:** ничего нового посетителю. Семь видов в ленте и конструкторе правил
  `/{locale}/cabinet/companies/[id]/automation`, в `GET /api/merchant/v1/events`, в выборе
  видов у адреса оповещения и в списке на `/{locale}/developers`.
- **Данные:** миграции нет. Виды живут в словаре `AUTOMATION_EVENTS` (решение CO: новый
  вид не должен требовать миграции), снимок фактов — в `CompanyEvent.data`.
- **Веер — записи `CompanyEvent` по одной на получателя, а не своя таблица.** Событие
  паспорта это факт о **вещи**, а заинтересованных предприятий много: стюард, продавцы,
  участники (ED). Своя таблица `ProductEvent` со своей доставкой была бы **второй
  реализацией доставки** (запрет BI; прецеденты `applyDeltas` BI, `applyFields` EE,
  `offer-write` EN), а веером вся машинерия CO работает без изменений. Живой прогон
  доказал это главным: продавец повесил правило на **чужую** правку паспорта, и правка
  производителя завела ему задачу с подстановкой имени товара.
- **Кто причастен — одно правило на проект** (`src/lib/products/audience.ts`, чистая часть
  под тестом): стюард (хозяин, иначе создатель — дословно `stewardCompanyId` DH), продавцы
  с предложением, живые участники; роль одна на предприятие и по старшинству. Потолок веера
  назван числом в логе, и обрезается **менее причастный**, а не случайный (правило BK).
- **Семь видов и их точки рождения:** `PASSPORT_UPDATED` — `applyProductFields`
  (единственная дверь записи полей, значит и у события один автор);
  `PASSPORT_VERSION_LOCKED` — `commitBlockVersion` (EE; отдельное событие рядом с первым:
  поля изменились и версия закреплена — два разных факта); `PASSPORT_RECALLED` /
  `PASSPORT_RECALL_LIFTED` — `declareRecall`/`liftRecall` (DV), **веером по каждому
  затронутому паспорту**: продавец, у которого на витрине только вариант, обязан узнать
  именно про него; `OFFER_PRICE_CHANGED` — `writeOffer` (EN), и только когда изменились
  цена, валюта или единица (сохранение правил продажи ценой не является);
  `STOCK_CHANGED` — тот же проход, что пороги остатка, одно событие на пару «склад ×
  товар»; `SUPPLY_ORDER_PLACED` — `sendOrder` (BI), **поставщику**, а не покупателю:
  покупатель её и отправил, а смысл в том, чтобы её приняла его учётная система.
- **`PASSPORT_UPDATED` несёт список изменённых полей, а не значения.** Иначе веером
  конкурентам уехало бы то, чего они на карточке не видят; наружу уходит **оповещение, а
  не доступ** (дословно CO), а новое состояние получатель прочтёт открытым API (EM).
- **Цена конкурентам не рассылается:** публичность означает «можно прийти и посмотреть», а
  не «мы вам пришлём». `OFFER_PRICE_CHANGED` идёт продавцу (его система) и стюарду (он
  ведёт ценовую политику ТЗ 18 и уже видит цены в аналитике EL). Живой прогон: два события
  вместо трёх — участник паспорта цены не получил.
- **Событие пишется и предприятию-инициатору** — отход от правила BF/BQ «автору своего
  действия не пишем»: то правило про весть **человеку**, а получатель здесь организация, и
  её учётная система не обязана быть автором правки (цену поменял кассир — ERP обязана
  узнать).
- **Статуса доставки нет честно** (ТЗ его называет): модели доставки в проекте нет ни одной
  строкой (решения BC, BI, EN), и вид события, за которым нет факта, — обещание, а не
  событие (правило BE). На портале это сказано словами.
- **Дефект слов, который поймал только живой прогон:** подпись `PASSPORT_UPDATED` вышла как
  «Редактируют паспорт, участником которого вы являетесь» — для **стюарда** это неправда,
  он хозяин, а не участник. Подписи всех семи видов переписаны нейтрально к роли и в одном
  стиле с CO («Паспорт изменён», «Поступил заказ от покупателя»); роль получателя лежит в
  снимке события, а подпись обязана быть верной для всех трёх. Освежить уже переведённую
  строку можно только удалив ключ из локалей (находка BQ). В глоссарий
  `scripts/translate-messages.ts` добавлено «stock → остаток (never «наличие»)» — «наличие»
  это ответ «есть / нет», который видит покупатель (BC), и одно слово на две вещи это
  болезнь BQ.
- **Новая граница** `tests/automation-event-labels.test.ts`: у каждого вида события есть
  подпись во всех двенадцати языках, подписей для исчезнувших видов нет, и у каждого вида
  названы условия и подстановки. Экран печатает `t(\`trigger.${kind}\`)` в трёх местах, и
  забытая подпись выходила бы ключом (дефекты `TASK_CREATED` в BF, единиц в DG, причины в DJ).
- **Живой прогон 8 декабря** (временные производитель-стюард, сосед-продавец, агентство-участник,
  паспорт с вариантом, полка, поставщик с порталом, адрес оповещения и ключ API —
  `scripts/eo-live-seed.ts` / `eo-live-clean.ts`, всё убрано за собой; настоящий браузер с
  настоящими сеансами, 390 px по-русски через живой домен): правка названия дала веер из
  трёх событий с ролями `steward / seller / member` и полем `["name"]`; цена 11 → 12,5 дала
  **два** события (продавец и стюард); отзыв партии — пять событий (по модели трём, по
  варианту двум) с партиями и видом; отмена отзыва — пять; приход 5 на полку дал
  `STOCK_CHANGED` с видом движения, дельтой и остатком 15; отправка заказа дала
  `SUPPLY_ORDER_PLACED` **у поставщика** с именем покупателя; цепочка согласования блока
  закрепила версию 1 и дала `PASSPORT_VERSION_LOCKED` с хэшем; API ключом отдал девять
  событий продавца с отбором по типу и 400 на негодный тип; доставка прошла с кодом 200, и
  **подпись сошлась пересчётом** секретом из базы (чужим — нет); правило продавца на чужую
  правку завело ему задачу без автора; сверка остатков — 0 расхождений; e2e узкого экрана
  зелёный на 280/320/390 px.
- **Ловушка прогона, шестой раз подряд** (записана в CE, CM, DK, EA, DM, EM): на порту 3200
  девять часов висел забытый `next start` прошлой сессии. Снят до прогона e2e. **Проверять
  порт до того, как поверить падению.**
- **Чего в слайсе нет намеренно:** статуса доставки; подписки на события паспорта без
  причастности к нему (вебхук принадлежит предприятию, и это и есть ограничение доступа);
  событий о записи на занятие и абонементе (заводим вместе с правилом, которому они нужны —
  решение CO); приёма вебхуков «наружу → внутрь»; записи событий в смарт-контракт (ни одной
  транзакции проект не отправлял); SDK и песочницы (решение EM).

## Слайс EQ — оптовый прайс производителя и согласование особой цены

Шипнуто 2026-12-08, следом за EP. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 18 «Ценовая политика производителя»**), спека
`docs/superpowers/specs/2026-12-08-wpp-wholesale-price-design.md`. Самый ранний по номеру
незакрытый раздел, не ждущий чужой службы. Из раздела в проде не было **ничего**: EF уже
записал «своего числа RRP у нас нет», а BI — «цена поставщика справочная», то есть
товаровед набирал её руками с бумаги.

- **Живые адреса:** раздел «Оптовый прайс» (производителю) и «Ваша цена от производителя»
  (продавцу) в `/{locale}/cabinet/companies/[id]/products/[productId]`; метка «по прайсу» в
  строке заказа `…/supply/[orderId]`.
- **Данные:** `WholesalePrice` (область × страна × порог объёма × срок, цена **или**
  процент), `PriceRequest` + `PriceRequestRound`, `Product.{rrpPrice,rrpCurrency}`,
  `SupplyOrderLine.wholesalePriceId`, восемь кодов журнала, вид события
  `WHOLESALE_PRICE_CHANGED`; миграция `20261208150000_wpp_wholesale_price` (аддитивная,
  **без бэкфилла**: прайсов не было, и приписать паспортам цены задним числом значило бы
  придумать факт — прецеденты AR, DR, DV, EI).
- **Прайс — документ, а не платёж** (та же развилка, что заказ BI и чек CK): он говорит, по
  какой цене производитель готов продать, деньги идут мимо нас, и это сказано на экране.
- **Пять уровней ТЗ — одна таблица, и приоритет лексикографический.** «Применяется самый
  конкретный» развёрнуто в один порядок ключей (`specificity`): область → страна названа →
  больший порог объёма → **срок назван** → позже заведённая. Срок конкретнее бессрочного
  нарочно: временная акция обязана побеждать базу, иначе она ничего не значит. Пять таблиц
  под пять строк таблицы ТЗ разошлись бы в правиле выбора, а правило тут одно и оно — весь
  смысл раздела.
- **Скидка процентом считается от следующей по конкретности строки с ценой, а не от
  «базовой».** ТЗ пишет уровни процентами («дилеры −5 %», «от 100 шт. −8 %»), и у процента
  не должно быть второго автора: строка хранит **либо** цену, **либо** процент, а при
  разрешении процент применяется к результату разрешения хвоста списка. Отсюда объяснение
  цепочкой, которое продавец читает дословно — ровно пункт 4 ТЗ: живой прогон дал «60 EUR
  (база) → −8 % (от 100) = 55,20 → −5 % (дилеры) = 52,44» и «65 (Швейцария) → −5 % = 61,75»,
  то есть правка базовой цены тянет дилерскую за собой. Процент без строки с ценой ниже
  неприменим и назван вслух (правило BD: «не названо» и «ноль» разные вещи).
- **Самая адресная скидка называется последней** — тем же порядком, которым решается спор
  конкретности; цифра от порядка не зависит (умножение коммутативно), а чтение зависит.
- **Рекомендованная розничная цена видна только продавцу.** Антимонопольный открытый вопрос
  самого ТЗ: навязывать розничную цену нельзя, поэтому RRP — ориентир со строкой «розничную
  цену ставите вы», и платформа её не контролирует (решение EF не меняется). **Покупателю
  RRP не показывается вовсе:** «цена 120, а продают за 90» это реклама скидки, которой никто
  не обещал.
- **Прайс виден тому, у кого есть основание покупать** (своё предложение к паспорту,
  одобренная заявка EF или место в списке дилеров), **индивидуальную строку видят двое** —
  производитель и названный продавец (так в ТЗ). Живой прогон: посторонний и кладовщик без
  права на цену раздела не видят вовсе.
- **Торг — раунды, а не переписка** (третьей модели непрочитанного не заводим — разбор
  BP/BQ): просьба с количеством, странами, сроком и обоснованием → ход другой стороны →
  принятие. **Своим же ходом подряд торг не двигают** (`canMove`), **принять можно только
  названную другой стороной цену** (`canAccept`), и правила одни и те же на сервере и в
  браузере (решение BF). Принятие заводит строку прайса `scope = COMPANY` со сроком — итог
  торга становится **ценой**, а не словами в чате; гонку двух нажатий снимает условный
  `updateMany` по прежнему статусу. Отказ требует причины, её читает другая сторона; после
  отказа просить снова можно (прецедент `claimBlockedBy` в AY).
- **Согласованная строка руками не правится** (`row_negotiated`): правка переписала бы то,
  под чем обе стороны подписались; снять её можно — это отказ от договора, а не подмена.
  **Подписи в смарт-контракт нет** — ни одной транзакции проект не отправлял, и это сказано
  на экране, а не умолчано.
- **Заказ поставщику считается по прайсу** (пункт 4 ТЗ): строка **без названной цены** берёт
  действующую цену, если поставщик — предприятие платформы и прайс у товара его; ссылка
  `wholesalePriceId` и есть ответ «почему такая цена» (снимок, как ставка кэшбэка в чеке CK).
  Названную руками цену не трогаем — её автор человек. Живой прогон: 500 шт. → 52 EUR «по
  прайсу», та же строка с ценой 49 — без метки.
- **Правка прайса действующих договоров не трогает** по построению, а «уведомление заранее»
  (пункт 5 ТЗ) — весть продавцам и событие `WHOLESALE_PRICE_CHANGED` **тем, кого строка
  касается**: оптовая цена не публична, и рассылать её конкурентам платформа не обещала
  (дословно разбор `OFFER_PRICE_CHANGED` в EO). Строка со `validFrom` в будущем уведомляет
  сегодня, а действует позже.
- **Права:** прайс ведёт `pricing: EDIT` стюарда (кто ставит цену — BE), торгуется со стороны
  покупателя `supply: EDIT` (кто вправе заказывать — BI «заказ это обещание заплатить»).
  Своего, пятнадцатого раздела прав не заводим (правило BE).
- **Дефект, который поймал только живой прогон:** ход торга отвергался «Проверьте дату» —
  карточка присылает **ISO-штамп** прежнего срока (чтобы ход его подтверждал, а не терял), а
  разбор ждал только `YYYY-MM-DD`; теперь дверь принимает оба вида.
- **Четыре расхождения слов, тоже из живого прогона:** «60 EUR за штука» (падеж — фраза
  перестроена в «60 EUR / штука», приём DJ и EI); английское «Switzerland» на русском экране
  (имя страны ставит компонент через `Intl.DisplayNames`, болезнь BQ и находка EI); цены без
  локального разделителя («52.44» вместо «52,44» — плейсхолдеры стали `{price, number}`); и
  одна вещь тремя именами — «прайс-лист» рядом с «прайсом», «специальная цена» вместо «особой»
  из ТЗ, «переговоры» рядом с «согласованием», кнопка «Отправить заявку» при заголовке
  «Запросить особую цену». В глоссарий `scripts/translate-messages.ts` добавлено «price list →
  прайс (never «прайс-лист»); special price → особая цена; individual contract →
  индивидуальный договор; recommended retail price → рекомендованная розничная цена».
- **Живой прогон 8 декабря** (временные производитель, дилер с предложением и местом в списке
  дилеров, посторонняя лавка, кладовщик без права на цену, склад, поставщик с порталом и
  черновик заказа — `scripts/eq-live-seed.ts` / `eq-live-clean.ts`, всё убрано за собой;
  настоящий браузер с настоящими сеансами, 390 px по-русски через живой домен): три отказа
  формы названы своими словами (цена и скидка разом, скидка 500 %, страна ZZ, срок задом
  наперёд); четыре строки прайса и RRP 120 EUR заведены; у дилера цена 57 EUR с цепочкой, при
  150 шт. — 52,44 EUR; запрос без обоснования отвергнут, с обоснованием ушёл; контрпредложение
  52 EUR, кнопки второго хода подряд нет; принятие дало строку `COMPANY` от 500 шт. (при 1 шт.
  по-прежнему 57 EUR, при 500 — 52 EUR); второй торг отклонён с причиной, продавец её видит и
  вправе просить снова; заказ подставил 52 EUR «по прайсу»; журнал прочитался рассказом
  (`WHOLESALE_PRICE_SET ×4 → WHOLESALE_RRP_SET → PRICE_REQUEST_OPENED → … → PRICE_REQUEST_REJECTED`),
  события — 10 строк веера со ролями `steward`/`seller`; `tests/e2e/cabinet-no-hscroll.spec.ts`
  (в посев добавлены строки прайса и живой торг — свёрнутую форму мерить бессмысленно,
  находка CC) зелёный на 280/320/390 px.
- **Чего в слайсе нет намеренно:** записи в смарт-контракт; групп продавцов помимо списка
  дилеров (вторая ось членства разошлась бы с первой); **режимов цены «договорная / по
  запросу / смешанный» и шаблонов политик — это раздел 19**, следующий слайс (там наследование
  организация → категория → паспорт → предложение); пересчёта уже отправленных заявок на
  закупку задним числом; контроля минимальной розничной цены; валют помимо шести фиатных
  (решение EI); прайса у мини-паспорта (у частного лица нет оптовой торговли).

## Слайс ER — режимы цены предложения: ступени, договорная, по запросу

Шипнуто 2026-12-08, следом за EQ. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 19.1 «Режимы цены»**), спека
`docs/superpowers/specs/2026-12-08-wpp-price-modes-design.md`. **Раздел 19 поделён на два
слайса:** этот — режимы цены, следующий — политики и шаблоны (19.2–19.3, наследование
организация → категория → паспорт → предложение). Строить шаблоны раньше режимов было
нечего: половина полей политики — это как раз режим цены.

- **Живые адреса:** раздел «Режим цены» в блоке «Моё предложение»
  (`/{locale}/cabinet/companies/[id]/products/[productId]` и шаг мастера), блок цены и
  «Где купить» на `/{locale}/product/[slug]`, `/{locale}/cabinet/price-requests[/<id>]`
  (покупателю), `/{locale}/cabinet/companies/[id]/price-requests` (продавцу), плитки
  «🤝» в оба кабинета.
- **Данные:** `enum OfferPriceMode` (FIXED | TIERED | NEGOTIABLE | ON_REQUEST | MIXED),
  `ProductOffer.{priceMode,negotiateMinPrice,negotiateReplyHours,negotiateFromQty}`,
  `OfferPriceTier`, у `PriceRequest` — `kind`, `offerId?`, `buyerUserId?`,
  `buyerCompanyId` стал необязательным, `replyBy`, `agreed{Price,Currency,Qty,Until}`;
  миграция `20261208200000_wpp_price_modes` (аддитивная, **без бэкфилла**: все живые
  предложения остаются фиксированными — объявить их договорными задним числом значило бы
  придумать факт, прецеденты AR, DR, DV).
- **Ступени — своя таблица у предложения, и это не `WholesalePrice`.** Там цена
  производителя продавцам, её читают заказы поставщику (BI), и розничная ступень исказила
  бы закупку. Либо цена, либо процент от базовой — у числа один автор (приём той же
  таблицы EQ). Выбирается **самая большая** подходящая ступень, а не самая дешёвая:
  «возьмёшь больше — дешевле» и есть обещание ступеней, а выбор по дешевизне отдал бы
  оптовую цену за одну штуку.
- **Договорная и «по запросу» — один механизм, разные права.** Механизм — торг раундами,
  уже построенный EQ: второй торг разошёлся бы с первым в первый же день (правило BI).
  Разница в том, вправе ли покупатель назвать свою цену: при «по запросу» расчёт присылает
  продавец (так в ТЗ), и поля цены у него **нет вовсе** (правило BI «обманка хуже
  отказа»). Живой прогон это и проверил: у «по запросу» в форме два поля, у договорной три.
- **Торг расширен на человека, а не продублирован:** у заявки появился вид (`WHOLESALE` /
  `RETAIL`), и **двери проверяют вид** — оптовые функции EQ читают только `WHOLESALE`
  (`kind` в `requestContext` и во всех чтениях), розничные только `RETAIL`. Одна дверь —
  один вид, иначе розничная заявка приняла бы ход от имени предприятия-покупателя,
  которого у неё нет.
- **Итог розничного торга — согласованная цена в самой заявке**, а не строка прайса: прайс
  читают заказы поставщику. Платежа по позиции нет ни одного (CK, DS), поэтому это
  **документ**: «покажите его продавцу — касса может продать по этой цене», срок 30 суток.
  Автоматической связи с кассой нет: кассе покупатель неизвестен до чека (CK).
- **Минимальная цена отвергает предложение вслух при вводе**, а не заводит заявку и
  закрывает её отказом: отказ, который робот напишет через секунду, читается как ошибка
  формы, а не как правило продавца. Само число покупателю **не показывается** — иначе торг
  превращается в «назови минимум». Минимум держит и встречный ход покупателя: иначе
  правило обходится вторым ходом (дословно дефект DV).
- **Срок ответа — обещание продавца, а не часы казни:** просрочка видна словами обеим
  сторонам, но заявку не закрывает (разборы EA о листе ожидания и EF о молчании хозяина).
- **Касса считает по ступеням**, иначе витрина обещает одно, а чек печатает другое
  (дословно правило EI). У режима без публичной цены **потолка нет**, а цена в строке
  обязательна (`price_required`): витрина ничего не обещала. **Прейскуранта у такой строки
  тоже нет** — своим же тестом поймано, что подстановка базовой цены давала в чеке
  «скидку −15», то есть обещание, которого продавец не делал.
- **Наружу число не уходит:** публичное API (EM) отдаёт `price: null` и называет режим, а
  в schema.org предложение без публичной цены **не идёт вовсе** — `Offer` без цены
  поисковик отбросит, а подставить базовую значило бы объявить цену, которой нет. Живая
  проверка: `erlive-beans` → `price: null, mode: NEGOTIABLE`, блока `offers` в разметке нет.
- **API на запись (EN) режим не меняет, но обязан его сохранить:** `offerInputFromRow`
  дотаскивает режим и ступени до проверки — без этого первый же `PUT` от учётной системы
  сбросил бы режим на фиксированный и стёр ступени молча (обещание того модуля дословно:
  «что не названо, не меняется»). Накрыто тестом.
- **Права:** режим и ступени правит `pricing: EDIT` продавца, розничный торг со стороны
  продавца — тоже `pricing` (это цена, а не переписка с покупателем BQ), покупателю —
  вход и своя заявка. Своего раздела прав не заводим (правило BE); чужая заявка — 404, а
  не «нет права» (правило DH).
- **Пределы:** 12 ступеней, 5 заявок в сутки на покупателя, одна открытая заявка на пару
  «покупатель × предложение» (двух открытых не бывает — человек принимает не ту, которую
  читал, прецедент BM), раунды и записка — потолками EQ.
- **Два дефекта, которые поймал только живой прогон, оба починены:** страница кассы **не
  передавала режим и ступени** в браузер, и предпросмотр считал по базовой цене — «Итого
  1 000 €» там, где сервер записал бы 800 (та же болезнь двух сборок, что в BX); и в
  списке товаров кассы у договорного предложения стояла базовая цена «12,00 €», которая
  читается как «продаём по 12» (теперь «Договорная», и placeholder цены — по ступени
  набранного количества).
- **Дефект, найденный измерением и старше слайса:** в карточке каталога `<img>` внутри
  flex-контейнера без `min-w-0` растягивала документ натуральной шириной фото (2560 px у
  живых снимков Sangita) — `/ru/products` ехала вбок на всех ширинах, а `overflow-hidden`
  это только прятал. Там же тест ширины каталога научился называть виновника
  (`worst`-элемент), иначе «страница шире окна» не починить.
- **Русские слова:** «ступень» (never «уровень» — он занят уровнем лояльности BD и уровнем
  полноты паспорта DG), «цена договорная», «цена по запросу», «заявка о цене» (never
  «запрос цены»), «ход» у раунда торга. Пары добавлены в глоссарий
  `scripts/translate-messages.ts`; освежить уже переведённые строки можно только удалив
  ключ из локалей (находка BQ).
- **Живой прогон 8 декабря** (временные продавец, покупатель и кладовщик без права на
  цену; своё предприятие с тремя паспортами — ступени, договорная, по запросу —
  `scripts/er-live-seed.ts` / `er-live-clean.ts`, всё убрано за собой; настоящий браузер с
  настоящими сеансами, 390 px по-русски через живой домен): у ступеней «от 8,00 €» и
  таблица «от 10: 9,00 €», «от 100: 8,00 € · −20%»; у договорной «Цена договорная» и
  «Продавец отвечает в течение 24 ч»; цена 5 при минимуме 7 отвергнута вслух, 8 — принята,
  продавец ответил 9,50 (своим ходом подряд двигать нельзя — кнопок у него не стало),
  покупатель принял, и заявка показала «Согласовано · 9,50 € · количество 50 · действует
  до 07.01.2027» со строкой-документом; у «по запросу» поля цены нет вовсе, записка
  обязательна, повтор при открытой заявке — «У вас уже есть открытая заявка»; отказ
  продавца без причины отвергнут, с причиной закрыл заявку; смешанный режим дал «С 100
  цена договорная», при 10 — «При таком количестве цена не подлежит согласованию», при 100
  заявка прошла; касса: 5 шт → 50 €, 100 шт → 800 €, чек № 1 записал прейскурант 8 и
  договорные 9,50 без скидки, сверка остатков 0 расхождений; кладовщику заявки 404, плитки
  нет, режим в форме не виден; API отдал `price: null` у договорной и ступени у ступенчатой;
  `tests/e2e/cabinet-no-hscroll.spec.ts` (в посев добавлены ступени, MIXED и живая заявка —
  пустой список мерить бессмысленно, находка CC) и `product-no-hscroll` зелёные на
  280/320/390 px.
- **Ловушки прогона, обе уже записанные:** на порту 3200 висел забытый `next start`
  прошлой сессии, и его CSS, перезаписанный сборкой, отдавался 500 — страница мерилась без
  стилей (седьмой раз: CE, CM, DK, EA, DM, EM); а свой свежий сервер на 3200 упирался в
  таймаут Redis и отдавал «This page couldn't load», поэтому тест ширины прогнан против
  живого домена (`BASE_URL=https://trientes.org`). **Проверять порт и источник до того,
  как поверить падению.**
- **Чего в слайсе нет намеренно:** политик и шаблонов (19.2–19.3 — следующий слайс);
  подписи итога в смарт-контракт (ни одной транзакции проект не отправлял); автоматической
  подстановки согласованной цены в кассу; ступеней в массовой загрузке DU и в API на запись;
  торга у мини-паспорта частного лица; рассрочки и аукциона (разделы 25–26 ТЗ).
- **Остаётся известный дефект, не от этого слайса** (записан в EP): страница правки
  паспорта в кабинете даёт предупреждение гидратации React #418 — оно видно и на паспорте
  без единого поля ER, источник не найден, страница работает.

## Слайс ES — политики паспорта: шаблоны, наследование, предел кэшбэка

Шипнуто 2026-12-08, следом за ER. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 19.2–19.3**), спека `docs/superpowers/specs/2026-12-08-wpp-policy-templates-design.md`.
Раздел 19 поделён на два слайса: 19.1 «режимы цены» шипнут слайсом ER, здесь — политики и
шаблоны. До него каждое из этих полей заводилось руками у каждого паспорта и каждого
предложения, а владелец не мог сказать «у нас кэшбэк не больше десяти процентов» ни одним
полем.

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/policies` (плитка «📐» в группе
  «порядок», только владельцу; `?new=1` — форма сразу), шаг «Политика» **первым шагом
  создания** в `…/products/new`.
- **Данные:** `PolicyTemplate` (настройки JSON, версия, умолчание, категории, архив),
  `Product.{policyId, policyPreset, policyVersion}`; миграция
  `20261208230000_wpp_policy_templates` (аддитивная, **без бэкфилла**: живым паспортам
  политику задним числом не приписываем — прецеденты AR, DR, DV, EI).
- **Главное решение: политика заполняет поля, а не становится вторым их автором.** Она
  делает ровно то, что ТЗ пишет словами («шаблон заполняет настройки по умолчанию; автор
  меняет только нужное»): значение остаётся в своём поле паспорта или предложения, автор у
  него один (правило BI), и все охранники, которые эти поля читают, работают как прежде. Из
  этого **само следует** требование ТЗ «действующие договоры и одобрения сохраняются до
  окончания срока»: правка шаблона не может задним числом изменить опубликованный паспорт,
  потому что шаблон его больше не читает.
- **Настоящее действие политики одно — предел** («нижний уровень уточняет верхний только в
  разрешённых пределах»): диапазон кэшбэка и запрет кэшбэка, которыми владелец ограничивает
  **своих же** сотрудников. Проверяет `writeOffer` — единственная дверь записи предложения
  (EN), поэтому мимо предела не пройдут ни форма, ни мастер, ни массовая загрузка DU, ни
  ключ API. **Проверяется только меняющееся значение** (`cashbackWithinLimits(next, prev)`):
  сузил владелец вилку до десяти процентов, а у живого предложения тридцать — продавец
  обязан остаться способным поправить цену. Минимальную **розничную** цену чужого продавца
  платформа по-прежнему не контролирует (решения EF и EQ).
- **Из одиннадцати групп ТЗ взяты шесть, и остальные названы на экране словами.** Доступ
  продавцов (EF), страны и экспортный блок (EG), цена с режимом и валютой (ER), кэшбэк
  (BD) с пределом, возврат/гарантия/отмена (EJ, EA), исходный язык. Не взяты: цепочка
  согласующих (EE назначает **людей** — это выдача прав, а не умолчание), переводы
  (решение BB ждёт владельца), видимость (у паспорта полей видимости нет вовсе,
  `publicFields` принадлежит предприятию BX), точка заказа (живёт у пары «склад × товар»,
  BI), права ключа API (их выдаёт владелец ключу, EM/EN), получатели уведомлений (EO).
  Право, за которым нет действия, — обещание, а не доступ (правило BE).
- **Четыре готовых шаблона ТЗ — в коде** (`src/lib/policies/presets.ts`): дерево настроек в
  базе, а **слова** в коде, потому что имя шаблона нужно на двенадцати языках и строка из
  базы вышла бы на экран пустой (развилка DX, болезнь AU); своё имя шаблона предприятия,
  наоборот, показывается как есть и машинно не переводится (приём BV и DT). **Готовый
  шаблон выбирается прямо** — отход от приёма `ROLE_TEMPLATES` (BE): ТЗ ставит выбор из
  этих четырёх первым шагом мастера, и требовать «сперва сохраните свой» значило бы, что у
  продавца без администратора политик нет вовсе. **Ни один готовый шаблон не ставит
  предел** (накрыто тестом): предел — правило конкретной организации своим сотрудникам, и
  объявить его за неё платформа не вправе.
- **Наследование — чистая функция** (`resolve.ts`): паспорт заводится — шаблон категории →
  умолчание предприятия; предложение — политика паспорта, **если её шаблон принадлежит тому
  же предприятию**, иначе категория → умолчание. Оговорка не упрощение, а поправка: чужой
  паспорт принадлежит миру (BB), и чужая политика не вправе назначать мою цену. **Пределы
  всегда из собственной цепочки продавца.** Вариант наследует политику модели записью, как
  категорию и язык (DT).
- **«Как в политике предприятия» в мастере выбор не посылает** — сервер решает цепочку сам,
  уже зная категорию (шаг категории идёт после шага политики), и человек видит на экране
  ровно то, что запишется. Шаблон заполняет форму **один раз**, на входе в «Основное»:
  повторное применение затирало бы набранное человеком.
- **Версия и журнал, а не таблица версий:** правка настроек поднимает `version`, прежние
  настройки ложатся в `CompanyActionLog.meta` (приём AQ); переименование и назначение
  категориям версию не поднимают — настройки те же. Паспорт пишет `policyVersion`.
- **Архив вместо удаления** (правила BC, BV) — по шаблону заведены живые паспорта, и снос
  стёр бы ответ «по какой политике это сделано». Архив **снимает умолчание и категории**, и
  возврат их не возвращает (приём BE «снос роли понижает»); это сказано строкой, иначе
  человек удивился бы на другом экране.
- **Ведёт только владелец** (`role !== "OWNER"` → 404, и то же в самом действии): политика
  ставит предел носителю `pricing: EDIT`, и правь её он сам — поднял бы себе потолок
  (запрет `self_grant`, AS). Одна категория не бывает у двух шаблонов, умолчание одно,
  шаблон без единой настройки политикой не является (`settings_empty`, мысль
  `permissions_empty` BE).
- **Исполнено обещание EF:** `Company.sellerAccessDefault` обещал в собственном комментарии
  «ставится новым паспортам этого предприятия» и **не читался ни одной строкой кода** —
  `createProduct` его не выбирал, у паспорта работало `@default(OPEN)` Prisma. Теперь
  умолчание исполняет политика, и то же применение стоит в массовой загрузке DU и в
  переносе мини-паспорта DN: «политика работает только в мастере» — обещание, верное
  наполовину.
- **Умолчания нового предложения свелись в один набор** (`emptyOfferInitial`): мастер DK и
  страница паспорта собирали их **дважды** — ровно тот дефект двух сборок, который живой
  прогон BX нашёл у витрины.
- **Дефект, который поймал только живой прогон:** обе двери «начинаем новое» в мастере
  (кнопка «Создать новый паспорт» и свободный штрихкод из сканера) вели жёстко вписанным
  `setStep("kind")` и **перескакивали первый шаг создания**.
- **Четыре расхождения слов, тоже из живого прогона** (болезнь BQ): «доступ продавца»
  вместо «доступ продавцов», «рубрики номенклатуры» вместо «категорий каталога» (оба слова
  заняты — рубрики справочником DX, номенклатура загрузкой DU), «политика вашей компании»
  вместо «предприятия», «точки дозаказа» вместо «точки заказа»; плюс «{value} дней» без
  согласования — стало «дн.» и «мес.» (приём EJ). Пары добавлены в глоссарий
  `scripts/translate-messages.ts`; освежить уже переведённую строку можно только удалив
  ключ из локалей (находка BQ).
- **Живой прогон 8 декабря** (временные владелец и маркетолог с правом на цену, своё
  предприятие, полка и опубликованный паспорт с **живой ставкой 30 %** —
  `scripts/es-live-seed.ts` / `es-live-clean.ts`, всё убрано за собой; настоящий браузер с
  настоящими сеансами, 390 px по-русски через живой домен): готовый шаблон «Опт, цена
  договорная» открылся формой с подставленными режимом и сроком ответа; вилка 10–5
  отвергнута вслух, 1–10 сохранена с умолчанием предприятия; назначение категории версию
  **не** подняло, а второй шаблон с той же категорией получил «Категория уже принадлежит
  шаблону политик «Опт, цена договорная»»; в мастере шаг «Политика» стоит первым и
  показывает «Сейчас действует: …», два своих шаблона, четыре готовых, «Без политики» и
  перечень заполняемого; паспорт завёлся с `sellerAccess: ON_REQUEST`, `policyId` и
  `policyVersion: 1`, а шаг цены пришёл с режимом «Договорная» и 24 ч; ставка 30 %
  отвергнута словами «в политике вашего предприятия разрешён другой диапазон», 5 % принята;
  **правка цены живого предложения со ставкой 30 % прошла** (10 → 11, ставка цела), а
  попытка сменить её на 25 % отвергнута и в базе осталось 30; правка вилки на 2–8 подняла
  версию до 2 и положила прежние настройки в журнал, паспорт остался на версии 1; архив
  убрал шаблон из выбора мастера и снял умолчание, восстановление вернуло строку;
  маркетолог получил 404 на раздел политик и не увидел плитки;
  `tests/e2e/cabinet-no-hscroll.spec.ts` зелёный на 280/320/390 px.
- **Воркер не перезапускался намеренно:** обход импортов показал, что `src/lib/policies/*`,
  `offer-write.ts` и `offer-defaults.ts` он не достаёт (157 файлов), новых прогонов слайс не
  заводит.
- **Чего в слайсе нет намеренно:** пяти групп ТЗ выше; допустимых скидок и срока действия
  прайса (полей нет вовсе); шаблонов платформы, общих всем предприятиям (готовые четыре —
  это код, а не чужая политика); наследования от предприятия-родителя (сетей предприятий в
  данных нет); записи политики в смарт-контракт (ни одной транзакции проект не отправлял);
  применения политики к уже заведённым паспортам пачкой (это ровно то, что ТЗ запрещает
  словами «действующие сохраняются»).

## Слайс EP — страновые профили и соответствие по странам

Шипнуто 2026-12-08, следом за EO. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 17** целиком), спека `docs/superpowers/specs/2026-12-08-wpp-country-profiles-design.md`.
Самый ранний по номеру незакрытый раздел ТЗ, не ждущий чужой службы.

- **Живые адреса:** `/{locale}/admin/country-profiles` (закладка «Страны», только владельцу),
  раздел «Соответствие по странам» на `/{locale}/cabinet/companies/[id]/products/[productId]`,
  поля «HS-код» и «Страна происхождения» там же и на шаге «Основное» мастера, поля
  сертификации у каждого документа паспорта, раздел «Сертификация и таможня» на
  `/{locale}/product/[slug]`.
- **Данные:** `CountryProfile` (обязательные знаки и языки, нужен ли HS-код и страна
  происхождения, законные минимумы возврата и гарантии, система единиц, ограничение
  криптоплатежей, заметка, штамп проверки юристом, штампы разноса задач),
  `Product.{hsCode, originCountry}`, поля сертификации внутри `Product.documents`,
  `AdminAction += SET_COUNTRY_PROFILE`; миграции `20261208120000_wpp_country_profiles` и
  `…121000_wpp_country_audit` (аддитивные, **без бэкфилла**: правил стран у нас не было, и
  приписать их задним числом значило бы выдать наш черновик за норму).
- **Справочник в базе, реестр знаков в коде** — дословно деление DX: числа и флаги владелец
  меняет без выкладки, а знаку нужны слова на двенадцати языках, и строка из базы выходит на
  экран пустой (болезнь AU). Знаки при этом **не переводятся вовсе** (`CE`, `UKCA`, `PSE` —
  имена собственные), и тест-граница требует, чтобы строк под них в словаре не было.
- **Ставки налога остались в коде** (`COUNTRY_TAX_HINTS`, DR): у них свой штамп проверки, и
  второй источник того же числа разошёлся бы с первым (правило BI).
- **Соответствие — указатель, а не калитка.** Ничего не гасит и ничего не держит: продажу в
  страну останавливает только экспортный блок EG (запрет производителя или эмбарго
  платформы). Иначе первый же заведённый профиль снял бы с витрины живые предложения —
  наказание за правило, которого в день их заведения не было (прецеденты DV и EF). На экране
  это сказано строкой, а не оставлено на догадку.
- **Нет профиля — соответствие молчит, а не говорит «всё в порядке».** Выключенный профиль и
  профиль без штампа юриста помечены своими словами: ТЗ прямо требует проверки правил юристом
  перед открытием продаж, и выдать наш черновик за правовую норму нельзя. Предупреждения
  (`no_profile`, `profile_unreviewed`, `crypto_restricted`) **задачей не становятся**: по ним
  продавцу делать нечего, а задача, которую нельзя закрыть работой, приучает закрывать их не
  читая (правило AA).
- **Сертификат — документ паспорта, а не своя таблица.** У `Product.documents` уже есть блок
  прав (ED), согласование версий (EE), история правок (BB) и — главное — жалоба
  правообладателя ищет ссылки именно там (EK); своя таблица потребовала бы расширять
  `media/refs.ts`, то есть завести место, где легко забыть. Документ получил необязательные
  знак, своё название знака, страны действия, номер, «кем подтверждён», срок и **адрес
  реестра отдельным полем** — наш файл подтверждает лишь то, что его загрузили, это другое
  обещание (правило BV). Сертификат **без стран действует везде**: CE не перечисляет 27 стран.
  **Истёкший знак не «нет знака»**, а «обновите этот» — документ есть, и продавцу надо
  продлить именно его.
- **HS-код — шесть знаков и не больше.** Национальные расширения (HTS США 10 знаков, CN ЕС 8)
  у каждой страны свои, и колонка под них была бы полем, которое мы не умеем проверить ни в
  одной стране; шесть знаков — общая часть, названная самим ТЗ. Проверяем **форму, а не
  значение**: своей таблицы ТН ВЭД у нас нет (разборы DR и BV). На экране печатается
  `8516.71` — мир пишет HS группами 4+2.
- **Дубль, найденный постройкой и убранный:** у шаблона характеристик (DG) было свободное поле
  `countryOfOrigin`, а теперь у страны происхождения есть своя колонка, которую читает
  соответствие — **два автора одного факта** (правило BI; то же решение, которым DY убрал
  `format` из шаблона, когда вид стал свойством варианта). Поле из шаблона удалено, строки из
  всех двенадцати локалей тоже; живых значений в нём не было ни у одного паспорта — проверено
  запросом **до** правки.
- **Задача в CRM — прогоном, а не в нажатии владельца** (`runCountryRulesSweep`, воркер
  `20 6 * * *`): обход предложений страны внутри нажатия заставил бы его ждать, поэтому правка
  **требований** ставит `rulesChangedAt`, а прогон заводит задачи и ставит `tasksSweptAt`.
  **Одна задача на предприятие**, а не на паспорт: у продавца с пятьюдесятью паспортами
  пятьдесят задач одному кладовщику — шум, а не поручение. Задача **без автора и без
  исполнителя** (приём CO), на **языке кабинета владельца** предприятия (прецедент AO), а
  пункты в ней — **словами**, а не кодами (`compliance.gap.*`): строка «hs_code_missing,
  language_missing» не читается ни на одном языке (болезнь `TASK_CREATED` в BF).
  Правка заметки, системы единиц и штампа юриста задач никому не заводит.
- **Профиль ведёт владелец** (`requireOwner`, как справочник рубрик DX и каталог монет):
  правка меняет требования к продавцам во всех паспортах сразу — управление системой, а не
  работа по заявке (разбор AS). Своего раздела прав, своей очереди и дела у справочника нет.
  Живая проверка снаружи: аноним → вход, продавец → кабинет, владелец без второго фактора →
  его заведение (BA).
- **Чего в слайсе нет намеренно:** пересчёта величин в имперские единицы и размерных сеток
  (сетки у брендов разные, и своя таблица соответствия врала бы; пересчёт — свой слайс);
  переводов содержимого паспорта (ТЗ 13.2 отменяет решение BB — нужно слово владельца);
  защиты данных по странам (сервер один, и обещать регион хранения покупателей нельзя);
  форматов адресов, телефонов и чисел по стране покупателя (отображение уже идёт по локали
  страницы); запрета оплаты там, где криптоплатежи ограничены (монеты называет служба
  эквайринга — решение DW, и гасить её ответ мы не вправе); своей проверки сертификата по
  государственному реестру; национальных кодов ТН ВЭД.
- **Три дефекта, которые поймал только живой прогон, все починены:** названия стран выходили
  **по-английски** на русском экране («Germany» в соответствии, «DE · Germany» в выборе стран
  продажи) при русском «Германия» рядом — одна вещь двумя словами (болезнь BQ; теперь все три
  места зовут страну через `Intl.DisplayNames` на языке страницы, и поиск в выборе ищет по
  обоим написаниям); язык маркировки печатался **кодом** («на de»), а после подстановки имени
  не согласовывался падежом («на немецкий») — фраза перестроена так, что падеж не нужен
  (приём DB и EI); и ссылка «открыть файл» у сертификата вышла **ключом**
  `products.openDocument` — ключа не было ни в одном языке (ровно болезнь DG и DJ).
- **Найдено живым прогоном и честно не починено:** страница правки паспорта в кабинете даёт
  предупреждение гидратации React #418 (текстовый узел сервера и браузера расходятся). Это
  **не от этого слайса**: оно видно и на чужом паспорте без единого поля EP, и его нет ни на
  мастере создания, ни на публичной странице. Источник не найден (расхождения текста при
  сравнении SSR и DOM не нашлось), страница при этом работает; искать его стоит отдельно.
- **Живой прогон 8 декабря** (временные владелец платформы со вторым фактором и продавец с
  залистованным предприятием в Австрии, опубликованный паспорт без HS-кода и сертификата,
  предложение со странами AT и DE — `scripts/ep-live-seed.ts` / `ep-live-clean.ts`, всё убрано
  за собой; настоящий браузер с настоящими сеансами, 280/320/390 px по-русски через живой
  домен): сохранение профиля без страны и с нулевым минимумом отвергнуто вслух («ноль
  минимумом не является»); профиль Японии заведён **с экрана** (знак PSE, язык ja, HS-код,
  минимумы 8 дней и 12 месяцев, штамп юриста) и записан в аудит с `rulesChanged: true`;
  соответствие без профилей сказало «правил этой страны мы не ведём» по обеим странам, с
  профилем DE — семь строк (знак CE, HS-код, страна происхождения, язык, два законных
  минимума, «не проверено юристом») плюс заметка платформы, а Австрия — «ничего не
  требуется»; негодный HS-код `8516.7` отвергнут вслух, `8516.71` записан как `851671` и
  показан как `8516.71`; `javascript:` в адресе реестра отвергнут вслух, настоящий адрес
  сохранён; загруженный pdf со знаком CE, номером, «TÜV Rheinland» и сроком убрал из
  соответствия три строки разом; срок, сдвинутый в прошлое, дал «срок действия сертификата CE
  истёк — обновите его»; публичная карточка показала раздел «Сертификация и таможня» с
  номером, подтвердившим, сроком, ссылкой в реестр NANDO, кодом `8516.71` и «Страна
  происхождения: Китай»; прогон задач дал одну задачу предприятию фразой по-русски, повторный
  прогон промолчал; горизонтальной прокрутки нет на 280/320/390 px ни в кабинете, ни на экране
  владельца.

## Слайс ET — ссылки бренда в паспорте и превью карточки в соцсетях

Шипнуто 2026-12-08, следом за ES. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 23.2 «Соцсети»**), спека `docs/superpowers/specs/2026-12-08-wpp-brand-socials-share-design.md`.
Разделы 23.1 и 23.3 (каналы связи и операции API) ждут чужой службы — коммуникационного
шлюза Taler ID, документацию которого ТЗ само просит у заказчика (15.4).

- **Живые адреса:** раздел «Ссылки бренда» в блоке «Основное»
  (`/{locale}/cabinet/companies/[id]/products/[productId]` и шаг мастера), строка
  «Бренд в сети» на `/{locale}/product/[slug]`, `…/opengraph-image` того же паспорта,
  поля `brand_website` и `socials` в `GET /api/public/v1/products/<ref>`.
- **Данные:** `Product.{brandWebsite, socials}`; миграция
  `20261208233000_wpp_brand_socials` (аддитивная, **без бэкфилла**: ссылок у паспортов не
  было, а выводить их из текста описания значило бы придумать факт — прецеденты AR, DR, DV).
- **Тип сети не спрашиваем, а выводим из домена** (`src/lib/products/socials.ts`): ТЗ
  пишет «поле «тип + ссылка», иконки подставляются автоматически», и типу неоткуда
  взяться, кроме самого адреса — два поля на одну вещь дали бы продавцу объявить ссылку
  на Instagram «телеграмом» (правило BI «у факта один автор»). Сверяется **окончание**
  имени хоста: `includes` опознал бы `t.me.evil.example` как Telegram. Незнакомый домен
  не отказ (список сетей в ТЗ прямо назван нефиксированным) — такая ссылка показывается
  своим хостом.
- **Логотипов соцсетей не рисуем** — чужие товарные знаки, а самодельный глиф хуже
  отсутствия (разбор CV): метка это имя сети словами. Названия сетей **не переводятся**
  (решение AU, как знаки сертификации EP).
- **Адрес разбирается парсером адресов** (правило CP): регулярка «начинается на
  https://instagram.com» читает `https://instagram.com@evil.example/` как Instagram, а
  `URL` — как логин на чужом хосте. Повтор **сети** законен (два аккаунта бывают), повтор
  **адреса** — нет. Ссылки на карточке идут `nofollow noopener noreferrer` и
  `target="_blank"`: паспорт заводит любое залистованное предприятие, и открытая ферма
  ссылок нам не нужна (правило BG).
- **У предложения своих соцсетей нет, хотя ТЗ просит «ссылки продавца».** Они уже есть
  дважды: `Company.socials` на витрине предприятия, куда ведёт строка продавца в «Где
  купить», и `ProductOffer.onlineUrl` — адрес этого товара у продавца. Третий набор тех
  же ссылок разошёлся бы с первыми двумя (болезнь AU).
- **Блок `general`** (ED): это утверждение о бренде, как `brand`, гарантия производителя
  (EJ) и страна происхождения (EP), а не описание и не медиа. Вариант наследует ссылки от
  модели **чтением** (`inheritProduct`, DT): бренд у модели и её размеров один.
- **Превью карточки товара** (`opengraph-image.tsx`): фото **с диска** (`ogLogoSource`,
  CQ — satori относительного адреса не знает, а веб, спрашивающий себя, лишняя точка
  отказа там, где картинку ждёт чужой паук), бренд, название и цена. **Цена только
  публичная** (`hasPublicPrice`, ER): у договорной и «по запросу» её нет вовсе, и базовую
  подставлять нельзя — продавец её покупателю не обещал; пересчёта в валюту сайта нет
  (BC, AV). **У черновика, снятого надзором и слитого дубля превью общее** — снаружи их
  нет (правило разметки EM). Там же `twitter:card` стал `summary_large_image`: прежний
  `summary` показывал картинку значком, то есть «красивого превью» из ТЗ не выходило.
- **В API читается, но не пишется:** паспорт через API не правится вовсе (решение EN —
  подпись согласия на публикацию ставит человек, правка блока идёт через согласование
  EE), поэтому операции «управление ссылками на соцсети» из 23.3 нет, и портал
  разработчика говорит это словами. Отдельных адресов «получить ссылку «Поделиться»» и
  «получить QR» тоже нет: ссылка это адрес карточки, он уже в ответе, а QR рисует клиент
  (своих кодировщиков в проекте два). В schema.org ссылки идут в `sameAs` **самого
  бренда**, а не товара: это страницы бренда, а не страницы вещи.
- **Deep link в приложение не делаем, и это записано.** ТЗ: «ссылка открывает карточку в
  приложении, если оно установлено». Наша обёртка Android (Capacitor) — WebView того же
  сайта, то есть открывать в ней нечего, кроме той же страницы; Android App Links требуют
  `/.well-known/assetlinks.json` с отпечатком **релизной** подписи, а сборка
  debug-signed. Файл с отпечатком, который сменится при первом релизе, — обещание, а не
  ссылка.
- **Попутно, найдено живым замером:** строка варианта в кабинете уезжала вбок **на 9 px**
  при 280 px — две кнопки с `w-full` («Редактировать» и «Открыть») в одном ряду. Дефект
  старше слайса и жил с DT; e2e его не ловил, потому что его вариант был **черновиком** и
  второй кнопки не имел — посев дополнен опубликованным вариантом и ссылками бренда
  (находка CC: свёрнутую форму мерить бессмысленно). Своя строка ссылки по той же причине
  собрана в два ряда: адрес на всю ширину, под ним метка сети и «Убрать».
- **Русские слова:** «brand online» на карточке — раздел «Бренд в сети», а не «онлайн
  бренда» (калька, которую дал прогон перевода); «share link» — ссылка «Поделиться»;
  «communications gateway» — шлюз связи. Пары добавлены в глоссарий
  `scripts/translate-messages.ts`.
- **Живой прогон 8 декабря** (временные владелец, предприятие, опубликованный паспорт с
  фото и ценой, его вариант и черновик — `scripts/et-live-seed.ts` /
  `et-live-clean.ts`, всё убрано за собой вместе с файлами; настоящий браузер с настоящим
  сеансом, 280/320/390 px по-русски через живой домен): `javascript:alert(1)` в поле сайта
  отвергнут вслух и ничего не записал; две ссылки приняты, метки «Telegram» и «Другое»
  подставились на лету, в базе легли с выведенной сетью, история записала два поля
  словами; на карточке «БРЕНД В СЕТИ» с тремя чипами и верными `rel`/`target`, в JSON-LD
  `brand.sameAs` из трёх адресов; **вариант показал те же ссылки**, своих не имея;
  публичное API отдало `brand_website` и `socials`; превью паспорта — 1200×630 с фото,
  брендом, названием и «9.50 EUR», а у черновика общая картинка; метатеги
  `og:image`/`twitter:card=summary_large_image` на месте; горизонтальной прокрутки нет на
  280/320/390 px, 356 файлов тестов и 4560 проверок зелёные.
- **Чего в слайсе нет намеренно:** каналов связи и операций чата по API (23.1 и 23.3 —
  шлюз связи); публикации новинок в соцсети продавца и импорта отзывов оттуда (ТЗ «по
  желанию» — чужие службы со своими ключами у каждой сети); deep link в приложение;
  соцсетей у предложения; логотипов сетей; превью у мини-паспорта (его ссылку шлют
  соседу, но он `noindex` и живёт две недели — заводить вместе с решением, стоит ли
  вообще показывать его содержимое в чужом мессенджере).

## Слайс EU — акция продавца по предложению, фильтр распродажи, выкуп остатка

Шипнуто 2026-12-08, следом за ET. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 25** целиком), спека `docs/superpowers/specs/2026-12-08-wpp-seller-sale-promo-design.md`.
Самый ранний по номеру незакрытый раздел, не ждущий чужой службы: 24 (NFT) и 26 (аукцион)
держит блокчейн и эскроу. До слайса продавец, которому надо за неделю распродать полку,
мог только **поменять цену навсегда** и потом вспомнить вернуть её обратно; покупатель не
видел, что это распродажа, а найти её рядом на карте было нечем.

- **Живые адреса:** раздел «Акция по этому предложению» в
  `/{locale}/cabinet/companies/[id]/products/[productId]` (рядом с ценой), сводка акций и
  подсказка «давно ничего не продавалось» в `…/promos`, бейдж и строки на
  `/{locale}/product/[slug]` и на витрине предприятия, фильтр
  `/api/crypto-map/poi?sale=1`, поле `sale` в `GET /api/public/v1/products/<ref>`.
- **Данные:** `OfferPromo` (скидка, повышенный кэшбэк, `bulkDeal`, `urgent`, подпись
  покупателю, привязка к складу, срок, остановка) и `SaleLine.offerPromoId`; миграции
  `20261208180000_wpp_offer_promos` и `…181000_wpp_sale_line_promo` (аддитивные, **без
  бэкфилла**: уценок до слайса не было, и объявить прежние цены акционными задним числом
  значило бы придумать факт — прецеденты AR, DR, DV, EI).
- **Акция — своя строка, а не `MerchantPromo`.** BG — объект **рассылки** с аудиторией,
  суточной квотой и `sentAt`; здесь — **уценка цены**, которую обязаны читать витрина,
  карта, касса и API. Одна строка на два смысла означала бы, что ограничитель рассылки
  молча гасит цену (дословно разбор BY «реклама — своя строка, а не акция»).
- **Инструментов два: скидка процентом и повышенный кэшбэк** (хотя бы один, иначе
  `promo_empty` — приём `settings_empty` ES). Остальные инструменты ТЗ **уже выражены**:
  «цена от объёма» и «2 по цене 1» — это ступени ER (ступень от 2 шт. вдвое ниже и есть
  «вторая бесплатно»), и второй механизм той же цены был бы вторым автором числа (правило
  BI); «договорная цена на весь остаток» — флаг `bulkDeal`, открывающий торг ER.
- **Партий и сроков годности в данных нет** (решения BC и DV), поэтому привязка — к
  **складу или точке**, и это сказано на экране словами. «Автозавершение, когда партия
  распродана» выражается тем, что есть: акция у склада с нулевым остатком покупателю не
  показывается, а **срок гасит её проверкой при чтении**, не прогоном (правило AS об
  истёкшем праве) — прогона слайс не заводит ни одного.
- **Привязка к складу сужает и цену.** ТЗ говорит «только на складе A», касса продаёт с
  полки (CK), поэтому на другой полке цена обычная; на витрине акционная стоит **с
  подписью места** — иначе покупатель приехал бы не туда. Тот же случай, что страновые
  условия EI: цена зависит от места, и место названо. Живой прогон: полка Вены 17 €, полка
  Граца 20 €, а фильтр карты отдал **одну** точку из 172 в кадре.
- **Порядок слоёв цены один на витрину и кассу:** страновая цена (EI) → ступень по
  количеству (ER) → скидка акции. Обратный порядок уценил бы ступень с **фиксированной**
  ценой, и касса разошлась бы с витриной; поэтому `applySale` зовётся после `tierPrice` в
  обоих местах, а не раньше. Кэшбэк акции подменяет **первую ступень** лестницы BD, как
  это делает страна — второй лестницы не заводим.
- **Пределы задаёт производитель политикой паспорта** (ТЗ 25.1): у кэшбэка предел уже был
  (ES), у скидки заведён `saleDiscountMax`, и берётся **пересечение** с политикой самого
  продавца (`strictestSaleLimits`) — иначе либо продавец обходил бы предел производителя,
  либо производитель снимал бы ограничение, поставленное владельцем магазина своему
  маркетологу. За пределом — отказ **вслух с числом** и слова «согласуйте особую цену с
  производителем»: такая дверь уже есть (торг прайса EQ), второго пути не заводим.
- **Запускается сразу, правки нет, одна живая на предложение.** Планирования «на будущее»
  ТЗ не просит; правка живой акции меняла бы обещание под покупателем — остановить и
  завести новую, строка остаётся историей (ТЗ 25.3 «что и почему уценялось»). Две уценки
  одной вещи у одного продавца — и покупатель не знает, какая настоящая (правило BC).
- **25.3 «выкуп всего остатка» — флагом, а не новой моделью:** `bulkDeal` открывает торг
  раундами ER **при любом режиме цены** и разрешает покупателю назвать свою цену (ТЗ «с
  предложением цены»); минимум продавца при этом держит. **Остаток числом покупателю не
  показывается** — он коммерческая тайна и к тому же заявление, которого мы не проверяли
  (правило BC); сколько есть, продавец называет в торге. Оплата и доставка ждут чужой
  службы, и это сказано строкой.
- **Рассылки по акции предложения нет**, и это не забывчивость: рассылка подписчикам —
  одна дверь (BG) со своей суточной квотой, а гео-баннера в проекте нет вовсе (решение BG:
  фоновой геолокации нет, координаты человека мы не храним). На экране — ссылка в раздел
  рассылок.
- **Подсказка CRM — по залежалому остатку, а не по сроку годности:** срока годности в
  данных нет ни одной колонкой, поэтому считаем по чекам CK («есть остаток, продаж не было
  30 дней или не было вовсе»). Рассчитанной скидки не предлагаем — это было бы наше число
  в чужом обещании (правило BD).
- **`SaleLine.offerPromoId`** отвечает на «сколько продано по акции» (ТЗ 25.3): цена и
  ставка уже лежат снимком строки, а ссылка говорит, по какой уценке ушёл товар.
- **Право — `pricing: EDIT`** (уценка это цена, и ставит её тот, кто ставит цену — BE);
  своего, пятнадцатого раздела прав не заводим. Полки для привязки сужены участком
  сотрудника: форма не предлагает того, что действие всё равно отвергнет (правило BI).
- **Дефект, который поймал только живой прогон:** в списке подсказок кассы цена стояла
  **без акции** (20 € при чеке на 17 €) — ровно та болезнь, которую живой прогон ER нашёл
  у договорного режима («цена в списке читается как «продаём по столько»»); теперь
  подсказка и placeholder строки считают цену тем же порядком, что чек (`shownPrice`).
- **Границы тестами:** `tests/offer-sale.test.ts` (15 проверок: разбор, пределы, состояние,
  место, слой цены, залежалость) плюс проверка слов — у каждого кода отказа `SALE_REASONS`
  есть строка в словаре, и лишних строк нет (дефекты DG, DJ, BF).
- **Живой прогон 8 декабря** (временные владелец, маркетолог с правом на цену, кассир без
  него, покупатель; своё предприятие с двумя точками, двумя полками, паспортом с политикой
  и вторым паспортом для подсказки — `scripts/eu-live-seed.ts` / `eu-live-clean.ts`, всё
  убрано за собой; настоящий браузер с настоящими сеансами, 390 px по-русски через живой
  домен): скидка 20 % отвергнута словами «владелец паспорта разрешает до 15%», ссылка в
  подписи — «уберите ссылку», 15 % + кэшбэк 8 % + привязка к полке Вены + «срочная
  распродажа» + «обсужу весь остаток» запущены; карточка показала «17,00 € · Срочная
  распродажа · −15% · 20,00 € · До 20.12.2026 · кэшбэк 8%», место акции и подпись; фильтр
  карты `?sale=1` дал одну точку из 172; касса на полке Вены — 17 € и кэшбэк 1,36 €, на
  полке Граца — 20 € и 0,60 €; чек № 1 записан на 17 € со ставкой 8 % и ссылкой на акцию,
  товар ушёл с полки Вены (10 → 9); сводка в `/promos` — «Идёт · до 20 дек. · −15% ·
  кэшбэк 8% · в eulive точка Вена · продано: 1 · 17,00 €», подсказка — «eulive варенье ·
  никогда не продавалось»; покупатель подал заявку на весь остаток (19 шт. по 12 €) при
  **фиксированном** режиме — флаг открыл торг; API отдал `price: 17` и блок `sale`;
  кассир без права `pricing` раздела не видит вовсе; остановка двумя нажатиями вернула
  20 € и 3 %, убрала точку из фильтра и записала журнал двумя строками; вторая живая акция
  отвергнута («На этом предложении уже идёт акция»); сверка остатков — 0 расхождений;
  `tests/e2e/cabinet-no-hscroll.spec.ts` зелёный на 280/320/390 px.
- **Чего в слайсе нет намеренно:** аукциона (раздел 26 — эскроу); оплаты, возврата и
  начисления кэшбэка; партий, серий и срока годности; гео-баннера и рассылки по акции
  предложения; планирования акции на будущую дату; правки живой акции; рассчитанного
  платформой размера скидки; «2 по цене 1» отдельным механизмом; показа точного остатка
  покупателю; доставки и самовывоза (моделей логистики нет).
- **Воркер не перезапускался намеренно:** `src/lib/promos/offer-sale*` он не импортирует,
  новых прогонов слайс не заводит.

## Слайс EV — заявка на закупку: товаровед, лимит утверждения, срок поставки, поправки

Шипнуто 2026-12-08, следом за EU. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 15.5 «Автоматическая заявка на закупку»**), спека
`docs/superpowers/specs/2026-12-08-wpp-purchase-request-design.md`. Единственный кусок
**волны 2** ТЗ, закрытый лишь наполовину: слайс BI дал поставщиков, заказы, портал и
ночной прогон, но правило знало только порог и «пополнить до», черновик не был адресован
никому, лимита суммы не было, а «продажи за период и прогноз» товаровед не видел.

- **Живые адреса:** разделы «Ответственные товароведы» и «Лимит утверждения» (владельцу) в
  `/{locale}/cabinet/companies/[id]/supply`, поля срока поставки и кратности в форме
  порога там же, причины расчёта, числа товароведа, поправка и утверждение в
  `…/supply/[orderId]`.
- **Данные:** `ReorderRule.{leadTimeDays,packSize}`, `SupplyOrderLine.{autoReason,
  suggestedQty,suggestReason}`, `SupplyOrder.{assigneeId,approvalRequestedAt/ById,
  approvedAt/ById,approvalDeclinedAt,approvalDeclineReason}`,
  `Company.{supplyApprovalLimit,supplyApprovalCurrency}`, `SupplyResponsible`
  (`scope × scopeKey × userId`), `enum SupplyScope`; миграция
  `20261208230000_wpp_purchase_request` (аддитивная, **без бэкфилла**: срока, кратности и
  ответственных у живых правил не было, и приписать их задним числом значило бы придумать
  факт — прецеденты AR, DR, DV, EI).
- **Срок поставки отвечает на «когда заказывать», а не «сколько».** Правило срабатывает и
  тогда, когда остатка пока хватает, но при нынешнем темпе продаж его не хватит до
  привоза; в само количество срок **не входит** — сколько, назвал человек полем «пополнить
  до» (у числа один автор, правило BI). **Кратность округляет вверх**: ящик по двенадцать
  не продаётся штуками, а округление вниз дало бы заявку, которая сразу снова ниже порога.
  **Третьего числа «минимальный остаток» не заводим** (ТЗ перечисляет его отдельно):
  порог и есть точка заказа, а колонка, которой не читает ни одно действие, — обещание, а
  не настройка (правило BE, прецедент `minQty` в BC).
- **Поправки считаются по нашим же данным, а не спрашиваются у модели.** ТЗ зовёт их
  «поправками ИИ-ассистента», но тренд чеков (CK) и идущая акция (EU) — **факты из нашей
  базы**, и модель дала бы догадку о наших же числах; ИИ в проекте зовётся там, где нужно
  чтение смысла (DQ, DN), а не арифметика над своими строками. Акция: «при нынешнем темпе
  за N дней уйдёт ещё M» — **множителя «акция поднимает продажи вдвое» мы не выдумываем**
  (правило BD). Тренд: месяц против предыдущего, значим от четверти, отношение обрезано
  вилкой 0,5…2 (месяц с нулём даёт бесконечность). **Сезонности нет честно** — ей нужны
  годы продаж, а чекам здесь недели, и это сказано строкой на экране.
- **Поправка — предложение, а не расчёт:** количество остаётся тем, что следует из
  правила, а рядом стоит число с причиной и кнопка «Применить поправку»; испечь её в
  количество значило бы тихо заказать вдвое больше от имени продавца. **Одна поправка на
  строку** (два числа рядом — неоднозначность, решения BC и EU), **акция сильнее тренда**:
  это факт о будущем, а тренд — продолжение прошлого. Применение пишет в причины строки
  `suggest_applied` — иначе количество не следует из остальных причин.
- **Ответственный товаровед — адресация работы, а не выдача прав:** назначает носитель
  `supply: EDIT`, а не владелец (прецедент BF, где задачи раздаёт `tasks: EDIT`), потому
  что назначенный новых прав не получает. Охранники оттуда же: назначить можно **только
  члена с доступом к разделу** (черновик, адресованный тому, кто не может его открыть,
  зовёт в закрытую дверь — правило BV) и **только склад в его участке** (`out_of_scope`,
  как `assignee_out_of_scope` в BF). Лестница — позиция → категория → склад (та же, что
  ставка кэшбэка BD, прайс EQ и страновые условия EI); никого не нашлось — черновик
  остаётся общим, как до слайса: адресат, выдуманный платформой, хуже отсутствия адресата.
  **Строка хранит ось и ключ**, а не три необязательные колонки: `@@unique` с `NULL` в
  Postgres ничего не держит (NULL-ы различны — записано ещё в ES). Черновики разных
  ответственных **не слипаются**: в ключ группировки входит и ответственный (ТЗ: «одна
  заявка — один получатель»).
- **Лимит суммы ставит только владелец, и его самого он не держит:** предел, который может
  поднять тот, кого он ограничивает, пределом не является (решение ES о политиках), а
  ворота, которые привратник открывает себе, воротами не являются. **Утверждение — не
  статус заказа**, а внутренняя калитка перед обещанием: поставщик черновиков не видит
  вовсе (BI), и его сделке наша ступень не принадлежит, поэтому поля на самом заказе.
  **Утверждение отправляет заказ** — «Отправить» нажал товаровед, это его намерение, и
  калитка его лишь задержала; оставь заказ утверждённым-но-не-отправленным, и его не
  отправит никто. **Правка строк гасит просьбу** (иначе утвердили на пятьсот, а уехало на
  пять тысяч). **Чего нельзя сравнить — то утверждается** (fail-closed, правило BE): нет
  цен — лимит обходился бы пустым полем цены; валюта не та — суммы разных валют мы не
  сравниваем и курс не выдумываем (CK, CL, EI). У каждой из трёх причин **свои слова**.
- **Резерва в данных нет** (ТЗ пишет «остаток с учётом резерва»): брони остатка в проекте
  нет ни одной строкой, товар в пути уже считается с BI, а выдумывать резерв нельзя.
- **Числа товароведа — наши же и ни одного нового:** остаток из `StockBalance`, продажи за
  30 дней из чеков CK, прогноз «хватит на N дней» — деление, а не предсказание; без продаж
  прогноза нет вовсе (правило BD). Закупочная цена уже в строке (EQ).
- **Пять дефектов, которые поймал только живой прогон, все починены:** кнопка «Отправить
  поставщику» оставалась у заявки, уже ждущей утверждения (нажатие просило бы утверждение
  второй раз); слова «сумма заявки выше лимита» стояли и у заявки **без цен** — неправда,
  и теперь у каждой причины свои слова, считаемые тем же правилом при отрисовке; кнопка
  внутри формы причины носила слово опоясывающей кнопки («Не утверждать» дважды) —
  правило AI, дословно дефект DV, теперь «Подтвердить с этой причиной» (и это же слово
  досталось прежним формам отказа, отмены и закрытия); значок «Ждёт утверждения» висел в
  списке и у **отправленного**, и у отменённого заказа (штамп просьбы остаётся, а проверки
  статуса не было); в журнале подпись строки печатала **ключ категории** `food` вместо
  фразы — теперь подпись это человек (`@имя-входа`), а ось и ключ ушли в `meta`.
- **Попутно починен подвал:** после ссылки «Жалоба правообладателя» (EK) страница ехала
  вбок на 280 px — ячейке сетки нужен `min-w-0`, а длинному слову ссылки перенос (тот же
  класс, что полоса каналов в DL). Найдено измерением, а не глазом.
- **Русские слова по ТЗ:** товаровед (never «закупщик»), утверждение и утвердить (never
  «одобрение»/«согласовать»), кратность упаковки, срок поставки, поправка; «receipt» —
  чек (прогон перевёл «receipts are weeks old» как «поступления»). Пары добавлены в
  глоссарий `scripts/translate-messages.ts`.
- **Живой прогон 8 декабря** (временные владелец, товаровед с `supply: EDIT`, кладовщик
  без него, предприятие с двумя точками и полкой, три паспорта в двух категориях, правила
  со сроком и кратностью, чеки за два месяца и акция — `scripts/ev-live-seed.ts` /
  `ev-live-clean.ts`, всё убрано за собой; настоящий браузер с настоящими сеансами,
  280/320/390 px по-русски через живой домен): прогон дал черновик на две строки из трёх
  правил — у чая «остаток 4 — на уровне или ниже точки заказа · округлено до упаковки по
  12» и количество 48, у кофе «при таком темпе через 14 д будет 28 — меньше точки заказа к
  сроку поставки» и количество 20, а лампа (остаток 40, продаж нет) в черновик не попала
  вовсе; числа товароведа «остаток 4 · продано за 30 дней 40 · при таком темпе хватит на
  3 д»; поправка чая 96 с причиной «продажи выросли на 300%», поправка кофе 40 с «акция до
  2026-12-18: при таком темпе ещё 20 уйдёт за 10 дн»; применение поправки поставило 96 и
  записало `suggest_applied`; лимит 100 EUR сохранён владельцем, в списке назначаемых
  только носители доступа (кладовщика нет); отправка товароведом ушла **на утверждение** с
  честной причиной «в заявке нет цен»; отказ без причины отвергнут вслух, с причиной —
  товаровед читает её на экране и отправляет снова; утверждение владельцем отправило заказ
  и записало «Кто утвердил: @evlive_owner»; заказ в USD при лимите в EUR дал «Заявка в
  USD, а лимит в EUR: суммы разных валют мы не сравниваем», а при лимите в USD — «Сумма
  300 USD выше лимита предприятия — 100 USD»; **владельца лимит не держит** (его заказ на
  2000 USD ушёл сразу); добавление строки погасило просьбу; отмена заказа освободила пару,
  и повторный прогон адресовал новый черновик назначенному товароведу
  (`assigned: 1`), а следующий промолчал (`skippedOpenOrder: 2`); срок 900 дней и
  кратность «шесть» отвергнуты вслух; кладовщик получил 404; журнал прочитался рассказом;
  прокрутки вбок нет на 280/320/390 px (`tests/e2e/cabinet-no-hscroll.spec.ts` получил
  страницу заказа и посев с причинами, поправкой и ждущим утверждением — пустой раздел
  мерить бессмысленно, находка CC).
- **Чего в слайсе нет намеренно:** заявки производителю **через паспорт** и вкладки
  «Закупки» в паспорте (ТЗ 15.5 п. 4 — слайс EW: паспорт как единый канал связи с
  производителем, своя работа со своим живым прогоном); сезонности и прогноза спроса
  моделью; резерва остатка; счёта утверждения по сумме всех открытых заказов (лимит — на
  документ, так в ТЗ); второго утверждающего и четырёх глаз внутри предприятия (правило
  BE: второй подписи внутри предприятия нет, модерацию делает платформа); оплаты, счёта
  поставщика и долга (эквайринга нет — решение BI); автоматической отправки заказа без
  человека (решение BI: отправка — обещание купить).

## Слайс EW — паспорт как канал закупки: заявка производителю, его ответ по позициям, переписка

Шипнуто 2026-12-09. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…` (**раздел
15.5, пункт 4**), спека `docs/superpowers/specs/2026-12-09-wpp-passport-supply-channel-design.md`.
Продолжение EV, который назвал этот кусок своим долгом дословно: «паспорт — единый канал
связи с производителем». До слайса заявка уходила поставщику, которого товаровед набирал
руками; производитель не умел **менять позиции** (только подтвердить, отгрузить или
отказать целиком); переписки не было вовсе, а истории заказов по позиции — нигде.

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/products/[productId]/supply` —
  вкладка «Закупки» (обе стороны) и раздел-указатель на странице паспорта; предложение
  производителя, его принятие и переписка — на той же доске заказа
  `…/supply/[orderId]`; у правила автозаказа в `…/supply` появился адресат
  «производитель паспорта».
- **Данные:** `SupplyOrderMessage` (сторона, автор `SetNull`, два штампа прочтения),
  `SupplyOrderLine.{supplierQty,supplierNote}`, `SupplyOrder.changesProposedAt`,
  `ReorderRule.toProducer` (+`supplierId` стал необязательным); миграция
  `20261209060000_wpp_passport_supply_channel` (аддитивная, **без бэкфилла**: прежним
  заказам предложений производителя не приписываем — прецеденты AR, DR, DV, EI).
- **Заказ остаётся `SupplyOrder` (BI), второй модели нет.** «Через паспорт» значит **как
  заявка находит адресата**: производителя называет сам паспорт, строка поставщика
  заводится по его названию сама, цена подставляется из его же оптового прайса (EQ).
  **История по позиции выводится, а не хранится** — у строк заказа уже есть `productId`;
  своей колонки «через какой паспорт пошла заявка» не заводим: заявка бывает на несколько
  позиций одного производителя («одна заявка — один получатель»), и такая колонка врала
  бы у второй строки. **Второго черновика тому же производителю не плодим** — строка
  дописывается в открытый.
- **Производитель — тот, кто паспортом распоряжается**, а не тот, кому мы пишем о
  событиях. Разницу поймал живой прогон: `stewardCompanyId` (DH) даёт «хозяин, иначе
  создатель», и прогон автозаказа адресовал заявку тому, кто **опубликованную** бесхозную
  карточку просто завёл, — а опубликованный паспорт принадлежит миру (BB). Теперь и
  вкладка, и адресация читают `sellerAccessActor` (то же правило, что прайс EQ, доступ EF
  и отзыв партии DV); у такого паспорта производителя нет вовсе, и это сказано словами.
- **Вкладку видят только две стороны** (так в ТЗ): стюард и предприятие с **основанием
  покупать** (своё предложение, одобренная заявка EF, место в списке дилеров — то же
  правило, что открывает прайс в EQ) **или с заказом** по этой позиции: заказ — основание
  сам по себе, он уже заведён. Остальным 404. Право — `supply`; своего, пятнадцатого
  раздела прав не заводим (правило BE).
- **Производитель меняет позиции и срок, но не документ.** Новый ход портала — предложение
  (`supplierQty` по строкам + срок), а количество заказа меняет **только принятие
  покупателя**: иначе чужое предприятие пишет в наш документ (дословно правило BI
  «остаток меняет только приёмка покупателя»). **Ноль по строке значит «этой позиции не
  будет»** и при принятии её удаляет (ноль в количестве — это заказ на ноль, правило BD);
  **ноль по всем строкам — отказ**, и он отвергается вслух: у отказа своя кнопка с
  причиной, и второго пути к одному факту нет. Принятие ставит `CONFIRMED` — срок
  поставщик назвал. **Отклонение изменений — отмена с причиной**, которая уже есть; своей
  кнопки «не принимать» нет, а строка на экране говорит это словами. Примечание —
  **у строки**, а не у заказа: одна фраза, размноженная по всем строкам, читалась бы как
  ошибка.
- **Переписка принадлежит заказу, а не паспорту.** Шестую модель непрочитанного заводить
  нельзя просто так (разборы BP, BQ, DB, DN): у нитки на заказе есть предмет, две стороны
  и конец, а заказ уже ограничен ровно двумя предприятиями сделки — значит «только этому
  предприятию и производителю» выполняется по построению. **Непрочитанное по стороне**
  (решения AO и BQ: предприятие отвечает одним голосом). **У внешнего поставщика переписки
  нет вовсе** — второй стороны не существует, и поле ввода было бы обманкой (правило BI);
  **закрытый заказ — только чтение**. Общей нитки «покупатель ↔ производитель» без
  документа нет: это чат, от которого отказался BP.
- **Автозаказ у производителя паспорта** (ТЗ: «группируются по производителю (владельцу
  паспорта) или поставщику»): флаг у правила, прогон резолвит стюарда и заводит строку
  поставщика **той же функцией**, что нажатие человека (`ensureProducerSupplier` в `lib`,
  автор `null` = прогон, приём CO); адресата назвать нечем — правило **пропускается с
  причиной в логе** (`skippedNoProducer`, правило BK).
- **Четыре дефекта, которые поймал только живой прогон, все починены:** адресация
  бесхозного опубликованного паспорта (см. выше); **цена прайса в EUR вставала в заказ,
  заведённый в USD**, и документ говорил «6 USD по прайсу» — валюты в проекте не
  складываются и не пересчитываются (CK, CL, EI), поэтому не та валюта это **нет цены**
  (`listedPriceFor`, одна дверь на оба пути — **дефект слайса EQ**, который жил с 8
  декабря, и у нового заказа валюту теперь задаёт сам прайс); в русской фразе отказа
  `all_zero` стояла **английская подпись кнопки** «Decline», тогда как кнопка зовётся
  «Отклонить» (правило AI); чужая реплика подписывалась **«Вы — поставщик»** — строки
  `sideBuyer`/`sideSupplier` написаны от первого лица и годятся только для шапки своего
  документа (прецедент DN), появились нейтральные `sideBuyerLabel`/`sideSupplierLabel`.
  Там же заголовок раздела у поставщика стал его словами («Ваше предложение по строкам»).
- **Найдено попутно, не наш слайс:** у вестей `approval` и `approval_declined` слайса EV
  **не было строк ни в одном языке**, и `rawMessage` отправлял владельцу путь ключа вместо
  письма. Виды вестей стали реестром (`SUPPLY_NOTIFY_KINDS`), и тест границы требует тему
  и текст каждому — забытая весть больше не компилируется мимо.
- **Живой прогон 8 декабря** (временные фабрика-производитель с прайсом, лавка-покупатель
  с предложением к его паспорту, товаровед, кладовщик без права, посторонняя лавка и
  бесхозный опубликованный паспорт — `scripts/ew-live-seed.ts` / `ew-live-clean.ts`, всё
  убрано за собой; настоящий браузер с настоящими сеансами, 390 px по-русски через живой
  домен): вкладка показала производителя и «Действующая цена: 6 EUR / pcs», заказ 20 шт.
  завёлся черновиком с ценой из прайса; отправка ушла фабрике, она увидела заказ в «Заказы
  нам»; ноль по единственной строке отвергнут вслух; предложение 20 → 8 с примечанием
  «осталась одна партия» и реплика в нитке; покупатель увидел «🔔 1 · предложены
  изменения» на вкладке паспорта и принял — 8 шт., статус «Подтверждено»; второй заказ
  (120 чая + 5 кофе) попал **в один черновик** с валютой EUR и ступенью «от 100 шт.»
  5,4 EUR, предложение 100 и 0 при принятии оставило чай и **удалило кофе** (540 EUR, срок
  22 декабря); кладовщик без права `supply` и посторонняя лавка получили 404, производитель
  на своей вкладке видит заказы покупателей; прогон автозаказа завёл черновик фабрике и
  **пропустил** правило бесхозного паспорта (`skippedNoProducer: 1`); журнал прочитался
  рассказом («Оформлен заказ у производителя через паспорт · ewlive чай», «Приняты
  изменения поставщика»); сверка остатков — 0 расхождений;
  `tests/e2e/cabinet-no-hscroll.spec.ts` (в посев добавлены предложение и реплика — свёрнутый
  блок мерить бессмысленно, находка CC) зелёный на 280/320/390 px.
- **Ловушка сборки, которую стоит знать:** `npm run build` на этой машине падает по памяти
  в шаге типизации («Ineffective mark-compacts near heap limit») и при этом **оставляет
  `.next` без `BUILD_ID`**, то есть pm2 поднимает веб с «Could not find a production
  build» и сайт отдаёт 502. Собирать с `NODE_OPTIONS=--max-old-space-size=6144`.
- **Чего в слайсе нет намеренно:** оплаты, счёта поставщика и долга (эквайринга нет);
  приходного документа в бухгалтерию (приход на склад уже пишет приёмка BI); переписки без
  заказа и общей нитки «покупатель ↔ производитель»; торга по цене внутри заказа (он есть у
  паспорта — EQ); приёма заявок на закупку по API на запись (решение EN) и вебхука «заявка
  на закупку» (событие `SUPPLY_ORDER_PLACED` уже есть — EO); записи заявки и ответа в
  смарт-контракт (ни одной транзакции проект не отправлял); автоматической отправки заявки
  (решение BI: отправка — обещание купить).

## Слайс EX — видимость остатка: точное число, «мало», скрыто

Шипнуто 2026-12-09. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…` (**раздел 7
«Склады, остатки и локации»**, строка таблицы «Видимость»), спека
`docs/superpowers/specs/2026-12-09-wpp-stock-visibility-design.md`. Слайс BC закрыл остаток
наглухо («точный остаток — коммерческая тайна продавца и к тому же заявление, которого мы не
проверяли»), и разбор верен для **умолчания**, но он отнял у продавца выбор, который ТЗ прямо
ему отдаёт: магазину с двумя мешками кофе выгодно сказать «осталось 2», складу с тысячей — не
говорить ничего.

- **Живые адреса:** раздел «Что покупатели видят про остаток» в блоке «Моё предложение»
  (`/{locale}/cabinet/companies/[id]/products/[productId]` и шаг мастера), строки наличия на
  `/{locale}/product/[slug]`, витрине предприятия и в «где есть рядом»; поля
  `stock_visibility` / `stock_qty` в `GET /api/public/v1/products/<ref>`;
  умолчание в `…/policies`; столбцы в выгрузке и загрузке номенклатуры.
- **Данные:** `enum StockVisibility { BANDS, EXACT, HIDDEN }`,
  `ProductOffer.{stockVisibility @default(BANDS), stockLowQty}`; миграция
  `20261209070000_wpp_stock_visibility` (аддитивная, **без бэкфилла**: порога у живых
  предложений нет, и приписать им «мало — это пять» значило бы придумать факт — прецеденты
  AR, DR, DV, EI).
- **Поле у предложения, а не у записи остатка** — отход от буквы ТЗ (оно кладёт «Видимость» в
  таблицу «Запись остатка»), и причины две: это **политика продавца о позиции**, а не свойство
  полки («мы не говорим, сколько у нас кофе» относится к кофе, а не к стеллажу; у продавца с
  десятью полками десять одинаковых настроек расходились бы первой правкой), и у `StockBalance`
  один автор — `applyDeltas` (правило BI), а колонка, которой движение не меняет, завела бы в
  той же строке второго автора. Понадобится «на этой полке точно, на той нет» — поле появится
  **уточнением** поверх предложения (приём страновых условий EI).
- **Умолчание ничего не меняет:** `BANDS` — ровно то, что прод показывает с BC. Сменить
  умолчание платформы — одна строка в день, когда владелец этого захочет (открытый вопрос
  раздела 14 ТЗ); пока выбор у каждого продавца и у его политики.
- **«Мало» без порога не показывается** (правило BD «пустое поле снимает ставку, а не пишет
  ноль»), **порог сохраняется при любом уровне** (продавец переключит уровень обратно, и его
  число не должно пропадать по пути), а поле порога видно только у `BANDS`: у точного числа и
  скрытого остатка полосы нет, и поле рядом с ними ничего не значило бы.
- **Скрытый остаток предложение не скрывает:** цена, место и кнопка остаются, а на экране стоит
  «Продавец не раскрывает, сколько осталось» — молчание создало бы впечатление в обе стороны
  (дословно разбор BN о политике возврата).
- **«Скрыто» и «не считается» наружу уходят по-разному.** У услуги наличия нет по построению
  (`isServiceUnit`, BC) — это `in_stock: null`; у скрытого остатка числа тоже нет, но товар на
  полке есть или нет, просто мы не говорим. Поэтому в публичном API рядом с `in_stock` стоит
  `stock_visibility`: внешняя система обязана различать эти два состояния. В schema.org
  `inventoryLevel` пишется только при `EXACT`, а при `HIDDEN` молчит и `availability`.
- **Отрицательный остаток числом не показывается никогда:** минус — след незаписанного прихода
  (правило `availabilityOf` в BC), а не товар, и такое место читается как «нет в наличии».
- **Видимость — показ, а не калитка:** кассу (там продавец видит число всегда), фильтр карты
  `?product=`, сверку остатков и заказ поставщику она не меняет; иначе настройка показа тихо
  стала бы настройкой доступности, и продавец, спрятавший число, исчез бы с карты. Это сказано
  строкой под плитками, а не спрятано в коде.
- **Число у места, сумма у продавца:** покупателю важно, сколько там, куда он поедет, а у
  онлайн-продавца место одно, и строка без числа выглядела бы недоделкой. Две полки одной точки
  склеиваются `mergeStockViews` (числа складываются, полоса берётся сильнейшая) — то же место в
  списке «где есть рядом» (DS).
- **Один компонент на четыре места показа** (`StockLine`): «Где взять», витрина предприятия,
  блок цены карточки и «где есть рядом». Вторая сборка той же строки разошлась бы с первой —
  урок BX о двух сборках одной витрины.
- **Короткие единицы — свой словарь, и это осознанно** (`products.stock.unit`): «Осталось: 11
  штука» не согласуется ни в одном языке, а ICU-множественное прогон переводов не осиливает
  (находки BD, BQ, BX). Прецедент другой формы того же слова — короткие имена дней (`dayShort`)
  в BN; граница — тест, требующий короткую форму каждой единице `OFFER_UNITS`.
- **Исполнено обещание ES:** политика паспорта не завела поля видимости, потому что самой
  видимости не было («у паспорта полей видимости нет вовсе»). Теперь она есть, и умолчание
  принадлежит политике. **Предела тут нет:** сколько своего товара раскрывать покупателю — дело
  продавца, в отличие от кэшбэка, который обещают деньгами.
- **В массовой загрузке два столбца, и пустые ничего не трогают** (`ReadRow.stock` заполняется
  только когда ячейка названа): иначе файл с одними ценами тихо раскрывал бы остаток или прятал
  его — дословно обещание EN «что не названо, не меняется». В API на запись поля есть (учётная
  система знает свой склад), и `PUT` без них уровень не сбрасывает.
- **Чего в разделе 7 нет и почему** (записано, чтобы не искать заново): зал занятий — это
  **точка** предприятия у слота (DI), складом он не является; мобильная локация — зона
  специалиста (DB); онлайн — флаг склада (BC). **Резерва нет:** его держат оплаченные или
  ожидающие заказы, а заказа покупателя и платежа по позиции в проекте нет ни одного (CK, DS,
  EV), и ёмкость занятия резервируется самой записью (DI). **Партий, серий и срока годности
  нет** — своя работа, следующий слайс (долг записан ещё в DV).
- **Живой прогон 9 декабря** (временные владелец и кладовщик без права на цену, своё
  предприятие с двумя точками и полками 2 и 9, товар, услуга и паспорт под политикой —
  `scripts/ex-live-seed.ts` / `ex-live-clean.ts`, всё убрано за собой; настоящий браузер с
  настоящими сеансами, 280/320/390 px по-русски через живой домен): умолчание дало «В наличии»
  и `stock_qty: null` в API; порог «много» отвергнут вслух и ничего не записал; порог 3 дал
  «Осталось мало» у полки с двумя и «В наличии» у полки с девятью; `EXACT` — «Осталось: 11 шт. ·
  по заявлению продавца» у продавца и 2 и 9 у мест, в API числа, в schema.org
  `inventoryLevel 11 pcs`; `PUT {"stock_visibility":"HIDDEN"}` ключом дал строку «продавец не
  раскрывает» на обеих витринах, `in_stock: null`, **порог 3 в базе цел** и `availability` из
  разметки исчез; негодный уровень — `stock_visibility_invalid`, незнакомое поле —
  `field_invalid`; у услуги блока в форме нет вовсе и строки наличия нет ни на одной витрине;
  кладовщик без `pricing` формы предложения не видит; у паспорта под политикой форма открылась
  с `EXACT`; выгрузка номенклатуры отдала оба столбца, правка `stock_visibility` в файле
  вернула чай в `BANDS` с порогом 4, а файл **без** этих столбцов поменял только цену и
  видимость не тронул; сверка остатков — 0 расхождений; `product-no-hscroll` и
  `cabinet-no-hscroll` зелёные на 280/320/390 px.
- **Воркер перезапущен:** он транзитивно импортирует `offers-rules.ts`, а тот — новый
  `stock-visibility.ts` (проверено обходом импортов, 160 файлов). Новых прогонов слайс не
  заводит.
- **Чего в слайсе нет намеренно:** партий, серий и срока годности; резерва; видимости у записи
  остатка; уровней «только для подписчиков» и «по запросу»; смены умолчания платформы (решение
  владельца); показа остатка в фиде карты (там факт, а не число); предела видимости в политике.

## Слайс EY — партии, серии и срок годности в остатке

Шипнуто 2026-12-09. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…` (**раздел 7**,
строка таблицы «Партия, серия, срок годности», и **12.3**), спека
`docs/superpowers/specs/2026-12-09-wpp-stock-lots-expiry-design.md`. Долг, записанный
дважды — в DV («партий и серий в остатках и чеках нет — волны 2–3») и в EX.

- **Живые адреса:** партии в остатках, раздел «Партии» и поля партии в форме движения на
  `/{locale}/cabinet/companies/[id]/warehouses/[wid]`; выбор партии в кассе
  `…/sales`; выключатель «вести партии» в блоке «Моё предложение»; партия и срок в чеке
  продавца и в копии покупателю; `lot` в `GET|POST /api/merchant/v1/stock` и
  `lot_tracking` в `PUT /api/merchant/v1/offers/[ref]`.
- **Данные:** `ProductLot` (@@unique companyId+productId+code), `StockBalance.{lotId,
  lotKey,expiresAt}`, `StockMovement.lotId`, `SaleLine.{lotId,lotCode,lotExpiresAt}`,
  `ProductOffer.lotTracking`; миграция `20261209120000_wpp_stock_lots` (аддитивная:
  прежние остатки получают пустой ключ партии и «срок без срока», то есть ведут себя
  ровно как до слайса).
- **Партия принадлежит предприятию и товару, а не паспорту мира:** код назначает тот, кто
  её получил или произвёл, и у двух продавцов одной вещи партии разные. Поле одно
  (`code`) — «партия или серия, как её называет производитель»: два кода на одну строку
  дали бы два разных опознания.
- **Ключ остатка — склад × товар × партия, и третьим полем идёт строка** (`lotKey`,
  `lotId ?? ""`): `NULL` в `UNIQUE` у Postgres ничего не держит (NULL-ы различны —
  записано ещё в ES), и `upsert` по тройке с nullable завёл бы **второй** «остаток без
  партии». Автор ключа один — `stockKey` (прецедент производного `docRubricKey` в BV).
- **«Без срока» — далёкая дата в снимке баланса, а не `NULL`.** Остаток читают тринадцать
  мест, и `OR` в каждом означал бы, что забытое место тихо продаёт просрочку — дефект
  класса BX (выключатели витрины читал только фид). Снимок `StockBalance.expiresAt` с
  `NO_EXPIRY` даёт **одно** условие `availableStockWhere` без `OR`, рабочий индекс и
  готовый порядок FEFO; автор снимка — тот же `applyDeltas`, а правка срока партии
  пересчитывает снимки в той же транзакции (`updateLot`). **Живой прогон этим правилом
  поймал три пропущенных места** (витрина предприятия, точки «где есть рядом» и счёт
  онлайн-полок в карточке), поэтому появилась граница: каждый вызов `prisma.stockBalance.*`
  в `src` обязан нести условие либо быть помечен `stock-all:` с объяснением.
- **Партии ведутся по желанию, выключателем предложения** (`lotTracking`). Выводить «ведём
  ли» из факта нельзя: кладовщик забыл бы партию, товар лёг бы в «без партии», и адресный
  отзыв его не нашёл бы — защита существовала бы только на бумаге.
- **Просроченная партия в наличии не считается и кассой не продаётся** (прецедент EH:
  ограниченная группа без лицензии гасит продажу), но **продавцу видна** и ждёт списания:
  молчание читалось бы как пропавший остаток. Списывают её обычным расходом или поправкой
  — платформа ничего не стирает.
- **Строка чека — одна партия.** Авторазбивки «три из этой, две из той» нет: два `lotId` в
  строке означали бы, что покупатель не знает, что купил (прецеденты DJ и EA). Не хватает
  в партии — касса говорит это числом (`lot_insufficient`), и кассир добавляет вторую
  строку. Код и срок печатаются **снимком** и видны покупателю: при отзыве партии человек
  с чеком должен понять, его ли это партия.
- **FEFO — подсказка, а не закон:** партия с ближайшим сроком подставляется сама, бессрочные
  идут последними, просроченная в выборе кассы отключена; выбрать другую вправе и кассир, и
  кладовщик — товар у них в руках, а у нас только запись.
- **Перемещение везёт ту же партию** (и приёмка, и отмена транзита, и возврат по
  отменённому чеку): партия — свойство товара, а не места.
- **Пороги остатка и события считаются по складу, а не по партии** (`AppliedDelta.warehouseAfter`):
  расход из одной партии не означает, что на полке кончилось.
- **Истечение не проходит молча:** суточный прогон `runLotExpirySweep()` (воркер `25 5 * * *`)
  поднимает событие автоматизации `STOCK_LOT_EXPIRING` **один раз на партию** (штамп —
  журнал самих событий, своей колонки под счётчик нет, решение BZ), и продавец вправе
  повесить на него правило (CO). Иначе товар исчезал бы из продажи без объяснения — дефект
  класса BG.
- **Срок годности покупателю на карточке не показываем:** наличие собирается по полкам
  многих продавцов, у партий сроки разные, и «до 10 декабря» было бы обещанием о чужом
  товаре. В чеке — показываем: там он про его покупку.
- **Четыре дефекта, которые поймал только живой прогон, все починены:** касса отвергала
  **любую** выбранную партию («этой партии нет на этой полке»), потому что партии полки
  читал экран, а разбор чека — нет; теперь их читает `readTillProducts` — то же чтение, что
  цены (урок BX о двух сборках); в форме движения даты партий печатались в формате
  **браузера** («12/8/2026» на русском экране — болезнь DD), и там же предлагалось «Без
  партии» у товара с включённым учётом, хотя действие такое движение отвергает (правило BI
  «обманка хуже отказа»); и партия **не печаталась в чеке** вовсе, хотя в базе лежала, —
  то есть главный смысл слайса до покупателя не доходил.
- **Найдено измерением, а не глазом:** страница склада ехала вбок на **125 px** при 280 px —
  `truncate` стоял на inline-ссылке без `block`, и длинное имя товара растягивало документ
  (дефект старше слайса, жил с BC). Склад с партиями добавлен в
  `tests/e2e/cabinet-no-hscroll.spec.ts` с длинным кодом партии — мерить надо заполненный
  раздел, а не пустой (находка CC).
- **Русские слова:** «batch → партия» (never «пакет» — то слово занято пакетом загрузки DU),
  «срок годности», «приход → incoming stock, never «чек»» (прогон перевода дал «в чеке
  указывается партия» там, где речь о складском приходе — та же двусмысленность, что
  «receipt» в CM). Пары добавлены в глоссарий `scripts/translate-messages.ts`.
- **Живой прогон 9 декабря** (временные продавец и кладовщик, своё предприятие с точкой,
  полкой и оптовым складом, товар с тремя партиями — живой, истекающей через 3 дня и
  просроченной, второй товар без учёта партий и ключ API — `scripts/ey-live-seed.ts` /
  `ey-live-clean.ts`, всё убрано за собой; настоящий браузер с настоящим сеансом, 390 px
  по-русски через живой домен): публичная страница показала **10 шт.** вместо 15 —
  просроченные 5 в наличие не пошли, у товара без партий прежние 7; API отдал четыре строки
  с кодами партий и пометкой `expired`; приход кодом `L-NEW` со сроком завёл партию
  (остаток партии 12, доступный остаток склада 22), повтор с тем же `external_id` дал
  `duplicate: true`, негодный срок — `lot_expires_at_invalid`; расход без партии при
  включённом учёте — `lot_required`, расход больше, чем в партии — `insufficient_stock`,
  **списание просроченной партии прошло** и доступный остаток не изменился; на странице
  склада партии идут порядком FEFO (просроченная первой, с пометкой «просрочен 08.12.2026»),
  форма прихода просит код и срок, форма расхода — выбор партии с остатками и русскими
  датами, кнопка погашена со словами, пока партия не выбрана; касса подставила `L-SOON`
  (ближайший срок) и отключила просроченную; продажа 2 шт записала чек № 1, партия и срок
  напечатаны и в чеке продавца, и в копии покупателю; отмена чека с причиной вернула товар
  **в ту же партию** (2 → 4); прогон событий сказал про истекающую и просроченную партии по
  **одному разу** (повтор — `skipped`); сверка остатков — **0 расхождений**; e2e узкого
  экрана зелёный на 280/320/390 px, 360 файлов тестов и 4687 проверок зелёные.
- **Чего в слайсе нет намеренно:** адресного отзыва партии (выбор партий из списка, гашение
  только затронутых полок, письма владельцам партий — следующий слайс: он стоит на партиях,
  которых до сегодня не было); серийных номеров экземпляров (ТЗ 13А.1 — это один экземпляр,
  а не количество, и ему нужна связь с NFT, которого нет); резерва (его держат оплаченные
  заказы, а заказа покупателя и платежа по позиции в проекте нет — CK, DS, EV); партий в
  массовой загрузке DU и в заказе поставщику BI (столбцы файла — один набор условий, и
  приписать их партии значило бы угадать, какой); срока годности как свойства паспорта
  («годен 24 месяца от выпуска» — это заявление о вещи, а продавать и списывать приходится
  конкретную партию).

## Слайс EZ — адресный отзыв партии

Шипнуто 2026-12-09, следом за EY. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 12.3**: «покупателям **этих партий** — уведомление с инструкцией»), спека
`docs/superpowers/specs/2026-12-09-wpp-targeted-recall-design.md`. Долг, записанный дважды:
DV («адресной рассылки не будет — партий и серийных номеров в остатках и чеках у нас нет
вовсе») и EY, который назвал этот слайс своим продолжением дословно.

- **Живые адреса:** чипы своих партий в разделе «Жизненный цикл и отзыв партии»
  (`/{locale}/cabinet/companies/[id]/products/[productId]`), перечень своих отозванных
  партий у продавца там же, пометки на `…/warehouses/[wid]` и в кассе `…/sales`, свои слова
  плашки на `/{locale}/product/[slug]`.
- **Данные:** `ProductRecall.batchCodes String[]`, `ProductLot.recallId`,
  `StockBalance.recalledAt`; миграция `20261209180000_wpp_targeted_recall` (аддитивная,
  **без бэкфилла**: живых отзывов и партий в базе было ноль).
- **Что было неверно.** Отзыв одной партии гасил **всю торговлю всех продавцов** позиции,
  включая тех, у кого на полке другая партия: продавец с полным складом безопасного товара
  терял его по слову производителя, который ему ничего не возмещает — ровно то, чего DV не
  допустил у снятия с производства и не избежал у отзыва. А покупателю с безопасной партией
  уходило письмо «ваша вещь отозвана»: письмо тому, кого беда не касается, обесценивает
  следующее письмо, которое его коснётся.
- **Отзыв называет коды, а не строку.** `batchCodes` — источник, человеческая `batches`
  стала **производной** (`codes.join(", ")`) и печатается покупателю: у факта один автор
  (прецеденты `lotKey` EY, `stockKey` EY, выводимого адреса BM). Коды выбираются **чипами
  своих партий** (с остатком) плюс набираются руками — партия могла уйти в розницу, а у
  производителя строки склада нет вовсе: вести у нас склад он не обязан.
- **Сопоставление по коду, без учёта регистра** — то же правило, которым `ensureLot` узнаёт
  партию при приёмке (EY): код напечатан на упаковке, и это единственное общее между
  производителем и продавцом. По похожести не сопоставляем (правило CJ): «L-2411» и
  «L-2412» похожи, а это разные партии.
- **Адресно гасим, когда знаем; не знаем — гасим целиком** (`sellerRecallHold`, чистая и под
  тестом): все выпуски → весь hold предложения (поведение DV); продавец партий не ведёт →
  весь hold, потому что мы не знаем, какая партия у него на полке, и оставить торговлю
  значило бы **утверждать**, что она другая; есть остаток **без партии** с количеством > 0 →
  то же основание; иначе — гасим только совпавшие партии, предложение живо.
- **Гаснет тем же снимком, что просрочка:** `StockBalance.recalledAt`, и
  `availableStockWhere` стало `{ expiresAt: { gt: now }, recalledAt: null }` — **одно**
  условие без `OR`, уже стоящее в тринадцати местах чтения остатка (приём EY). Граница EY
  расширена на `tx.stockBalance` — дверь отзыва пишет транзакционным клиентом, и правило
  обходилось бы одной буквой; она же сразу потребовала пометки `stock-all:` у правки снимка
  срока в `lot-write.ts`.
- **Источник правды — `ProductLot.recallId`**, снимок пересчитывает **та же дверь**
  (`src/lib/products/recall-apply.ts`), что объявляет и отменяет отзыв. И **приёмка**
  (`ensureLot`) помечает партию с отозванным кодом сразу: иначе отзыв обходился бы новым
  приходом — дефект того класса, который живой прогон DV нашёл у цены, заведённой после
  объявления. Живой прогон: киоск, набравший « l-bad » строчными, получил партию уже
  помеченной.
- **Письмо покупателю адресное и разными словами** (`SaleLine.lotCode`): совпал код —
  «ваша покупка из отозванной партии <код>»; код неизвестен (продавец партии не вёл) —
  «мы не знаем партию вашей покупки, сверьте код на упаковке». Покупателю с **другой**
  партией не пишем вовсе. Записи на занятия и абонементы адресного письма не получают:
  партий у занятия не бывает. Продавцам — **три** исхода своими словами (торговля
  остановлена целиком / помечены ваши партии / отзыв вас не затронул, проверьте коробки
  руками: мы видим свои записи, он видит коробки).
- **Отозванная партия остаётся видимой продавцу** (как просрочка в EY): он её списывает и
  возвращает по инструкции, и из выбора движения она **не убирается** — её надо списать и
  принимать обратно от покупателей. Платформа ничего не стирает.
- **Касса и склад называют отзыв своими словами** (правило BG): «просрочена» и «отозвана
  производителем» — разные вещи; FEFO отозванную не подставляет, `lotState` ставит отзыв
  старше срока, у `validateSale` свой код `lot_recalled`, а поле у кассы **то же**, что
  читает сервер (`recallId`, не `recalled`) — иначе браузер отключал бы, а проверка
  пропускала.
- **Три устаревшие строки, которые нашёл живой прогон:** вступление раздела и подпись формы
  говорили «отзыв останавливает продажи **везде**» и «продавцы немедленно прекращают
  продажи» — после этого слайса неправда; плашка покупателю говорила то же. У адресного
  отзыва теперь свои слова на всех трёх экранах (освежить уже переведённую строку можно
  только удалив ключ из локалей — находка BQ).
- **Живой прогон 9 декабря** (временные производитель с партиями `L-GOOD`/`L-BAD`, продавец
  **с** учётом партий, продавец **без** него и три покупателя — по отозванной партии, по
  другой партии и без партии вовсе; `scripts/ez-live-seed.ts` / `ez-live-clean.ts`, всё
  убрано за собой; настоящий браузер с настоящими сеансами, 390 px по-русски через живой
  домен): чипы показали «L-BAD · 30 в остатке», нажатие дало «Партии для отзыва: 1» и поле
  `L-BAD`; объявление дало `offersHeld: 1, lotsFlagged: 2` и `noticedBuyers: 2` — то есть
  покупатель **другой** партии письма не получил; предложения фабрики и лавки остались
  живыми, киоск (партий не ведёт) погашен целиком и получил кнопку «на моей полке нет ни
  одной отозванной партии»; у лавки «Ваша цена остаётся на полке, но эти ваши партии
  отозваны» и перечень «L-BAD · 5 в остатке»; склад показал «Партия L-BAD · отозвана
  производителем»; касса — «7 на полке» вместо 12, партия `L-BAD · отозвана` **отключена**,
  `L-GOOD` подставлена сама; публичная страница — плашка с кодом и адресной формулировкой,
  а в «Где купить» фабрика и лавка без киоска; отзыв без кодов и отмена без причины
  отвергнуты своими словами; отмена вернула hold, пометки и остаток 72; «все выпуски»
  погасили три предложения и партий не метили; журнал прочитался рассказом с кодами и
  числами; сверка остатков — **0 расхождений**; e2e узкого экрана зелёный на 280/320/390 px,
  361 файл тестов и 4707 проверок зелёные.
- **Чего в слайсе нет намеренно:** серийных номеров экземпляров (ТЗ 13А.1 — это один
  экземпляр, а не количество); записи отзыва в смарт-контракт (ни одной транзакции проект
  не отправлял); отзыва по дате выпуска или сроку годности («всё, что выпущено до 1 ноября»
  — `producedAt` у продавца заполнен не всегда, а правило, работающее у половины, хуже
  отсутствия правила); автоматического списания отозванного остатка (списывает человек —
  правило EY); партий в массовой загрузке DU и в заказе поставщику BI (решение EY не
  изменилось).

## Слайс FA — метка на упаковке: проверка партии покупателем и этикетки

Шипнуто 2026-12-09. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 13А.1**), спека `docs/superpowers/specs/2026-12-09-wpp-package-label-lot-check-design.md`.
Слайс EM завёл GS1 Digital Link и записал честную оговорку в собственном коде: хвост
`/10/<партия>` «принимается и ведёт туда же — партий и серий в данных нет ни одной
строкой». EY завёл партии со сроком, EZ — адресный отзыв по кодам, и **обещание стало
исполнимым**: это единственное место, где человек без учётной записи и без привязанного
чека узнаёт про **свою** упаковку.

- **Живые адреса:** `/01/<GTIN>/10/<код>` → `/{locale}/product/<slug>?lot=<код>`; блок
  «Партия с упаковки» на `/{locale}/product/[slug]`; `…/products/[productId]/labels` —
  лист этикеток в кабинете (указатель на странице паспорта).
- **Миграции нет:** слайс не заводит ни одной колонки — он сводит два уже имеющихся
  факта (коды отзыва EZ и срок партии EY) в один ответ.
- **Главное — отзыв, а не срок.** Отзыв объявляет производитель кодами — это публичный
  факт о вещи, одинаковый у всех продавцов. Срок лежит у строки партии **продавца**, и у
  одного кода у двух продавцов он бывает разным: поэтому срок показывается только когда
  он **один** у всех найденных строк, а разошёлся — говорим это словами и отправляем к
  упаковке. «Вероятный» срок — выдумка (правило BD). Живой прогон это и проверял: у
  фабрики `L-GOOD` до июня, у лавки — до февраля, и экран честно сказал «продавцы
  указывают разные сроки».
- **«Не знаем» и «всё в порядке» — разные ответы.** Партии с таким кодом у нас может не
  быть вовсе: учёт партий включается по желанию (EY). Выдать молчание данных за
  безопасность нельзя — цена ошибки здоровье.
- **Сопоставление по коду без учёта регистра** — тем же `lotCodeRecalled`, которым
  сопоставляет EZ, и тем же правилом, которым `ensureLot` узнаёт партию при приёмке:
  код напечатан на упаковке, и это единственное общее между производителем и продавцом.
  По похожести не сопоставляем (правило CJ): «L-2411» и «L-2412» похожи, а это разные
  партии. Живой прогон: ` l-bad ` строчными нашёл отозванную партию.
- **Отозванная партия гасит общую плашку отзыва** (`hideRecall`): адресный блок несёт ту
  же причину и ту же инструкцию, а два блока об одном читались бы как два события
  (правило CV «один факт — одно место»). Не отозванная, наоборот, плашку **оставляет** и
  прямо отправляет к ней — человек обязан знать, что отзыв вообще есть.
- **У отозванной партии срок не печатаем вовсе:** отзыв старше срока (правило `lotState`
  EY), а «годен до» рядом с «не используйте» — противоречие внутри одного блока.
- **Партия ищется только у этого паспорта**, а не у модели и её вариантов: партия
  принадлежит паре «предприятие × товар», а у варианта свой штрихкод и своя упаковка.
  Отзыв, наоборот, читается и у модели — он каскадит на варианты (DV, EZ).
- **Архивная партия остаётся ответом** (архив значит «мы её больше не ведём», а банка
  стоит у человека на полке), но на **этикетках** её нет: клеить такую наклейку незачем.
- **Этикетка печатает GS1-линк при штрихкоде, иначе прямую ссылку с `?lot=`:** GS1-линк
  читают чужие системы и он сам выбирает язык по `Accept-Language` (EM), но требует
  GTIN, а партии бывают у товара без штрихкода (правило BB).
- **NFC не программируем, и это сказано словами:** метку пишет устройство, у нас только
  адрес — тот же, что в QR. Своего сканера не заводим: QR читает штатная камера телефона
  (решение `QrButton`).
- **Прав новых нет:** этикетку паспорта видит `products: VIEW`, коды партий —
  `warehouses: VIEW` (это сведения о хозяйстве, а не о вещи), и без доступа к складам
  вместо кодов стоит строка со словами, а не пустой раздел.
- **Два дефекта, которые поймал только живой прогон, оба починены:** этикетка
  просроченной партии говорила «Годен до 29 нояб. 2026» (подпись-ложь на наклейке —
  правило AI), а этикетка **отозванной** — «Годен до 7 февр. 2027»; теперь обе помечены
  «не печатать» красным, и скрыть их нельзя: продавец должен видеть, какие наклейки
  клеить не надо. Там же по-русски вышло «Срок годности истёк 29 нояб. 2026 г..» —
  двойная точка от «г.» плюс точка фразы (финальные точки убраны из строк срока во всех
  двенадцати языках) и «Отозвано производителем» вместо «Партия отозвана».
- **Ловушка проверки, уже записанная в CL, повторилась:** grep по HTML находит любую
  строку, потому что в разметку вшит сериализованный словарь переводов — «общая плашка
  скрыта» пришлось проверять **браузером** по дереву страницы, а не поиском по ответу.
- **Живой прогон 9 декабря** (временные производитель, продавец и кладовщик, паспорт со
  штрихкодом и тремя партиями — живая, просроченная и отзываемая, второй паспорт **без
  штрихкода**, та же `L-GOOD` у лавки с другим сроком — `scripts/fa-live-seed.ts` /
  `fa-live-clean.ts`, всё убрано за собой; запросы снаружи через живой домен, кабинет
  настоящим браузером с настоящим сеансом на 280/320/390 px по-русски):
  `/01/4006381333931/10/L-BAD` дал 307 на `/ru/product/falive-jam?lot=L-BAD`, без хвоста —
  без параметра, серия `/21/SN-7` — тоже без параметра, код со знаками адреса пережил
  круг; отзыв `L-BAD` объявлен **чипом своей партии** в кабинете, и адресный блок встал
  первым с причиной и инструкцией, а общая плашка исчезла; `L-GOOD` дал «в отзыв не
  входит» **плюс** плашку с перечнем ниже; `L-OLD` — «срок годности истёк 29 нояб.»;
  `L-NOPE` — «у нас нет записи об этой партии»; этикетки отдали четыре QR
  (`/01/…`, `/01/…/10/L-OLD`, `/10/L-BAD`, `/10/L-GOOD`), у паспорта без штрихкода — две
  прямые ссылки с `?lot=`; кладовщику без права на паспорта страница — 404, с правом на
  паспорта без складов — этикетка паспорта и строка «нужен доступ к складам»; анониму —
  вход; отмена отзыва с причиной вернула «эта партия не отозвана» и срок; сверка
  остатков — 0 расхождений; `tests/e2e/cabinet-no-hscroll.spec.ts` (в список добавлен
  адрес этикеток) зелёный на 280/320/390 px, 362 файла тестов и 4724 проверки зелёные.
- **Чего в слайсе нет намеренно:** серийных экземпляров и `mintInstance` (ТЗ 8 и 24 —
  блокчейн, ни одной транзакции проект не отправлял); истории владения (её держит NFT);
  формата цифрового паспорта ЕС (делегированные акты ESPR не опубликованы — решение EM);
  печати штрихкода EAN (сайт штрихкоды читает, а не печатает — BB-2); записи NFC; своей
  таблицы «этикетка напечатана»; отзыва в публичном API (его там не было и до слайса).
- **Воркер не перезапускался намеренно:** `src/lib/products/lot-check*` он не
  импортирует, новых прогонов слайс не заводит.

## Слайс FB — единицы по стране покупателя и размерная сетка

Шипнуто 2026-12-09, следом за FA. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 17, первая строка таблицы**: «значения в метрической системе + автоматический
пересчёт; таблицы соответствия размеров»), спека
`docs/superpowers/specs/2026-12-09-wpp-units-size-chart-design.md`. Долг, который записал
сам слайс EP: он закрыл раздел 17 кроме этой строки, завёл колонку
`CountryProfile.unitSystem` с комментарием «читать её начнёт слайс пересчёта» — и **ни одна
строка кода её не читала** (та же болезнь, что `Company.sellerAccessDefault` от EF до ES).

- **Живые адреса:** раздел «Размерная сетка» в
  `/{locale}/cabinet/companies/[id]/products/[productId]` и на шаге характеристик мастера;
  пересчёт величин и таблица сетки на `/{locale}/product/[slug]` (меняется выбором страны
  `?country=XX` слайса EI); `size_chart` в `GET /api/public/v1/products/<ref>`; три системы
  единиц в `/{locale}/admin/country-profiles`.
- **Данные:** `Product.sizeChart Json?`; миграция `20261209210000_wpp_size_chart`
  (аддитивная, **без бэкфилла**: вывести сетку из оси «размер» значило бы придумать
  соответствие, которого продавец не заявлял — прецеденты AR, DR, DV, EI).
- **Пересчёт — показ, а не данные.** В базе остаётся метрика продавца, имперское значение
  считается при отрисовке и стоит **рядом**, в скобках: «250 г (8,82 oz)». Подменить
  значение продавца своим вычислением нельзя (правило BI «у факта один автор»), поэтому в
  публичное API и в schema.org уходит метрика — пересчёт принадлежит экрану, как видимость
  остатка в EX.
- **Систем три, а не две: `METRIC`, `US`, `UK`.** Масса и длина у США и Великобритании
  одинаковы (oz, lb, in, ft), а **объём различается**: жидкая унция 29,5735 мл против
  28,4131, галлон 3,7854 л против 4,5461 — один переключатель «имперские» на оба соврал бы
  в объёме (то же решение, которым DR отказался держать одну ставку налога на все страны).
  Живых профилей в базе было ноль (проверено запросом), поэтому `IMPERIAL` переименован, а
  не доживает синонимом; список живёт у самого пересчёта (`src/lib/units/convert.ts`),
  автор значения один.
- **Нет профиля — пересчёта нет, и это не догадка.** Правило EP сохранено дословно:
  выключенный или незаведённый профиль **молчит**. Значит покупатель из страны без профиля
  видит метрику: мы не знаем, как его страна читает величины, а подставлять систему по
  своему списку стран значило бы завести вторую таблицу стран рядом с профилями (болезнь
  своей копии локалей, уборка AU).
- **Цена не пересчитывается никогда** (правила BC и AV: пересчёт обещал бы платёж по нашему
  курсу). Единица предложения (`kg`, `pcs`, `place`) остаётся как есть; пересчитываются
  только величины характеристик и мерки сетки.
- **Размерная сетка — заявление продавца, а не наша таблица соответствия.** Разбор EP
  верен: сетки у брендов разные, и общая таблица «M = US 8» врала бы у половины марок.
  Платформа делает ровно два дела — показывает таблицу и **узнаёт колонку покупателя** по
  выбранной стране (карта «страна → колонка» в коде со штампом даты проверки, приём
  `COUNTRY_TAX_HINTS` в DR). Колонки закреплены теми рынками, что называет ТЗ (US, EU, UK,
  JP, CN): свободные колонки сделали бы таблицу нечитаемой машиной. Порядок колонок **не
  меняется** — переставленные читались бы как другая таблица; пустая колонка покупателю не
  показывается. Плюс одна **мерка в сантиметрах** со своим названием от продавца («обхват
  груди», «длина стопы») — единственное число таблицы, которое мы вправе пересчитать.
- **Три состояния подписи, и ни одно не молчит:** колонка покупателя отмечена; страна есть
  в карте, но продавец её колонку не заполнил; страна не выбрана вовсе. Одна общая фраза
  «столбец для вашей страны отмечен» врала бы в двух случаях из трёх — поймано живым
  прогоном на стране без профиля.
- **Сетка живёт у модели, вариант наследует её чтением** (`inheritProduct`, DT): у футболки
  размера M сетка модели. Блок прав — `attributes` (ED): сетка это характеристика вещи.
  Поле есть только у **товара** (`sizeChartApplies`): у занятия и услуги размеров не
  бывает, а поле, которого не бывает, обманка (правило BI).
- **Сборка значений формы стала одной дверью** (`productFormValues` + `productPayload` в
  `src/lib/products/form-values.ts`): правка паспорта и возврат в черновик мастера собирали
  один и тот же объект **дважды**, и новое поле первым же сохранением из мастера терялось
  бы молча (урок BX о двух сборках одной витрины).
- **Пять дефектов, которые поймал только живой прогон, все починены:** разбор читал мерку
  только строкой, а в JSONB лежит число — **колонка мерок исчезала при каждом чтении из
  базы** (накрыто тестом); наше пересчитанное число печаталось точкой («37.8») рядом с
  ценой, где на русской странице запятая (теперь форматтер страницы, правило EQ); новые
  метрические обозначения остались латиницей в ru и zh («92 cm» рядом с «250 г» — одна вещь
  двумя алфавитами); подпись сетки обещала отмеченный столбец там, где он не отмечен; а в
  строке «выберите страну» стояло **английское название чужого раздела**, то есть оно вышло
  бы по-английски на всех двенадцати языках (болезнь AU).
- **Русские слова:** «размерная сетка» (never «таблица размеров»), «мерка» (never
  «измерение»), «на бирке» (never «на ярлыке»), «пересчёт» (never «конвертация») — пары
  добавлены в глоссарий `scripts/translate-messages.ts`; освежить уже переведённую строку
  можно только удалив ключ из локалей (находка BQ).
- **Живой прогон 9 декабря** (своё временное предприятие, паспорт одежды с сеткой и
  мерками, паспорт занятия, профили `US`/`UK`/`CZ` — `scripts/fb-live-seed.ts` /
  `fb-live-clean.ts`, всё убрано за собой; настоящий браузер с настоящим сеансом,
  280/320/390 px по-русски через живой домен): у покупателя из США «250 г (8,82 oz)» и
  отмеченная колонка US с мерками «92 см (36,2 in)», из Великобритании — та же масса и
  колонка UK, из Чехии и Австрии — метрика и колонка EU, из Бразилии — метрика без
  колонки и честная строка «выберите страну»; мерка 900 см отвергнута вслух, строка без
  соответствий — своими словами, заполненная строка «XL · US 12 · 104 см» сохранена и
  записана в историю паспорта словами («Размерная сетка»), а не кодом; у занятия раздела
  сетки в форме нет вовсе; публичное API отдало сетку в сантиметрах и `null` у занятия;
  горизонтальной прокрутки нет (таблица прокручивается **внутри своей рамки**, страницу не
  растягивает).
- **Чего в слайсе нет намеренно:** своей таблицы соответствия размеров платформы («M = US 8
  = EU 38») — она была бы нашим утверждением о чужом товаре; пересчёта в кабинете продавца
  (там он вводит своё, в метрике) и в аудиоверсии (она на языке паспорта, а не страны
  покупателя); пересчёта цены и единицы предложения; сетки у мини-паспорта (у частного лица
  одна вещь, а не модельный ряд); сетки в массовой загрузке DU и в API на запись (ячейка CSV
  — одно значение, а сетка вложенная таблица; паспорт через API не правится вовсе — решение
  EN); подстановки системы единиц по списку стран без профиля; расчёта размера по длине
  стопы (печатаем мерку продавца, а не считаем размер по ней).
- **Попутно:** портал разработчика (EM) теперь называет сетку в перечне читаемого и прямо
  говорит, что наружу уходит метрика, а пересчёт принадлежит экрану — перечень, умолчавший
  о поле, означает, что внешняя система о нём не узнает.
- **Воркер перезапущен, и это выяснилось обходом импортов, а не на память:** список систем
  единиц переехал в `src/lib/units/convert.ts`, а его реэкспортирует `country/profile.ts`,
  который воркер читает прогоном страновых задач (EP) — то есть новый модуль попадает в его
  170 файлов. Новых прогонов слайс не заводит.

## Слайс FC — доказательство прав на бренд: заявка производителя и паспорт в двери письма

Шипнуто 2026-12-09, следом за FB. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 13А.3**, второй пункт: «передача паспорта бренду требует доказательства прав:
регистрация товарного знака, подтверждённый домен бренда, документы компании; решение —
модератор с записью в контракт»), спека
`docs/superpowers/specs/2026-12-09-wpp-brand-rights-proof-design.md`. Самый ранний по
номеру незакрытый кусок ТЗ, не ждущий чужой службы.

- **Что было неверно.** Заявка производителя (`ProductClaim`, BB) собирала **одно
  свободное поле** слов, а лист проверок дела требует от модератора ответить «право на
  бренд доказано» — то есть он решал по абзацу «это наш бренд». И вторая дыра: дверь
  «письмо с домена» (CI) умеет доказывать домен DKIM-подписью и передавать по нему
  объекты, но паспортов в её списке не было — в день CI поля `Product.brandWebsite` не
  существовало вовсе (его завёл ET 8 декабря). Третий пункт 13А.3 («права сотрудников
  отзываются сразу при увольнении») **уже исполнен**: доступ читается из базы на каждом
  запросе (AS), уход из команды действует тем же сеансом (BE, DD). Первый пункт
  (мультиподпись ключами организации) принадлежит блокчейну, которого нет.
- **Живые адреса:** `/{locale}/product/[slug]/claim` (доказательства по видам), раздел
  «Заявка» в `/{locale}/admin/cases/[id]`, цели заявки в разделе «Письмо с домена» того же
  экрана, `/{locale}/project-invite/[token]` (приём с выбором предприятия).
- **Данные:** `ProductClaim.{trademarkNumber,trademarkOffice,trademarkUrl,brandDomain}`,
  `ClaimSubjectKind += PRODUCT`, `DomainClaimInvite.acceptedCompanyId`; миграция
  `20261209220000_wpp_brand_rights_proof` (аддитивная, **без бэкфилла**: прежним заявкам
  доказательств задним числом не приписываем — прецеденты AR, DR, DV, EI).
- **Формата номера знака не проверяем** (дословно разбор BV о реквизитах и DR о ставках
  налога): номера национальны (EUIPO, USPTO, Роспатент, WIPO), своя таблица отстала бы в
  тот же месяц, а частичная проверка отвергала бы верный номер. Проверяем длину, отсутствие
  ссылки (правило BG) и управляющих знаков — **той же** `normalizeRequisite`, что служит
  реквизитам: второй набор правил для той же по смыслу строки разошёлся бы с первым (AU).
- **Номер и ведомство — вместе или никак:** номер без ведомства не проверить даже человеку
  (`302024…` принадлежит одному реестру, `018…` другому), ведомство без номера не говорит
  ничего. **Ссылка на реестр — своё поле** (решение BV): наше слово подтверждает лишь то,
  что его сказали, а адрес, по которому знак проверяют, — другое обещание; разбирается
  парсером адресов и только `https` (правило CP).
- **Документы — вложениями в нитку дела, восьмого приватного корня не заводим.** Корней
  уже семь (AO, BI, DF, EK, EC, KYB, медиа паспортов), а нитка дела (AO) **уже** приватна,
  **уже** привязана к делу и **уже** видна ровно двоим. Форма говорит это словами, а не
  принимает файлы.
- **Домен в заявке — заявление, доказательство даёт письмо.** В деле стоят два разных
  факта: сверка домена заявки с `brandWebsite` паспорта (той же `domainMatches`: равенство,
  родитель, поддомен, расхождение, «в паспорте сайта нет») и **подтверждён ли домен
  письмом** — есть ли у заявителя принятое приглашение одобренной заявки CI с доказанным
  доменом. Первое — сверка двух заявлений, второе — доказательство: подпись проверял наш
  сервер, ссылку мы отправляли на адрес того же домена.
- **Паспорт как цель двери письма:** кандидатами идут только **опубликованные** (черновика
  снаружи нет — правило DH), не снятые надзором и не слитые; занятый виден модератору с
  пометкой, но этой дверью не передаётся. Имя цели — с брендом: у одного домена бывает
  десяток паспортов, и «Чай» без бренда в списке не отличить от соседнего «Чая».
- **Владение достаётся предприятию, а не человеку** — главное отличие от двух прежних
  видов: куратором карточки монеты становится человек, а за содержание карточки мира
  отвечает лицо, прошедшее KYB (разбор CC). Поэтому на странице приглашения человек
  выбирает своё **залистованное** предприятие (членство и листинг проверяются в самой
  `acceptInvite`), а без предприятия ссылка честно говорит, куда идти. Автоматической
  передачи по письму нет: цель отмечает модератор (механика CI), то есть требование ТЗ
  «решение — модератор» исполнено без изменений. **Записи в контракт нет** — ни одной
  транзакции проект не отправлял (решение DH), и это сказано словами.
- **Набравший паспорт узнаёт о появлении хозяина** новым поводом вести
  (`owner_assigned`, язык кабинета получателя): правило BB отдаёт паспорт в правку любому
  залистованному предприятию, и с этого дня его правки идут хозяину предложениями —
  узнать об этом он должен от нас, а не из отказа формы.
- **Два дефекта, которые поймал только живой прогон, оба починены:** приветственное письмо
  о **паспорте** обещало «цены и пары с бирж и факты сети прямо с ваших узлов» — абзац
  принадлежит карточке монеты, и теперь он печатается только при своей цели, а у паспорта
  своя строка (что задаёт владелец и что делают продавцы); и заголовок страницы
  приглашения **ехал вбок на 23 px** при 280 px — дефект старше слайса (жил с CI), найден
  новым адресом в `tests/e2e/product-no-hscroll.spec.ts`, а не глазом.
- **Три расхождения слов, тоже из прогона:** прогон переводов назвал заявку производителя
  «жалобой правообладателя» (слово занято EK), проверяющего — «согласующим» (слово занято
  EE), а страница заявки звалась «Это наш продукт» при «компании» в подписях — одна вещь
  двумя словами (болезнь BQ). В глоссарий `scripts/translate-messages.ts` добавлены
  «manufacturer claim → заявка производителя», «trademark → товарный знак»,
  «moderator/reviewer → проверяющий».
- **Живой прогон 9 декабря** (временные набравший паспорта, представитель бренда,
  посторонний без предприятия и два проверяющих с правом только на `domainClaims` и
  `products` и заведённым вторым фактором; три опубликованных паспорта и черновик с одним
  сайтом бренда — `scripts/fc-live-seed.ts` / `fc-live-clean.ts`, всё убрано за собой,
  письмо прогона перенесено в `Archive`; настоящий браузер с настоящими сеансами,
  280/320/390 px по-русски через живой домен): номер без ведомства, `http://`-ссылка и
  «не домен вовсе» отвергнуты своими словами; верная заявка записала знак `018123456 ·
  EUIPO`, ссылку в реестр и домен, приведённый к `trientes.org` из `https://WWW.Trientes.org/about`;
  в деле «brandDomainCheck: matches the passport brand site (EXACT)» и «domainProvenByEmail:
  no — only the applicant's word»; письмо с `dkim=pass` завело заявку с тремя целями
  (`fclive чай`, `fclive кофе` выбраны, `fclive варенье` — «Уже есть владелец», черновик не
  попал вовсе), снятие галочки с кофе оставило одно приглашение; лист из пяти пунктов,
  «Я проверил(а)» → «одобрить должен кто-то другой», одобрение вторым проверяющим отправило
  приветственное письмо, и оно **пришло в наш ящик** с живой ссылкой и абзацем «паспорт
  достаётся предприятию»; посторонний по ссылке получил «Сначала зарегистрируйте своё
  предприятие», представитель бренда — выбор предприятия и передачу (`ownerCompanyId`,
  `acceptedCompanyId`, журнал «Владение паспортом получено по подтверждённому домену»),
  повтор ссылки — «Эта ссылка уже использована»; вторая заявка (на кофе) показала в деле
  «domainProvenByEmail: yes — DKIM, 2026-12-09, trientes.org» и прошла две подписи с
  кнопкой «Подтвердить производителя» — оба пути привели к одному: паспорт у бренда, в
  аудите `APPROVE_DOMAIN_CLAIM` и `APPROVE_PRODUCT_CLAIM`; горизонтальной прокрутки нет на
  280/320/390 px, поля ввода 16 px.
- **Чего в слайсе нет намеренно:** мультиподписи ключами организации и восстановления ключа
  (13А.3, пункт 1 — блокчейна нет); записи решения в контракт; своей проверки товарного
  знака по реестрам EUIPO/USPTO/WIPO (у каждого свой интерфейс и своя регистрация, платных
  тарифов не берём — решение BL); передачи паспорта по домену без модератора; отзыва
  владения паспортом (живого случая не было — правило AT); признака «домен подтверждён» у
  предприятия вообще (дверь письма отдаёт объекты, а не заводит признак); загрузки
  документов в форму заявки.

## Слайс FD — подтверждения экспертов и достижимый уровень L4

Шипнуто 2026-12-09. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 5** блок «Подтверждения», **6** роль «Эксперт / верификатор», **10** бейдж
«Проверено экспертом», **8** `attest`), спека
`docs/superpowers/specs/2026-12-09-wpp-expert-attestations-design.md`. Самый ранний по
номеру незакрытый кусок ТЗ, не ждущий чужой службы.

- **Что было неверно.** `level.ts` (слайс DG) носил дословную оговорку «L4 у нас
  **недостижим честно**: он требует подписанного подтверждения эксперта, а такой модели в
  проекте нет вовсе», а `level-input.ts` — строку `attestations: 0`. То есть четвёртая
  ступень была нарисована на экране и недостижима по построению, а блока «Подтверждения»
  из таблицы раздела 5 не существовало ни одной колонкой.
- **Живые адреса:** раздел «Подтверждения экспертов» в
  `/{locale}/cabinet/companies/[id]/products/[productId]` (стюарду),
  `/{locale}/cabinet/companies/[id]/attestations` и плитка «🔬» в «Хозяйстве» (эксперту),
  раздел и бейдж на `/{locale}/product/[slug]` (покупателю), блок «Эксперт / верификатор»
  на `/{locale}/admin/companies/[id]` (владельцу платформы), поле `attestations` в
  `GET /api/public/v1/products/<ref>`.
- **Данные:** `enum ExpertKind { LAB CERTIFIER ASSOCIATION }`,
  `Company.{expertKind,expertScope,expertSince,expertGrantedById,expertNote}`,
  `enum AttestationStatus`, `ProductAttestation` (@@unique productId+block+expertCompanyId),
  коды аудита `GRANT_COMPANY_EXPERT`/`REVOKE_COMPANY_EXPERT`; миграции
  `20261209230000_wpp_expert_attestations` и `…231000_wpp_expert_audit_actions`
  (аддитивные, **без бэкфилла**: признака эксперта не было ни у кого, и приписать его
  задним числом значило бы выдать наше умолчание за решение платформы).
- **Экспертом предприятие становится решением платформы, а не прохождением KYB.** KYB
  означает «лицо проверено», а лаборатория, сертификационный орган и ассоциация — это
  утверждение о **роде** организации, которое подтверждаем мы (тот же разбор, которым FC
  отдал решение о правах на бренд модератору). Дай право подписи всякому с KYB — и бейдж
  «Проверено экспертом» перестанет что-либо значить в первый же день. Выдаёт **владелец
  платформы** (`requireOwner`): это выдача права, видимого каждому покупателю, то есть то
  же, что выдача прав сотруднику (AS). Блок виден только ему — форма, которую действие
  отвергает, обманка (правило BI).
- **Признак гаснет сам, если гаснет лицо.** Экспертом считается предприятие, у которого
  разом: выдан признак, `kybStatus = APPROVED`, одобрен листинг и нет надзорного снятия.
  Проверяется **при чтении**, а не прогоном (приём AS об истёкшем праве).
- **Подтверждение ставится только по просьбе стюарда.** У лаборатории нет способа
  доказать нам испытание — подтверждение это её слово плюс её бумага; самостоятельная
  подпись чужого паспорта означала бы, что «дружественный эксперт» поднимает карточки до
  L4 без ведома хозяина, а мы публикуем чужие утверждения о чужом товаре. Просьба стюарда
  и есть согласие хозяина на то, что имя эксперта встанет в его паспорт. Двух дверей к
  одному факту не заводим (правило BI).
- **Подпись самому себе подписью не является** (`attestationConflict`, приём
  `src/lib/authz/conflict.ts` в AS): эксперт не подтверждает паспорт, которым
  распоряжается сам (`self_steward`), который он же продаёт (`self_seller`) или правит
  участником ED (`self_member`).
- **Подтверждается блок и ровно тот его вид, который эксперт видел:** свой снимок и хэш
  (`attestationHash` на том же `canonicalJson`, что хэш версии EE). Правка блока делает
  подтверждение **устаревшим** — оно уходит из бейджа и из L4, но покупателю видно
  строкой с пометкой: «лаборатория проверяла прежний вид паспорта» честнее молчания
  (правило BN). Дословно приём `audioTextHash` из BZ/DL. Своей строки `ProductBlockVersion`
  подтверждение не заводит: версии EE принадлежат очереди согласования и есть лишь у
  блоков под ней, а подтверждение отвечает на другой вопрос — «что именно проверили».
- **Хэш считается только из полной строки паспорта, и это ловушка, найденная до прогона.**
  Страницы выбирают поля явным `select`, и снимок блока, собранный из такой строки, не
  сошёлся бы со снимком, который подписывал эксперт: **все подтверждения разом читались бы
  как устаревшие**, а новое поле блока ломало бы их молча. Поэтому
  `readProductAttestations` берёт **идентификатор**, а не готовую строку, и читает паспорт
  сам — у значения один автор (правило BI).
- **Файла заключения не принимаем, и это решение.** Подтверждение несёт номер заключения
  и/или адрес его публикации (`https`, парсером адресов — правило CP), хотя бы одно из
  двух обязательно: «мы проверили» без ссылки на бумагу неопровержимо. Скан той же бумаги
  продавец вправе положить в блок «Документы» (EP умеет номер, знак, кем подтверждён, срок
  и адрес реестра). Своя дверь загрузки означала бы **восьмой** корень медиа, восьмую
  дверь согласия на права (EK) и восьмое место, где жалоба правообладателя снимает ссылку
  — заводим, когда живая лаборатория попросит (правило AT).
- **Любое живое подтверждение даёт L4**, и карточка называет проверенный блок и эксперта.
  Своей иерархии блоков («подпись на медиа не считается») не вводим: эксперт сам отвечает
  за то, что подписывает, и «проверено: Медиа» видно глазом. Дешёвым L4 от этого не стал —
  он требует взятых L1–L3, признака платформы у эксперта и просьбы стюарда.
- **Подписывает владелец предприятия-эксперта** (как приём платежей CP, ключи API CL,
  политики ES): это заявление от имени проверенного лица, а не настройка раздела.
  Пятнадцатого раздела прав не заводим (правило BE) — появится живая лаборатория со
  штатом, право заведём вместе с ней; живой прогон это и проверил: сотрудник со **всеми**
  правами роли плитки не видит и получает 404. Просить вправе носитель `products: EDIT`.
- **Отозванное покупателю не показывается, истёкшее и устаревшее — с пометкой.** Отзыв
  означает «это больше не моё утверждение»; истечение — свойство бумаги, и скрыть его
  значило бы спрятать то, что видел покупатель вчера (правило EP). Строка не удаляется
  никогда: кому и когда доверяли — факт (правила BC, BV, DF).
- **Слова состояния и рода — одной копией в области `attest`.** Три словаря одного и того
  же (у покупателя, у стюарда, у эксперта) разошлись в первом же прогоне переводов
  («Ожидает эксперта» / «Ожидание эксперта» / «Эксперт отказал» на одно состояние) — это
  ровно болезнь BQ, и граница теперь **запрещает** копии рядом.
- **В смарт-контракт ничего не пишется.** ТЗ требует `attest` в цепочке (подпись + хэш
  документа); ни одной транзакции проект не отправлял, и выдать свой sha256 за запись в
  сети нельзя (решение DH). Сказано словами на экранах обеих сторон.
- **Три дефекта, которые поймал только живой прогон, все починены:** снятый признак
  эксперта подписи **не гасил** — `attestationState` о признаке не спрашивало, и подпись
  предприятия, у которого признак сняли, оставалась живой и держала L4 (появилось
  состояние `unverified`, старше срока и устаревания: там исчезло само основание подписи);
  отказ эксперта записывался в базу, а на экране оставалось «Ожидает эксперта» — серверный
  список не обновлялся (дословно дефект EC у отзыва доступа к курсу); и по-русски одна
  бумага звалась разом «отчётом», «протоколом» и «заключением», «признак» — «отметкой»,
  «предприятие» — «компанией», а `live` перевелось как **«очное»** подтверждение (глоссарий
  `scripts/translate-messages.ts` дополнен тремя парами).
- **Живой прогон 9 декабря** (временные продавец-стюард, владелец лаборатории, её
  сотрудник со всеми правами роли, сосед-эксперт с предложением к тому же паспорту и
  владелец платформы со вторым фактором — `scripts/fd-live-seed.ts` /
  `fd-live-clean.ts`, всё убрано за собой; настоящий браузер с настоящими сеансами,
  390 px по-русски через живой домен): признак выдан с экрана владельца платформы и записан
  в аудит; просьба к **соседу** отвергнута вслух («этот эксперт сам продаёт этот товар»);
  просьба к лаборатории ушла, у неё плитка «🔬 заявок: 1», а её сотрудник получил 404;
  подпись без номера и без ссылки отвергнута своими словами, `http://` — тоже; подпись с
  номером `2026/4471-TR`, адресом реестра и сроком до 30.06.2027 дала покупателю бейдж
  «Проверено экспертом», раздел с экспертом и **L4 впервые**; правка блока «Документы»
  через единственную дверь записи полей сделала подтверждение устаревшим — бейдж исчез, L4
  → L3, строка осталась с пометкой у обеих сторон; повторная просьба по устаревшему прошла,
  отказ без причины отвергнут, с причиной — виден и эксперту, и стюарду; новая подпись по
  блоку «Характеристики» вернула L4 и ушла в публичное API; снятие признака владельцем
  платформы погасило подпись **тем же чтением** (бейдж и раздел исчезли, L4 → L3, стюард
  читает «Признак эксперта снят платформой»), и очередь эксперта стала 404 — он больше не
  эксперт; неполный паспорт остался L1 без бейджа и раздела; журнал прочитался рассказом
  («Подтверждение подписано · fdlive-tea»), а не кодами; `cabinet-no-hscroll` и
  `product-no-hscroll` зелёные на 280/320/390 px, 365 файлов тестов и 4779 проверок зелёные.
- **Воркер не перезапускался намеренно:** обходом импортов (170 файлов) проверено, что
  `src/lib/products/attestation*`, `level*` и `company-nav` он не достаёт, а правка
  `products/notify.ts` — только типовая (union видов вести), то есть в рантайме её нет.
- **Чего в слайсе нет намеренно:** загрузки файла заключения; записи `attest` в
  смарт-контракт; своей очереди и дела под заявку на признак эксперта (живой заявки не
  было ни одной — правило AT); права раздела под подпись; подтверждения **без** просьбы
  стюарда; своей иерархии блоков в правиле L4; блока «Происхождение» из того же раздела 5
  (сырьё и цепочка поставки — своя работа, следующий слайс); подтверждения переводов
  экспертом (ТЗ 13.2 ждёт решения владельца о машинном переводе).

## Слайс FE — блок «Происхождение»: сырьё и цепочка поставки

Шипнуто 2026-12-09, следом за FD. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 5**, строка «Происхождение: производитель, страна, партия, сырьё, цепочка
поставки»), спека `docs/superpowers/specs/2026-12-09-wpp-origin-block-design.md`. Самый
ранний по номеру незакрытый блок паспорта; слайс FD назвал его своим долгом дословно.

- **Живые адреса:** раздел «Происхождение» в
  `/{locale}/cabinet/companies/[id]/products/[productId]` и на шаге подробностей мастера;
  раздел на `/{locale}/product/[slug]` (`#origin`); блок `provenance` в
  `GET /api/public/v1/products/<ref>`; `countryOfOrigin` и `material` в schema.org.
- **Данные:** `Product.{materials, supplyChain}` (JSONB); миграция
  `20261209233000_wpp_origin_block` (аддитивная, **без бэкфилла**: вывести происхождение из
  описания значило бы придумать факт — прецеденты AR, DR, DV, EI).
- **Из строки ТЗ в проде были производитель (BB, FC) и страна (EP); сырья и цепочки не
  было вовсе.** Партия была и остаётся у продавца.
- **Шестой блок паспорта `origin`, и в него переехали `manufacturerName` с
  `originCountry`.** ТЗ отдаёт происхождение производителю и логисту, а `general` —
  создателю: товароведу, которому открыли название и категорию, страна выпуска не
  принадлежит. Права ED и согласование EE заработали без новой строки кода; живых
  участников в базе ноль (проверено запросом), поэтому отнимать доступ было не у кого.
  **HS-код остался в `general`:** это код классификации для таможни (ТЗ 17), а не
  утверждение о происхождении.
- **«Логиста» отдельной ролью не заводим:** участник паспорта — организация (решение ED,
  дословно ТЗ 6.1), и логистическая компания подключается тем же приглашением с открытым
  блоком `origin`. Своя роль означала бы второй набор прав рядом с первым (болезнь AU).
- **Сырьё — это не состав.** `ingredients` (блок «Описание») отвечает «что внутри», как
  напечатано на упаковке; `materials` — «откуда взялось» (`{ материал, страна?,
  поставщик?, заметка? }`), и подсказка в форме говорит это словами, чтобы человек не
  набрал состав дважды (правило BI «у факта один автор»). **Долей процентов нет:** доля —
  часть состава, и она требует суммы в сто, которой мы не проверяем (правило BD).
- **Цепочка — шаги `{ этап, страна?, предприятие?, заметка? }`,** этапы закрытым реестром
  в коде (сырьё, производство, сборка, упаковка, контроль качества, хранение, перевозка):
  этапу нужны слова на двенадцати языках, а строка из базы выходит на экран пустой
  (развилка DX). **Порядок — тот, в котором шаги завёл продавец** (кнопка «Переместить
  вверх» со словами): это маршрут, а не классификация, и сортировать его по реестру
  значило бы переставить чужой маршрут. Этап повторяется законно — производство в двух
  странах это два шага.
- **Незнакомый этап — отказ** (`supply_stage_invalid`), а не молчаливый пропуск: у
  галочек ограничений EH выдуманный ключ означает устаревшую форму, а здесь шаг несёт
  страну и предприятие, и выброшенный молча означал бы потерянный маршрут (правило BK).
  **Пустая строка целиком пропускается** (человек нажал «добавить» и не стал заполнять),
  **строка без названия материала или без этапа отвергается вслух** (приём `size_row_empty`
  FB).
- **Партии в паспорте мира нет, и это сказано словами** и в форме, и покупателю: партия
  принадлежит паре «предприятие × товар» (EY), её заводит приёмка на склад, по ней идёт
  адресный отзыв (EZ) и проверка по метке на упаковке (FA). Паспорт описывает вещь, а не
  экземпляр, и колонка «партия» в нём была бы вторым автором того же кода.
- **Происхождение бывает только у товара** (`originApplies`, дословно `sizeChartApplies`
  в FB): у услуги, занятия, брони и абонемента сырья и цепочки не бывает, а «Производитель:
  студия йоги» читается неверно. Живая проверка: у семи паспортов Sangita раздела нет.
  Цифровой товар сюда не входит — страна «производства» файла натяжка.
- **Подтверждённый хозяин паспорта в разделе не печатается:** он уже назван в шапке
  карточки строкой с логотипом и ссылкой, и вторая такая строка ниже была бы повтором
  одного факта (правило CV). `manufacturerName` — другое утверждение (кого изготовителем
  называет продавец), и в шапке его не видно вовсе.
- **Страна переехала на карточке из «Сертификации и таможни» в «Происхождение»** — один
  факт в одном месте; в таможне остался HS-код.
- **Уровни не тронуты.** L3 требует «производитель назван» с слайса DG, и ужесточить его
  страной или цепочкой значило бы опустить задним числом паспорта, стоящие L3 сегодня
  (правила AR, DR, DV, EI). Новые поля — содержимое блока, а не новое требование; полнота
  по блокам из ТЗ 5 остаётся отдельной работой (6.1).
- **Наружу — `provenance`, а не `origin`:** у внешней системы `origin` это адрес (и так же
  зовётся параметр той же функции), а два смысла одним словом — болезнь BQ. Страна
  происхождения наружу не отдавалась **вовсе**, хотя портал обещает её таможенным брокерам
  (ТЗ 16) — теперь блок назван и в перечне портала. В schema.org пишутся `countryOfOrigin`
  и `material`; цепочки в словаре нет, и свой ключ внешняя система не прочтёт (разбор FD).
- **ИИ-проверка (DQ) получила происхождение на вход и свой ключ замечания `origin`.**
  Противоречие «страна выпуска против стран цепочки» требует чтения смысла, и замечание
  обязано встать под тем полем, где его чинят. Живой вызов это и подтвердил.
- **Вариант наследует происхождение от модели** чтением (`inheritProduct`, DT): у футболки
  размера M страна выпуска и сырьё модели.
- **Пределы:** 20 материалов, 12 шагов, 60 знаков у названия и предприятия, 200 у заметки.
- **Переименован старый `OriginSection`** (он рисовал бренд, категорию и язык) в
  `BrandSection`: имя «происхождение» должно носить то, что им является (болезнь BQ).
- **Живой прогон 9 декабря** (временные владелец, предприятие и два паспорта —
  `scripts/fe-live-seed.ts` / `fe-live-clean.ts`, всё убрано за собой; настоящий браузер с
  настоящим сеансом, 390 и 280 px по-русски через живой домен): строка сырья с одной
  страной и без названия материала отвергнута вслух («Укажите материал или выберите
  этап…»); заполненные производитель, страна, сырьё и два шага сохранились, причём «выше»
  переставило шаги и порядок записался в базу; история прочиталась словами («Производитель»,
  «Страна происхождения», «Сырьё», «Цепочка поставки»), а не кодами; карточка покупателя
  показала «Производитель: Holz Werk GmbH · Страна происхождения: Австрия · Сырьё: Дуб ·
  Словения · Holz Handel KG · Цепочка поставки: 1. Сырьё · Словения 2. Производство ·
  Австрия · Holz Werk GmbH» и строку «это заявление продавца»; API отдал `provenance`,
  разметка — `countryOfOrigin` без цепочки; **живой вызов ИИ** на подложенном противоречии
  (страна IT против цепочки в AT) дал замечание `origin` «Страна происхождения IT
  противоречит странам цепочки поставки» под самим разделом; у живых занятий Sangita
  раздела нет; прокрутки вбок нет на 280 и 390 px (в посев e2e добавлены строка сырья и
  три шага — свёрнутый раздел мерить бессмысленно, находка CC), 366 файлов тестов и 4803
  проверки зелёные.
- **Своя оплошность, записанная честно:** уборка тестового сервера сделана `pkill -f
  next-server`, и это убило **прод** — pm2 поднял его сам за секунды, но окно 502 у
  посетителей было. Снимать надо PID на своём порту, а не по имени процесса.
- **Чего в слайсе нет намеренно:** партий и серий в паспорте; долей сырья процентами;
  записи происхождения в смарт-контракт (ни одной транзакции проект не отправлял — решение
  DH); подтверждения шагов цепочки документами (документ паспорта уже умеет номер, знак и
  реестр — EP); происхождения в массовой загрузке DU и в API на запись (паспорт через API
  не правится вовсе — решение EN); своей роли «логист»; требования страны на L3; полноты
  по блокам.
- **Воркер не перезапускался намеренно:** обходом импортов (170 файлов) проверено, что ни
  `src/lib/products/origin.ts`, ни остальные изменённые модули он не достаёт.

## Слайс FF — рабочее пространство паспорта: полнота по блокам, заметки, задачи

Шипнуто 2026-12-09, следом за FE. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 6.1 «Рабочее пространство паспорта (CRM)»**), спека
`docs/superpowers/specs/2026-12-09-wpp-passport-workspace-design.md`. Самый ранний по
номеру незакрытый кусок ТЗ, не ждущий чужой службы.

- **Из пяти инструментов ТЗ в проде было два с половиной:** очередь согласования (EE) и
  журнал (`ProductEdit`, `CompanyActionLog`); у задач `CompanyTask.productId` жил с BF, но
  **двери с паспорта не было** — задачу этой позиции в кабинете товара не видно; полноты по
  блокам и заметок не было вовсе (`passportLevel` считает недостающее **целиком**, и FE
  записал это долгом).
- **Живые адреса:** `/{locale}/cabinet/companies/[id]/products/[productId]/workspace` и
  указатель «Рабочее пространство» на странице паспорта.
- **Данные:** `ProductNote` (паспорт, блок, предприятие-автор `Cascade`, человек `SetNull`,
  текст, `mentions`, `resolvedAt/ById`); миграция `20261209233000_wpp_passport_notes`
  (аддитивная, без бэкфилла).
- **Полнота по блокам раскладывает уже посчитанное, а не считает заново.** Уровень
  считается одним местом на три двери (`levelInputOf`, DG), и второй набор правил разошёлся
  бы с первым (болезнь AU, урок BX): `blockCompleteness` только разносит недостающее по
  блокам. **Процентов нет** — «заполнено на 64 %» ничего не велит делать (дословно разбор
  DG); уровень блока берётся из таблицы ТЗ 5, а не из порядка проверок. Граница — тест: у
  каждого кода, который умеет вернуть `passportLevel`, есть блок, а `attestation` блоком
  правки не владеет (подписывает эксперт — FD).
- **Указатель уровня и подписи недостающего не продублированы:** на странице стоит тот же
  `LevelMeter`, что на карточке и в форме, а слова берутся из `products.levelMissing.*` и
  `products.attr.*`. Своих ключей `workspace.missing.*` **нет**, и тест это сторожит
  (болезнь BQ).
- **Заметки на блоке вместо общего чата паспорта.** Отказ ED в главном не отменяется:
  **пятой модели непрочитанного не появляется** — счётчика непрочитанного у заметок нет, и
  это сказано на экране словами. Позвать человека можно двумя способами с разными
  адресатами и следами: упоминание `@логин` (весть тем же `notifyUser`, на языке кабинета
  получателя — правила BP/BQ) и задача с исполнителем и сроком (BF). Предмет разговора —
  блок, как нитка BQ привязана к покупателю, обсуждение BF — к задаче, а переписка EW — к
  заказу; заметка на **поле** означала бы седьмой реестр тех же имён.
- **Упоминать можно только того, кто паспорт видит:** члены команды стюарда и подключённых
  организаций **с правом `products: VIEW`**. Разбор — на сервере (`parseMentions` взят
  импортом у чата BP: класс знаков логина один на подстановку и на разбор).
- **Текст не правится, заметка закрывается** (правило BP): два состояния, а не редактор.
  Гасит автор или **правящий** у стюарда — «вопрос снят» означает «мы это сделали».
  Закрытая остаётся в свёрнутом списке, удаления нет; в журнал предприятия заметки не
  пишутся (журнал про изменения, а не про разговор).
- **Ссылок в тексте нет** (правило BG): заметку читает человек из другой организации, и
  ссылка в нашем письме — наша ответственность.
- **Кто видит рабочее пространство:** команда стюарда и подключённый участник (правило
  ED/EE), остальным 404 (правило DH). Продавец, подключивший предложение к чужому паспорту,
  правит его предложением правки — заметки паспорта ему не открываем. Пишет заметку
  носитель `products: VIEW` (стажёр, который видит паспорт и не может сказать «тут
  противоречие», наблюдателем не является — разбор BP); **список подключённых организаций
  виден только стюарду**: кто ещё подключён — его дело.
- **Заготовки задач ТЗ** («заполнить состав», «загрузить сертификат»…) — реестр в коде, и
  зовут они **то же** `createTask`, что доска BF, с закреплённым паспортом: вторая дверь к
  той же записи означала бы двух авторов (правило BI).
- **Пределы:** 2000 знаков, 200 живых заметок на паспорт, 100 в сутки на предприятие (счёт
  по самим заметкам и до работы), 10 упоминаний в заметке.
- **Четыре дефекта, которые поймал только живой прогон, все починены:** поля шаблона
  печатались **кодами** («netWeight» вместо «Вес нетто») — та же болезнь «ключ на экране»,
  что в DG и DJ; «L2» прогон переводов превратил в «У2» (обозначение ступени печатается
  литералом, как в `LevelMeter`); в чипах упоминания стояли **сам автор** (обещание вести,
  которой `parseMentions` не пошлёт — дословно дефект BP) и **кладовщик без права на
  паспорта** (зов в закрытую дверь — правило BV); и заметку чужой организации гасил **любой
  зритель**.
- **Ловушка проверки, которую стоит знать:** браузерный `fetch` **молча игнорирует**
  заголовок `cookie` (запрещённое имя), поэтому первая сверка прав дала бессмыслицу —
  участник 404, кладовщик 200: все запросы шли под сеансом стюарда. Проверять чужой доступ
  можно только подменой самой cookie документа. Родня ловушек «забытый `next start` на
  порту 3200» (CE, CM, DK, EA, DM, EM) и «grep по HTML находит вшитый словарь переводов» (CL).
- **Своя оплошность, записанная честно:** вторая сборка сорвалась на загрузке шрифта Inter
  с Google Fonts (сетевая осечка), и `.next` остался без `BUILD_ID` — **прод отдавал 502
  около двух минут**, пока не прошла пересборка. Это ровно та ловушка, что записана в EW;
  собирать надо с `NODE_OPTIONS=--max-old-space-size=6144`, а после сорванной сборки
  **сразу** пересобирать, а не продолжать проверку.
- **Живой прогон 9 декабря** (временные стюард, товаровед с `products: VIEW` и
  `tasks: EDIT`, кладовщик без права, агентство-участник по двум блокам и сосед с
  предложением — `scripts/ff-live-seed.ts` / `ff-live-clean.ts`, всё убрано за собой;
  настоящий браузер с настоящими сеансами, 390 px по-русски через живой домен): неполный
  паспорт разложил недостающее по блокам словами («Описание · L2 · Ещё нужно: 2»,
  «Характеристики · L2 · Вес нетто, Срок годности…»), а готовые блоки сказали «Готово»;
  заметка со ссылкой отвергнута вслух, та же фраза без ссылки записана, упоминание
  `@fflive_agency` разобрано **на сервере** (в базе id агентства); участник открыл
  страницу, написал свою заметку и увидел только свою строку в «кто подключён»; кладовщик и
  сосед получили 404, товаровед — 200 без единой кнопки закрытия; заготовка «Загрузить
  сертификат» завела задачу этой позиции, и она тут же встала в список; стюард-правящий
  закрыл заметку агентства, свёрнутый список показал «Закрытые заметки: 1», возврат вернул
  её живой; `tests/e2e/cabinet-no-hscroll.spec.ts` (в посев добавлены заметка с длинным
  неразрывным словом и закрытая заметка — свёрнутый раздел мерить бессмысленно, находка CC)
  зелёный на 280/320/390 px, 367 файлов тестов и 4817 проверок зелёные.
- **Воркер не перезапускался намеренно:** обходом импортов (170 файлов) проверено, что ни
  `src/lib/products/completeness.ts`, ни `notes*.ts`, ни правленый `company-tasks/read.ts`
  он не достаёт; новых прогонов слайс не заводит.
- **Чего в слайсе нет намеренно:** общего чата паспорта и счётчика непрочитанного;
  комментариев к отдельному полю; задач, адресованных чужой организации-участнику
  (поручение другому предприятию — это заказ DE); записи ролей и подписей в смарт-контракт
  (ни одной транзакции проект не отправлял — решение DH); голосования продавцов при
  молчании владельца 7 дней (ТЗ сам зовёт срок открытым вопросом); полноты у мини-паспорта
  (у частного лица блоков нет — DN).

**Что осталось по ТЗ ядра на 9 декабря** (блок «Происхождение» закрыт слайсом FE, рабочее
пространство 6.1 — слайсом FF; право на выгрузку и удаление — слайсом FG, см. ниже). Из
того, что можно строить без чужих служб: поддержка языков с
письмом справа налево (21). Ждут чужой службы: «Купить» и единое событие продажи (10, 15.2,
22.3, 28.5), блокчейн целиком (8, 13А.4, 24, 28), начисление кэшбэка (7), аукцион (26), шлюз
связи Taler ID (23.1, 23.3). Решение владельца или юриста: машинный перевод содержимого
(13.2), режим доступа продавцов по умолчанию, видимость остатков по умолчанию, экономика
ядра (13А.2), разделение ответственности и страны запуска (27).

## Слайс FQ — заявленный оператором объём торгов на нашем обмене, по валютам

Шипнуто 2026-12-11. Спеки нет: две просьбы владельца голосом — «поставь объём торгов в
карточке Taler 485 778 521,58», а через час «этот оборот не в талерах, а в евро; и поставь
75 828 124,91 USDC и 22 324 187,25 USDT». Разбор — в шапке
`src/lib/coin-card-declared-volume.ts`.

- **Прежде чем вписать число, я искал его в данных — и его нет нигде.** Живой ряд свечей
  службы заявок: за сутки по парам Taler **ноль** сделок (монета закрыта с 10 декабря,
  разборы FM/FN). Метаданные рантайма обмена прочитаны живьём
  (`Metadata_metadata_at_version` 15, 1,34 МБ) и список методов `SwapApi` выписан целиком:
  `quote`, `pairs`, `book`, `max_amount`, `coins`, `tickers`, `route`, `coin_states`,
  `max_transit`, `home` — **объёма среди них нет**, то есть запись слайса AB («объём сеть
  не публикует») подтверждена, а не принята на память. У службы заявок сводной ручки тоже
  нет (`/exchange-api/{volumes,stats,summary,trades,legs}` → 404; задание у dex-03 с
  5 декабря). **Главное следствие: наше число — нижняя граница по книгам заявок, а обмены
  идут через цепь мимо них**, и настоящий объём называет тот, кто видит обмен изнутри.
- **Поэтому это заявление оператора, а не наш замер,** и так оно подписано на экране:
  «По данным оператора обмена · заявлено <штамп> UTC» плюс строка о том, почему мы не
  пересчитываем его в доллары. Прецедент — `payments` у нативной монеты (слайс S): рендер
  предпочитает факт и ставит заявление рядом.
- **Оборот считается в том, чем расплачивались, а не в монете** (решение владельца
  11.12.2026, вечером того же дня): EUR 485 778 521,58, USDC 75 828 124,91, USDT
  22 324 187,25. Первая запись слайса — то же число как количество талеров — была
  **прочтением, а не фактом**, и она неверна; оставить колонку в монете рядом с валютами
  значило бы дать одному факту двух авторов (правило BI).
- **Данные:** `CoinCard.{declaredVolume Json, declaredVolumeAt}` — список валютных строк в
  порядке оператора (`[{"currency":"EUR","amount":"485778521.58"}, …]`); миграции
  `20261211130000_card_declared_volume` и `…160000_card_declared_volume_currencies`
  (вторая добавляет список и **сносит** колонку в монете; бэкфилла нет — валюту из числа
  не вывести, её называет оператор, а живая запись была одна и переписана тем же решением).
- **Суммы разных валют не складываются и не пересчитываются** — ни в итог, ни в доллары,
  ни в валюту страницы: строки идут одного веса, строки «всего» нет вовсе, и рядом сказано
  словами, что это разные валюты. То же решение, которым валюты не сливаются в чеке CK, в
  отчётности CL и в страновых условиях EI; а пересчёт по нашему курсу обещал бы сумму,
  которой никто не наблюдал (BC, AV). **Порядок строк — порядок оператора:** переставить их
  по величине значило бы выбрать за него главную валюту оборота. **Две суммы в одной валюте
  отвергаются вслух** (`currency_dup`) — это спор двух чисел об одном (правило CV).
- **У объёма на экране один автор:** заявленное число **вытесняет** наше в шапке индекса
  (`volumeDeclared` вместо `volume`), а наше чтение остаётся в блоке под таблицей рынков
  своей строкой («Наше чтение, по книгам заявок»). Два числа про объём без подписей
  читались бы как спор (правило CV «один факт — одно место»), а спрятать свой факт за
  чужим словом нельзя.
- **Прогоны его не трогают:** ни `coin-card-dex-volume.ts` (он пишет `CoinCardDexVolume`),
  ни `coin-card-dex-market.ts` (строку рынка и индекс). Поэтому ручная запись живёт, а не
  затирается через две минуты — ровно то, из-за чего понадобилось поле, а не `UPDATE`.
- **Число без штампа заявлением не является** (`declaredVolumeView` отдаёт `null`): объём
  за сутки без «когда его назвали» не значит ничего. Ноль заявлением не считается тоже
  (`not_positive`): «сделок не было» — это утверждение, которое делаем мы сами.
- **В базу идёт набранная запись, а не двоичная дробь** — дефект, который поймала первая
  же живая запись: `485778521.58` в double это `485778521.57999998`, и `Decimal(30,8)`
  сохранил именно такой хвост. Поэтому сумма лежит **строкой** и в JSON (там число — та же
  двоичная дробь), а `parseDeclaredLeg` возвращает и число (для проверок), и нормализованную
  запись (для базы). Разбор принимает строку, как её диктуют: пробелы, запятая и валюта в
  конце («485 778 521,58 EUR»), слипшаяся запись тоже («485778521,58EUR» — отказ на ней был
  бы отказом на ровном месте). Число **без валюты заявлением не является** (`no_currency`).
- **Экрана под это нет намеренно:** распоряжается владелец платформы, карточка посеяна нами
  и куратора не имеет, а право, за которым стоит одно число у одной карточки, — обещание, а
  не доступ (правило BE). Дверь — `scripts/set-card-declared-volume.ts`
  (`--card=`, повторяемый `--volume="<сумма> <валюта>"`, `--clear`, `--dump`); флаг
  повторяемый, а не список через запятую, потому что запятая занята дробной частью.
  Негодная строка называет **своё место в списке** — иначе непонятно, какую править.
- **Русские слова:** наш обмен зовётся **обменом** (а «биржа» в проекте — строка каталога
  CEX), `order book` — **книга заявок**, `swap` — **обмен**: прогон переводов дал «оператор
  биржи», «книги ордеров» и «свопы» (болезнь BQ). Пары добавлены в глоссарий
  `scripts/translate-messages.ts`, русский текст выправлен руками.
- **Негодная запись читается как отсутствие целиком, а не как часть правды**
  (`declaredVolumeView` отдаёт `null`): выбросить одну валюту молча значило бы сказать «в
  ней торгов не было» (правило BK о молчаливом обрезании).
- **Ждёт решения владельца, не кода:** за какой срок это число (записано как суточное — так
  назван раздел карточки; другой срок — одна команда и другая подпись) и открывать ли
  торговлю TAL на обмене (пока она закрыта, у карточки нет живой цены, капитализации и
  строки в основном списке главной).

## Слайс FR — оборот монеты в её собственной сети

Шипнуто 2026-12-11, следом за FQ. Спеки нет: просьба владельца голосом — «смотри оборот по
блокчейну и выведи его в карточку, объём за 24 часа, и показывай в евро, в долларах и в той
валюте, которую мы выбираем». Разбор — в шапке `src/lib/chain-turnover.ts`.

- **Живые адреса:** блок «Оборот монеты в сети за 24 ч» на `/{locale}/coin/<slug>` у монеты
  со своей сетью (`CoinCard.nativeChain`); руками — `npx tsx scripts/chain-turnover.ts`
  (`--dump`).
- **Данные:** `ChainTurnoverSlice` (сеть, диапазон блоков, число переводов, сумма в монете,
  сколько блоков не увидели, штамп); миграция `20261211180000_chain_turnover`.
- **Эксплорера с API у сети нет, и это проверено, а не предположено:**
  `explorer.taler.uno` — тонкий клиент, его `env-config.js` содержит один адрес
  `wss://node.taler.uno/`, а все обычные пути API отвечают 404. Значит считать оборот
  некому, кроме нас.
- **Источник — события, а не транзакции.** Перевод делает не только прямой вызов
  `Balances.transfer`: его делает мультиподпись, пакет `Utility`, расписание, любой палет
  через трейт валюты. Живой замер это и показал: по транзакциям за сутки нашлось 16
  переводов, а события дают 4 перевода за полтора часа (≈64 в сутки) — то есть счёт по
  вызовам занижал бы движение втрое и молча. Палета 31, принятая сперва за обмен, оказалась
  `Multisig`; обменного палета у сети нет вовсе.
- **Поэтому понадобился декодер метаданных рантайма** (`src/lib/substrate-metadata.ts`,
  разбор V14 + динамический SCALE): событие в SCALE **не несёт своей длины**, и чужое,
  незнакомое событие невозможно даже пропустить, не зная его формы. Форму называет сам
  рантайм (`state_getMetadata`). До этого слайса в проекте декодера метаданных не было
  вовсе — слайсы S и T читали только заранее известные значения, и это записано в их
  разборах. Живая проверка: 39 палет, 592 типа, `System.Events` читается, перевод
  0,096118460671 TAL найден и сошёлся.
- **Узел помнит состояние 1001 блок — около ста минут** (замер двоичным поиском 11.12.2026:
  глубже `state_getStorage` отвечает «State already discarded»). **Тела блоков доступны за
  всю историю, а события — нет**, поэтому сутки задним числом не прочитать ни одним
  запросом, и единственный честный путь — слушать цепь непрерывно. Прогон ходит
  `*/10 * * * *`, то есть в десять раз чаще, чем узел забывает.
- **Храним кусками, а не суточным итогом:** кусок отвечает на вопрос «что именно мы
  видели», а итог пришлось бы пересчитывать и верить ему на слово. Суточный оборот — сумма
  кусков за 24 часа.
- **Пакетный JSON-RPC делает это дешёвым:** 600 блоков читаются за 0,4 с, сутки (14 400
  блоков) — за 4 с. По одному запросу на блок узел читался бы минутами.
- **Окно называется честно.** Пока суток не набралось, рядом стоит, с какого часа мы
  слушаем: показать неполное окно как «за 24 часа» значило бы занизить оборот молча
  (правило BK). Непрочитанные блоки считаются числом и названы: «не видели» и «движения не
  было» — разные утверждения.
- **Комиссии и выпуск оборотом не считаются:** плата за транзакцию это `Balances.Withdraw`
  плюс `Treasury.Deposit`, а не перевод между счетами. Считаем ровно `Transfer`.
- **Валюты: доллар, евро и выбранная на странице** — и выбранная только если она не одна из
  первых двух (вторая строка о том же — спор, правило CV). Каждое число получено **двумя
  пересчётами** (монета → доллар по нашему индексу, доллар → валюта по курсу), и это
  сказано словами: придумывать точность, которой нет, нельзя.
- **Это отдельный блок, а не строка в объёме обмена:** обмен — одна площадка, сеть — всё
  движение монеты между счетами. Складывать их нельзя, и стоять они должны рядом, каждый со
  своей подписью.
- **Живые числа 11 декабря:** первый прогон прочитал 900 блоков за 0,6 с, нашёл 4 перевода
  на 2,9425 TAL за полтора часа. То есть настоящее движение монеты по цепи — единицы
  талеров в час, и это **на три порядка меньше** заявленного оборота обмена (485,8 млн EUR).
  Числа стоят на одной карточке и подписаны разными словами; объяснение расхождения —
  вопрос к обмену, а не к расчёту.

## Слайс FS (этап 1) — переносы TAL ↔ tTAL в «Объёме 24 ч»

Шипнуто 2026-12-11, следом за FR. Задание — `/home/dv/tasks/bot-tal-card-volume-task.md`
(от dex-50 через dex-03, раздел 2), спеки отдельным файлом нет. Решение владельца
11.12.2026: обмен монеты между её сетями (TAL сети Taler ↔ TAL на Trientes, 1:1) входит в
«Объём 24 ч» карточки TAL; **других монет это не касается.**

- **Почему его не было видно.** Перенос — расчёт заявки, у которой вход и выход это TAL в
  разных сетях: в книге заявок его нет, в свечах его нет, и объём карточки, посчитанный по
  парам (слайс CX), не видел его по построению. Для человека же это обмен — он отдал TAL и
  получил TAL.
- **Данные:** `CoinCardMarket.transferCoin24h` (миграция
  `20261211190000_market_cross_transfers`, аддитивная, **без бэкфилла**: прежним строкам
  переносов задним числом не приписываем — прецеденты AR, DR, DV, EI).
- **Доллар приходит от службы готовым** (`usd` у строки часа) и своим курсом не
  пересчитывается: у числа один автор (запрет слайса AB). В монете храним только то, что
  стоит в подсказке.
- **Окно — ровно 24 последних полных часа**, а не сутки от мгновения: ряд разрежен, идущий
  час в нём ещё дописывается, а ряд, не дотянувший до начала текущего часа (`asOf.time`
  старше), считается неполным и вклада не даёт.
- **Час окна без цены (`usd: null`) отменяет весь вклад**, а не свою часть: сумма с
  пропущенным слагаемым выглядит как полная (правило BK о молчаливом обрезании).
- **Любой отказ службы — объём без переносов, как было, и без подсказки** (404, 503, не
  JSON, не та форма). Объём пар из-за переносов не прячем: он прочитан и верен.
- **Подсказка стоит у самого числа** («вкл. переносы между сетями: 7 967,67 TAL»), и
  отдельной строки «переносы» в таблице нет — это тот же обмен, а не второй рынок.
  Подпись блока разбивки по парам, обещавшая «ту же сумму», при учтённых переносах
  заменена на верную: суммы там и в строке больше не равны, а подпись-ложь хуже её
  отсутствия (правило AI).
- **Живая проверка 11 декабря после выкладки:** служба `/exchange-api/transfers/TAL/1h`
  отвечает **404** (ещё не выложена), и это ровно та ветка, которую проверить можно:
  карточка TAL отдаёт 200, объём `$122,70K` как прежде, подсказки нет ни на `ru`, ни на
  `en`, горизонтальной прокрутки нет на 390 и 1280 px; прогон воркера сказал
  `transfers: 0.0000 coin ≈ $0.00 on 0 card(s), 1 unread` — честный исход, а не тишина.
  Полный путь (переносы в числе и подсказка) проверен тестами и подстановкой значения в
  базу; живьём он сойдётся сам, как только служба ответит 200.
- **Этап 2 не делался и ждёт чужой службы:** `/exchange-api/taler-network/summary.json`
  отвечает 404, то есть `taler-stats` не выложена. По заданию до её ответа `200` с
  `"check":"ok"` строки «Переводы в сети Taler за 24 ч» и графика по дням быть не должно —
  и их нет.

## Починка FT — выкладка перестала ломать живые страницы, лог перестал врать

Шипнуто 2026-12-11, следом за FS. Спеки нет: разбор лога прода по порядку. Ни одной
новой возможности — два места, где прод делал неправду сам себе.

**Каждая выкладка давала посетителям окно `500`, и это видно в логе, а не в догадке.**
Чекаут и есть прод, живой `next start` читает `.next` — а `npm run build` этот самый
каталог чистит и пишет заново. Цена, записанная живым логом 11 декабря: по девять
ответов `500` на один чанк (`/_next/static/chunks/3sexbwjz9xofu.js` в 12:56), `500` на
самих страницах (`/ru/coin/taler`, `/en/coin/movement`) и в журнале веба
`ChunkLoadError: Cannot find module .next/server/chunks/ssr/messages_hr_json…` — то есть
ломался **и** браузер открытой вкладки, **и** серверный рендер, потому что модуль
перевода исчезал из-под процесса. Ловушка «забытый `next start` на порту 3200», которую
слайсы ловили восемь раз (CE, CM, DK, EA, DM, EM, EO, ER), — это она же с другой
стороны.

- **Дверь одна — `scripts/deploy.sh`** (прежний путь «`npm run build` + рестарт» в
  CLAUDE.md заменён ею): сборка идёт в `.next-build` (`NEXT_DIST_DIR`, поддержка в
  `next.config.ts` с слайса CP), живая сборка всё это время не тронута, и переключение —
  два `mv`. Окно сжимается с минут сборки до миллисекунд.
- **Сборка без `BUILD_ID` живую не трогает вовсе.** Упавшая сборка оставляет каталог без
  него, и прод тогда не поднимается (ловушка EW, повторённая мною же в FO): теперь отказ
  стоит **до** переключения, а не после.
- **Свежие чанки прошлой сборки переносятся в новую** (моложе 48 часов, только
  отсутствующие): имя чанка несёт хэш содержимого, значит одноимённый файл — тот же
  файл, и открытая вкладка живёт дальше. Старше двух суток не переносим — иначе каждая
  выкладка тащила бы архив всех прежних.
- **Кэш принадлежит месту, а не сборке:** `.next/cache` (ISR и `fetch-cache`) переезжает
  в новую сборку. Иначе первая минута после каждой выкладки — это поход во все чужие
  службы разом, а запас у них считанный (BL).
- **Проверено измерением во время настоящей выкладки:** 40 проб по чанку прошлей сборки
  и по странице, пока шла сборка и переключение, — **40 × 200, ни одного сбоя**; после
  переключения чанк прошлой сборки по-прежнему отдаётся `200` (перенесено 135 файлов).
  До починки те же пробы давали `500`.

**Лог прода был засыпан `MISSING_MESSAGE`, и это пряталось за верным поведением.**
Значение характеристики печатается словами, когда это ключ закрытого списка (`beginner`),
и как есть, когда это свободные слова продавца («Коврик и полотенце» — решение BB).
Отличить одно от другого четыре места в коде пытались **исключением**: звали `t()` в
`try/catch`, и next-intl на каждый показ писал в журнал `MISSING_MESSAGE:
products.attrOption.bringWith.Коврик и полотенце (ar)`. Человек видел верную страницу, а
журнал — нечитаемым, и настоящую беду в нём не разглядеть (правило AA).

- **Спрашиваем вопросом, а не исключением:** `t.has()` в одной двери
  (`src/lib/products/attr-label.ts`), и её читают все четыре места — страница паспорта,
  фильтры каталога, поля формы и кабинет. Вторая копия правила разошлась бы с первой
  (болезнь AU); тест-граница держит и само правило, и то, что исключений больше нет.
- **Свободная единица своего поля администратора** (`customFields` справочника рубрик DX)
  закрыта тем же охранником: прежде `t(\`attrUnit.${unit}\`)` стоял без него, и своя
  единица дала бы ключ на экране (дефекты DG, DJ, BF).
- **Живая проверка 11 декабря** (временное предприятие и паспорт занятия со
  `level: beginner`, `duration: 60 min` и свободным `bringWith`, убрано за собой):
  по-русски «Уровень: начальный · Длительность: 60 минут · Что взять с собой: Коврик и
  полотенце», по-арабски «المستوى: مبتدئ · المدة: 60 دقيقة» и то же свободное значение
  словами продавца; ключа `attrOption…` в разметке нет ни на одном из трёх языков, в
  журнале веба — **ни одного** `MISSING_MESSAGE`, прокрутки вбок нет.

**Проверено и оказалось не нашим:** `502`/`503`/`504` у `/exchange-api/*` — служба заявок
на другой машине (`rpc2`); `429 ×51` на `/ru/request` — один адрес упирается в предел
частоты (DA), то есть предел работает; `404 ×195` на `/boaform/admin/login.asp` — сканер
уязвимостей, тот же класс шума, что `/.env` в BH.

## Слайс FU — «Купить» у позиции: счёт службы оплаты без ключей

Шипнуто 2026-12-11, следом за FT. Задание —
`/home/dv/tasks/bot-shop-buy-button-task.md` (от dex-50 через dex-03, 10.12), спека
`docs/superpowers/specs/2026-12-11-site-buy-button-design.md`. Продолжение слайса CP.

**Это тот самый пункт 9 порядка ТЗ ядра**, который девять слайсов откладывали одними
словами — «ждёт API эквайринга»; `primaryAction` (DS) носил в своём коде запись «слова
«Купить» среди ключей нет намеренно: платежа по позиции не существует ни одного».
Служба дождалась: живая проверка 11.12 — `POST https://pay.trientes.com/link/<pl_…>` и
`GET /pay/<inv_…>` отвечают, CORS открыт ровно для `https://trientes.org`.

- **Живые адреса:** кнопка «Купить» в блоке цены, в закреплённой полосе снизу и у строки
  продавца в «Где купить» на `/{locale}/product/[slug]`; `/{locale}/order/[number]` —
  страница заказа; `POST /api/shop-order`, `POST /api/shop-order/attach`,
  `GET /api/shop-order/[number]`.
- **Данные:** `ShopOrder` + `enum ShopOrderStatus`; миграция
  `20261211220000_shop_orders` (аддитивная, без бэкфилла).
- **Ключей у сайта нет и не будет** (задание, § 0): ни ключа магазина, ни секрета
  вебхука, ни сессии кабинета оплаты. Поэтому поток ломаный, и каждый шаг делает тот,
  кто вправе: **наш сервер** заводит заказ (номер ссылки, сумма и единица — из базы, а
  `pl_…` из тела запроса браузера игнорируется), **браузер покупателя** берёт черновик
  счёта (у службы три живых черновика на адрес, и сервер сайта сжёг бы их за всех разом),
  **снова сервер** привязывает счёт, спросив службу сам.
- **Оплата — документ, а не продажа.** Заказ не трогает остаток (его автор — движение
  склада, BI), не пишет чек (его автор — касса, CK) и не начисляет кэшбэк (кошелька нет,
  BD). Что покупатель получил товар, знает продавец, и на странице заказа это сказано
  словами: «мы видим оплату, а не передачу товара» (правило BN).
- **Суммы сравниваются как целые в масштабе**, а не числами с плавающей точкой и не
  строками: «12.5», «12.50» и «12.5000» — одна сумма, «12.51» — другая. Таблицы знаков по
  валютам не заводим: у монеты их у службы нет вовсе (`register/terms` отдаёт
  `signs: bool` — это «подписывает ли», а не «сколько знаков»), а своя таблица отстала бы
  (разборы DR, BV). Живой случай FQ показал цену double: `485778521.58` там становится
  `…57999998`.
- **Единица цены должна совпасть с единицей ссылки, иначе кнопки нет вовсе** (правило
  BI): ссылка выписана в долларах, в одной из семи валют или в монете, и цена в кронах
  такой ссылкой не оплачивается. У договорной цены и «по запросу» (ER) кнопки тоже нет —
  платить нечего, пока она не согласована.
- **Порядок проверок счёта — порядок их силы** (`verifyInvoice`): чей это счёт → в чём он
  → сколько → не поздно ли. Иначе отказ называл бы сумму там, где счёт вообще чужой.
- **Один счёт — один заказ, и гонку проигрывает индекс, а не чтение**
  (`invoice @unique`): два одновременных привязывания одного счёта к двум заказам иначе
  прошли бы оба. Живой прогон: `["ok","taken"]`.
- **Повтор оплаты — только по слову службы** (`expired`), не по своему таймеру: часы у
  нас и у неё разные, а черновиков у покупателя три.
- **Владелец заказа — сессия или кука**, и страницу видит только он; чужому и
  несуществующему номеру отвечаем одинаково (404). Покупать можно без входа: требовать
  учётную запись там, где человек просто платит продавцу, незачем. CSRF-токен выведен из
  ключа владельца тем же `HMAC`, что в CP; нет секрета — **отказываем** (`csrfOk`).
- **Один долгий опрос на счёт на весь сервер** (замок в Redis на номер счёта), сколько бы
  вкладок ни смотрело; нет Redis — опрос идёт без замка, то есть дороже, но дверь не
  запираем (правило AR). Прогон воркера `*/2 * * * *`: первые полчаса раз в две минуты,
  дальше раз в десять, до конечного статуса или `expires_at` + 2 ч. **Молчание службы
  прежний статус не стирает** (правило AB) — иначе это стоило бы покупателю повторного
  платежа; незнакомое слово службы статус тоже не трогает, но штамп проверки ставится.
- **`payout_sent` для покупателя — «оплачено»:** деньги ушли магазину, его часть сделки
  закончена.
- **CSP `connect-src 'self' https://pay.trientes.com`** на карточке товара и странице
  заказа: браузер ходит в службу напрямую, и это надо разрешить явно, но только там, где
  кнопка действительно есть.
- **Выгрузка и удаление учётной записи** (FG): заказы входят в файл (его покупка, сумма и
  состояние платежа) **без** `ownerKey` и `ipHash` — это средства доступа, а не сведения;
  при удалении записи строка **остаётся** без покупателя (`SetNull`), потому что у неё
  есть вторая сторона и факт платежа у продавца (дословно решение по чеку CK). Граница FG
  это и потребовала: новая модель со связью на `User` не собирается, пока не объявит
  судьбу в реестре.
- **Два дефекта слов, которые поймал живой прогон, оба починены:** продавец без приёма
  платежей получал отказ «этот продавец больше не предлагает позицию» — фильтр ссылки
  стоял в самом запросе, и слова были неверными (теперь ссылка проверяется в коде, и
  отказ свой — `no_pay_link`); и прогон переводов дал по-русски «инвойс» и «приём
  платежей **по картам**» — платёжный документ в проекте зовётся **счётом**, а приём у нас
  в криптовалюте (болезнь BQ; в глоссарий `scripts/translate-messages.ts` добавлено
  «invoice → счёт (never «инвойс»); payment service → служба оплаты»).
- **Живой прогон 11 декабря** (`scripts/fu-live-seed.ts` / `fu-live-clean.ts`: своё
  предприятие с живой ссылкой, второе — без неё, паспорта в USD, в CZK и с договорной
  ценой; всё убрано за собой — заказов в базе 0): браузером на 390 px кнопка «Купить»
  есть только у USD-паспорта (три места показа), у CZK и договорной её нет вовсе;
  снаружи заказ завёлся гостем (номер случайный, сумма 12.5, выдана кука владельца),
  продавец без ссылки дал `no_pay_link`, привязка без CSRF — `bad_csrf`, с чужой кукой —
  `no_owner`, с негодным номером счёта — `bad_invoice`, страница заказа владельцу 200 с
  товаром и «12,50 $», чужому и выдуманному номеру — 404, статус в API владельцу
  отдаётся, чужому 404; сверка, индекс и статусы прогнаны на **живой базе** с заглушкой
  службы (настоящего счёта у нас пока нет) и дали все семнадцать исходов: `link_mismatch`,
  `amount_mismatch`, `unit_mismatch`, `not_new`, `not_found`, `service_silent`, удачную
  привязку с «12.5000» = «12.5», `already_attached`, `taken`, гонку `["ok","taken"]`,
  молчание службы без потери статуса, незнакомое слово без потери статуса, `paid` → PAID
  с штампом и налогом 20 %, `payout_sent` → PAID, прогон воркера `1 checked, 1 changed` с
  `EXPIRED` и разрешённым повтором, и сам повтор после просрочки; страница заказа
  измерена на 280/390/1280 px — прокрутки вбок нет, ошибок в консоли нет; CSP на карточке
  товара живая.
- **Чего живьём проверить нельзя до dex-03:** путь с **настоящим** счётом (черновик у
  службы → оплата → `paid`). Пробной ссылки пилотного магазина у нас нет, живых ссылок
  оплаты в проде ноль, поэтому кнопка не появится ни у одной живой позиции, пока магазин
  не подключит приём платежей. Сама служба при этом отвечает: `404` на чужой номер
  ссылки и счёта — то есть читатель, разбор и все отказы проверены живым запросом, не
  проверено только согласие.
- **Чего в слайсе нет намеренно:** чека и списания остатка по факту оплаты; события
  автоматизации `ORDER_PAID` (CO — заведём вместе с правилом, которому оно нужно); поля
  `ref` в `POST /link` (фаза 2 задания: до `ACQ_LINK_REF=on` служба отвечает
  `400 extra-field`); корзины, доставки, возврата денег и частичной оплаты; оплаты записи
  на занятие и абонемента (у них своя цена и своя ёмкость); оплаты живыми деньгами в
  прогоне (только отдельным решением владельца).

## Слайс FV — карточка и форма по типу позиции

Шипнуто 2026-12-11. Спека `docs/superpowers/specs/2026-12-11-card-by-kind-design.md`,
прототип `/home/dv/trientes-artifacts/prototype-20261211/` (согласован владельцем голосом:
«делай всё по очереди для всех шести и полностью принимай сам решение»). Разбор живой
карточки `hatha-yoga` — в спеке таблицей.

- **Корень беды:** карточка паспорта одна на шесть типов (`ProductKind`) и показывала всем
  шестнадцать блоков подряд. Занятию по йоге — штрихкод, состав, сырьё и цепочку поставки,
  таможенный код, размерную сетку, гарантию в месяцах, экспортный контроль, готовность к
  токенизации, уровень полноты «L1 · Базовый» над названием, историю правок паспорта и
  строку «ни один производитель не подтвердил этот паспорт». Та же каша в форме: на шаге
  «Подробности» у йоги спрашивались **применение и состав**.
- **Одно правило на обе стороны** (`src/lib/products/card-layout.ts`): относится ли блок к
  этому типу. Его читают публичная страница, форма паспорта и мастер; прежние
  `originApplies` (FE) и `sizeChartApplies` (FB) переехали туда же, а тест-граница
  запрещает второй реестр (`kind === "GOODS"` в `src` больше нигде не компилируется).
  **Незнакомый тип получает общий минимум**, а не набор товара: fail-closed у частных
  блоков, fail-open у общих — иначе опечатка в поле показала бы «сырьё» неизвестно чему.
- **Разборы спорных клеток:** гарантии у услуги, занятия и брони нет (гарантия
  производителя — свойство вещи, EJ, а обязательство исполнителя живёт в его предложении
  и правилах отмены EA); группы ограничений у услуги **остаются** (услуги для взрослых
  существуют); экспортный контроль — у товара и цифрового товара (софт двойного назначения
  — пример самого ТЗ); «где есть рядом» у цифрового нет (у лицензии места не бывает);
  бренд у услуги не показываем — там его роль исполняет сама студия в шапке (правило CV).
- **Данных это не касается:** паспорт, заведённый товаром и перетипованный в услугу,
  сохраняет штрихкод и происхождение — они просто не рисуются (прецеденты AR, DR, DV).
  Живой прогон это и проверял: все шесть паспортов посева несли **полный** набор товарных
  полей.
- **Служебное о паспорте** (`service-block.tsx`) — одна свёрнутая строка внизу у всех
  шести типов: уровень полноты, кто ведёт карточку, токенизация, заявка производителя,
  права на медиа, жалоба и история правок. **Сворачиваем, а не убираем:** заявка
  производителя (BB) и жалоба правообладателя (EK) — живые двери, и это единственный
  способ найти их снаружи. `<details>` нативный, работает без JavaScript.
- **Галерея: кадр принимает форму снимка.** Вертикальное фото 990×1646 в окне 4:3 теряло
  голову и низ. Размеры пишет **загрузка** (`src/lib/image-size.ts` — свой разбор
  заголовка JPEG/PNG/WebP, обработчика картинок на машине нет), иначе первый рендер
  рисует кадр не в своей форме. Границы 0.68…2.0, и потолок именно 2, а не 16:9: живые
  кадры баннеров 1320×726 шире шестнадцати к девяти, и обрезать их значило бы чинить одну
  жалобу и заводить вторую. **Дефект, который поймал только живой прогон:** снимок из
  кэша браузера готов раньше, чем React навесил `onLoad`, — события нет вовсе, и кадр
  оставался 4:3; теперь уже загруженные меряются эффектом при монтировании.
- **Лента миниатюр вместо точек:** точки говорят «снимков пять», лента — какие именно.
  **Одиночной полосы каналов нет вовсе:** жалоба «кнопка «Обзор» не работает» была верной
  — канал один и уже открыт, нажимать нечего (правило BI). Ссылка «жалоба
  правообладателя» уехала из-под кадра в служебный раздел кнопкой (правило AN).
- **Места:** `capacity` из характеристик паспорта (шаблон рубрики DX) был **текстом** —
  «Максимум участников 15 мест» на карточке и ёмкость занятия, начинавшаяся с двенадцати,
  никак не связаны. Теперь паспорт подставляет число новому занятию
  (`capacityFromAttributes`), а правит продавец, когда зал другой: подстановка — не второй
  автор (правило BI).
- **Занятие без единого живого слота кнопки «Записаться» не показывает** (`hasSlots` в
  `primaryAction`): она вела в раздел, где честно написано «занятия ещё не опубликованы».
  Вместо неё в расписании стоит «Написать в магазин» (нитка BQ) — тупика быть не должно.
  Счётчик и список считают **одно и то же** условие (`publicSlotWhere`).
- **Закреплённая полоса появляется, когда блок цены уехал вверх** (`StickyReveal`,
  `IntersectionObserver` плюс `boundingClientRect.top < 0`). Первая редакция показывала её
  сразу — «его не видно» и «до него ещё не долистали» это разные вещи (поймано живым
  прогоном). «Открыть на карте» убрано из «Где купить»: карта и эта кнопка живут в разделе
  «Где есть рядом» (правило CV).
- **Фото грузятся пачкой** (`uploadPhotos` — один `set` в конце, иначе вторая загрузка
  писала бы список по устаревшему состоянию), первый кадр — обложка, порядок правится
  стрелками `DirArrow` (глиф «←» руками не пишем — граница RTL слайса FH).
- **Починка CSP (регрессия FU):** `connect-src 'self' https://pay.trientes.com` на
  странице товара **гасил карту** — плиток `tile.openstreetmap.org` в списке не было, 42
  ошибки в консоли и серый прямоугольник. Список хостов теперь один
  (`src/lib/csp.ts`), его читают и `next.config.ts`, и тест-граница: смена пресета карты
  не должна погасить её во второй раз.
- **Возрастная заслонка читает только то, что тип заявляет:** остаток `restrictions`
  от прежнего типа закрывал занятие «18+» без единого слова о причине — объясняющий блок
  у такого паспорта не рисуется вовсе.
- **Прогон переводов встал на снятой моделью `gpt-5`** (`404 ... has been deprecated`,
  11 декабря): имя обновлено на `gpt-5.1` и проверено списком `/v1/models`, а переводы
  того дня догнал запасной путь (`TRANSLATE_ENGINE=gemini`, BQ).
- **Живой прогон 11 декабря** (`scripts/fv-live-seed.ts` / `fv-live-clean.ts`: шесть
  паспортов — по одному на тип, у всех заполнены товарные поля; настоящий браузер,
  280/320/390 px по-русски через живой домен; всё убрано за собой): у товара видны все
  блоки, у цифрового — гарантия и экспорт без штрихкода и сырья, у услуги — только группы
  ограничений, у занятия, брони и абонемента — ни одного товарного блока; расписание
  только у занятия; кадр 0.68 → 1.818 → 0.68 при листании ленты; полоса снизу скрыта
  наверху страницы и появляется после прокрутки; заслонка «18+» у товара и услуги есть, у
  занятия нет; форма кабинета показывает товару восемь товарных секций, занятию — ни
  одной (гарантия в блоке «Моё предложение» — это гарантия **продавца**, EJ, и она
  остаётся); горизонтальной прокрутки нет на всех трёх ширинах у всех шести карточек.
- **Чего в слайсе нет намеренно:** настройки «какие блоки показывать» для продавца
  (раскладка — свойство типа, а не вкус продавца); седьмого типа; перевода раскладки в
  публичное API и schema.org (там отдаются поля, а не раскладка); стирания данных при
  смене типа.

## Слайс FW — каталог по шагам: страна на входе, одна ось «что ищете»

Шипнуто 2026-12-12. Спека `docs/superpowers/specs/2026-12-12-catalog-steps-country-design.md`,
прототип `/home/dv/trientes-artifacts/prototype-20261212/` (три раскладки; владелец выбрал
«делай на своё усмотрение» — взята первая, ступени). Жалоба владельца голосом дословно:
«тут этих кнопок просто тьма… я не вижу тут толку никакого… сделаем последовательность,
чтобы друг за дружкой всё открывалось».

- **Живые адреса:** `/{locale}/products` (строка «где смотрим», ступени, свёрнутое
  «Уточнить», сохранённые поиски), `GET /api/geo/country?lat=&lon=` (для кнопки «рядом со
  мной»). Параметры: `scope=world`, `country=XX`, `city=`, `b=goods|services`,
  `sec=r:<рубрика>|c:<категория>`, `dir=`, `style=` — плюс прежние `format`, `attr.*`,
  `lang`, `priceMax`, `cur`, `cashback`, `q`.
- **Миграции нет.** Страна лежит в том же cookie `trn_country`, что завёл слайс EI.
- **На вопрос «что это» каталог спрашивал четырежды, и дважды — об одном.** Тип позиции
  (6), категория (13 плоских), рубрика (54 строки дерева — и она **сама** задаёт категорию
  через `Rubric.categoryKey`), плитки вида «в студии · онлайн · видеокурс» (и вид **сам**
  задаёт тип через `FORMAT_KIND`). Теперь одна лестница: **ветка → раздел → направление →
  стиль**, ветка выводится из типа (`GOODS`/`DIGITAL` — вещь, остальные четыре — работа), а
  тип и вид с экрана исчезли (правило BI «у факта один автор»; то же решение, которым DY
  убрал `format` из шаблона).
- **Раздел бывает двух родов, и оба настоящие.** У позиции с рубрикой раздел берётся из
  справочника DX, без рубрики — из категории; ключ несёт род (`r:sport`, `c:food`) — один
  параметр, однозначный разбор. Это не упрощение: на живом проде рубрика стоит **у одного
  паспорта из девяти**, и дерево «только рубрики» потеряло бы восемь живых услуг.
- **Показываем только непустое и сразу с числом** — в тупик зайти нельзя; числа считает
  **один** `groupBy` на всю лестницу (`readCatalogCombos`), а не запрос на плитку (дефект
  производительности AD). Стили лежат массивом (`rubricStyleIds`), `groupBy` по нему не
  считает — их сводит отдельный лёгкий запрос по выбранному направлению.
- **Ветка из одной плитки шагом не является** (правило DY о переключателе-одиночке): на
  сегодняшних данных каталог сразу открывает разделы.
- **Страна: три источника и жёсткий порядок силы** — выбор в адресе → cookie → догадка по
  адресу посетителя. **Спорить с человеком о том, где он находится, нам нечем** (VPN,
  мобильный оператор), поэтому выбор руками старше всегда, а догадка **подписана словами**
  («определили по вашему адресу») и видна **и на телефоне** — скрытая подпись означала бы
  молчаливую выдачу догадки за факт (правило BD). Не знаем — **весь мир**, а не выдуманная
  страна.
- **База «адрес → страна» своя, а не чужая служба.** db-ip country lite: открыта,
  бесплатна, без регистрации (проверено живым запросом — 4,5 МБ `.csv.gz`, CC BY 4.0,
  366 769 диапазонов IPv4). Качает прогон воркера `5 4 * * *` (возраст больше 45 суток),
  кладёт в свой компактный вид (два `Uint32Array` + байт на диапазон ≈ 3,3 МБ файл), веб
  читает его **лениво и один раз на процесс** с кэшем в `globalThis` (урок BL о бандлах
  Next). Ключей ни у кого не просим (решение BL), чужую службу на путь посетителя не
  ставим (разбор BH). Руками — `npx tsx scripts/geoip-sync.ts [--force]`, каталог —
  `GEOIP_DIR` в `.env`; **при переносе на другую машину базу надо скачать заново**.
- **IPv6 не разбираем, и это сказано в коде:** за весь живой лог nginx (15 610 строк)
  IPv6-адресов **ноль**, а разбор «по первым 64 битам» отвечал бы неизвестно чем. `ZZ`
  самой базы страной не считается, адрес вне диапазонов — «не знаем», а не страна соседа.
  Живая сверка: Google → US, наш сервер → DE, 213.47.0.1 → AT, 89.176.0.1 → CZ.
- **Отбор по стране — правило EG, выраженное условием запроса** (`scopeWhereCountry`):
  страны предложения, пустой список — страна предприятия. Второго правила об одном не
  заводим (болезнь AU).
- **Паспорт без единого предложения в страновом отборе не показывается** — «карточка мира
  без продавца» живёт во «всём мире», и выход из пустого экрана **виден кнопкой** «Ещё по
  всему миру: N» (правило BK о молчаливом обрезании). Живой прод это и показал: из
  Германии каталог пуст, и кнопка — единственный осмысленный ответ.
- **Город — свободная строка продавца**, поэтому в выборе честно бывают «Vienna» и «Вена»
  двумя кнопками: по имени не опознаём (правило CJ), а сводить их значило бы угадывать.
  Сужает город по **одобренным точкам** продавца; у онлайна и видеокурса города нет вовсе.
- **Уточнения — последними и свёрнутыми** (`<details>`), и появляются, только когда выбран
  раздел или идёт поиск словом: «уровень занятия» рядом с кабелем и сыром ничего не значит.
- **Сохранённый поиск — в браузере** (`localStorage`, 5 наборов): это поездка, а не
  коллекция, и таблица отдала бы её только вошедшим (приём отметок по пути BK).
- **Слова короче:** заголовок «Каталог товаров и услуг» (решение владельца), кикер
  «Каталог» убран (повторял заголовок), подпись «Один паспорт на товар — что это за вещь.
  Продавцы заполняют, производитель подтверждает» **удалена** вместе с пояснениями под
  фильтрами: это объяснение **нашего устройства**, а не ответ на вопрос покупателя. Описание
  для поисковика переехало в свой ключ `metaDescription`. Граница — тест: удалённых строк
  в словаре быть не должно.
- **Кнопка «Кабинет» в шапке на телефоне.** Жалоба владельца: «непонятно, как оттуда
  выходить — приходится через аккордеон сверху». До слайса шапка на узком экране не
  показывала **ничего**, кроме знака и бургера (поиск, кабинет и вход — `hidden md:flex`).
  Теперь вошедшему видна кнопка 44 px со знаком и словом, гостю — «Войти»; ссылка в бургере
  остаётся (другой путь, а не дубль).
- **Старый адрес `?rubric=<slug>` остаётся живым:** ссылки из крошек паспорта и карточек
  каталога раскладываются на нынешние шаги, а не отвечают пустотой.
- **Два дефекта, которые поймал только живой прогон:** имя страны выходило **чужим**
  («Russia» вместо «Чехия») — у `countryLabel` порядок доводов `(locale, code)`, а звался он
  наоборот, то есть страну искали по коду языка; и кнопка «Поиск» съедала поле ввода —
  `ADMIN_BUTTON` несёт `w-full`, и дописанный `w-auto` его не перебивает (у классов
  Tailwind одинаковая специфичность, решает порядок в CSS).
- **Живой прогон 12 декабря** (временные предприятия в Вене и Праге с двумя товарами,
  наушниками, занятием и массажем — `scripts/fw-live-seed.ts` / `fw-live-clean.ts`, всё
  убрано за собой; настоящий браузер, 280/320/390 px по-русски): весь мир 13, Австрия 4,
  Чехия 2; выбор страны записал cookie и пересчитал ступени; «Ещё по всему миру: 11»;
  панель страны показала «Весь мир», «Рядом со мной», три страны и города; у вошедшего в
  шапке «Кабинет», у гостя «Войти»; `product-no-hscroll` зелёный на 280/320/390 с тремя
  новыми адресами ступеней; 392 файла тестов и 5107 проверок зелёные.
- **Попутно на машине:** сборка дважды убита OOM (пик 5,3 ГБ при 7,9 ГБ памяти и нулевом
  swap) — заведён **swap-файл 4 ГБ** и прописан в `/etc/fstab`, иначе `npm run build`
  зависит от того, сколько в эту минуту ест прод.
- **Чего в слайсе нет намеренно:** товарного дерева рубрик и маппинга в GS1 GPC / UNSPSC
  (решение владельца: «пока хватит категорий»); сортировки «по цене / по оценке»;
  сохранённого поиска в базе и подписки на поиск; карты в каталоге (расстояние считает
  телефон на странице позиции — DS); гео-IP для IPv6 и гео-IP на пути прогонов.

## Слайс FZ — оплата записи на занятие: наличные, онлайн, чек

Шипнуто 2026-12-13, следом за FY. Спека `docs/superpowers/specs/2026-12-13-class-payment-design.md`,
прототип `/home/dv/trientes-artifacts/prototype-20261213-card/pay.html` (семь шагов, согласован
владельцем вместе с карточкой). Второй и последний слайс того прототипа. Решения 2–5, которые
разбор оставлял владельцу, приняты в спеке — он сказал «полностью принимай сам решение».

- **Живые адреса:** две кнопки записи («Записаться и оплатить 25 EUR» / «Записаться, оплата на
  входе») в ящике «Запись и оплата» на `/{locale}/product/[slug]`; блок «Оплата» в
  `/{locale}/cabinet/classes` с кнопкой «Оплатить сейчас»; полоса оплаты и «Принять наличные» на
  `/{locale}/ticket/[token]`; строка оплаты у каждого записавшегося и сводка «Оплачено · в
  ожидании · по абонементу» в `/{locale}/cabinet/companies/[id]/classes/[slotId]`;
  `POST /api/shop-order` принял `bookingId`.
- **Данные:** `enum ClassPayMethod { CASH ONLINE PASS }`, у `ClassBooking` — `payMethod`,
  `payAmount`, `payCurrency`, `paidAt`, `paidById`, `saleId`; `ShopOrder.classBookingId @unique`;
  `Sale.serviceInvoice`; миграции `20261213120000_class_payment` и `…140000_sale_service_invoice`
  (аддитивные, **без бэкфилла**: прежним записям способ задним числом не приписываем — прецеденты
  AR, DR, DV, EI).
- **Запись и оплата — два разных факта, две кнопки.** Место занимает запись (ёмкость DI, лист
  ожидания EA, билет, отметка прихода FL), оплата — штамп у неё, приход — третья отметка: человек
  платит и не приходит, приходит и не платит.
- **Способ называет покупатель, факт платежа подтверждает тот, кто его наблюдал.** Онлайн —
  служба оплаты (путь FU: браузер берёт черновик счёта по ссылке магазина, сервер привязывает и
  опрашивает), наличные — человек у двери кнопкой, абонемент — само списание посещения (DJ).
- **Способы показываются по факту, а не по списку** (правило BI): карта и криптовалюта видны
  только при живой `CompanyPayLink` (CP) и совпавшей единице — ссылка в долларах кроны не
  принимает; нет ссылки — кнопок нет вовсе, а вместо них честная строка «эта студия ещё не
  принимает оплату онлайн — вы платите на входе» (правило BN о молчании).
- **Цена — снимок на момент записи** (приём ставки кэшбэка в CK и суммы заказа в FU), а если
  витринная с тех пор **упала**, чек пишется по ней: платить больше нынешней цены человек не
  должен, а касса выше витринной всё равно не пропустит.
- **Наличные — всем и без предоплаты** (решение 2 разбора): «только бывавшим» отрезает новую
  студию, у которой бывавших нет, а «закрыть за N часов» — второй срок рядом со сроком отмены EA,
  и он не нужен: место освобождает отмена, а неявку уже видно. **Требования предоплаты не
  заводим** — оно означало бы удержание места до оплаты и прогон, снимающий неоплаченное.
- **Наличные принимает носитель `sales: EDIT` или назначенный инструктор занятия** (решение 3):
  он стоит у двери и уже отмечает приход (FL), а требовать второго человека значит, что деньги не
  примет никто. Дверь узкая по построению — только эта запись и только её сумма. Живой прогон:
  преподаватель **без единого права** принял деньги и получил чек.
- **Чек пишет касса в обоих случаях, и у чека один автор.** Ядро записи вынесено из действия
  кассы в `src/lib/sales/write.ts` (номер, налог, кэшбэк, движения, абонементы, журнал, события) и
  зовётся обеими дверями — вторая реализация разошлась бы с первой в первый же день (правило BI;
  прецеденты `applyDeltas` BI, `applyFields` EE, `offer-write` EN). Правила не переехали: цену,
  налог и кэшбэк считает тот же `validateSale`. Строки идут в ту же отчётность (CL), тот же API
  (EM) и те же события (CO) — отдельного журнала занятий нет.
- **У онлайн-оплаты автора нет вовсе** (`createdById: null`, приём задачи без автора в CO): её
  подтвердила служба, а не человек. Штамп оплаты ставится **внутри** транзакции чека условным
  `updateMany` по `paidAt: null` — два одновременных подтверждения (страница и прогон воркера)
  иначе родили бы два чека на одно место; живой прогон это и проверил.
- **Неоплаченная наличными запись после занятия — не долг** (решение 4): пришёл и не заплатил —
  приход отмечен, оплата нет, строка «ждёт оплаты» остаётся; не пришёл — неявка, чек не рождается.
  Платформа долгов не ведёт.
- **Письма с чеком нет** (решение 5): при оплате покупатель вошёл, чтобы записаться, поэтому чек
  **привязывается к нему сразу** и строка появляется в `/cabinet/receipts` без всякого письма
  (правила BG, BP о лишнем канале).
- **Живой заказ у записи один** (`classBookingId @unique`): повторная попытка возвращает тот же
  заказ, а новый черновик счёта берётся к нему (правило `canRetry`) — иначе человек, закрывший
  окно оплаты, заплатил бы дважды.
- **Путь оплаты — один на «Купить» и на запись** (`src/components/product/pay-flow.ts`): три шага
  (наш сервер заводит заказ → браузер берёт черновик у службы → сервер привязывает, спрашивая её
  сам) были написаны в `BuyNow`, и вторая копия разошлась бы с первой.
- **Четыре дефекта, которые поймал только живой прогон, все починены:** отказ пути оплаты человек
  **не видел** — запись уже прошла, сервер перерисовал строку, и вместо кнопок встало «вы
  записаны» (теперь ведём в кабинет записей с плашкой «платёж не прошёл — место удерживается»,
  дефект класса BG); в рабочем листе студии стояли **слова покупателя** («ваше место
  удерживается») — у студии теперь свои (`cabinetClasses.pay.staff.*`, прецеденты DN и FL); общая
  строка «платите у продавца» внизу кабинета **противоречила** строке «оплачено наличными»
  (теперь она стоит, только пока способа нет ни у одной записи — правило CV); и чек, рождённый
  службой, говорил «монету и курс назвал продавец» — **подпись-ложь** (правило AI): монету назвала
  служба и платёж наблюдала она, поэтому появился `Sale.serviceInvoice` и своя строка «платёж
  подтверждён службой оплаты · счёт inv_…».
- **Живой прогон 13 декабря** (две временные студии — без приёма платежей и с живой ссылкой, —
  преподаватель без прав, покупатель и посторонний; `scripts/fz-live-seed.ts` /
  `fz-live-clean.ts`, всё убрано за собой; настоящий браузер с настоящими сеансами, 390 px
  по-русски через живой домен): у студии без ссылки одна кнопка и честная строка, запись дала
  билет с «Оплата на входе: 25 EUR»; преподаватель принял наличные — чек № 1 на 25 € с налогом
  4,17 € (20 % выделено из суммы), кэшбэком 0,75 €, номером плательщика `ATU00000000`, **автором
  преподаватель** и покупателем, привязанным сразу; журнал прочитался двумя строками
  (`SALE_RECORDED`, `CLASS_CASH_TAKEN`), событие `SALE_RECORDED` ушло; отчётность показала «Чеки 1
  · Получено 25,00 € · Налог 4,17 € · по способу: Наличные · по кассиру: fzlive_teacher»; у студии
  со ссылкой встали две кнопки, запись «и оплатить» завела заказ на 25 EUR, привязанный к записи,
  а служба честно ответила «не знаю этой ссылки» (пробной ссылки магазина у нас нет) — место
  осталось за человеком со строкой «Ожидаем вашу оплату» и кнопкой «Оплатить сейчас»; ветка
  подтверждения прогнана настоящим кодом с заглушкой службы — чек № 3 родился **без автора**, со
  способом «криптовалюта · USDT» (монету назвала служба), строкой о счёте и покупателем; повтор
  второго чека не дал; гонка двух подтверждений дала один чек и `already_paid` второму; выдуманная
  запись — `not_found`, отменённая — `booking_cancelled`; снаружи дверь заказа отдала 404 на чужую
  запись и без сеанса, 409 на запись, которая онлайна не ждёт, 400 на пустое тело; сверка остатков
  — 0 расхождений; `tests/e2e/cabinet-no-hscroll.spec.ts` (в посев добавлена ждущая оплата — пустое
  состояние мерить бессмысленно, находка CC) зелёный на 280/320/390 px; 394 файла тестов и 5143
  проверки зелёные.
- **Чего в слайсе нет намеренно:** требования предоплаты и удержания места до оплаты; возврата
  денег и частичного возврата (их платит эквайринг — CK); оплаты абонемента записью (абонемент
  продаёт касса — DJ); письма с чеком; долга и напоминания «вы не заплатили»; оплаты за другого
  человека; комиссии платформы (её нет — CP, FU).
- **Чего живьём проверить нельзя до dex-03:** путь с **настоящим** счётом (черновик у службы →
  оплата картой или монетой → `paid`). Пробной ссылки магазина у службы по-прежнему нет, живых
  ссылок оплаты в проде ноль — то есть кнопки оплаты не появится ни у одной живой позиции, пока
  магазин не подключит приём платежей (три шага CP). Сам разбор ответа службы и все отказы
  проверены, не проверено только её согласие.

## Прототип конструктора занятий (06.12.2026) — ждёт согласования владельца

ТЗ — `incoming/20261206-083106-ТЗ_Йога_в_мировом_паспорте_—_три_вида_услуги.md` (конструктор
паспорта занятий: спорт, культура, обучение; пилот — йога; три формата в одном паспорте).
Задание само ставит макеты первыми в списке «что сдать», поэтому кода сайта не трогал.

- **Разбор ТЗ со сверкой по живому коду:**
  `docs/superpowers/specs/2026-12-06-wpp-class-constructor-gap-analysis.md`.
- **Макеты:** `/home/dv/trientes-artifacts/prototype-20261206/` (мастер из шести шагов,
  справочник рубрик глазами администратора, карточка покупателя с двумя вариантами
  переключателя, каталог с фильтром формата). Показ —
  `https://trientes.org/share/7a78599536fb81a6f5044742/class/`; **снять каталог и, если
  других показов нет, блок `location /share/`, когда показ закончится.**
- **Главное решение разбора: три вида — это варианты одного паспорта (DT), а не новая
  таблица.** ТЗ дословно описывает модель DT («один объект паспорта с массивом вариантов,
  у каждого свой идентификатор»), и у варианта уже своя цена, расписание, остаток, чеки и
  отзывы. Менять надо **одно**: `syncVariantsToParent` переносит на вариант `kind`
  (`src/lib/products/variant-sync.ts:24`), поэтому «очно» и «видеокурс» в одном паспорте
  сегодня невозможны по построению. Ось `format` — заповедная, с закрытым списком
  `onsite | online | course` и картой «вид → тип позиции».
- **Справочник рубрик: дерево в базе, библиотека полей в коде.** Без базы бокс не завести
  без кода (критерий приёмки называет его прямо), без кода у поля нет названия, единицы и
  закрытого списка на двенадцати языках — строка из базы выходит на экран пустой (болезнь
  AU и DJ). Поля направление **выбирает** из библиотеки, своё заводится с названием (приём
  BV и DT). Код NACE/NOGA — строка без проверки по государственному реестру.
- **Чего нет в проде вовсе:** справочника рубрик, своего типа у варианта, переключателя
  видов и `?variant=`, онлайн-формата (ссылка на трансляцию, правило раскрытия,
  платформа), видеокурса (уроки, срок доступа, устройства, превью, плеер), исключений
  расписания, листа ожидания, срока отмены, фильтров каталога по формату и полям шаблона,
  напоминания о занятии.
- **Четыре вопроса владельцу:** (1) как отдавать видео курса — подписанные ссылки nginx
  (умеет перемотку), чужой плеер или отложить до эквайринга; приватные файлы у нас отдаёт
  Node целиком и без `Range` (разбор DE); (2) переводы ядра — отменять ли решение BB;
  (3) монеты по виду — эквайринг отдаёт список **магазина** (CU), свой набор у вида был бы
  нашим обещанием вместо чужого факта; (4) подписка на видеокурс — повторяющихся платежей
  в проекте нет ни одного.
- **Держит чужая служба:** платёж по позиции (у `pay.trientes.com` только ссылка на
  магазин) и видеозвонок Trientes (такой службы нет). Запись и покупка в первом круге
  записываются без денег — как чек CK, запись DI и абонемент DJ.
- **Порядок постройки:** справочник рубрик → три вида в одном паспорте → онлайн live →
  расписание и отмена → фильтры каталога → видеокурс → оплата.

## Прототип пути предприятия (29.11.2026) — ждёт согласования владельца

Не слайс и не код: по ТЗ «доработка пути предприятия» (файл
`/home/dv/trientes-artifacts/prototype-20261129/ТЗ-исходное.md`, пришёл в `incoming/`)
владелец прямо велел **код сайта пока не менять** — сначала интерактивный прототип,
показать, и только после согласования запускать реализацию.

- **Где:** `/home/dv/trientes-artifacts/prototype-20261129/` (`index.html`, `phone.html`,
  `desktop.html`, `app.js`, `app.css`, `assets/` — живые фото и логотип Sangita, снимки
  настоящей карты навигатора). Выложено рядом с выгрузкой:
  `https://trientes.org/share/<токен>/prototype/`. Своего языка оформления прототип не
  изобретает — цвета и типографика взяты из `globals.css` сайта.
- **Что показывает:** три экрана (навигатор — карточка — витрина) со свайпами и
  дублирующими кнопками, «Назад» на самом экране навигатора, блок «Принимаем к оплате»
  со списком **от эквайринга** (есть кнопка «эквайринг перестал принимать XRP» — монета
  уходит с карточки сама), «Поделиться» у реквизитов и контактов (`navigator.share`,
  копирование, vCard), «Добавить в календарь» (настоящий `.ics` с повторяющимися
  событиями и ссылкой на карточку), поле точек по миру с подписями городов и кнопкой
  «добавили точку в Берлине». Повторных блоков часов и монет нет, кнопки «Открыть
  страницу» на самой странице нет.
- **Причина «сдвоенных точек» (п.4 ТЗ) найдена и воспроизведена:** дубля в данных нет —
  фид отдаёт у Sangita одну булавку. Две метки появляются при переходе на карту **со
  страницы рекламного материала** (`/crypto-map?ad=…`): рядом с точкой предприятия
  рисуется «место» самого материала, у которого свои координаты, и геокодер поставил их
  на соседнее заведение в том же доме (12 м, записано ещё в CD). Чинить — на этапе кода:
  либо не рисовать место материала, если оно совпадает с точкой предприятия, либо
  выбирать место из списка своих точек, а не набирать адрес руками.
- **Чего в прототипе нет намеренно:** экранов кабинета мерчанта (п.1 ТЗ про ранние шаги —
  это кабинет, а прототип показывает путь покупателя; результат решения виден блоком
  «Принимаем к оплате»), наполнения витрины (ТЗ прямо называет её точкой перехода).
- **Уборка, которую ждёт ТЗ:** после передачи выгрузки снять nginx-блок `location /share/`
  и каталог `/var/www/trientes-share` (копия конфига —
  `/home/dv/trientes-artifacts/nginx-trientes.bak-20261129-share`). Сеанс сотрудника с
  выставленным руками `mfaAt` закрывать не нужно: временная запись `expdemo_staff`
  удалена вместе с сеансом в тот же день.

## Починка CW — витрина без монет, «Место» как полная карточка, низ листа на iPhone

Шипнуто 2026-12-02, следом за CV. Спеки нет: три жалобы владельца голосом по живому
навигатору — «на витрине перечень монет, этого не должно быть», «в разделе «Место»
предоставляй полную карточку, всю информацию» и «снизу какая-то оранжевая полоска».

- **Монеты вернулись в карточку и ушли с витрины.** Утром CV убрал россыпь из карточки
  (она занимала пол-экрана) и поставил её на витрину; вечером владелец сказал, чем
  витрина быть не должна: **витрина — это товары и услуги**, платёжный справочник ей
  не место. Поэтому перечень живёт там же, где плитки способов оплаты, но
  **свёрнутым**: плитка «Криптовалюта» несёт счёт («Монеты: 23») и раскрывает чипы на
  месте, никуда не уводя (`CardPayWays`, состояние в компоненте). Так один факт стоит в
  одном месте и первый экран не съеден. `CardPayments` удалён, от него остался
  `CoinChips` — та же разметка чипов, один автор.
- **Страница «Место» в навигаторе стала полной карточкой предприятия**: к прежним
  баннеру, оплате, часам, адресу и реквизитам добавлены «Открыть витрину» (переключает
  листалку, а не уводит на сайт), «Профиль компании», «Позвонить», «Сайт», публичные
  бумаги (`DocList`), «Поделиться»/vCard у реквизитов и остальные точки сети
  (`otherPoints` — текущая не повторяется: в фиде её id с префиксом `company/`).
  Товаров тут нет и не будет — они на соседней странице.
- **`DocList` стал клиентским** (`useTranslations` вместо `getTranslations`): его рисует
  и серверная страница, и карточка навигатора в браузере. Второй, «клиентской», копии не
  заводим — список локалей в проекте уже однажды отстал именно так (AU).
- **Оранжевая полоска снизу — низ листа уходил под панель Safari.** На iPhone
  `position: fixed; inset: 0` меряется по **большому** окну (как при скрытых панелях), и
  нижние 60–80 px карточки оказывались под нижней панелью браузера: на странице «Карта»
  от кнопки «Маршрут сюда» снизу торчала оранжевая полоса, а «Поехали» было не нажать
  вовсе. Высота стала `100dvh` плюс `pb-[env(safe-area-inset-bottom)]`; на десктопе
  позиционирование панели прежнее (`md:h-auto`). **Проверить у владельца:** если полоса
  осталась — нужен снимок, причина другая.
- **Тесты-границы:** `CARD_ACTION` добавлен в список именованных размеров под палец
  (`tests/poi-sheet-buttons.test.ts`) — карточка точки рисует кнопки теми же
  компонентами, что страница предприятия, и второго набора правил вида под них нет.
  `tests/json-ld.test.ts` получил свой срок 60 с: обход и разбор всего `src` занимал
  4,9 с при пороге vitest 5 с, то есть тест падал бы по времени от любой новой страницы,
  ничего не найдя.
- **Живой прогон 2 декабря** (живая Sangita, браузер 390/320/1280 px по-русски через
  живой домен): на «Месте» плитка «Криптовалюта · Монеты: 23 ▾» раскрывает 23 чипа,
  ниже «Открыть витрину», «Профиль компании», «Сайт», реквизиты с «Поделиться»,
  «Скопировать как текст» и «Сохранить в контакты»; на «Витрине» — «Здесь пока ничего не
  продаётся» и одна ссылка на профиль, монет нет; на `/companies/<id>/showcase` монет нет
  тоже; на карточке сайта плитка раскрывает 11 монет (у предприятия свой набор, у точки
  свой — так было и раньше); лист ровно по высоте окна (640 = `innerHeight`), прокрутки
  вбок нет на 320 px, на десктопе панель 380 px внутри карты не изменилась.

## Слайс CX — объём нашего обмена по всем парам монеты: совокупный и по отдельности

Шипнуто 2026-12-02 вечером, следом за CW. Спека
`docs/superpowers/specs/2026-12-02-own-dex-volume-all-pairs-design.md` (плана отдельным
файлом нет: слайс делался одним проходом). Просьба владельца голосом: «на карточке Taler
нет информации об объёмах торгов… посмотри API в DEX и считай по всем парам, по которым
сегодня прошёл обмен — и по отдельности, и совокупным».

- **Жалоба верна, и причина в том, что объём читался у одной пары.** Слайс AE спрашивал
  ряд свечей той пары, которая дала цену (`TAL/USDT`), а живое чтение 2 декабря показало:
  у неё за сутки сделок **ноль**, зато сделки были в `TAL/DOT` (0,00207 TAL) и в
  `TRI/TAL` (489,76 TRI, то есть 0,0518 TAL на стороне котировки). Карточка говорила
  «объёма нет» при живых сделках: индекс получал ноль, и строка объёма в шапке не
  печаталась вовсе.
- **Живые адреса:** блок «Объём за 24 ч на нашем обмене» под таблицей рынков на
  `/{locale}/coin/<slug>` (обе страницы — и карточная, и рыночная).
- **Данные:** `CoinCardDexVolume` (пара, сторона монеты, вторая монета, `via`, объём в
  монете, доллар, `readAt`; @@unique cardId+pair); миграция `20261202210000_card_dex_volume`.
- **Что отдаёт служба (живое чтение):** `GET /exchange-api/candles` — 132 пары, три
  «родных» (`TAL-USDT`, `TAL-USDC`, `TRI-USDT`) и 129 через хаб (`via: "USDT"`);
  `GET /exchange-api/candles/<KEY>/1h` — ряд, где `volume` это **сделки клиентов в базовой
  монете пары**. Сводного объёма служба не отдаёт ни одним путём (`/tickers`, `/summary`,
  `/stats` — их нет), поэтому сумма наша.
- **Суммировать пары можно, и это проверено, а не предположено:** полный обход всех 132
  пар не нашёл ни одной совпавшей пары «час + объём» в двух разных парах, то есть одна
  сделка попадает ровно в одну пару. Производная пара несёт объём своих сделок, а не сумму
  ног.
- **Доллар считается по одной цене — цене нашего обмена того же прогона.** У `TAL/DOT`
  доллар через цену DOT шёл бы вторым нашим же числом (запрет с слайса AB), поэтому
  сначала объём приводится к монете карточки (базой — он и есть, котировкой — `Σ volume ×
  close`), и только потом умножается на её цену. Нет стейбловой пары — доллара нет,
  остаётся объём в монете.
- **Строка рынка остаётся одной, и её объём совокупный** — тот же смысл, что у строки
  биржи в «Топ бирж» с слайса AD («объём биржи — сумма по её парам, пара в строке —
  представитель»). Под таблицей это сказано словами, иначе `$644.59` напротив `TAL/USDT`
  читалось бы как объём одной пары.
- **Разбивка хранит и пары без сделок:** «сделки в трёх парах» без «ещё в четырнадцати их
  не было» не говорит, велика ли доля. На экране перечислены только торговавшие, остальные
  названы числом.
- **Частота — требование чужой стороны:** зона nginx `swap_candles` на rpc2 пропускает 30
  запросов в минуту (параллельный обход ловит 429 на шестом десятке). Пары читаются **по
  одной с паузой 2,2 с**, бюджет прогона — 160 запросов, пара читается **один раз на
  прогон** и делится между карточками (`TAL/BTC` нужна и Taler, и Bitcoin).
- **Неполный обход прежние числа не трогает** (правило AB): сорвалась хоть одна пара или
  бюджет кончился — ни сумма, ни разбивка не пишутся, а причина названа числом в логе
  прогона. Полный обход без сделок пишет **ноль**: теперь это проверенное утверждение, а
  не «не читали».
- **Живой прогон 2 декабря:** 9 карточек, 136 строк разбивки, 4 пары со сделками, 0
  сбоев; у Taler 17 пар, 3 с сделками, **0,05502 TAL ≈ $644,59** (TRI/TAL $606,62,
  TAL/DOT $24,26, ZEC/TAL $13,70), индекс карточки впервые получил объём и строка «объём
  $644.59» появилась в шапке; у Polkadot та же сделка видна со своей стороны — 36,86 DOT
  ≈ $24,68; у Bitcoin честные «0 из 13 пар, нет сделок за последние 24 часа». Экран 390 и
  320 px по-русски — без горизонтальной прокрутки.
- **Чего в слайсе нет намеренно:** сводного объёма обмена целиком (это число страницы
  обмена, а не карточки монеты); своего ряда сделок и своей истории объёма (ряд ведёт
  служба, второй автор разошёлся бы с первым); окон шире суток; количества сделок (служба
  отдаёт объём, а считать сделки по непустым свечам нельзя).

## Починка CY — у дозаказа чужой службы появилась своя доля, штамп биржи ожил

Шипнуто 2026-12-02 ночью, следом за CX. Спеки нет: разбор ночного отчёта по порядку.
Ни одной новой возможности — два места, где прод тихо шёл к стене и одно, где он
врал о возрасте своих чисел.

**Отчёт говорил «запас CoinPaprika кончится 21 декабря», и это была правда.**
Живой счёт 2 декабря: за месяц 1537 вызовов (прогоны 704, страницы 833), за сутки
707 — при нашем запасе 16 000 и ровной доле 516 в сутки. Фон при этом **держался в
своей доле** (слайс BL считает её из остатка), а дозаказ страниц шёл **без счёта
вовсе**: броня посетителям была назначена долей 25 % (129 в сутки) и ничем не
держалась — живьём страницы брали 378.
- **Кто читает, выяснилось разбором лога, и это главное в починке.** Из 1012
  показов страниц бирж за 20 часов **450 сделал один ИИ-краулер** (`KeenableBot`),
  ещё ≈170 — Amazonbot, MJ12bot, SemrushBot, GPTBot, ExaSearchBot. То есть **две
  трети нашего платного запаса жгли роботы**, обходящие каталог из 542 бирж: у 448
  бирж числа пар в базе нет вовсе, значит почти каждая страница каталога — это
  вызов чужой службы.
- **Предел лучше стены, и это весь разбор.** Выбранная доля суток не отказывает
  человеку: у страницы уже есть числа из базы со своим штампом времени, и
  «дозаказа нет» означает ровно то же, что молчание службы, которое
  `exchange-fresh` умеет с BH. Стена месяца, наоборот, останавливает **и** дозаказ,
  **и** фон — то есть каталог умирает до первого числа.
- **Предел стоит в единственной двери** (`planVisitorCall` в `src/lib/quota/plan.ts`,
  правило — чистая `visitorBudget` в `budget.ts`): другого пути к подробностям у
  страницы нет, поэтому забытый вызов мимо предела не пройдёт (то же правило, которым
  BE дал калитке `canWrite` обязательный раздел).
- **Асимметрия к `planRun` намеренная.** Нет счётчика — **фон не идёт, а посетитель
  идёт**: прогон подождёт час, а запирать человеку дверь из-за нашего Redis незачем
  (прецедент капчи AR). Выбранная доля, наоборот, дозаказ останавливает.
- **Снимок при отказе по доле не пишется ни удачным, ни пустым:** доля до завтра не
  изменится, а отрицательный снимок испортил бы минуту тому, кому дозаказ вернётся.
- **Броня поднята с четверти до половины** (266 в сутки страницам и столько же фону):
  четверть была догадкой, а живой расход показал 378. Круг подробностей по 542 биржам
  фон проходит за двое суток, и этого довольно — карточка несёт свой штамп.
  Ожидаемый расход стал 516 в сутки ≈ 16 000 в месяц, то есть стена исчезла по
  построению, а не по надежде на вежливость роботов.
- **Штамп «обновлено N назад» на странице биржи был мёртв.** `Exchange.fetchedAt` не
  писала **ни одна** ветка обновления каталога (уборка BH это заметила, но чинила
  отчёт, а не штамп): у 537 бирж из 542 поле стояло старше двух недель, и страница
  печатала «Updated 189d ago» рядом с объёмом, снятым полчаса назад. Теперь штамп
  пишут обе ветки (CoinGecko и CoinPaprika), а страница берёт **самый свежий** из двух
  штампов строки: старший занижал бы свежесть — та же неправда, только в другую
  сторону. Живая проверка: 251 биржа получила свежий штамп тем же прогоном; у
  `bitteam` осталось «189 д», и это **правда** — её объём не трогали с октября.
- **Шум из отчёта (404 ×20 на `/exchange-api/candles/DOT-USDT/1h`) закрыл сам слайс
  CX,** и это проверено: старый читатель объёма спрашивал пару рынка карточки
  (`BTC-USDT`, `ETH-USDT`…), которой у службы нет вовсе, — по восемь 404 в час. Новый
  берёт пары **из списка службы**, и после выкладки таких ответов нет ни одного; прогон
  20:53 дал 9 рынков, 136 пар, 4 с сделками, 0 сбоев.
- **Живая проверка двери** (счётчик возвращён к честному значению): доля выбрана —
  вызов не ушёл (378 → 378), страница 200 за 1,14 с со своим штампом; доля свободна —
  вызов ушёл (0 → 1), страница 200 за 1,04 с; `quota-report` печатает обе доли и
  говорит «дозаказ до завтра остановлен, страницы идут из базы».
- **Прогноз в отчёте считается с учётом пределов, а не по чистому темпу.** Темп
  первых суток декабря (у дозаказа предела тогда не было) обещал 23 839 и стену
  21 декабря — то есть отчёт пугал бы датой, которой уже не будет. Верхняя граница
  суток — **ровная доля месяца** (сумма доли фона и доли страниц её не превышает по
  построению), и берётся **меньшее** из двух прогнозов: иначе малый расход прогноз
  сам дотягивал бы до предела. Дата стены считается по тому же прогнозу, что
  напечатан рядом: две скорости в одной строке читаются как ошибка счёта. Живой
  отчёт после правки: «ожидается 17 018, запас кончится 2026-12-31» вместо
  «23 839, 2026-12-21».
- **Пустые пауки закрыты в `robots.txt`** (решение владельца в тот же вечер: «если
  ничего не дают — закрыть»). Условие проверено живым логом, а не на слух: из 4199
  машинных запросов за сутки 1427 сделали `KeenableBot` (556), `Amazonbot` (488),
  `SemrushBot` (185), `MJ12bot` (179) и `DotBot` (19), и **ни один не дал ни одного
  перехода живого человека за две недели логов**. Заодно вскрылось, что «260
  переходов с google.com» в логе — **подделанный referer сканеров уязвимостей**
  (они ломятся в `/RDWeb` и `cache.php` по папкам `images/images/…`), то есть
  настоящего поискового трафика у сайта пока нет вовсе. Поисковики и **ИИ-поиск,
  который даёт ссылку** (`GPTBot`/`OAI-SearchBot`, `PerplexityBot`, `ClaudeBot`)
  оставлены открытыми: сайт молодой, запрет обхода — это запрет на будущие
  переходы, а их расход мал (31, 268, 36 и 5 запросов в сутки). Граница —
  `tests/robots.test.ts`: закрытые закрыты, поисковые открыты. `robots.txt` —
  **просьба, а не запрет**: послушание проверяется по логу через сутки, и
  непослушному придётся отказывать в nginx по подписи клиента.
- **Чего в починке нет намеренно:**
  предела для CoinGecko-дозаказа (месячного запаса у неё нет, предел — частота);
  переноса чисел бирж на бесплатные источники целиком (Coinlore уже даёт пары 108
  биржам — отдельная работа); динамического чтения UA на странице (`headers()` сделал
  бы её динамической и отнял ISR, то есть добавил бы вызовов вместо экономии).

## Слайс CZ — пары и монеты бирж бесплатным источником

Шипнуто 2026-12-02 ночью, следом за CY. Спека
`docs/superpowers/specs/2026-12-02-exchange-pairs-free-source-design.md` (плана отдельным
файлом нет: слайс делался одним проходом). Просьба владельца после разбора ботов: «сделай
так, чтобы запросов хватало на целый месяц». CY поставил дозаказу предел, то есть стену
убрал; CZ убирает **причину** дозаказа.

- **Корень беды.** Числа карточки биржи (`pairsCount`, `currencies`, таблица пар) проект
  брал у CoinPaprika — единственной службы с **месячным** запасом, — и у 400 бирж из 542 их
  в базе не было вовсе. Поэтому страница дозаказывала их при отрисовке, и обход каталога
  роботом стоил вызова на каждую страницу.
- **Разведка нашла то же самое бесплатно.** `GET /exchanges/{id}` у CoinGecko (без ключа,
  живой запрос) отдаёт `pairs`, `coins` и сто главных пар с объёмом в долларах,
  `trade_url`, `last_traded_at`, `is_stale`, `is_anomaly`. **Месячного запаса у CoinGecko
  нет вовсе** — ограничена только частота, а суточный предел у нас свой (поднят 600 → 1200:
  фон тратил ≈515, круг добавляет ≈480).
- **Живые адреса:** ничего нового посетителю — те же карточки бирж, но с числами из базы.
  Прогон `src/lib/sync/cg-exchange-details.ts`, воркер `55 * * * *` (вдали от списка бирж
  в :5/:35 и обхода CoinPaprika в :25 — три прогона в одну минуту делят один шлюз частоты и
  ловят 429 друг из-за друга).
- **Платим только за то, чего в базе нет.** `getFreshExchangeDetail` принимает **факт**
  («чисел нет»), а не источник строки: живая сверка показала, что 47 строк каталога
  помечены CoinGecko, но сама она их уже не знает, и правило по источнику оставило бы их
  пустыми навсегда. Ветхость поводом не считается: страница показывает числа со своим
  штампом времени, и это честнее платного вызова на каждый показ.
- **Объём детальный прогон не трогает** (`volume24hUsd`, `volume24hBtc`): его пишет список
  `/exchanges` каждые полчаса, у числа один автор (правило BI), и второй разошёлся бы с
  первым в первую же минуту. Накрыто тестом.
- **Опознание по ключу, а не по похожести** (правило CJ): у строки с `source: "cg"`
  идентификатор и есть ключ службы, дословно. Живая сверка по четырём страницам списка:
  **CoinGecko знает 363 наших строки из 410**, не знает 47.
- **404 — приговор каталога, а не сбой связи** (прецедент BJ с исчезнувшей монетой): числа
  такой бирже не трогаем, но штамп ставим. Без этого первые пять выбранных прогоном
  оказались мертвецами и съели весь бюджет — живой прогон поймал это сразу.
- **Ноль пар числом не считается.** У `lcx` служба отдаёт `pairs: 0`, `coins: 0` и пустой
  список тикеров, то есть молчит о них; «0 пар» на карточке читалось бы как утверждение,
  которого никто не делал (то же решение, что `levelFor(null)` в BD). 49 строк, записанных
  нулём до этого правила, вычищены.
- **Свой штамп прогона — `Exchange.detailsFetchedAt`** (миграция
  `20261202220000_exchange_details_stamp`, аддитивная, без бэкфилла), и это второй дефект,
  который поймал только живой прогон. Сортировать по `fetchedAt` нельзя — его ведёт список
  бирж (топ-250 каждые полчаса), то есть самые читаемые биржи уехали бы в конец навсегда.
  А правило «сперва те, у кого чисел нет» зацикливалось с другого конца: о числах части
  бирж служба молчит вовсе, и такие строки съедали бы бюджет каждого прогона. Теперь штамп
  ставится в **любом** исходе — числа, пустота, «не знаю», — и круг получается ровный.
- **Сто главных пар, а не весь список** (служба отдаёт их по убыванию объёма): обходить
  `?page=` до конца значило бы тратить десятки вызовов на хвост, которого никто не видит.
  Подозрительную и замершую пару помечаем `outlier`, а не выбрасываем (у `ExchangeMarket`
  это поле есть); пару без цены или без объёма не пишем вовсе — пустая строка в таблице
  ничего не говорит.
- **Ночной отчёт получил прогон «пары бирж (CoinGecko)»** (норма 150 мин — вдвое больше
  периода): замолчи он, тишина видна там, а не в числах, которые он кладёт.
- **Живой прогон 2 декабря** (настоящие биржи, ничего не подставлялось): три захода по
  8/30/20 бирж дали 38 записанных строк, 148 + 200 строк рынков, 16 «не знает» и 4 сбоя;
  OKX — 913 пар, 303 монеты, 168 строк рынков; Bitget — 912/847/204; KuCoin — 956/807/180.
  Страница `bitget` снаружи: 200 за 0,28 с, таблица пар с `BTC/USDT`, и **счётчик платной
  службы не вырос** (379 → 379). Прогон медленный не по нашей вине: 20 бирж за 6 минут,
  потому что каждый третий запрос получает 429 и ждёт 15 или 45 с — на пути посетителя этого
  нет, а круг по 363 биржам занимает около суток.
- **Прогон идёт по всему каталогу, а не только по строкам `source: "cg"`.** Живая сверка
  того же вечера нашла **39 строк чужого источника, чей ключ CoinGecko знает дословно** —
  опознавать их нечем, кроме самого ключа (правило CJ), и фильтр по источнику оставлял бы
  их платной службе напрасно. Кого служба не знает, скажет она сама.
- **Пустая строка возвращается в круг не раньше недели** (`EMPTY_RETRY_MS`). Таких 139 из
  542 — 47 помечены CoinGecko, но она их уже не знает, и 92 чужого каталога: спрашивай их
  каждый круг, и четверть бюджета уходила бы впустую каждые сутки; не спрашивай вовсе —
  пропустим день, когда служба их заведёт. Признак выводится из имеющихся полей («спросили,
  а чисел нет»), своей колонки под него не заводили. Число «не спрошено» в логе считается
  **среди кандидатов**: строка в отстойнике не ждёт очереди, она отложена нарочно.
- **Чего в слайсе нет намеренно:** опознания `cp`-строк **по имени** (8 таких нашлось, но
  `raydium → raydium2` и `carbon-ethereum → carbon` показывают цену догадки — правило CJ:
  по имени не опознаём вовсе); DefiLlama как источника объёмов DEX (1720 протоколов,
  живой ответ есть, но опознание «протокол → наша строка» было бы гаданием по имени: у них
  один `Uniswap`, у нас сорок строк по сетям и версиям — разбор BL); перевода `cp`-бирж на
  CoinGecko по обратному алиасу (`CP_TO_CG_ALIAS` писана для другого направления, а
  неоднозначность там — отказ, правило CJ); полного списка пар и своей истории объёмов по
  парам; отказа посетителю при ветхих числах.

## Починка DA — защита от паразитов: отказ непослушным паукам и мера на адрес

Шипнуто 2026-12-03. Спеки нет: разбор живого лога по просьбе владельца «что
дальше». Ни одной новой возможности — закрыта дыра, через которую один
неизвестный клиент забирал три четверти всего трафика сайта.

**robots.txt (решение CY) сработал наполовину, и это проверено логом, а не на
слух.** SemrushBot и MJ12bot его читают и больше не ходят: все их запросы за
сутки — это запросы самого файла. А **KeenableBot и Amazonbot не читали
`robots.txt` ни разу за две недели логов** и ходят как ходили — 626 и 539
запросов 2 декабря. То есть вежливая просьба на них не действует, и дальше по
собственному обещанию CY им отвечает nginx.

**Настоящий паразит себя не называет вовсе.** Один адрес (`204.111.133.213`,
кабельная сеть США) дал **11 546 запросов за 4 ч 47 мин** ≈ 58 тыс. страниц в
сутки и **990 МБ из 1314 МБ** всего трафика; 6027 из них — страницы бирж во всех
двенадцати языках. Подпись у него от Chrome, но **ни одного запроса к статике**:
браузер, загружающий страницу, всегда тянет `/_next/static`, значит это не
браузер. Отсюда главное решение: **мера считается по адресу, а не по подписи.**
Исключение для «хороших» пауков по подписи было бы дырой ровно под этот случай —
подпись подделывается одной строкой. 429 для честного паука не беда: Google,
Bing и OpenAI понимают его как «сбавь ход» и возвращаются позже.

**Мер две, и одной не хватает.** Частота (`trientes_pages`, 30 в минуту с
запасом 40) гасит молотилку: живой замер дал человеку пик 2–6 запросов в
секунду, честному пауку до 9 (OAI-SearchBot), а сканерам уязвимостей 68 и 80 —
первые проходят, вторые нет. Но паразит идёт **медленно** (0,67 запроса в
секунду), и любой предел частоты, под которым живёт человек, его пропускает —
поэтому вторая мера суточная (`trientes_pages_day`, 2500 страниц сразу и 2880 в
сутки добором): столько не читает ни один человек, а честному пауку хватает (в
sitemap 746 адресов, с двенадцатью языками ≈9 тыс., то есть полный обход за двое
суток). Паразиту это режет 58 тыс. страниц до ≈5,4 тыс.

**У запросов браузера внутри страницы своя, широкая мера** (`trientes_app`, 5 в
секунду с запасом 200) и свои двери `location /api/` и `location /_next/`: RSC,
`/api/crypto-map/poi` при каждом сдвиге карты и `/_next/image` человек делает
пачками, и под мерой страниц они съедали бы её чужой счёт. Проксирование вынесено
в `snippets/trientes-app-proxy.conf` — три двери, один набор правил; вторая копия
разошлась бы с первой (болезнь списка локалей из уборки AU).

**Свой адрес мерой не считается** (`geo $trientes_trusted`): ночной отчёт
запрашивает страницы у себя же, и 429 себе самому был бы нашим же сбоем. Живой
прогон это и показал — до исключения в логе стояло `client: 159.65.118.122`.

**Что лежит где:** `conf.d/trientes-limits.conf` (geo, подписи, зоны),
`snippets/trientes-app-proxy.conf`, меры — в `location` сайта. Копия живого
конфига — `/home/dv/trientes-artifacts/nginx-trientes.live-20261203`, прежнего —
`…/nginx-trientes.bak-20261203-limits`. **Список подписей держится в согласии с
`robots.txt` тестом** (`tests/robots.test.ts` читает живой файл nginx, если он
есть; на ноутбуке проверка пропускается): каждый закрытый в `robots.txt` паук
закрыт и в nginx, а поисковикам и ИИ-поиску со ссылкой nginx не отказывает.

**Живой прогон 3 декабря:** `KeenableBot`, `Amazonbot`, `SemrushBot` → 403;
Googlebot, bingbot, OAI-SearchBot, ClaudeBot, TelegramBot → 200; шестьдесят
быстрых запросов страницы дали **40 × 200 и 20 × 429** (в error.log — зона
`trientes_pages`), шестьдесят запросов к `/api/` прошли все; суточная мера
проверена отдельно — её запас временно снижен до 5, и десять запросов **с шагом
2 секунды** (то есть под мерой частоты) получили 429 с зоной
`trientes_pages_day`, что и есть доказательство: медленный обход останавливает
именно она. После добавления своего адреса в исключение шестьдесят запросов разом
дали 60 × 200, ночной отчёт прошёл. Обход двадцати страниц сайта, фронта обмена,
`/exchange-api/health`, `/api/crypto-map/poi`, статики, загрузок и превью для
соцсетей — 200 за 0,05–0,36 с.

**Чего в починке нет намеренно:** исключения для пауков по подписи (дыра под
подделку, см. выше); проверки пауков по обратному DNS (своя таблица диапазонов
Google и Bing отстала бы в тот же месяц); запрета по адресу (игра в догонялки:
адрес меняется, мера остаётся); меры на `/exchange-api/` (живой замер — 0,15
запроса в секунду у самого частого клиента, то есть гасить нечего); отказа
посетителю при исчерпанном запасе чужой службы (правило BL — страница отдаётся
числами из базы со своим штампом).

**Выгрузка подрядчику снята** (её же ТЗ велело снять после передачи): блок
`location /share/` убран, каталог `/var/www/trientes-share` удалён, ссылка
отдаёт 404. Перед снятием сверено, что всё содержимое лежит в артефактах
(`export-20261129`, оба архива, `prototype-20261129`, `prototype-20261202`) —
вернуть дверь минутное дело. **И факт, который стоит знать:** по всем логам за
две недели ссылку не открывал **никто, кроме самого сервера** — то есть передача
через неё так и не состоялась.

## Слайс DB — профиль специалиста и его карточка на навигаторе

Шипнуто 2026-12-03. ТЗ — `incoming/20261203-073942-ТЗ_Карточка_специалиста_и_цикл_заказа_услуг_—_Trientes.md`,
макеты — `/home/dv/trientes-artifacts/prototype-20261203/` (согласованы владельцем
3 декабря: «в принципе, мне понравилось, давай выполнять»), спека
`docs/superpowers/specs/2026-12-03-specialist-profile-card-design.md`. **Первый пункт
порядка постройки из того же показа**: ТЗ — работа на месяцы, и половина его ядра ждёт
чужой службы (блокировки суммы в эквайринге нет ни одного состояния), поэтому первым
взят кусок, полезный сам по себе и ничего не ждущий.

- **Живые адреса:** `/{locale}/cabinet/specialist` (включение и форма),
  `/{locale}/pro/<имя-входа>` (публичная карточка), `/{locale}/cabinet/pro-chats[/<id>]`
  (разговоры), `GET /api/crypto-map/specialists?bbox=` (фид карты),
  `/{locale}/crypto-map?pro=<имя-входа>` (карта на зоне человека).
- **Данные:** `SpecialistProfile` (1:1 с `User`), `SpecialistThread`,
  `SpecialistMessage`, enum `SpecialistSide`; миграция `20261203060000_specialist_profile`
  (аддитивная, руками + `migrate deploy`).
- **Профиль включается по желанию и выключается в любой день.** Это первая публичная
  страница живого человека на платформе: до сих пор наружу человек виден только именем
  входа (решение BT). Выключенный профиль не отдаётся ни картой, ни страницей (404) — и
  это не удаление: профессии, зона и график остаются его.
- **На карте стоит центр зоны выезда, а не дом.** Домашнего адреса мы не спрашиваем
  вовсе и хранить не станем; у булавки человека смысл «отсюда выезжаю». Радиус 1…25 км,
  (0,0) отвергается, половина координаты местом не считается. Круг зоны в форме рисуется
  **полигоном по земле** (`circlePolygon`), а не кружком-значком: значок меряется
  пикселями и при смене масштаба обещал бы другой радиус.
- **Видимость на карте — три условия разом** (ТЗ: «зависит от статуса и графика»):
  профиль включён, выключатель «свободен» не снят, текущий час попадает в график.
  **Карточка при этом открыта по ссылке и у занятого** — иначе сохранённая соседом ссылка
  умирала бы на каждый его рабочий день. Состояний четыре, а не два: «занят» (сам снял
  выключатель) и «вне графика» — разные вещи, а **без часового пояса мы не знаем ни
  того, ни другого и говорим это прямо** (дословно правило BN).
- **График — семь дней × три части суток** (утро 6–12, день 12–18, вечер 18–23): так в
  согласованном макете, и это честнее часов с минутами, которых мастер на выезде не
  держит. Пустой график — «не задан», а не «работаю всегда»: он никого на карту не выводит.
- **Профессии — реестр в коде** (`src/lib/specialists/skills.ts`, 16 ключей, до пяти на
  человека): «сантехник» двадцатью написаниями — каталог, который не найти. Прайс,
  наоборот, свободная строка: это утверждение мастера, и разбирать его на числа незачем,
  пока нет сметы.
- **Ссылок в тексте профиля нет вовсе** (правило BG и BY): страница публичная, а
  регистрация открытая — свободная ссылка в ней это ферма ссылок, а не карточка мастера.
  Поисковым машинам страница пока **не отдаётся** (`robots: index false`): отзывов и
  закрытых заказов у карточки ещё нет, находят специалиста навигатором; снять запрет —
  одна строка в день, когда в карточке появятся работы.
- **Рейтинга нет, и это сказано словами:** оценка ставится после подписанного акта (так в
  ТЗ), актов пока нет, а «0,0 ★» объявляло бы измерение, которого не было (прецедент
  `levelFor(null)` в BD). Отметки компании и «друзей» в слайсе нет тоже — они во втором
  пункте порядка; кнопки-обманки не заводим (правило BI).
- **Переписка — своя нитка, а не покупательская.** `CustomerThread` (BQ) связывает
  человека с **предприятием**, здесь обе стороны — люди. Пределы взяты оттуда импортом
  смысла, а не копией числа (2000 знаков, 30 сообщений в сутки на отправителя, 10 своих
  подряд без ответа). **Непрочитанное считается на человека** (как чат команды BP): нитка
  адресована лично, смены у специалиста нет. Выключенный профиль **новый** разговор не
  принимает, а начатую нитку человек читает и отвечает — иначе выключатель молча съедал
  бы чужой заданный вопрос. Блокировка — право специалиста, причина внутренняя.
  Третьей стороны у нитки нет: незваный получает 404.
- **Фид специалистов отдельный, а не строка в фиде точек.** У специалиста зона, а не
  адрес, и фильтры точек (монета страницы, товар на полке, интересы маршрута) к нему не
  применяются ни одним правилом; к тому же ответ фида точек рисует карту, и чужие поля у
  каждой из двухсот точек раздули бы его на пустом месте (разбор BY).
- **Дефект, который поймал только живой прогон:** переход `?pro=<имя>` рисовал **две
  метки на одном человеке** — знак цели и булавку из фида на тех же координатах (те самые
  «сдвоенные точки», которые CU чинил месту рекламного материала). Лишним оказался фид:
  цель рисуется и у занятого, а фид отдаёт только свободных.
- **Найдено там же, в русских словах:** «На Trientes с декабрь 2026 г.» и «6 км вокруг
  Староместская площадь» — после «с» и «вокруг» нужен родительный падеж, а подставляется
  месяц из `Intl` (именительный) и место, которое пишет человек. Фразы перестроены так,
  что падеж подстановки не нужен вовсе («На Trientes: …», «6 км · центр — …»); в глоссарий
  переводов добавлены «специалист», «заказчик» (услуги заказывают, а не покупают) и
  «свободен сейчас» из макета.
- **Вид — только существующими правилами** (`ADMIN_TILE`/`ADMIN_BUTTON`/`CARD_ACTION`,
  колонка `ADMIN_COLUMN`, знаки CV): просьба владельца 3 декабря дословно — «нельзя
  ссылок в виде кнопок, наоборот — плиточки, на всех уровнях, отцентрованно, единый
  дизайн». Своих правил вида слайс не заводит; ширины 280/320/390 px накрыты
  `tests/e2e/cabinet-no-hscroll.spec.ts` (оба новых адреса в списке).
- **Живой прогон 3 декабря** (временные специалист, заказчик и третий человек со своими
  сеансами — `scripts/pro-live-seed.ts` / `pro-live-clean.ts`, всё убрано за собой;
  настоящий браузер 390 и 1280 px по-русски через живой домен): карточка открылась за
  1,2 с и показала профессии, состояние, зону «6 км · центр — Староместская площадь»,
  неделю и честную строку про рейтинг; не вошедшему — «Войдите, чтобы написать»;
  вошедший заказчик написал прямо с карточки и попал в нитку; специалист ответил,
  закрытие диалога без причины отвергнуто вслух, с причиной — «Вы закрыли этот диалог: …»,
  а заказчик увидел «Специалист закрыл этот диалог» **без причины и без поля ввода**;
  чужому нитка отдала 404, не вошедшему — вход; снятие всех профессий у включённого
  профиля отвергнуто («Выберите хотя бы одну профессию»), и в базе ничего не изменилось;
  «Занят» убрал человека из фида карты тем же часом, «Свободен» вернул; на карте одна
  метка 36 px со ссылкой на карточку; горизонтальной прокрутки нет ни на 390, ни на
  1280 px, поля ввода 16 px.
- **Воркер не перезапускался намеренно:** новых прогонов нет, и `src/lib/specialists/*`
  он не импортирует.
- **Чего в слайсе нет намеренно:** цикла заказа (вызов, дефектовка, смета, работа, акт,
  оценка), денег и предавторизации, досье и доступа к нему, «друзей», отметки компании и
  персонала предприятия на карте, звонков и вложений в переписке, KYC физлица, поиска по
  профессии отдельной страницей, отраслевых шаблонов, строки профиля в `sitemap.xml`.
- **Что дальше по порядку, согласованному 3 декабря:** привязка к предприятию
  (приглашение по никнейму, отметка компании, персонал на карте) → заказ без денег
  (дефектовка, смета, акт, оценка, чат заказа) → досье и доступы → деньги (блокировка
  суммы, когда служба оплаты научится escrow) → звонки.
- **Ждёт решения владельца, не кода:** путь оплаты заказа — ждать escrow у службы оплаты
  или идти предоплатой с возвратом (прототип рекомендовал второе); нужны ли звонки в
  первом слайсе чата; нужна ли отдельная модель «друзей»; какой отраслевой шаблон делать
  первым — «ремонт и стройка» из ТЗ или запись на занятие для живой студии йоги.

## Слайс DC — каталог специалистов: дверь «найти мастера»

Шипнуто 2026-12-03. Спеки отдельным файлом нет: слайс закрывает жалобу владельца
голосом — «нет иконки, через которую можно нанимать таких специалистов, я её не
вижу». Слайс DB завёл профиль и карточку, но найти человека можно было только
наткнувшись на его булавку в навигаторе: поиска по профессии DB не делал
намеренно, и в кабинете стояли только «стать мастером» и «разговоры».

- **Живые адреса:** `/{locale}/pro` — каталог; плитка «🔎 Найти специалиста» в
  `/{locale}/cabinet`; строка «Специалисты» в бургер- и десктоп-меню;
  `/{locale}/crypto-map?skill=<ключ>` — карта с тем же отбором.
- **Миграции нет:** каталог считается по тем же профилям, что рисует карта.
- **Отбор живёт в адресе, а не в состоянии браузера:** страница серверная,
  ссылку на «сантехников» можно переслать, и та же строка ведёт на карту.
  Выдуманный ключ — это «без отбора», а не пустой список (`parseSkillFilter`):
  ссылку правят руками, и пустая страница читалась бы как «таких мастеров нет».
- **Географии в списке нет намеренно.** Зона выезда — место, а не строка:
  `zoneLabel` человек пишет сам («центр — Староместская площадь»), и отбирать по
  нему городом значило бы угадывать. «Где» живёт на карте, и это сказано на
  экране строкой, а не умолчано.
- **Порядок — сперва свободные сейчас, дальше по свежести профиля**
  (`orderDirectory`, устойчивая сортировка: внутри группы остаётся порядок базы).
  Рейтинга нет — он ставится после подписанного акта, которых пока ноль, и
  порядок «по оценке» был бы выдумкой; порядок назван на экране словами, иначе
  человек читал бы его как «лучшие сверху».
- **Плитка профессии без единого специалиста не рисуется** (`skillCounts` не
  пишет нулей): она вела бы в пустой список — обманка хуже отказа (BI).
- **Кнопки «заказать» нет:** цикла заказа (вызов, дефектовка, смета, акт,
  оценка) ещё нет, и кнопка, за которой только переписка, была бы обещанием.
  Вместо неё честная строка о том, что заказ появится позже.
- **Поиску страница не отдаётся** (`robots: index false`) — по той же причине,
  что карточка в DB: отзывов и закрытых заказов нет, а открытая регистрация со
  свободным текстом в выдаче — приглашение спаму.
- **Сборка карточки стала общей** (`buildSpecialistCard` + `SPECIALIST_CARD_SELECT`
  в `src/lib/specialists/read.ts`): свой профиль, публичная карточка, фид карты и
  каталог читают её одним кодом — вторая копия разошлась бы с первой (болезнь
  списка локалей, уборка AU). Плашка состояния — свой компонент `DutyPill`: цвет
  там несёт смысл, и две копии правила разошлись бы.
- **Живой прогон 3 декабря** (четыре временных профиля на три состояния плюс
  выключенный, `scripts/dc-live-seed.ts` / `dc-live-clean.ts`, всё убрано за
  собой; браузер 390/320/280 px по-русски через живой домен): выключенный профиль
  в каталоге не появился вовсе, «занят» и «вне рабочего времени» ушли под
  свободных, плитки профессий дали верные числа, `?skill=electrician` оставил
  одного, фид карты отдал только свободных и только нужной профессии, выдуманный
  ключ отбором не считается, над картой встала строка «На карте только:
  Сантехник · Показать всех». Прокрутки вбок нет.
- **Чего в слайсе нет намеренно:** поиска по городу и расстоянию, цикла заказа,
  рейтинга и отзывов, строки профиля в `sitemap.xml`, второго вида карточки.

## Слайс DD — привязка специалиста к предприятию: приглашение с согласием, отметка компании, скрытие на задаче

Шипнуто 2026-12-03, следом за DC. ТЗ — `incoming/20261203-073942-ТЗ_Карточка_специалиста_и_цикл_заказа_услуг_—_Trientes.md`,
разделы «Профиль специалиста и связь с кабинетом предприятия» и «Сотрудники
компании на навигаторе». Второй пункт порядка, согласованного владельцем
3 декабря («давай по очереди всё будем делать»).

- **Живые адреса:** форма приглашения и список ждущих в
  `/{locale}/cabinet/companies/[id]/team`; карточки приглашений и значок на
  плитке «Мои компании» в `/{locale}/cabinet/companies`; «Покинуть команду» на
  `/{locale}/cabinet/companies/[id]`; отметка компании на `/{locale}/pro/<имя>` и
  в каталоге `/{locale}/pro`; строка «в вашей карточке указано» в
  `/{locale}/cabinet/specialist`.
- **Данные:** `CompanyMember.canActForCompany`, `CompanyMemberInvite`
  (роль, срок 14 дней, принято/отклонено/отозвано); миграция
  `20261203120000_specialist_company_link` (аддитивная, руками + `migrate deploy`).
- **Главное: без согласия человека привязки больше нет.** До слайса
  `inviteMember` заводил членство **сразу** — предприятие вписывало чужое имя
  входа, и человек оказывался в чужой команде, не нажав ничего. Для этой линии
  так нельзя по существу: с привязкой на публичной странице человека появляется
  чужое имя («работает от имени компании X»), а имя человека принадлежит ему.
  ТЗ говорит это дословно. Уже работающему члену роль по-прежнему меняется сразу
  — это правка прав, а не новая связь, и согласие на неё человек уже дал.
- **Отметка компании — два согласия, а не одно** (`companyMarkVisible`): человек
  принял приглашение, предприятие включило «может принимать заказы от имени
  компании». Снять может каждая сторона, а также платформа — снятое надзором
  (AR) или удалённое предприятие отметки не даёт (`PUBLIC_COMPANY` в выборке
  карточки). Живой прогон прошёл все четыре состояния.
- **Переключатель включает только владелец** (`requireOwner`, ТЗ: «только админ
  или лицо с правом принятия решений»): это не настройка раздела, а разрешение
  говорить от имени предприятия на чужой публичной странице. Своего, десятого
  раздела прав не заводим — тот же разбор, которым BE отказал правам на
  эквайринг. **Человеку без включённого профиля специалиста флаг не даётся
  вовсе** (`no_specialist_profile`): отметке негде появиться, а кнопка-обманка
  хуже отказа (BI) — поэтому у такого члена блока в списке команды нет.
- **Занят внутренней задачей — значит занят** (ТЗ: «при назначении на
  внутреннюю задачу компании сотрудник автоматически скрывается»). Считаем по
  **взятой** задаче (`IN_PROGRESS`, `src/lib/specialists/internal-busy.ts`), а не
  по назначенной: поручение на следующую неделю сегодня ничего не занимает.
  Причина наружу не называется — заказчик видит обычное «Занят», внутренние дела
  предприятия его не касаются. Запрос один на страницу, а не на карточку.
- **Уход из команды — право человека** (`leaveCompany`, ТЗ: «админом или самим
  человеком»): профиль, рейтинг и история работ остаются у него, исчезает только
  связь и отметка. Последнего владельца не выпускаем (правило фазы 10), и кнопки
  у владельца нет вовсе. Подтверждение — второе нажатие той же кнопки (приём BT).
- **Новое приглашение гасит прежнее неотвеченное** той же паре (прецедент —
  просьба о сбросе пароля гасит прежние ссылки), потолок ждущих — 20, как у
  ссылок-приглашений; гонку двух нажатий снимает условный `updateMany`.
  Приглашение в **чужой** адрес читается как несуществующее: знать, кого ещё
  звало это предприятие, посторонний не должен.
- **Весть о приглашении — на языке кабинета приглашённого** (прецедент письма
  сброса пароля), сбой отправки приглашение не роняет: строка уже в базе, и
  человек увидит её значком на плитке.
- **Попутно закрыта дыра приёма платежей:** `inviteMember` понижал владельца
  мимо `resetPayLinkOnOwnerLoss` (слайс CP) — деньги покупателей продолжали бы
  идти на кошелёк бывшего владельца. Теперь обе двери сбрасывают ссылку
  одинаково; там же снимается своя роль предприятия, как в `updateMemberRole`.
- **Два дефекта, которые поймал только живой прогон:** в подсказке
  переключателя стоял неподставляемый `{you}` («работает от имени {you}»), и
  срок приглашения печатался в чужом формате («12/17/2026» на русской странице —
  `toLocaleDateString()` без языка). Освежить уже переведённую строку можно
  только удалив ключ из локалей (находка BQ) — так и сделано.
- **Живой прогон 3 декабря** (временные владелец, специалист, человек без
  профиля и предприятие — `scripts/dd-live-seed.ts` / `dd-live-clean.ts`, всё
  убрано за собой; настоящий браузер с настоящими сеансами, 390/320/280 px
  по-русски через живой домен): приглашение по имени входа **членства не
  создало**, у приглашённого на плитке «🔔 1» и карточка с двумя кнопками;
  «Отклонить» оставило команду без него и дало `MEMBER_INVITE_DECLINED`;
  повторное приглашение и «Принять» завели членство
  (`OPENED → … → MEMBER_INVITE_ACCEPTED`); у человека без профиля специалиста
  блока с переключателем нет вовсе; включённый флаг дал «Работает от имени DD
  live студия» на карточке, в каталоге и строку в его кабинете; взятая задача
  предприятия убрала его из фида карты и сделала «Занят», закрытая вернула;
  снятие предприятия надзором погасило отметку, возврат вернул; «Покинуть
  команду» со вторым нажатием сняло привязку и отметку, профиль, навыки и
  включённость остались. Прокрутки вбок нет на 280/320/390 px.
- **Чего в слайсе нет намеренно:** закрытого досье и запроса доступа к нему (ТЗ
  § «уровни доверия», уровень 2 — своя модель с журналом просмотров), «друзей»,
  цикла заказа и денег, отметки компании **на самой булавке** (цвет каёмки в
  навигаторе занят смыслом «кто за точкой стоит» — правило AY, а отметка видна в
  карточке, куда ведёт нажатие), заказов сотрудников в отчётах кабинета (заказов
  ещё нет), приглашения из раздела «Сотрудники» для тех, у кого нет учётной
  записи (для них уже есть ссылка-приглашение фазы 10).

## Слайс DM — отзывы и вопросы покупателей

Шипнуто 2026-12-04, следом за DL. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(разделы 5, 10, 10.1, 23.1, 12.7, 12.8), спека
`docs/superpowers/specs/2026-12-04-wpp-reviews-questions-design.md`. **Пункт 6 порядка
волны 1** (пункты 1–5 — слайсы DG, DH, DI/DJ, DK, DL). DL построил баннер-экран и честно
не нарисовал кнопку «Отзывы»: в проекте не было ни одной строки отзыва.

- **Живые адреса:** раздел «Отзывы и вопросы» (`#reviews`) на `/{locale}/product/[slug]`,
  канал «Отзывы» баннер-экрана (`?screen=reviews`), `/{locale}/cabinet/companies/[id]/reviews`
  (плитка «⭐» в группе «Витрина»), `POST /api/review-photo/upload`, средняя в карточке
  каталога `/{locale}/products`.
- **Данные:** `ProductReview` (@@unique userId+productId+companyId), `ProductQuestion`,
  `ProductQuestionAnswer`, `enum ReviewProof`, `AdminNotificationKind += REVIEW_REPORTED`;
  миграция `20261204210000_wpp_reviews_questions` (аддитивная).
- **Главное: отзыв пишет только тот, у кого есть подтверждённая покупка** (ТЗ 6
  «покупатель — пользователь с подтверждённой покупкой»). Это не формальность, а **вся
  защита слайса**: дверь открывается фактом в нашей же базе, поэтому отзывам не нужны ни
  капча, ни модерация до публикации, ни ограничитель на адрес. Фактов три, и все уже
  были: привязанный чек кассы (CK), запись на занятие (DI), активированный абонемент (DJ).
  Без покупки отзыв **не принимается вовсе** — не «принимается без пометки»: пометка «не
  подтверждён» означала бы, что мы всё равно пускаем кого угодно, а дальше человек обязан
  читать мелкий шрифт. У паспорта без продаж отзывов не будет никогда, и экран говорит это
  словами.
- **Запись на занятие даёт право только после его начала** (`ripe`): ТЗ описывает сценарий
  дословно — «после занятия оставляет отзыв», а место, оплаченное на следующую неделю,
  впечатлением не является. Живой прогон это и проверил: у человека с будущей записью формы
  нет, у посетившего — есть. Чек и абонемент ждать нечего.
- **Отзыв привязан к покупке у продавца, а не к паспорту.** Паспорт — карточка мира, общая
  всем продавцам (BB), и отзыв без продавца смешал бы качество у двадцати магазинов; ТЗ в
  примере йоги говорит прямо — «отзыв инструктору и студии». Обе оси берутся **из факта
  покупки**, а не из того, что прислал браузер: иначе отзыв о покупке у одного продавца
  можно было бы приписать другому. Один отзыв человека на позицию у продавца: купивший чай
  трижды пишет один отзыв, три — накрутка средней.
- **Шкала — пять звёзд монеты (AX)** вместе с её правилами (целые, полузвёзд нет, средняя
  до десятой доли рядом цифрами). Второй шкалы не заводим; оценка заказа услуги (DE, 0…100)
  про другое — качество работы по подписанному акту. Текст необязателен: оценка без слов
  тоже отзыв, и требовать сочинение значило бы терять голоса молчаливых.
- **Правка — пока не ответили, удаление — всегда.** После ответа продавца текст заперт
  (правило BP: правка меняет смысл сказанного под ней), и это сказано словами, а кнопка
  удаления остаётся: это слова человека и его персональные данные, ТЗ (раздел 13) требует
  удаления по запросу. Ответ продавца уходит вместе с отзывом — он к нему и относился.
- **Ответ продавца один и колонками в самом отзыве:** магазин отвечает одним голосом
  (правило BQ), имя сотрудника наружу не идёт. Право — `customers: EDIT`; своего,
  пятнадцатого раздела прав не заводим (правило BE), а плитка кабинета отдельная от
  переписки: одну открывают, чтобы ответить лично, другую — чтобы увидеть, что говорят
  публично.
- **Жалоба продавца отзыв не гасит.** ТЗ (12.7) требует скрывать спорный материал до
  решения, но дословно это правило здесь опасно: жалуется **заинтересованная сторона**, и
  скрытие по её слову было бы цензурой отзывов (тот же разбор, которым AQ запретил снимать
  точку по одной жалобе). Жалоба зовёт сотрудника платформы (`REVIEW_REPORTED`, звонок
  привязан к самому отзыву через `subjectId` — приём AS), а скрывает **только модератор**
  очереди `products` своей кнопкой прямо в блоке (приём CC). Дела под это не заводим
  (правило AT): решение одно, переписки с жалобщиком нет. Скрытый отзыв **в средней не
  участвует** (его слов на экране нет), но автору виден с пометкой — иначе он не поймёт,
  почему его слов нет.
- **Вопрос вправе задать любой вошедший:** его задают **до** покупки, и требование покупки
  убило бы смысл; вход обязателен — анонимная дверь это дверь без обратного адреса (BQ).
  Отвечают продавцы позиции и хозяин паспорта («все участники паспорта», ТЗ 23.1), ответов
  может быть несколько, поэтому они строками. Пределы: 1000 знаков (публичная строка короче
  приватного разговора в 2000), 10 вопросов в сутки на человека, 2000 в ответе и отзыве.
  Свой вопрос автор убирает, пока не ответили.
- **Фото покупателей — в корень медиа паспорта** (`PRODUCT_MEDIA_ROOT`), а не в новый:
  новый корень это каталог, который надо воссоздавать при переносе машины (их уже семь), а
  фото отзыва по смыслу ТЗ 5.1 — элемент блока «Медиа». До четырёх по 8 МБ, тип **по первым
  байтам**, `svg` не в списке, имя наше (`rv-` + 24 hex). Маршрут свой: маршрут медиа
  паспорта спрашивает членство в предприятии, а тут загружает покупатель, и дверь ему
  открывает факт покупки. **Видео покупателя нет** честно: обложка, плеер, потолок хранения,
  а длительность на машине проверить нечем (правило BB).
- **Канал «Отзывы» баннер-экрана** — ровно та кнопка, за которой в DL не было содержимого;
  правило DL сохранено (пустых каналов не бывает, кнопка приходит с первым фото). «3D/AR»
  по-прежнему нет: ни одной модели в проекте.
- **Средняя — в блоке паспорта и в карточке каталога** (один `groupBy` на страницу, а не
  запрос на карточку — дефект производительности AD). У строки продавца в «Где взять»
  средней нет: место обещания там, где названа цена. Аналитика продавцу — своя плитка со
  средней, числом неотвеченного и ссылками; аналитики производителя (ТЗ 12.8 — кто продаёт,
  объёмы, возвраты) в слайсе нет.
- **Два дефекта, которые поймал только живой прогон, оба починены:** поля ответа, жалобы и
  скрытия стояли **без подписи вовсе** — на экране пустой прямоугольник (та же болезнь, что
  поле даты у поставщика в BI); и вид звёзд в кабинете расходился со страницей товара
  (там закрашенные плюс серые, тут только закрашенные) — «один факт — один вид», правило CV.
- **Расширенный тест подписей вскрыл дефект слайса DJ:** шесть кодов журнала абонементов
  (`PASS_ISSUED`, `PASS_ACTIVATED`, `PASS_VISIT_MARKED`…) подписей не имели вовсе — журнал
  предприятия печатал бы их кодом (болезнь `TASK_CREATED` из BF). Добавлены и накрыты
  `tests/merchant-labels.test.ts`.
- **Живой прогон 4 декабря** (временные владелец, менеджер с `customers: EDIT`, кладовщик
  без него, покупатель с чеком, посетитель занятия с абонементом, посторонний с **будущей**
  записью, модератор платформы — `scripts/dm-live-seed.ts` / `dm-live-clean.ts`, всё убрано
  за собой; настоящий браузер с настоящими сеансами, 280/320/390 px по-русски через живой
  домен): гость видит честные строки и ссылку на вход; покупатель получил форму («Куплено у
  …»), кнопка гасла со словами «Выберите оценку», отзыв 4★ встал с подписью «Подтверждённая
  покупка у …»; вопрос ушёл и показался; менеджер ответил и на отзыв, и на вопрос (журнал —
  `REVIEW_REPLIED`, `QUESTION_ANSWERED`); после ответа правка отзыва заперлась со словами, а
  удаление осталось; кладовщик без права не увидел **ни одной** кнопки и получил 404 на
  раздел кабинета (у менеджера 200); жалоба с короткой причиной отвергнута вслух, с
  причиной — записана, отзыв **остался видимым**, три звонка сотрудникам; у модератора
  появились кнопки скрытия, скрытый отзыв исчез у гостя и продавца, у автора остался с
  пометкой, средняя стала пустой; маршрут фото дал 401 без сеанса, 403 без покупки, 400 на
  svg под видом png и 200 покупателю (файл отдал nginx); канал «Отзывы» открылся адресом и
  показал фото с `@именем-входа`; в каталоге карточка показала «★ 4.0 · 1»; отзыв о занятии
  дал подпись «Посещение занятия в …», у посторонного с будущей записью формы нет вовсе;
  прокрутки вбок нет на 280/320/390, поля не мельче 16 px.
- **Ловушка прогона, четвёртый раз подряд** (записана в CE, CM, DK): e2e узкого экрана упал
  — на порту 3200 с 11:06 висел забытый `next start` прошлой сессии, его CSS перезаписан
  новой сборкой. Сервер снят, прогон зелёный. **Проверять порт до того, как поверить
  падению.**
- **Чего в слайсе нет намеренно:** видео покупателей; 3D/AR; аналитики производителя (12.8);
  модерации до публикации; машинного перевода отзывов (решение BB); отзыва об инструкторе
  отдельно от студии (оценка специалиста ставится по подписанному акту — DE); «полезен /
  бесполезен» и сортировки по полезности; импорта отзывов из соцсетей (23.2); дела
  комплайнса под жалобу на отзыв.
- **Воркер не перезапускался намеренно:** новых прогонов нет, `src/lib/reviews/*` он не
  импортирует.
- **Что дальше по порядку волны 1:** мини-паспорт частного лица (7), ИИ-проверка при
  заполнении (8); «Купить» и единое событие продажи (9) ждёт API эквайринга, блокчейн (10) —
  данных раздела 15.4.

## Слайс DN — мини-паспорт частного лица

Шипнуто 2026-12-05. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…` (раздел 20),
спека `docs/superpowers/specs/2026-12-05-wpp-mini-passport-design.md`. **Пункт 7 порядка
волны 1** (пункты 1–6 — слайсы DG, DH, DI/DJ, DK, DL, DM). До него паспорт заводило
**только предприятие** (`editorCompany` в каждом действии), то есть частному человеку —
домашняя выпечка, овощи с огорода, излишки, вещи — продать на платформе было нечем.

- **Живые адреса:** `/{locale}/cabinet/mini` (плитка «🥕» в кабинете),
  `/{locale}/cabinet/mini/new` — мастер из трёх шагов, `/{locale}/cabinet/mini/[id]` —
  правка и действия, `/{locale}/mini/[id]` — страница покупателя (`noindex`),
  `GET /api/crypto-map/minis?bbox=` — свой фид карты, `/{locale}/crypto-map?mini=<id>` —
  карта на зоне объявления, `POST /api/mini/{assist,media/upload}`.
- **Данные:** `MiniPassport` (автор `Cascade`, фото `Json`, зона, срок, штампы состояния,
  надзор, исход модерации, отметка о домашней еде, `movedToProductId`),
  `AdminNotificationKind += MINI_REPORTED`; миграция `20261205060000_wpp_mini_passport`.
- **Своя модель, а не `Product` с флагом.** `Product` — карточка мира: `gtin @unique`,
  подключение чужих продавцов, заявка производителя, слияние дублей, уровни L1–L4,
  публикация в облако с подписью согласия (DH). Мини-паспорт — объявление **одного
  человека** на две недели в его зоне; положи его в `Product` — и в каталог мира уедут
  «помидоры с огорода», к которым сосед «подключится» своим предложением. ТЗ само делит
  их таблицей 20.2 по шести параметрам.
- **Состояние выводится, а не хранится** (`miniState` по штампам — прецеденты `offerVisible`
  BC и `EXPIRED` абонемента DJ): **истёкший срок гасит объявление сам**, проверкой в
  запросе, а не прогоном (дословно правило AS о праве с истёкшим сроком). Прогон воркера
  (`55 5 * * *`) поэтому ничего не снимает, а пишет автору **одну** весть «срок вышел,
  продлить?» (`expiryNotifiedAt`, правило AO).
- **Зона жизни, а не адрес** (ТЗ 20.3): центр, радиус и свободная подпись места; точного
  адреса не спрашиваем вовсе, место встречи продавец называет в разговоре. Пределы радиуса
  взяты **импортом** из профиля специалиста (`RADIUS_MIN/MAX`): это одно и то же расстояние
  по земле, и второй набор чисел разошёлся бы с первым. Поле зоны одно на оба слайса —
  `ZoneField` получил пропс `ns`, потому что слова разные («куда выезжаю» и «где продаю»).
- **ИИ-помощник — автор подсказки, а не автор объявления** (`src/lib/mini/assist.ts`): слова
  человека (набранные или надиктованные штатной диктовкой BB-2) плюс до двух фото
  **ссылками** (они уже публичны через nginx, и base64 на восемь мегабайт в запросе не
  нужен) → описание, категория, единица. Ответ падает в поля формы, где его правят, и
  публикует человек. Служба молчит или ключа нет — помощника просто нет (правило BI).
- **Подсказка цены — по нашим данным, а не по догадке модели:** медиана живых объявлений той
  же категории и единицы в радиусе 50 км, по самой частой валюте рядом (валюты не
  складываются — CK/CL). Похожих нет — строки нет вовсе (правило `levelFor(null)` в BD).
- **ИИ-модерация: отказ только на явном, молчание дверь не запирает.** `omni-moderation-latest`
  (бесплатная точка, принимает и текст, и ссылку на фото) на публикации: помечено —
  отказ вслух, чисто — публикуем, служба молчит — публикуем и зовём модератора
  (`moderation = "unchecked"`; правило AR «Redis лёг — дверь не запираем»). Своего списка
  запрещённых слов не заводим: «детское пюре» попало бы в «лекарства», а ложный отказ хуже
  пропущенного объявления. Пустой список результатов ответом не считается (приём BO).
- **Домашняя еда** (ТЗ 20.3): у категорий `food`/`drinks` предупреждение о местных правилах
  и обязательная отметка «ознакомлен». Страновых профилей у нас нет, поэтому текст общий —
  и так и сказано, а не выдано за австрийский закон.
- **Жалоба и надзор — без своей таблицы:** жалоба это звонок сотрудникам (`MINI_REPORTED`,
  один повод на объект **обновляется**, а не молчит — правило AO), снимает объявление
  модератор очереди `products` (приём скрытия отзыва DM): жалуется заинтересованная
  сторона, и снятие по её слову было бы цензурой (разборы AQ и DM).
- **Связь с продавцом — существующая нитка человек↔человек** (DB). Новая дверь
  `writeToMiniSeller` отличается от `writeToSpecialist` **только тем, чем открывается**:
  там включённый профиль, здесь живое объявление; пределы, блокировка и уведомления те же
  и считаются тем же `validateCustomerPost`. Третьей модели непрочитанного не заводим
  (разбор BP/BQ).
- **Брони, оплаты, QR выдачи, отзывов и рейтинга нет — и это сказано на экране.** Платежа по
  позиции не существует ни одного (пункт 9 порядка ждёт API эквайринга), отзыв DM открывает
  покупка **у предприятия**, а «0,0 ★» объявляло бы измерение, которого не было (BD).
  **Порог DAC7 не считается:** директива меряет продажи через платформу, а платёж идёт мимо
  нас — вместо выдуманного счётчика на экране стоит правило «торгуешь регулярно — заводи
  профиль специалиста или предприятие».
- **Медиа — в корень паспортов, а не в восьмой каталог** (приставка `mp-`, дословно решение DM
  о фото отзывов): до 5 фото по 8 МБ и одно видео mp4 до 30 МБ, тип по первым байтам
  (правило BB), `svg` не в списке, длительность не проверяется (`ffprobe` на машине нет).
  Дверь открывает вход, а не строка объявления (первый шаг мастера — «сфотографировать», то
  есть кадры приходят раньше записи), поэтому потолок суточный и считается в Redis; нет
  Redis — потолка нет, но дверь не запираем.
- **Перенос в полный паспорт — один шаг и только вперёд** (ТЗ 20.4): кнопка видна члену
  залистованного предприятия с правом `products: EDIT`, заводится **черновик** паспорта (DH)
  плюс предложение (BC), объявление помечается перенесённым. Отзывы и история продаж не
  переносятся — их нет, и обещать перенос того, чего в данных не существует, нельзя.
- **Пределы:** 5 живых объявлений на человека, 3 новых в сутки (счёт до работы, приём BC),
  20 обращений к помощнику и 40 файлов в сутки.
- **Единица `portion` добавлена в общий реестр** `OFFER_UNITS`, а не во второй список:
  цена частника и цена продавца меряются одним и тем же (ТЗ 20.1 называет «порцию»).
- **Три дефекта, которые поймал только живой прогон, все починены:** `emptyMiniValues()` жила
  в клиентском модуле, и мастер отдавал **500** («it can only be rendered as a Component») —
  ровно дефект BB, правило общее: чистая мелочь, нужная обеим сторонам, живёт в своём модуле
  (`src/lib/mini/form-values.ts`); служба модерации приняла только **один** кадр за запрос
  (`too_many_images`), и первая публикация прошла как «не проверено» — теперь кадры судятся по
  одному, а вердикты сводятся (`mergeOutcomes`, накрыто тестом); и отказ модератору печатался
  **словами жалобщика** («кратко опишите, что не так» вместо «укажите причину снятия») —
  причина снятия получила своё поле и свои слова, иначе текст жалобы переезжал бы в причину.
- **Два расхождения слов, найденных там же:** прогон переводов назвал объявление «листингом»
  (в глоссарий `scripts/translate-messages.ts` добавлено «listing → объявление, never
  «листинг»»), а снятие — то «платформой», то «площадкой» (болезнь BQ, выправлено).
- **Живой прогон 4 декабря** (временные продавец, сосед-покупатель, посторонний, модератор с
  правом только на очередь `products` и предприятие продавца — `scripts/dn-live-seed.ts` /
  `dn-live-clean.ts`, всё убрано за собой; настоящий браузер с настоящими сеансами, 390 px
  по-русски через живой домен): мульти-выбор двух кадров загрузился одним нажатием;
  **живой вызов ИИ** из слов «домашние помидоры со своего огорода, без химии, около пяти
  килограмм» дал название «Домашние помидоры с огорода», описание в три фразы, категорию
  «Продукты питания» и единицу «кг»; публикация без зоны отвергнута вслух, без отметки о
  домашней еде — тоже; после отметки объявление опубликовано, **живая модерация вернула
  `clean`**; страница покупателя показала «2,5 EUR / кг», «5 кг в наличии», зону «примерно в
  радиусе 5 км вокруг район Жижков, у рынка», строку об оплате напрямую и честную строку про
  отсутствие рейтинга; фид карты отдал объявление, `?mini=` поставил **одну** метку с кадром
  и ссылкой (сдвоенности нет); сосед написал продавцу и попал в нитку; жалоба с короткой
  причиной отвергнута, со словами — ушла звонком всем сотрудникам; у модератора своя кнопка,
  снятие дало гостю 404 и пустой фид, возврат вернул; «продано» убрало с карты и сказало об
  этом словами, «вернуть на карту» вернуло; продление на 7 дней пересчитало срок **от
  сегодня**; истёкшее объявление исчезло из фида **само**, а прогон вести написал ровно один
  раз (повторный промолчал); перенос в предприятие завёл **черновик** паспорта с двумя
  кадрами и предложением 2,5 EUR/кг и убрал объявление с карты; чужому кабинетная страница —
  404, маршруты снаружи — 401 без сеанса, 403 на чужое объявление, 400 на svg под видом png;
  `tests/e2e/cabinet-no-hscroll.spec.ts` зелёный на 280/320/390 px.
- **Побочный след прогона:** жалоба отправила звонок настоящим сотрудникам платформы (у
  `alsoNotify` это Telegram и почта) — строки убраны, но сообщения уже ушли; уборка теперь
  снимает звонки **по виду**, а не по автору.
- **Чего в слайсе нет намеренно:** брони, оплаты и QR выдачи; отзывов и рейтинга частного
  продавца; счётчика порога DAC7; блокчейна (раздел 15.4 ТЗ блокирован снаружи); таблицы
  жалоб; обратного переноса из паспорта; гео-рассылки «рядом с вами появилось объявление»
  (решение BG: фоновой геолокации нет, и координаты человека мы не храним).

**Что дальше по порядку волны 1:** пункт 8 — ИИ-проверка при заполнении (три исхода с
причиной рядом с полем); пункт 9 («Купить» и единое событие продажи) ждёт API эквайринга,
пункт 10 (блокчейн) — данных раздела 15.4 ТЗ.

## Слайс DQ — ИИ-проверка паспорта при заполнении

Шипнуто 2026-12-05. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…` (раздел
13.1), спека `docs/superpowers/specs/2026-12-05-wpp-ai-check-design.md`. **Пункт 8 порядка
волны 1** (пункты 1–7 — слайсы DG, DH, DI/DJ, DK, DL, DM, DN). До него у паспорта
предприятия не было ни одной ИИ-проверки: код умеет контрольную цифру штрихкода, ссылки в
тексте, магические байты файла, уровни полноты и похожие названия — и не умеет заметить,
что описание говорит про хатха-йогу, а категория выбрана «еда», что в описании 60 минут, а
в характеристиках 90, и что продавец обещает вылечить гастрит за неделю.

- **Живые адреса:** панель «Проверка ИИ» в `/{locale}/cabinet/companies/[id]/products/[productId]`
  и на шаге «Подробности» мастера, та же панель в окне публикации
  (`…/products/[productId]/publish`), блок «Проверка ИИ — для модераторов» на
  `/{locale}/product/[slug]`.
- **Данные:** `ProductAiCheck` (@@unique productId: отпечаток входа, исход, замечания,
  служебная причина, модель, язык), `enum ProductAiVerdict`,
  `AdminNotificationKind += PASSPORT_AI_REVIEW`, код журнала `PRODUCT_AI_CHECKED`;
  миграция `20261205090000_wpp_product_ai_check` (аддитивная, без бэкфилла — паспортам до
  слайса исход не приписываем, это был бы придуманный факт).
- **Проверка идёт по кнопке и обязательно на публикации, а не на каждое сохранение.** ТЗ
  говорит «каждое сохранение», но дословно это платный вызов на каждое нажатие «Сохранить»
  при форме, которая сохраняется шагами мастера и правкой одного поля. Публикация — то
  место, где решается, уходит ли паспорт в общее облако, и там проверка обязательна.
- **Исходов четыре, и `REVIEW` публикацию не держит.** `PASS` — публикуем молча, `REVIEW` —
  публикуем и зовём модератора, `BLOCK` — отказ вслух с замечаниями по полям, `UNCHECKED` —
  служба молчит, ключа нет или выбран суточный предел: тоже публикуем и зовём модератора
  (правило капчи AR «дверь не запираем»). Отход от буквы ТЗ сознательный: паспорт заводит
  **залистованное** предприятие, уже прошедшее живого человека в очереди AN и стоящее под
  надзором AR, и держать его публикацию до прихода модератора значит остановить наполнение
  каталога (решение BB «очередь на каждую правку убила бы наполнение»). Дела под это не
  заводим (правило AT), звонок ведёт **на сам паспорт** — в очереди `products` такой строки
  нет.
- **Платим только за изменившийся вход.** Отпечаток (поля + кадры + язык + модель + версия
  наших правил) решает, годен ли записанный исход: проверил кнопкой и опубликовал — это
  **один** вызов, а не два (приём `audioTextHash` из BZ/DL). Правка любого поля помечает
  результат устаревшим в ту же секунду.
- **Кэшируется только ответ.** «Не проверено» ответом не является — служба молчала или был
  выбран предел, — и повтор обязан спросить заново: иначе «Проверить снова» на
  неизменённых полях не делало бы ничего вовсе (поймано живым прогоном).
- **Версия правил важности входит в отпечаток** (`PROMPT_VERSION`): сменили правила —
  прежний исход отвечает на другой вопрос, и кэш держать его не должен. Живой прогон поймал
  это дважды: после правки промпта карточка стояла с прежним «нельзя публиковать».
- **ИИ не проверяет то, что уже проверяет код:** полноту считает `passportLevel` (DG),
  дубли — `findSimilarProducts` (DH), ссылки, штрихкод и тип файла — охранники BB/BG. Два
  автора одного суждения расходятся (правило BI). Остаётся то, что требует чтения смысла:
  категория против описания, противоречия, недоказанные обещания, отсутствие
  предупреждения, подсказка по экспортному контролю, чужие знаки на кадрах. На экране это
  названо «подсказка, а не гарантия соответствия» (дословно ТЗ, раздел 28).
- **Порядок вызовов: сперва бесплатное.** Служба модерации (`omni-moderation-latest`,
  текст и кадры по одному — больше одной картинки за запрос она не принимает, живой прогон
  DN) и только если она не отвергла — платная модель. Отвергла — модель не спрашиваем
  вовсе: решение уже принято, а вызов стоит денег.
- **Замечание привязано к полю и стоит под ним.** Закрытый реестр из десяти ключей,
  незнакомое поле читается как «паспорт целиком» (правило журнала «незнакомый код
  показываем, а не прячем»). Один источник, два места: контекст React, а не вторая копия
  списка в каждой секции (урок BX о двух сборках одной витрины).
- **Язык замечаний — язык экрана, с которого нажали** (их читает сам автор и сейчас), а не
  язык кабинета, как в письме заявителю AO.
- **Пределы:** 30 проверок в сутки на предприятие, счёт по журналу `PRODUCT_AI_CHECKED` и
  **до** работы (приём BC; своей таблицы под счётчик не заводим — решение BZ); кадров в
  модель не больше двух (решение DN), в бесплатную службу — до пяти.
- **Снятие паспорта получило дверь.** Действие надзора (`suspendProduct`, BB) существовало
  с слайса BB, но вызывалось **только** решением по делу жалобы: у ИИ-проверки дела нет, и
  звонок вёл бы в пустоту. Теперь кнопка стоит в блоке модератора, причина обязательна
  (≥3 знака), и **снятый паспорт модератор видит** — иначе снятие необратимо через
  интерфейс (кнопка «Вернуть» живёт на той же странице; поймано живым прогоном).
- **Четыре дефекта, которые поймал только живой прогон, все починены:** один негодный кадр
  ронял проверку **целиком** (служба ответила `image_parse_error` 400, и не проверялся даже
  текст — теперь переспрашиваем один раз без кадров и говорим это вслух); записанное «не
  проверено» отдавалось из кэша, и повтор ничего не спрашивал; модель ставила «нельзя
  публиковать» за **неверную категорию** (правило важности уточнено: `block` только на
  запрещённое и прямой обман, категория и противоречия — `note`); снятый паспорт исчезал и
  у модератора. Там же поправлены слова: «вы изменили поля после» врало, когда устарели
  наши же правила, — стало «результат устарел», а две строки об одном под погасшей кнопкой
  свелись к одной.
- **Живой прогон 5 декабря** (временные владелец, кладовщик без права на паспорта и
  модератор с правом только на очередь `products` — `scripts/dq-live-seed.ts` /
  `dq-live-clean.ts`, всё убрано за собой; настоящий браузер с настоящими сеансами,
  280/320/390 px по-русски через живой домен): чистый паспорт дал «Готов к публикации» с
  двумя мелкими замечаниями за 5,4 с; занятие с категорией «еда» и расхождением 60/90 минут
  — замечания под полями «Категория» и «Описание»; бальзам с обещанием вылечить гастрит —
  «Нельзя опубликовать», четыре замечания, и подпись публикации **отвергнута** с причиной,
  паспорт остался черновиком; чистый паспорт опубликовался, в истории `aiVerdict: PASS`,
  звонка нет; паспорт с исходом «нужен человек» опубликовался и дал звонок четырём
  сотрудникам платформы; модератор увидел исход, снял паспорт с причиной (страница стала
  404 для всех, кроме него) и вернул обратно; кладовщик без права получил 404 на редактор и
  не увидел блока модератора; повтор проверки без правок занял 0,8 с и сказал «новый запрос
  не был сделан»; выбранный суточный предел дал «не проверено» с причиной `daily_limit` без
  платного вызова; горизонтальной прокрутки нет на 280/320/390 px.
- **Чего в слайсе нет намеренно:** предложений ИИ по заполнению полей паспорта (у частного
  человека это есть в DN, но там три поля и один автор; у паспорта предприятия нужна своя
  история принятых предложений — ТЗ 13.3); переводов содержимого (ТЗ 13.2 отменяет решение
  BB — нужно слово владельца); делегированной модерации блоков паспорта (ТЗ 13.3 — это
  рабочее пространство 6.1, которого в проекте нет); очереди и дела под паспорт (решение BB
  не отменяется); проверки медиа на качество (это измерение, а обработчика картинок на
  машине нет).
- **Воркер перезапущен** (он импортирует `src/lib/cases/admin-notify.ts`, куда добавился
  новый вид звонка); новых прогонов слайс не заводит.

**Что дальше по порядку волны 1:** пункт 9 («Купить» и единое событие продажи) ждёт API
эквайринга — создания платежа по позиции, вебхуков и песочницы; пункт 10 (блокчейн: WPP-ID
и хэш версии) ждёт данных раздела 15.4 ТЗ. То есть **из того, что можно строить без чужих
служб, в волне 1 крупных кусков не осталось.**

## Починка DP — объём обмена читается по активности пары, а не раз в час

Шипнуто 2026-12-04. Спека `docs/superpowers/specs/2026-12-04-dex-volume-activity-cadence-design.md`.
Жалоба владельца голосом: «поменял USDC на Талер, но не вижу в карточке Талера, что
транзакция состоялась, соответственно нет объёмов… опять что-то не идёт мониторинг».

- **Мониторинг был исправен, и это проверено живьём.** Служба заявок записала сделку
  верно (`TAL/USDC`, 0,855248 TAL ≈ $10 013), прогон её прочитал — но **раз в час в
  :50**: обмен в 17:00 попал в карточку в 17:50. Та же причина врала в обратную
  сторону: рядом всё это время стояли **$508 от сделки `TRI/TAL`, выпавшей из
  суточного окна в 17:40**. Часовой шаг не показывал новую сделку и показывал
  выпавшую как сегодняшнюю.
- **Почему шаг был часовым.** Живой замер предела: зона nginx `swap_candles` на rpc2
  пропускает **30 запросов в минуту** (всплеск 24, дальше один в две секунды), а пар у
  девяти карточек с рынком обмена — **103**. С паузой 2,2 с обход занимал четыре минуты
  и съедал 27 из 30 запросов, то есть отнимал зону у живых людей на `/exchange`.
- **Решение — срок окна по активности самой пары** (`src/lib/dex-pair-activity.ts`).
  Служба отдаёт **весь ряд** (601 часовая свеча, 25 суток), значит признак «торговала ли
  пара» достаётся из того же ответа бесплатно. Живой замер: **из 103 пар карточек
  когда-либо торговали десять**, остальные 93 молчат 25 суток. Торговавшая пара живёт в
  карте 2 минуты, молчащая — 30; первая же сделка переводит пару в частый срок сама.
  Прогон ходит `*/2 * * * *` и тратит десяток чтений вместо ста трёх.
- **Штамп строки разбивки — время чтения *этой* пары, а не прогона.** Молчащая пара
  взята из карты получасовой давности, и выдать её за свежее чтение значило бы соврать о
  свежести там, где человек её смотрит. В блоке карточки поэтому **два штампа**:
  «прочитано» — по самому ветхому из *показанных* чисел, «проверено» — по молчащим парам
  (новый ключ `coinCard.dexVolume.quietAt`, переведён на все двенадцать языков).
- **Пауза поднята с 2,2 с до 3 с:** прогон ходит чаще, но берёт две трети зоны, а не
  девять десятых. Ни одного 429 после выкладки.
- **Дефект, который поймал собственный тест:** мусор в `lastTradeAt` сохранённой карты
  молча читался как `null`, то есть **торгующая пара уезжала в редкий срок** — ровно та
  слепота, из-за которой весь модуль и появился. Теперь явный `null` годен, а мусор
  отвергает запись целиком.
- **Сорвавшееся чтение в карту не кладётся** (иначе сбой застыл бы в ней на полчаса);
  **запись из будущего годной не считается** (приём табло, AZ); **карты нет** — прогон
  читает сам и упирается в бюджет, это медленнее, а не неверно (ход мысли `no_ledger`,
  BL); **потолок 24 чтения — сторож, а не норма**, и обрезанный обход говорит это числом
  (у ручного `scripts/seed-dex-markets.ts` бюджет свой, большой); **сторож от наложения**
  прогонов (на холодной карте проход длиннее шага расписания); **молчит прогон, которому
  нечего сказать** (правило AA).
- **Найдено попутно:** реестр обмена читался **заново на каждую карточку** — 45 вызовов
  узла за прогон вместо пяти. Теперь один раз на прогон: он описывает сам обмен, а не
  монету.
- **Живой прогон 4 декабря:** сходимость холодной карты — пропусков 99 → 67 → 47 → 17 →
  2 → 0 за шесть проходов (12 минут); установившийся режим **10 чтений вместо 108, 29 с
  вместо 235, 136 пар покрыто, 0 сбоев, 0 пропусков**, активных пар найдено ровно 10 —
  столько же, сколько дал независимый замер до постройки. Второй обмен владельца попал в
  карточку **за две минуты** (`TAL/USDC` 1,7175 TAL ≈ $20 099).
- **Настоящая починка — на стороне rpc2, и это решение владельца.** Чтобы сделка была
  видна за секунды, служба заявок должна отдавать суточный объём по всем парам **одним
  ответом** (как `/ticker/24hr` у Binance). Проверено живым запросом: у неё есть только
  `/candles`, `/book`, `/health`, и ограничения ряда (`?limit=`, `?from=`) она не
  принимает — отдаёт все 83 КБ. Пока этого нет, первая сделка в молчащей паре видна в
  течение получаса, и карточка говорит это словами.
- **Задание на сводный объём отправлено на сторону обмена 5 декабря**
  (`/home/dv/tasks/dex-bulk-24h-volume-task.md`, тем же каналом, которым пришло задание
  CP: файл для dex-03). Сами мы это сделать не можем и проверили это, а не предположили:
  SSH до `rpc2.trientes.com` отвечает таймаутом на 22-м порту, кода службы в чекауте нет,
  доступа к машине нет ни тоннелем, ни `doctl`. Своего маяка активности у службы тоже не
  нашлось: `/api/health` отдаёт 18 КБ, но про пары там только список **своих книг** (их
  три — `TAL/USDT`, `TAL/USDC`, `TRI/USDT`; остальные 129 пар производные через хаб
  USDT), последней сделки по парам нет. Просим `GET /api/volumes`: все пары одним ответом,
  окно ровно сутки назад от `asOf.time` и **по сделкам, а не по свечам** (свечной час
  округляет, и наше число расходилось бы с их), **два объёма** `volumeBase` и
  `volumeQuote` (монета карточки стоит в паре то базой, то котировкой, а считать доллар
  своим умножением нельзя — второй автор одного числа, запрет с слайса AB),
  `lastTradeAt`, `asOf.block`, нули у пар без сделок строкой (а не пропажей строки) и
  `behind` при отставшем индексе (частичную сумму мы запишем как настоящую). Нам хватит
  30 запросов в час вместо нынешних двух третей зоны `swap_candles`. Измерено живым
  запросом 5 декабря: пар 132, ответ одной пары 16–85 КБ (в среднем 62), полный обход
  наших 103 пар ≈ 6,4 МБ, сводный ответ оценочно ≈ 21 КБ — примерно в триста раз меньше;
  в базе свежайшее чтение 07:46 против самого ветхого 07:18, то есть разброс 28 минут,
  и это ровно та цена, которую ручка снимает. Ряд свечей служба урезать отказывается
  вслух (`bad_range`, «from/to are not taken: the answer is the last 1000 candles»), и
  второй раз просить её об этом не стали: сводная ручка снимает нужду. **Код нашей
  стороны до появления ручки не трогаем** — догадка о форме чужих данных обязана падать
  громко (урок AV), а дверь к тому, чего нет, хуже её отсутствия (правило BI); когда
  ручка появится, с нашей стороны уходят карта активности и получасовой срок молчащей
  пары.

## Слайс FG — выгрузка своих данных и удаление учётной записи

Шипнуто 2026-12-10. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…` (**раздел
13А.4** «данные людей хранятся вне цепочки и удаляются по запросу» и строка таблицы
раздела 13 «GDPR: право на удаление»), спека
`docs/superpowers/specs/2026-12-09-wpp-data-export-deletion-design.md`. Последний кусок
ТЗ ядра, который можно было построить без чужой службы.

- **Что было неверно.** Учётную запись завести можно с фазы 4а, а **убрать нельзя было
  ни одним действием** — ни экрана, ни серверной функции, ни скрипта; выгрузки своих
  данных тоже не было, хотя за год слайсов личных областей стало пятьдесят (закладки,
  оценки, записи на занятия, абонементы, доступы к курсам, чеки покупок, отзывы и
  вопросы, объявления мини-паспорта, профиль специалиста с досье, заказы услуг, нитки с
  магазинами и мастерами, членства в командах, дела комплайнса).
- **Живые адреса:** раздел «Выгрузка данных и удаление» (`#data`) в
  `/{locale}/cabinet/profile`, `GET /api/my-data/export`.
- **Данные:** миграция `20261209233000_account_deletion` — `AdminAuditLog.actorId` стал
  nullable + `SetNull`, `FintechCompany.ownerUserId` — `SetNull`. Своих таблиц слайс не
  заводит.
- **Два права, и путать их нельзя:** выгрузка (Art. 15/20) ничего не меняет, удаление
  (Art. 17) необратимо и **не абсолютно** — часть записей платформа обязана сохранить.
  Поэтому на экране два перечня **до** нажатия (приём окна публикации DH): что уйдёт и
  что останется.
- **Удаляем строку, а не обезличиваем.** Soft-delete («тень» со стёртыми полями)
  рассмотрен и отвергнут: тень надо **читать** во всех выборках — поиск, члены команд,
  непрочитанное, вести, — то есть новое условие в десятках мест, и забытое место
  показывало бы удалённого как живого (болезнь двух сборок BX, своей копии правил AU).
  Схема к удалению готова сама: из 181 связи на `User` **55 Cascade** (личное) и **113
  SetNull** (авторство в чужих журналах), а единственный `Restrict` снят миграцией.
- **Журнал решений платформы остаётся, автор уходит.** Имя сотрудника в журнале это
  персональные данные, а законного основания держать их против воли человека у нас нет.
  Следствие названо в перечне «что останется», а не умолчано: труд (AP) считается по тем
  же полям дела, то есть **удалив себя, человек уносит и свою статистику**. Запись
  каталога финтеха, наоборот, принадлежит сервису, а не человеку (дословно
  `CoinCard.steward`): каскад снял бы её с витрины вместе с учёткой владельца.
- **Три препятствия** (чистая `deletionBlockers`, под тестом, её же читает экран):
  владелец живого предприятия (передачи предприятия в проекте нет ни одним действием —
  записано в CP, значит путь один: удалить предприятие), сотрудник платформы (доступ
  выдаёт и снимает владелец — AS, и уходя сам, сотрудник не должен уносить очередь),
  незакрытый заказ услуги (у него вторая сторона). **`DISPUTED` живым не считается:**
  технадзора на платформе нет (решение DE), такой заказ не закроется никогда, и
  препятствие по нему заперло бы человека навсегда.
- **Места на занятиях освобождаются кодом, а не каскадом.** У слота хранимый счётчик
  `bookedSeats` (DI), и голое каскадное удаление записей оставило бы его завышенным —
  место стало бы мёртвым. Перед удалением записи и удержания снимаются тем же
  `handoffSeat` (EA), что отмена: у числа один автор (BI).
- **Файлы** собираются **до** удаления и стираются после, только под нашими корнями
  (приём CF): аватар (BT), кадры мини-паспортов (DN), фото отзывов (DM), документы досье
  (DF), медиа заказов услуг (DE). Имена кадров придумываем мы (`mp-`/`rv-` + 24 hex),
  поэтому склейки пути в этом списке быть не может; чужого адреса не трогаем.
- **Выгрузка — JSON потоком своему сеансу** (`Content-Disposition`), на диск не кладётся.
  Секреты не выгружаются вовсе (хэш пароля, токены сеансов, sha256 билетов, абонементов и
  кодов восстановления — это ключи, а не сведения о человеке), файлы даются **адресами**,
  потолок строк на раздел назван в самом файле (`truncated`, правило BK), а каждая
  невыгружаемая модель названа в `skipped` с причиной. В нитке с магазином реплики второй
  стороны идут целиком (организация не человек), а в нитке человек↔человек выгружаются
  **свои** реплики и **число** чужих.
- **Реестр областей — граница, а не документация:** `src/lib/account/surface.ts`
  перечисляет каждую модель со связью на `User` и её судьбу (`erase` / `detach` / `keep`)
  плюс входит ли она в выгрузку; тест сверяет реестр **со схемой**, то есть новая модель с
  личными данными падает на сборке, а не выходит на сайт необъявленной.
- **Подтверждение:** свежий вход (15 минут, правило CP о смене получателя денег) **и**
  второе нажатие той же кнопки (приём BT) — украденного пароля не должно хватать, чтобы
  стереть человека; проверка стоит и в самом действии, а не только на странице (дыра BA).
  Весть «учётная запись удалена» уходит **до** удаления на ещё живой адрес (приём CP о
  вести на старый канал): это защита от захвата.
- **Три дефекта, которые поймал только живой прогон, все починены:** у заблокированного
  человека экран звал «подтвердить, что это я», хотя удалить всё равно нельзя никаким
  входом — препятствие теперь старше свежести входа (правило BI); в выгрузке у нитки
  человек↔человек не было обещанного спекой числа чужих реплик, и она читалась как
  разговор с самим собой; «(removed)» в журнале аудита было **вписано по-английски** и
  вышло бы так на всех двенадцати языках (болезнь AU) — стало строкой перевода
  `admin.audit.actorRemoved`.
- **Живой прогон 10 декабря** (временные уходящий посетитель со пятьюдесятью личными
  строками, владелец предприятия, сотрудник платформы, мастер с живым заказом и человек в
  очереди на занятие — `scripts/fg-live-seed.ts` / `fg-live-clean.ts`, всё убрано за
  собой; настоящий браузер с настоящими сеансами, 390 px по-русски через живой домен): все
  три препятствия названы своими словами («У вас есть предприятие…» со ссылкой на него, «Вы
  сотрудник платформы…», «Заказы в работе: 1…»); выгрузка отдала 20 КБ с пятьюдесятью
  разделами и `skipped` с причинами, и ни одного секрета в ней нет (проверено обходом по
  именам полей); отмена заказа в кабинете сняла третье препятствие, и кнопка ожила;
  удаление двумя нажатиями увело на главную, после чего **все личные строки исчезли**
  (записи, абонемент, доступ к курсу, отзыв, вопрос, объявление, профиль специалиста с
  бумагой, обе нитки, закладки, оценка, интерес, оповещение, подписка, сеансы и способы
  входа), **чек продавца остался** без покупателя (`buyerUserId: null`), **строка журнала
  аудита осталась** без автора и читается на экране владельца как «Учётная запись
  удалена», **запись каталога финтеха осталась** без владельца и со статусом APPROVED, а
  место на занятии **перешло в очередь** (`OFFERED`, удержание до 07:01) при неизменном
  `bookedSeats = 2`; четыре файла (аватар, кадр объявления, фото отзыва, бумага досье)
  стёрты с диска, соседние четыре учётки целы; прежний сеанс отдал 307 на вход и 401 на
  выгрузку, карточка специалиста — 404, фид объявлений — пусто; 368 файлов тестов и 4831
  проверка зелёные, `tests/e2e/cabinet-no-hscroll.spec.ts` (в список добавлен профиль)
  зелёный на 280/320/390 px.
- **Чего в слайсе нет намеренно:** обезличивания вместо удаления; удаления по письму в
  поддержку; отложенного удаления «через 30 дней с возможностью вернуть» (своё состояние,
  которое надо читать во всех выборках — ровно то, от чего уходит слайс); выгрузки файлов
  архивом; переноса данных в чужую платформу (Art. 20 к другому контролёру); удаления
  **предприятия** этой дверью (у него своя — просьба с голосованием); блокчейна (ни одной
  транзакции проект не отправлял — решение DH).
- **Воркер не перезапускался намеренно:** `src/lib/account/*` и `src/app/actions/my-account.ts`
  он не импортирует, новых прогонов слайс не заводит.

**Что осталось по ТЗ ядра на 10 декабря** (13А.4 и раздел 13 закрыты этим слайсом; языки с
письмом справа налево — слайсом FH, см. ниже). Ждут чужой службы: «Купить» и единое событие продажи (10, 15.2, 22.3, 28.5),
блокчейн целиком (8, 13А.4, 24, 28), начисление кэшбэка (7), аукцион (26), шлюз связи
Taler ID (23.1, 23.3). Решение владельца или юриста: машинный перевод содержимого (13.2),
режим доступа продавцов по умолчанию, видимость остатков по умолчанию, экономика ядра
(13А.2), разделение ответственности и страны запуска (27).

## Слайс FH — письмо справа налево и арабский язык

Шипнуто 2026-12-10, следом за FG. ТЗ — `incoming/20261203-190902-ТЗ_Ядро_мирового_паспорта…`
(**раздел 21**, строка «Языки и доступность»: «все тексты интерфейса переводятся,
**поддерживаются языки с письмом справа налево**»), спека
`docs/superpowers/specs/2026-12-10-wpp-rtl-arabic-design.md`. Последний кусок ТЗ ядра,
который можно было построить без чужой службы.

- **Что было неверно.** Направления письма в проекте не было вовсе: у `<html>` не стояло
  ни `dir`, ни даже `lang` (корневая раскладка выше отрезка локали — остаток уборки AU), а
  вся вёрстка была физической (`ml-`, `text-right`, `left-`, `border-l` — 228 мест в 110
  файлах). На арабском экране текст шёл бы справа, а отступы, иконки и колонки чисел
  остались слева.
- **Живые адреса:** `/ar/*` — весь сайт по-арабски; переключатель языка показывает
  «العربية» рядом с остальными двенадцатью.
- **Арабский как первая RTL-локаль — решение, а не умолчание.** Машинерия `dir` без
  единого языка непроверяема (правило BI), поэтому взят `ar`: самый большой язык с правым
  письмом и живой для нас рынок. Иврит добавляется той же парой строк. **Решение обратимо
  одной строкой** `SUPPORTED_LOCALES` и удалением `messages/ar.json`.
- **Направление — свойство языка, а не настройка человека** (`RTL_LOCALES` + чистая
  `localeDir`, рядом со списком локалей: разойтись им нельзя — болезнь AU). Переключателя
  «писать справа налево» нет.
- **Корневая раскладка переехала под отрезок локали.** Атрибут обязан стоять на `<html>`:
  экранный читатель читает язык документа, а **порталы** (карточка точки AK, оверлей
  баннера BY) рисуются в `document.body` и обёртку внутри него не наследуют. Документация
  Next это прямо разрешает («The root layout can be under a dynamic segment… `app/[lang]`»),
  поэтому `src/app/layout.tsx` удалён, а `<html>`, `<body>`, шрифты, `ThemeProvider` и
  общие метаданные живут в `src/app/[locale]/layout.tsx`. Снаружи локали HTML-страниц нет
  вовсе — только обработчики и файлы метаданных.
- **Шрифт:** Inter подключён латинским подмножеством и арабских глифов не знает, поэтому
  добавлен `Noto Sans Arabic` и включён только при `dir="rtl"`.
- **Цифры остаются латинскими, и это решение** (`intlLocale` → `ar-u-nu-latn`, 78 файлов
  форматирования переведены на него): `.num` набран JetBrains Mono, у которого
  арабо-индийских глифов нет вовсе — цифры поехали бы запасным шрифтом и табличное
  выравнивание сломалось; к тому же эти числа сравнивают и копируют.
- **Острова слева направо — одним правилом на класс `.num`** (`direction: ltr;
  unicode-bidi: isolate`): адрес кошелька, хэш, штрихкод, тикер, ссылка и телефон абзацу не
  принадлежат, и двунаправленный алгоритм переставил бы в них знаки. Пятьсот мест уже
  набраны этим классом — расставлять `dir="ltr"` руками не пришлось.
- **Жест и прокрутку логические утилиты не переворачивают** — правила вынесены чистыми
  функциями в `src/lib/direction.ts` (`swipeStep`, `trackIndex`, `trackTarget`,
  `deckOffset`, `documentDir`) и накрыты тестом: свайп трёх экранов предприятия (CU),
  дорожка страниц карточки точки (AK) и карусель баннера (CE). `scrollLeft` в правом письме
  браузер считает от правого края (в хромоподобных — отрицательным), поэтому номер слайда
  берётся по модулю. Направление читается у живой страницы (`<html dir>`), а не тащится
  свойством через полдюжины компонентов.
- **Стрелки переворачивает `DirArrow`** (`rtl:-scale-x-100`), 41 место. **Географические
  стрелки не трогаем:** поворот налево в подсказке маршрута остаётся поворотом налево на
  любом языке. Стрелки внутри строк перевода («было → стало») переворачивать за
  переводчика нельзя — вместо этого в глоссарий `ar` добавлено правило писать такую
  стрелку как «←».
- **Граница — `tests/rtl.test.ts`:** физических утилит направления в `src` не осталось
  (забытое `ml-4` в новом компоненте падает на сборке, а не выходит кривым на арабский
  экран), сторож проверен образцами (иначе он выродился бы в «ничего не нашли, потому что
  искали не то»), стрелки-глифы разрешены только в названных файлах, корневая раскладка
  обязана ставить `lang` и `dir`. Исключения перечислены с причиной: чужой `components/ui/*`,
  бегущая строка главной и центровка `left-1/2` с `-translate-x-1/2` (там `translate-x`
  направления не знает).
- **Два дефекта арабской типографики, которые поймал только живой прогон:** разрядка
  (`tracking-*`, сотни мест) **рвёт вязь** — «المستكشف» читалось как «ا لمستكشف»; и
  моноширинный шрифт рисует арабские буквы **изолированными формами**, потому что родовой
  `monospace` системы подходит под любой знак. Оба лечатся правилами при `dir="rtl"`:
  `letter-spacing: normal !important` и явная цепочка шрифтов
  `var(--font-jetbrains), var(--font-arabic), ui-monospace, monospace` (родовое семейство
  нельзя ставить в начало — всё, что после него, не читается никогда).
- **Живой прогон 10 декабря** (временная запись с языком кабинета `ar`, убрана за собой;
  настоящий браузер, 320 и 390 px, через живой домен): `<html lang="ar" dir="rtl">`, Noto
  Sans Arabic, `.num` отдаёт `direction: ltr`, арабо-индийских цифр нет ни одной; главная,
  карточка монеты, каталог, биржи, навигатор, портал, каталог специалистов, кабинет,
  профиль и карточка предприятия с витриной — **ни одной горизонтальной прокрутки** на
  320 и 390 px (у `/ar` и `/ru` одинаковые 48 px у бегущей строки держит `overflow-x: clip`
  — это не слайс, это её устройство); свайп вправо на арабской карточке предприятия ведёт
  **вперёд**, а на русской тем же жестом — назад; 368 файлов тестов и 4858 проверок
  зелёные, `cabinet-no-hscroll` и `product-no-hscroll` зелёные на 280/320/390 px.
- **Ловушка прогона, восьмой раз подряд, и на этот раз я создал её сам** (записана в CE,
  CM, DK, EA, DM, EM, EO): e2e узкого экрана упал с «шириной 789 px», потому что на порту
  3200 остался **мой же** сервер прошлого прогона — `kill` по pid-файлу и `pkill -f "next
  start -p 3200"` убивают обёртку `npx`, а не процесс `next-server`. Снимать его надо **по
  порту** (`ss -lptn 'sport = :3200'`), и только так.
- **Чего в слайсе нет намеренно:** иврита и фарси (та же пара строк, когда понадобятся);
  переключателя направления; арабо-индийских цифр; плагина MapLibre для арабских подписей
  карты (подписи даёт OpenFreeMap латиницей); перевода содержимого мерчантов и паспортов
  (решение BB не отменяется); арабской озвучки карточки товара (голос берёт язык паспорта
  — DL); зеркальных градиентов (`bg-gradient-to-r` логического близнеца не имеет, а
  направление заливки смысла не несёт).

**Что осталось по ТЗ ядра на 10 декабря:** из того, что можно строить без чужих служб, —
**ничего**. Ждут чужой службы: «Купить» и единое событие продажи (10, 15.2, 22.3, 28.5),
блокчейн целиком (8, 13А.4, 24, 28), начисление кэшбэка (7), аукцион (26), шлюз связи
Taler ID (23.1, 23.3). Решение владельца или юриста: машинный перевод содержимого (13.2),
режим доступа продавцов по умолчанию, видимость остатков по умолчанию, экономика ядра
(13А.2), разделение ответственности и страны запуска (27).

## Прототип пути йога-студии (10.12.2026) — ждёт согласования владельца

Не слайс и не код: просьба владельца голосом — проверить, закончено ли ядро мирового
паспорта, и показать в дизайне весь путь услуги (студия заводит занятие → клиент покупает
→ преподаватель встречает группу → обе стороны ставят оценки → модератор следит). Разбор
со ссылками на файлы — `docs/superpowers/specs/2026-12-10-yoga-journey-gap-analysis.md`.

- **Где:** `/home/dv/trientes-artifacts/prototype-20261210/` (24 экрана, телефон и
  компьютер, варианты решений). Показ —
  `https://trientes.org/share/fbd6399e4f2017d5c0ce0112/yoga/`; **снять каталог и, если
  других показов нет, блок `location /share/`, когда согласование закончится.**
- **Ядро паспорта закончено:** своими руками строить нечего. Живая проверка оплаты
  10 декабря: у `pay.trientes.com` есть регистрация магазина и ссылка магазина,
  `/api/payments`, `/api/invoice`, `/api/openapi.json` и `/docs` — 404. То есть платежа по
  позиции нет, и за этой одной дверью стоит вся линия «Купить» (ТЗ 10, 15.2, 22.3, 28.5).
- **Главная находка по коду:** список группы у преподавателя **уже написан** (записавшиеся,
  приход, лист ожидания, отметка со страницы билета; `slotManagedBy` пускает назначенного
  инструктора без права на раздел), а **двери к нему нет** — `tileVisible` показывает
  плитку только носителю `classes: VIEW`. Поручение, которого исполнитель не находит;
  починка в одну строку.
- **Чего нет вовсе:** оплаты по позиции, календаря и `.ics` в кабинете клиента, переписки
  с преподавателем (есть только нитка со студией BQ), оси инструктора в отзыве (DM знает
  пару «паспорт × предприятие»), оценки ученика преподавателем.
- **Шесть решений владельца, под каждым экраны прототипа:** A — как платят (ручка счёта у
  службы оплаты / ссылка магазина с подтверждением рукой / как сегодня); B — видит ли
  преподаватель имя человека и держит ли заметки (**звёзд ученику не ставим ни в одном
  варианте**: публичный рейтинг людей — репутационная система, не заводим мимо юриста);
  C — отзыв инструктору второй осью того же отзыва; D — личная нитка с преподавателем
  плюс пометка «по занятию» в нитке со студией (групповой чат занятия отвергнут — шестая
  лента непрочитанного); E — «подписка» это безлимитный абонемент на 30 дней с продлением
  рукой, автосписания нет ни одного; F — своя очередь жалоб на отзывы заводится с первой
  живой жалобой.

## Слайс FI — кабинет клиента и дверь преподавателя

Шипнуто 2026-12-10. Спека `docs/superpowers/specs/2026-12-10-client-cabinet-teacher-door-design.md`.
**Пункты 1 и 2** порядка работ из разбора `2026-12-10-yoga-journey-gap-analysis.md`
(просьба владельца голосом: «делай то, что ты мне прислал, по порядку, по очереди»). Два
пункта сделаны одним слайсом сознательно: три из четырёх вещей живут на одном экране —
«Мои занятия», — и разделять их значило бы дважды править один файл и дважды гонять живой
прогон.

- **Живые адреса:** плитка «📅 Расписание занятий» у назначенного инструктора в
  `/{locale}/cabinet/companies/[id]/g/household`; «что взять с собой», «Добавить в
  календарь», «Все мои занятия в календаре» и «Спросить студию» в
  `/{locale}/cabinet/classes`; «что взять с собой» на `/{locale}/ticket/[token]`;
  `GET /api/my-classes/ics[?booking=<id>]`; пометка «По занятию» в нитке с магазином
  (обе стороны).
- **Данные:** `CustomerMessage.classSlotId` (+`SetNull`, индекс); миграция
  `20261210130000_class_message_tag` (аддитивная, **без бэкфилла**: прежним сообщениям
  занятие задним числом не приписываем — прецеденты AR, DR, DV, EI).
- **Дыра преподавателя была не в правах, а в двери.** Список группы, отметка прихода и
  `slotManagedBy` работают с DI — инструктор без права `classes` ведёт своё занятие, — а
  `tileVisible` показывал плитку только носителю права, и найти поручение можно было лишь
  по прямой ссылке (правило BF дословно: «поручение, которого исполнитель не находит»).
  Решение — признак `selfWork` у плитки плюс набор разделов своей работы в гейте. Не
  `everyone` (как задачи и чат): у задач своя работа есть у каждого по построению, а
  занятия бывают или нет, и плитка у кладовщика вела бы в пустой список. Не своё право:
  право, которое выдают не за работу, а за наличие работы, — не право (BE). Признак стоит
  **только** у `classes`: плитка `passes` носит тот же раздел прав (DJ), но абонементы
  инструктору не принадлежат. **Правило одно на дверь и на страницу** — страница
  расписания зовёт ту же `selfWorkSections`, иначе плитка и страница разошлись бы в том,
  кого пускать (болезнь двух сборок BX).
- **Число на плитке считается тем же правилом, которым рисуется список** (поймано живым
  прогоном): счётчика у плитки не было вовсе, и преподаватель с двумя занятиями читал
  «пока ничего». Теперь носителю права — все будущие занятия предприятия, инструктору без
  права — свои. Подпись единицы была «предстоящие» и давала «1 предстоящие» — стала «в
  расписании»: ICU-множественное прогон переводов не осиливает (находки BD, BQ, BX), и
  ключ пришлось удалить из локалей, чтобы прогон освежил его (находка BQ).
- **«Что взять с собой» уже было заведено и не доходило до человека.** Поле `bringWith`
  живёт в шаблоне занятия (DG) и в библиотеке полей рубрик (DX), подпись переведена на все
  тринадцать языков — но стояло оно среди характеристик на странице паспорта, а
  собирающийся на занятие читал в кабинете цену и время. Теперь строка есть и в записи, и
  на билете. **Наследование от модели — тем же правилом, что везде:** из `variants.ts`
  вынесена чистая `pickAttributes` (свой непустой список сильнее родительского, целиком, а
  не поле за полем), и её же зовёт `inheritProduct` — у правила один автор (BI).
  Противопоказания в кабинет не тащим: это предупреждение перед покупкой, а в списке «мои
  занятия» оно читалось бы как «вам нельзя».
- **Календарь: одна дверь, параметр сужает** (`?booking=` — одна запись, без параметров —
  все будущие; правило BW о двух дверях). **Ссылки на трансляцию в файле нет** (правило
  DZ: её нет даже на билете, а файл уезжает в чужую службу и бывает расшарен), **ссылки на
  билет тоже нет** — билет предъявитель (DI/CK); в описании адрес кабинета, то есть за
  входом, и «что взять с собой» текстом. **Пояс — пояс занятия** (`TZID`), `VTIMEZONE` не
  пишем: правила переходов знает платформа календаря (дословно CU). **Будильника
  (`VALARM`) нет:** напоминание у нас своё (DZ), и второй звонок о том же — спам, только
  чужими руками. Прошедшие записи в общий файл не идут, отменённое занятие события не
  даёт, **ни одного события — 404, а не пустой файл** (пустой календарь человек прочтёт
  как сбой). Язык файла — язык кабинета человека (прецедент письма сброса пароля), и
  **ссылка внутри несёт ту же локаль**: без неё редирект уводил на английскую страницу
  (поймано живым прогоном).
- **Пометка «по занятию» — решение D1 разбора.** Личной нитки с преподавателем пока нет
  (пункт 4 порядка), а вопрос «перенесёте ли меня на четверг» задают **студии**, и нитка
  со студией (BQ) уже есть — она лишь не знала, о каком занятии речь. Поле у **сообщения**,
  а не у нитки: нитка одна на пару (BQ), а занятий у человека много. **Ставит её только
  тот, у кого есть запись на это занятие** этого предприятия; негодный `slotId` — отказ
  **вслух** (`slot_unknown`), а не тихая запись без пометки (правила BG, BI). **Дверь
  одна** — третий параметр того же `messageStore`, которым пишут с витрины (BI); с
  пометкой форма открывается и при начатом разговоре, потому что вести человека в нитку
  значило бы потерять предмет. Видят обе стороны.
- **Попутно убрана вторая сборка строк разговора:** страницы покупателя и магазина
  собирали их двумя копиями, и новое поле пришлось бы дописывать в оба места (дефект BX).
  Появился `threadViewRows`, и его же зовёт опрос в браузере.
- **Живой прогон 10 декабря** (временные владелец, преподаватель и кладовщик с одной
  ролью **без** права `classes`, покупатель с двумя записями; своё предприятие с залом,
  модель занятия с `bringWith` и вид **без своих характеристик** —
  `scripts/fi-live-seed.ts` / `fi-live-clean.ts`, всё убрано за собой; настоящий браузер с
  настоящими сеансами, 390 px по-русски через живой домен): в кабинете покупателя
  «Что взять с собой: Коврик, полотенце и бутылка воды» — **унаследовано от модели**, у
  вида характеристик нет; файл одной записи дал `DTSTART;TZID=Europe/Prague:20261213T131605`,
  `LOCATION:filive зал\, Prague`, описание с «что взять» и ссылкой на кабинет, **без**
  билета и `VALARM`, общий файл — одно событие (прошедшее не попало); «Спросить студию»
  записало сообщение с пометкой, и её прочли **обе** стороны («О занятии: filive
  хатха-йога · В студии · 13.12.2026, 13:16»); снятая из базы запись при открытой форме
  дала отказ словами «Нам не удалось сопоставить это занятие с вашими записями» и ничего
  не записала (живая проверка дыры класса BA); преподаватель увидел **одну** плитку
  «📅 1 · Расписание занятий · в расписании» (абонементов нет) и страницу расписания,
  кладовщик с той же ролью — 404 и на группу, и на расписание; билет показал «что взять»;
  маршрут календаря снаружи — 401 без сеанса, 404 на чужую запись; `tests/e2e/cabinet-no-hscroll.spec.ts`
  (в посев добавлены занятие с `bringWith` и живая запись — пустой список мерить
  бессмысленно, находка CC) зелёный на 280/320/390 px; 370 файлов тестов и 4877 проверок
  зелёные, `tsc --noEmit` чист.
- **Воркер не перезапускался намеренно:** обходом импортов (170 файлов) проверено, что ни
  `classes/read.ts`, ни `booking-ics.ts`, ни `products/variants.ts`, ни
  `customer-messages/*`, ни `cabinet/company-nav.ts` с `self-work.ts` он не достаёт; новых
  прогонов слайс не заводит.
- **Чего в слайсе нет намеренно:** оплаты по позиции (решение A разбора, пункт 6 порядка —
  ждёт ручки счёта у `pay.trientes.com`); личной нитки с преподавателем (D2, пункт 4);
  оценки инструктору (C, пункт 3); имени и заметок ученика у преподавателя (B2, пункт 5 —
  согласие и правило удаления); подписки календаря по ссылке (`webcal://` с токеном — это
  предъявитель, живущий годами, и ему нужна своя отзываемая ссылка); `VALARM`; пометки «по
  занятию» у ответа магазина (предмет уже назван сообщением покупателя).
- **Что дальше по порядку разбора:** пункт 3 — отзыв инструктору (решение C1), пункт 4 —
  переписка с преподавателем (D2), пункт 5 — рабочий лист преподавателя (B2, если
  владелец возьмёт его), пункт 6 — оплата (ждёт чужой службы).

## Слайс FJ — оценка преподавателя: вторая ось отзыва о занятии

Шипнуто 2026-12-10, следом за FI. Спека
`docs/superpowers/specs/2026-12-10-class-instructor-rating-design.md`, **пункт 3 порядка
работ** разбора `2026-12-10-yoga-journey-gap-analysis.md` (решение **C1** владельца).
Отзыв DM знал пару «паспорт × предприятие», а занятие ведёт человек: `instructorUserId`
живёт с DI, имя покупателю названо двумя согласиями DD, список группы он ведёт сам (FI),
— и оценить его работу покупателю было нечем. У карточки специалиста был рейтинг по
**заказам услуг** (DE, шкала 0…100 по акту) и ни одной оценки за занятия.

- **Живые адреса:** вторая шкала в форме отзыва и строка «Преподаватель <имя>: ★★★★★» в
  самом отзыве на `/{locale}/product/[slug]`; секция «Оценки за занятия» на
  `/{locale}/pro/<имя-входа>`; та же строка в `/{locale}/cabinet/specialist`; раздел
  «Преподаватели» в `/{locale}/cabinet/companies/[id]/reviews`.
- **Данные:** `ProductReview.{instructorStars, instructorUserId}` (`SetNull`); миграция
  `20261210150000_class_instructor_rating` (аддитивная, **без бэкфилла**: прежним отзывам
  преподавателя задним числом не приписываем — прецеденты AR, DR, DV, EI).
- **Вторая ось того же отзыва, а не своя модель.** Своя модель означала бы второй набор
  правил права на отзыв (покупка), второй порядок модерации (скрытие с причиной), второй
  счёт средней и вторую жалобу — четыре места, где легко забыть (болезнь AU, урок BX).
  Оценка **необязательна**: отзыв о занятии без слова о преподавателе — тоже отзыв
  (правило DM о необязательном тексте).
- **Шкала видна только там, где имя названо** — два согласия DD (человек включил профиль
  специалиста, предприятие включило «может принимать заказы от имени компании»), то есть
  то же правило, которым имя названо в расписании. Оценивать безымянного нельзя:
  «преподаватель занятия» — должность, а не человек; нет согласий — шкалы нет **вовсе**
  (правило BI). Отсюда и законность публикации: оценка не может появиться у того, кто сам
  не включил публичный профиль. Строка в отзыве тоже считается **на момент показа**:
  сняли согласие — строки нет, а оценка остаётся в средней.
- **Снимок правкой не переписывается:** `instructorUserId` ставится при создании, иначе
  оценка одного человека однажды утром стала бы оценкой другого (правка — уточнение
  сказанного, правило BP). Отзыв один на пару «паспорт × предприятие» (DM), значит у
  ходившего к двум преподавателям оценка относится к тому занятию, по которому он писал —
  сказано на экране словами, а не умолчано.
- **Средняя — по человеку**, через все паспорта и предприятия: это оценка его работы, а не
  позиции. Скрытый модератором отзыв не участвует (его слов на экране нет — дословно DM),
  обезличенный после удаления учётной записи (FG) не считается тоже. **Шкала отдельна от
  рейтинга заказов** (0…100 по акту, DE): одно число двух шкал не бывает, поэтому на
  карточке две секции, а не две цифры рядом (правило CV). Нет оценок — секции нет вовсе
  (правило BD/AA). **Звёзд ученику не ставим** — решение B владельца: публичный рейтинг
  людей это репутационная система, и заводить её мимо юриста нельзя.
- **Три дефекта, которые поймал только живой прогон, все починены:** подпись для чтения с
  экрана не согласовывалась падежом («4 из 5 **для Ирина Ветрова**» — фраза перестроена в
  «Преподаватель {name}: {n} из 5», приём DB/EI/EQ); **снятие согласия студией приводило к
  тому, что следующая правка текста молча стирала оценку** — шкалы на экране нет, и форма
  отправляла пустое поле как «снять», поэтому поле теперь различает три значения (число,
  `null` «снимаю», отсутствие поля «шкалы не было»); и у запертой ответом продавца формы
  оставалась подсказка «нажмите ту же звезду ещё раз», хотя кнопки не нажимаются
  (подпись-ложь, правило AI).
- **Выгрузка FG:** `instructorStars` уходит в файл, `instructorUserId` вырезан (чужая
  личность, как `replyByUserId`), а рядом раздел `classRatingsAboutMe` — оценки **меня как
  преподавателя** числами: сами отзывы принадлежат их авторам, и у них своя выгрузка.
- **Живой прогон 10 декабря** (временные владелец студии, преподаватель **с двумя
  согласиями**, второй преподаватель **без профиля**, покупатель с двумя посещёнными
  занятиями — `scripts/fj-live-seed.ts` / `fj-live-clean.ts`, всё убрано за собой;
  настоящий браузер с настоящими сеансами, 280/320/390 px по-русски через живой домен): у
  хатха-йоги вторая шкала с именем, у пилатеса (преподаватель без профиля) её нет вовсе;
  оценка 5 занятию и 4 преподавателю записалась снимком (`instructorUserId` в базе), в
  отзыве строка «Преподаватель Ирина Ветрова: ★★★★ 4»; карточка `/pro` дала «ОЦЕНКИ ЗА
  ЗАНЯТИЯ 4.0 ★ · Оценок от учеников: 1» рядом с честной «РЕЙТИНГ И ЗАКАЗЫ — оценок пока
  нет»; кабинет преподавателя — ту же строку; кабинет студии — «ПРЕПОДАВАТЕЛИ ·
  @fjlive_teacher · ★★★★ 4.0 · Оценок: 1»; снятие согласия убрало строку из отзыва и
  **оставило** среднюю, а правка текста оценку не тронула (3 цела); правка 4 → 2 и снятие
  нажатием той же звезды прошли, средняя исчезла и вернулась; ответ продавца запер правку
  (кнопки сохранения нет, шкала неактивна), удаление отзыва унесло оценку; выгрузка
  преподавателя отдала раздел с оценками о нём, выгрузка покупателя — свою оценку числом
  **без** чужого id; горизонтальной прокрутки нет на 280/320/390 px, 370 файлов тестов и
  4885 проверок зелёные.
- **Чего в слайсе нет намеренно:** оценки ученика преподавателем (решение B); отзыва по
  каждому занятию отдельно (отзыв один на пару — DM); отдельного текста для преподавателя;
  своей жалобы и своей очереди на оценку преподавателя (скрывает модератор весь отзыв —
  DM, решение F); оценки преподавателя у заказов услуг (там своя шкала по акту — DE).
- **Попутно:** `CustomerMessage.classSlotId` получил в схеме индекс, который миграция FI
  создала в базе, а в схеме не объявила — иначе следующий `migrate diff` предложил бы его
  снести (та же ловушка, что `StockMovement.saleId` в DE).
- **Что дальше по порядку разбора:** пункт 4 — личная нитка с преподавателем (решение D2),
  пункт 5 — рабочий лист преподавателя (B2, если владелец его возьмёт), пункт 6 — оплата
  записи (ждёт ручки счёта у `pay.trientes.com`).

## Слайс FL — рабочий лист преподавателя: имя по согласию, заметка, дверь к ученику

Шипнуто 2026-12-10, следом за FK. Спека
`docs/superpowers/specs/2026-12-10-teacher-worksheet-design.md`, **пункт 5 порядка работ**
разбора `2026-12-10-yoga-journey-gap-analysis.md` (решение **B2** владельца). Преподаватель
видел список группы `@именами входа` (DI) и дверь к нему (FI), а о человеке не знал ничего:
ни имени, ни того, первый раз он пришёл или двенадцатый.

- **Живые адреса:** рабочий лист в `/{locale}/cabinet/companies/[id]/classes/[slotId]`
  (имя, счёт посещений, заметка, «Написать ученику»); переключатель «Показать моё имя» у
  своей записи в `/{locale}/cabinet/classes`; галочка согласия в форме записи на
  `/{locale}/product/[slug]`; кнопка «Закрыть этот диалог» **у обеих сторон** в
  `/{locale}/cabinet/pro-chats/[id]`.
- **Данные:** `ClassBooking.nameSharedAt`, `ClassStudentNote` (@@unique companyId+studentUserId),
  `SpecialistThread.blockedBySide`, два кода журнала (`CLASS_STUDENT_NOTE_SET/CLEARED`);
  миграция `20261210190000_class_roster_worksheet` (аддитивная, **без бэкфилла**: согласия
  прежних записей задним числом не выдаём — прецеденты AR, DR, DV, EI, а живым блокировкам
  сторону не выдумываем: пустая читается как `SPECIALIST`, потому что до слайса закрыть мог
  только он).
- **Имя — согласие у записи, а не настройка профиля.** Согласие относится к **этому**
  занятию и **этой** студии (минимизация и целевое назначение), а глобальный выключатель
  означал бы «все студии мира видят моё имя». Умолчание — нет (opt-in), читается **на
  момент показа** (дословно правило FJ о согласиях DD): отозвал — имя исчезло тем же
  запросом, снимка имени не делаем, иначе снимок пережил бы отзыв. **Нет имени в профиле —
  галочки нет вовсе** (правило BI), а прямой вызов действия отвечает словами
  (`no_name`) — живой прогон это и проверил подменой данных при открытой форме.
- **Номер занятия — счёт посещённых, без порядковых числительных:** `ATTENDED` у этого
  человека в этом предприятии, кроме текущего занятия, **одним `groupBy` на страницу** (а
  не запросом на строку — дефект AD). «12-е занятие» не согласуется ни в одном языке, а
  ICU-множественное прогон переводов не осиливает (находки BD, BQ, BX), поэтому «Посещено
  занятий у вас: 12» или «Первое занятие у вас». **Оплату рядом не пишем** (платежа по
  позиции нет — решение A разбора, и «разовое · оплачено» было бы выдумкой, правило BD);
  честно видно только «по абонементу» — это наш же факт (DJ).
- **Заметка — одна на пару «предприятие × ученик» и правится:** «берегите левое колено»
  относится к человеку, а не к одному занятию, а лента заметок была бы шестой лентой
  непрочитанного (разборы BP, BQ, DB, DN, ED, FF). След даёт журнал предприятия, самого
  текста в нём нет. Правит тот, кто ведёт занятие (`slotManagedBy` — тот же гейт, что у
  отметки прихода), пустой текст **отказывается, а не стирает** (правило BW), убирают своей
  кнопкой. **Ученик не видит её в кабинете, но получает в выгрузке своих данных (FG) — и
  это сказано преподавателю на экране:** приватных от самого человека данных о человеке не
  бывает, Art. 15 даёт ему право их получить, и обещать приватность, которой у заметки нет,
  нельзя. Автор из выгрузки вырезан (приём `replyByUserId` в FJ), удаление учётной записи
  ученика уносит заметку каскадом (реестр `PERSONAL_SURFACE` обязателен по тесту FG).
- **«Написать» — четвёртая дверь той же нитки** (DB) и **первая, которой разговор начинает
  сторона `SPECIALIST`**. Отсюда два следствия, без которых это была бы дыра: у инициатора
  **те же потолки, что у заказчика** (`validateInstructorPost` — 30 в сутки, 10 своих подряд
  без ответа; у ответа специалиста потолков нет вовсе) и **закрыть нитку вправе любая
  сторона** (`blockedBySide`): писать в закрытую **собеседником** нельзя ни первой фразой,
  ни ответом, свою блокировку сторона снимает сама, причина остаётся внутренней (решение
  BQ). Инициировать может **только назначенный инструктор** этого занятия, а не любой
  носитель `classes`: личная нитка это разговор двух людей, а у студии своя дверь — нитка с
  магазином (BQ, пометка «по занятию» FI). Окно то же, что у двери ученика: 30 дней
  (`INSTRUCTOR_CHAT_DAYS_AFTER`), второго числа рядом с первым не заводим.
- **Звёзд ученику не ставим ни в одном варианте** — так в разборе дословно: публичный
  рейтинг людей это репутационная система, и заводить её мимо юриста нельзя.
- **Починка старше слайса, найденная живым прогоном:** имя преподавателя собиралось из
  `User.name` и **игнорировало «фамилия + имя» профиля** (BT) — у человека с двумя
  согласиями DD в кабинете, в публичном расписании и в кабинетном списке всё равно стоял
  `@логин`. Теперь имя собирает одно правило на проект (`specialistDisplayName`), а не три
  копии в `read.ts` (болезнь AU). Живая проверка: «Преподаватель: Ирина Ветрова» вместо
  `@fllive_teacher`.
- **Слова:** `blockedForYou` переписан нейтрально («Собеседник закрыл этот диалог» вместо
  «Специалист закрыл») — иначе у специалиста, которому закрыл ученик, строка была бы ложью
  (класс DN/AI); ключ пришлось удалить из локалей, чтобы прогон их освежил (находка BQ). По-
  русски прогон назвал ученика «студентом» в семи строках — одна вещь двумя словами
  (болезнь BQ), выправлено, в глоссарий `scripts/translate-messages.ts` добавлены «student
  (of a class) → ученик, never «студент»; private note → личная заметка; roster → список
  группы; teacher → преподаватель».
- **Живой прогон 10 декабря** (временные владелец, преподаватель с двумя согласиями **без**
  права на раздел, ученица **с именем** в профиле и ученица **без имени** —
  `scripts/fl-live-seed.ts` / `fl-live-clean.ts`, всё убрано за собой; настоящий браузер с
  настоящими сеансами, 390 px по-русски через живой домен): до согласия преподаватель видел
  `@fllive_anna` и «Посещено занятий у вас: 2», у второй — «Первое занятие у вас»; нажатие
  «Показать моё имя» дало «Анна Петрова · @fllive_anna · имя показано с согласия человека»,
  отзыв согласия убрал имя **тем же запросом**; у безымянной вместо кнопки строка «в вашем
  профиле ещё нет имени» со ссылкой, а при удалении имени из базы **при открытой форме**
  нажатие отвергнуто словами и ничего не записало; пустая заметка отвергнута, с текстом —
  записана с автором, журнал прочитался фразой («Личная заметка об ученике сохранена ·
  @fllive_anna»), выгрузка ученицы отдала раздел `teacherNotesAboutMe` **без автора**,
  удаление заметки записало второй код журнала; кнопки «Написать ученику» **нет у владельца**
  (он носитель права, но не инструктор), у инструктора есть — сообщение ушло с пометкой
  «О занятии: fllive хатха-йога · 10.12.2026, 21:59»; ученица закрыла диалог с причиной, и
  преподаватель увидел «Собеседник закрыл этот диалог» **без** поля ввода, **без** кнопки
  «Открыть снова» и **без** причины, а попытка написать снова через дверь занятия дала
  «Ученик закрыл этот диалог» и второго сообщения в базе не появилось; снятие блокировки
  ученицей вернуло обеим возможность писать; `tests/e2e/cabinet-no-hscroll.spec.ts` (в
  посев добавлены согласие, заметка с неразрывным словом и свой инструктор, адрес рабочего
  листа — в список) зелёный на 280/320/390 px; 372 файла тестов и 4909 проверок зелёные.
- **Чего в слайсе нет намеренно:** оценки ученика преподавателем и любых звёзд человеку
  (решение B владельца); телефона и почты ученика (наружу человек виден `@именем-входа` —
  BT); списка прошлых занятий ученика (число посещений отвечает на тот же вопрос, а список
  чужих покупок это CRM предприятия — CN); имени в листе ожидания (там ещё нет записи, то
  есть и согласия); имени ученика в чеке кассы и в отзыве; ленты заметок и их истории;
  рассылки всей группе (это рассылка BG со своей квотой).
- **Что дальше по порядку разбора:** пункт 6 — оплата записи, и он ждёт ручки счёта у
  `pay.trientes.com` (живая проверка 10 декабря: у службы есть регистрация магазина и
  ссылка магазина, `/api/payments` и `/api/invoice` — 404).

## Слайс FK — личная нитка с преподавателем

Шипнуто 2026-12-10, следом за FJ. Спека
`docs/superpowers/specs/2026-12-10-class-instructor-chat-design.md`, **пункт 4 порядка
работ** разбора `2026-12-10-yoga-journey-gap-analysis.md` (решение **D2** владельца).
Записавшийся мог написать **студии** (BQ, с пометкой «по занятию» — FI) и не мог написать
**человеку, который занятие ведёт**, — а спрашивают у него: «опоздаю на десять минут»,
«можно без коврика», «болит колено — что не делать».

- **Живые адреса:** строка «Преподаватель: …» и кнопка «Написать преподавателю» в
  `/{locale}/cabinet/classes`; пометка «О занятии: … · дата» в
  `/{locale}/cabinet/pro-chats/[id]` у **обеих** сторон.
- **Данные:** `SpecialistMessage.classSlotId` (`SetNull`, индекс); миграция
  `20261210170000_class_instructor_chat` (аддитивная, **без бэкфилла**: прежним сообщениям
  занятие задним числом не приписываем — прецеденты AR, DR, DV, EI).
- **Третья дверь той же нитки, а не своя модель** — дословно приём DN («от
  `writeToSpecialist` эта дверь отличается только тем, чем она открывается»): дверей теперь
  три — включённый профиль (DB), живое объявление (DN), запись на занятие. Шестой ленты
  непрочитанного проект не заводит (разборы BP, BQ, DB, DN, ED, FF), групповой чат занятия
  отвергнут самим разбором (решение D3).
- **Дверь открывают два условия разом:** факт записи (основание обратиться) и **названное
  имя** — те же два согласия DD, которыми преподавателя называет расписание и строка
  оценки FJ. Безымянному не пишут: «преподаватель занятия» — должность, а не человек, и
  для вопросов к студии есть своя дверь (FI). Нет согласий — кнопки нет **вовсе** (правило
  BI), и живой прогон это показал с двух сторон: снятая отметка убрала и имя, и кнопку тем
  же запросом.
- **Правило «имя названо» сведено к одному автору** (`instructorNamed` рядом с
  `companyMarkVisible`): оно было выписано руками **трижды** — в `readPublicSlots`,
  `readProductReviews` и `reviews/eligibility.ts`, — и четвёртая копия в новой двери была
  бы болезнью AU. Тест требует, чтобы правило было надстройкой над отметкой компании, а не
  второй её редакцией.
- **Окно: 30 дней после начала занятия** (`INSTRUCTOR_CHAT_DAYS_AFTER`). Вечная дверь к
  личной переписке по занятию, которое было год назад, — не дверь, а право; тридцать дней
  покрывают и «спасибо», и «болит после занятия». Отменённая запись и снятое занятие двери
  не открывают (о снятом говорят со студией — она его и сняла), **неявка открывает**:
  вопрос «почему не смог» законен. **Уже начатая нитка этим правилом не закрывается
  никогда** — ответы идут обычным `replyInProThread`, иначе часы съедали бы чужой заданный
  вопрос (дословно решение DB о выключенном профиле).
- **Пометка занятия ставится сервером из самой записи**, а не браузером: иначе она была бы
  утверждением о занятии, к которому человек не имеет отношения (дословно правило FI).
  Видят обе стороны — преподаватель должен понимать, откуда у него этот разговор; **ответ
  преподавателя пометки не несёт** (предмет уже назван).
- **Общая часть трёх дверей сведена в одну функцию** (`postAsCustomer`): счёт суточных
  сообщений, счёт своих подряд без ответа, транзакция и уведомление были написаны дважды, и
  третья копия разошлась бы с первыми (правило BI, урок BX).
- **Кнопка стоит в кабинете, а не на билете:** билет — предъявитель (DI, CK), и кнопка на
  нём обманывала бы того, кому его переслали (правило BI).
- **Блокировка двери не уступает:** закрывший нитку преподаватель не получает сообщения и
  через занятие — `validateCustomerPost` смотрит `blocked` первым.
- **Имя преподавателя в кабинете записи до слайса не показывалось вовсе** — человек не
  знал, к кому идёт; теперь строка с ссылкой на карточку специалиста.
- **Дефект, который поймал только живой прогон:** при снятой отметке компании отказ
  говорил «преподаватель не опубликовал профиль», хотя профиль у него есть, — подпись-ложь
  (правило AI). Причина у двери одна (имя назвать нельзя), и слова теперь верны в обоих
  случаях: «не принимает сообщения через платформу — напишите в студию». Там же из подписи
  кнопки убрано имя: «Написать Ирина Ветрова» не согласуется падежом ни в одном языке
  (находки DB, EI, EQ, FJ), имя стоит строкой выше.
- **Живой прогон 10 декабря** (временные владелец студии, преподаватель **с двумя
  согласиями**, второй преподаватель **без профиля** и ученица с шестью записями на все
  состояния двери — `scripts/fk-live-seed.ts` / `fk-live-clean.ts`, всё убрано за собой;
  настоящий браузер с настоящими сеансами, 280/320/390 px по-русски через живой домен):
  кнопка есть у будущей записи и у прошедшей в окне, и её **нет** у снятого занятия,
  отменённой записи, занятия за окном (31.10) и занятия безымянного преподавателя — у того
  осталось «Спросить студию»; пустое сообщение отвергнуто словами; отправленный вопрос
  привёл в нитку с пометкой «О занятии: fklive хатха-йога · 12.12.2026, 15:54» (время в
  поясе занятия), преподаватель увидел ту же пометку и ответил; блокировка им нитки дала
  ученице «Преподаватель закрыл этот диалог» **через дверь занятия**; все пять серверных
  отказов проверены подменой данных при открытой форме (`blocked`, `not_named`,
  `window_closed`, `booking_cancelled`, чужая запись → `not_found`) — то есть гейт стоит в
  самом действии, а не только на экране (дыра BA), и ни одно сообщение при отказе не
  записалось; горизонтальной прокрутки нет на 280/320/390 px
  (`tests/e2e/cabinet-no-hscroll.spec.ts` зелёный), 371 файл тестов и 4895 проверок
  зелёные.
- **Воркер не перезапускался намеренно:** обходом импортов (170 файлов) проверено, что ни
  `classes/instructor-chat.ts`, ни `specialists/company-link.ts`, ни `classes/read.ts`,
  ни `specialists/threads.ts`, ни правленые модули отзывов он не достаёт.
- **Чего в слайсе нет намеренно:** рабочего листа преподавателя (имя, история, заметки,
  кнопка «написать» ученику — решение B2, пункт 5 порядка); группового чата занятия
  (решение D3); вложений в нитке; пометки занятия у ответа преподавателя; кнопки на
  странице паспорта в расписании (там имя уже ведёт на карточку специалиста, а записи у
  смотрящего может не быть); названия занятия в письме-уведомлении (пометка видна в нитке).
- **Что дальше по порядку разбора:** пункт 5 — рабочий лист преподавателя (решение B2, если
  владелец его возьмёт: имя с согласия, приватная заметка студии, правило удаления);
  пункт 6 — оплата записи, ждёт ручки счёта у `pay.trientes.com`.

## Слайс FP — чат заказа как мессенджер: вложения, голосовые, точка на карте

Шипнуто 2026-12-11. ТЗ — `incoming/20261203-073942-ТЗ_Карточка_специалиста_и_цикл_заказа_услуг…`
(раздел «Чаты»: «полноценный мессенджер: текст, голосовые сообщения, фото, видео, файлы и
документы, геолокация»), спека `docs/superpowers/specs/2026-12-11-order-chat-attachments-design.md`.
Единственный кусок четырёх живых ТЗ, который ещё строился без чужой службы: проверено
живым запросом 11 декабря — у `pay.trientes.com` по-прежнему нет платежа по позиции
(`/api/payments`, `/api/invoice`, `/docs` — 404), у службы заявок нет сводной ручки
объёмов (`/exchange-api/volumes` — 404).

- **Живые адреса:** поле отправки и вложения в `/{locale}/cabinet/pro-chats/[id]`, превью
  вложения в списке разговоров, `POST /api/pro-chat/send`,
  `GET /api/pro-chat-file/[messageId]/[name]`.
- **Данные:** `SpecialistMessage.{attachments Json?, geoLat, geoLon, geoLabel}`; миграция
  `20261211090000_pro_chat_attachments` (аддитивная, **без бэкфилла**: у прежних сообщений
  вложений не было, и выводить их из текста значило бы придумать факт — AR, DR, DV, EI).
- **Вложения у сообщения нитки, а не «в чате заказа».** Нитка одна на пару (`@@unique`), и
  в ней живут шаги заказа (DE), пометки занятий (FK) и обычный разговор; правило «тут файл
  можно, тут нельзя» человеку необъяснимо, а в коде это второй набор проверок. ТЗ просит
  мессенджер — он и есть эта нитка.
- **Свой приватный корень** `PRO_CHAT_MEDIA_ROOT` (`/var/www/trientes-private/pro-chats`),
  отдача маршрутом с проверкой стороны нитки. Переиспользовать `ORDER_MEDIA_ROOT` нельзя:
  его калитка — стороны **заказа**, а нитка бывает без заказа вовсе (DN, FK, FL).
  **При переносе на другую машину каталог надо воссоздать.**
- **Тип — по первым байтам** (правило BB), `svg` не в списке. Аудио опознаётся своей
  таблицей (`webm`, `ogg`, `m4a`, `mp3`): расширять общий белый список `extForMime` (AO)
  нельзя — он служит вложениям дел, накладным BI и досье DF, и аудио там не нужно никому.
- **Голос — `MediaRecorder` в браузере**, формат какой даст устройство; длительность не
  проверяем (`ffprobe` нет — правило BB), предел честно в байтах. Нет записи или
  геолокации — кнопки нет вовсе (правило BI); что умеет браузер, спрашиваем
  `useSyncExternalStore`, а не при отрисовке (дефект гидратации BY).
- **Видео нет честно, дословно решение DE:** приватную отдачу делает Node-процесс, он
  отдаёт файл целиком, без `Range` (живая проверка: запрос с `Range` получает 200), nginx
  приватного пути не знает по построению.
- **Точка — поля сообщения, а не вложение:** это не файл. «Моё место сейчас» по разрешению
  в момент нажатия: координат человека мы не храним (BG), здесь он отправляет их сам.
  Показ — числа и кнопка «Открыть на карте» (`?at=`, приём CD): MapLibre в каждом
  сообщении — вес, которого разговор не стоит. (0,0) точкой не считается.
- **У записи один автор** (`src/lib/specialists/post-reply.ts`): проверки, транзакция и
  уведомление — в ядре, двери две (серверное действие и маршрут с файлами). **Вложения
  действие не принимает вовсе**: оно вызывается прямым запросом (дыра BA), и список имён
  из браузера означал бы «припиши вот эти файлы». Отказ ядра (блокировка, потолок)
  **стирает только что записанные файлы** — живая проверка: на диске осталось ровно три
  файла из восьми попыток, сирот нет.
- **Сообщение из одного вложения законно**, текст обязателен только когда нет ни файла, ни
  точки. Порядок силы прежний: блокировка старше потолков, потолки старше формы (BG) —
  накрыто тестом.
- **Потолки:** 4 вложения на сообщение, 8 МБ файл, 6 МБ голос, 40 файлов в сутки на
  человека (Redis; нет Redis — потолка нет, но **дверь не запираем**, правило AR).
- **Уборка и выгрузка:** каталог нитки уходит при удалении учётной записи (реестр FG,
  живая проверка — каталог стёрт), вложения в выгрузке — **адресами**, а не именами: имя в
  файле выгрузки ничего не открывает.
- **Два дефекта, найденных измерением, а не глазом, оба старше слайса:** список разговоров
  на 280 px ехал вбок на 211 px — у голого `grid` ячейка получает ширину по содержимому и
  ниже `min-content` не сжимается (лечится `grid-cols-1`, то есть `minmax(0, 1fr)`), плюс
  вложенному ряду имени нужен свой `min-w-0`, иначе `truncate` внутри не работает вовсе.
  Прежний e2e этого не ловил, потому что **в списке не было ни одной нитки** (дословно
  находка CC: пустой раздел мерить бессмысленно) — теперь посев заводит нитку с длинным
  именем файла и точкой.
- **Найдено глазом на снимке:** шесть кнопок в столбик съедали экран телефона — ряд стал
  сеткой в два столбца **с телефона** (та же жалоба и то же лечение, что в CV).
- **Русские слова:** «голосовое сообщение» (never «голосовая заметка» — одна вещь одно имя,
  болезнь BQ), «моё место» (never «местоположение», как в CD и BZ), «вложение» (как в AO).
  Пары добавлены в глоссарий `scripts/translate-messages.ts`; освежить уже переведённую
  строку можно только удалив ключ из локалей (находка BQ).
- **Живой прогон 11 декабря** (временные мастер, заказчик и посторонний —
  `scripts/fp-live-seed.ts` / `fp-live-clean.ts`, всё убрано за собой; запросы снаружи
  через живой домен, экран настоящим браузером на 280/320/390 px по-русски): фото с
  текстом и пачка «голосовое + документ» приняты; svg под видом png — `bad_type`, 9 МБ —
  `too_large`, пять файлов — `too_many`, чужая нитка — 404, без сеанса — 401, пустое
  сообщение — `empty`; отдача своей стороне дала файл **байт в байт**, второй стороне —
  200, постороннему — 404, анониму — 401, имя с выходом из каталога — 400, чужое имя файла
  в своём сообщении — 404; закрытая собеседником нитка файл не приняла и сирот не
  оставила; отозванное сообщение вложений не отдаёт (404); точка отправлена из браузера с
  разрешением на геолокацию и показала координаты и «Открыть на карте»; в нитке видно фото
  (отрисовано маршрутом, 2×2), проигрыватель голоса и документ ссылкой с размером; превью
  списка — «Место на карте» словами; выгрузка данных отдала вложения адресами; удаление
  учётной записи унесло нитку каскадом и **стёрло каталог вложений**; ошибок страницы нет,
  `tests/e2e/cabinet-no-hscroll.spec.ts` зелёный на 280/320/390 px, 377 файлов тестов и
  4967 проверок зелёные, `tsc --noEmit` чист.
- **Воркер не перезапускался намеренно:** обходом импортов (172 файла) проверено, что ни
  `specialists/chat-media*`, ни `post-reply.ts`, ни `account/*` он не достаёт.
- **Чего в слайсе нет намеренно:** **звонков** — вебсокетов в проекте нет ни одного
  (решение BP), сигналинг опросом раз в 15 секунд даёт соединение через минуту, а без
  своего TURN часть звонков не состоится вовсе: кнопка «позвонить», которая иногда не
  звонит, хуже её отсутствия (правило BI); нужен TURN-сервер и слово владельца. Нет также
  видео (см. выше), технадзора в чате при оценке ниже 80 % (кто он и кто платит — открытый
  вопрос самого ТЗ, записано в DE), третьей стороны (админ или прораб компании) в чате
  заказа, субтитров и расшифровки голоса (своего распознавания речи в проекте нет),
  жалобы правообладателя на вложение (EK про **публичное** медиа, а приватное вложение
  публичным не является — как вложения дел AO, накладные BI и досье DF).

## Документация по интеграции внешних сервисов (10.12.2026)

Не слайс и не код: просьба владельца «собрать документацию по интеграции к платформе
внешних сервисов». Сайт не менялся, сборка и перезапуск не требовались.

- **Где:** `docs/integration/trientes-external-integration.ru.md` (главный, 13 стр.) и
  `…en.md` — для внешних разработчиков; PDF обоих плюс инструмент сборки —
  `/home/dv/trientes-artifacts/integration-20261210/`. Пересобрать:
  `node scripts/md2pdf.mjs <in.md> <out.pdf> "<колонтитул>"` (свой разбор Markdown →
  Chromium; pandoc и libreoffice на машине нет — приём выгрузки 29.11, добавлены блоки
  кода и экранированный `\|` в ячейках).
- **Главное решение документа: названо, что является договором, а что нет.** Контракт —
  только `GET /api/public/v1/*` (без ключа) и `/api/merchant/v1/*` (ключ `Bearer`), плюс
  три машинных формата (GS1 Digital Link, schema.org, подписанные вебхуки). Остальные
  `/api/*` — внутренние двери фронта (фид карты, карточка предприятия, поиск, графики):
  они открыты, но меняются вместе с интерфейсом, и обещать их внешнему сервису значило бы
  связать себе руки на ровном месте. `robots.txt` закрывает `/api/` целиком.
- **Тринадцать разделов покрывают все двери наружу, а не только API:** публичное чтение
  паспортов; ключи предприятия (чеки, сводка, события, номенклатура); запись (цены,
  остатки, заявка на продажу) с полным перечнем кодов отказа; вебхуки с подписью и
  правилом аудитории; GS1/schema.org/бейдж/sitemap; дверь «для проектов» (письмо с
  домена, DKIM); приём платежей `pay.trientes.com`; формы заявок; **правила обхода сайта**
  (robots + пределы nginx 30/мин и 2500/сутки по адресу); сводка пределов; и раздел «чего
  нет — прямо».
- **Раздел «чего нет» писался по коду, а не по памяти:** записи паспорта, чеков,
  транзита, доставки; песочницы и SDK; формата DPP ЕС; блокчейна; логистики, страхования,
  лабораторий, рассрочки, таможни; оплаты по позиции и событий об оплате; чата по API;
  платных тарифов. Это то же обещание, что уже дано на портале `/{locale}/developers` —
  документ его не расширяет, а сводит с остальными дверями.
- **Проверено живыми запросами 10.12.2026** (а не пересказом кода): поиск и паспорт
  (`?q=`, `?kind=`, `?country=`, `?format=jsonld`), заголовки частоты и CORS, `401
  missing_key` у мерчантского API, `404` у GS1 на чужой штрихкод, `/api/health`, живой
  `robots.txt` и живая конфигурация пределов nginx. Коды отказов и пределы выписаны из
  самих модулей (`offers-rules.ts`, `warehouse/rules.ts`, `merchant-api/keys.ts`,
  `public-api/rate.ts`, `automation/webhooks.ts`).
- **Состояние, названное в самом документе честно:** в проде 7 опубликованных паспортов
  (все — Sangita), 3 залистованных предприятия и **ноль выданных ключей API и ноль
  адресов оповещений** — машинерия построена и проверена живыми прогонами, но первый
  внешний сервис ещё не подключён.
- **Найдено при сборке и записано, не чинилось:** отбора по рубрике в публичном API нет
  (маршрут не передаёт `rubric` в `readCatalog`), хотя в ответе `rubric_id` есть — в
  документе это сказано словами.
- **Ждёт решения владельца:** выкладывать ли документ страницей на сайте (сейчас наружу
  смотрит только портал `/developers` — краткая версия на двенадцати языках) и кому
  отдавать PDF; переводить ли документ на остальные десять языков (портал переведён, этот
  документ — только ru/en).

## Починка FM — закрытая торговля на своём обмене перестала быть тишиной

Шипнуто 2026-12-10, следом за FL. Спеки нет: разбор ночного отчёта по порядку. Ни одной
новой возможности — одно место, где прод молчал о состоянии чужой стороны, и одно, где
цена жила дольше своего подтверждения.

**По порядку работ разбора `2026-12-10-yoga-journey-gap-analysis.md` осталась только
оплата записи (пункт 6), и она по-прежнему блокирована снаружи:** живая проверка
10 декабря — у `pay.trientes.com` есть `/cabinet/api/register/terms` (200, 20 монет), а
`/api/payments`, `/api/invoice`, `/api/openapi.json`, `/docs` отвечают 404. Задание на
сводную ручку объёмов (`/home/dv/tasks/dex-bulk-24h-volume-task.md`, 5 декабря) у dex-03
тоже ещё не исполнено. Поэтому очередь дошла до разбора отчёта.

- **Обмен закрыл TAL** (`open: false` у монеты; **тикер при этом открыт** — так в живом
  реестре, запись «и у её тикера» здесь была неверной, разбор FN ниже). Это состояние
  чужой стороны, **не наш дефект** — но наш
  дефект был в том, что мы об этом молчали: код `pair_not_found` был один у монеты,
  которой на обмене нет вовсе (норма для большинства карточек), и у монеты, торговлю
  которой закрыли. Прогон писал «8 written, 0 failed», строка рынка карточки Taler не
  обновлялась двенадцать часов, цена 11 753,10 $ стояла крупным числом, а поломку нашёл
  ночной отчёт по **ветхой строке рынка** — косвенно и через полдня.
- **`coin_closed` — свой код** (`src/lib/trientes-dex.ts`, `coin-card-dex-market.ts`):
  «монеты у нас нет» и «торговлю закрыли» — разные ответы обмена, и второй означает, что
  рынок был и пропал (дословно урок AV: догадка о чужих данных обязана падать громко и в
  отчёте, а не в логе).
- **Прогон считает такие монеты своим счётчиком `closed`, а не `failed`:** это ответ
  обмена, а не сбой чтения (приём `unsupported` у выпуска в слайсе Y), — но и не тишина:
  число стоит в строке лога, а строка рынка помечается `checkError: "coin_closed"`.
- **Цену такой строки стираем** (`priceUsd`, `volumeUsd24h`, `change24h` → `null`,
  `confirmedAt: null`): обмен **ответил** и сказал «не торгуем», то есть рынка сейчас нет;
  сохранять цену правило слайса C разрешает только при `exchange_unreachable`, когда мы не
  знаем ответа вовсе. `checkedAt` при этом ставится — проверка состоялась, и по свежести
  прогона такую беду не поймать (её ловит новая строка отчёта).
- **Свежесть индекса стала одним правилом на проект** (`src/lib/coin-card-index-age.ts`,
  `INDEX_FRESH_MS = 6 ч`): его читает и основной список главной (своя копия числа из
  `pinned-coins.ts` убрана — болезнь AU), и шапка карточки. Цена, которой никто не
  подтверждал полдня, подписана «последняя известная» и приглушена: правило «сбой не
  стирает прежние числа» верно, пока рядом стоит штамп, но тот же шрифт, что у живой цены,
  выдавал бы её за сегодняшнюю. Штамп из будущего ветхим не считается (приём AZ).
- **Подпись «пара в строке — источник нашей цены»** у разбивки объёма показывается только
  когда в строке есть цена: иначе она спорит с таблицей над ней (правило CV «один факт —
  одно место»). Сами числа объёма остаются: сделки за сутки были, и это факт.
- **Ночной отчёт называет закрытые монеты по именам** («Наш обмен закрыл торговлю: TAL —
  цены у этих карточек нет»): безымянная строка не говорит, чью карточку смотреть.
- **Фикстура закрытой монеты — снимок живой сети** 10 декабря (`TICKERS_V3_CLOSED`,
  `COINS_V3_CLOSED`, `PAIRS_V3_CLOSED`), а не собранный руками хекс.
- **Живой прогон 10 декабря:** прогон дал `8 written, 0 failed, 1 closed
  {"coin_closed":1}`; строка `TAL/USDT` — без цены, с кодом и без подтверждения, остальные
  восемь пар обмена пишутся как раньше; карточка Taler показывает «последняя известная
  цена, с тех пор никто её не подтверждал · 2026-12-10 09:20 UTC» и «ТОРГОВЛЯ ЭТОЙ МОНЕТОЙ
  ЗДЕСЬ ЗАКРЫТА», противоречащая подпись исчезла; живые карточки (Bitcoin, Polkadot) не
  изменились, у Polkadot строка обмена по-прежнему «ПОДТВЕРЖДЕНО» с ценой; Taler ушёл из
  основного списка главной по правилу шести часов; отчёт сказал «Прогоны: все 14 свежие»;
  прокрутки вбок нет на 390 px. 373 файла тестов и 4919 проверок зелёные.
- **Попутно:** веб после `pm2 restart --update-env` снова подтянул лимит памяти 300 МБ из
  окружения — перезапущен через `env -u max_memory_restart pm2 start ecosystem.config.js
  --only trientes-web` (болезнь записана в памяти `project_trientes_pm2_env_memory_limit`),
  лимит снова 1 ГБ.
- **Ждёт решения владельца, не кода:** закрытие TAL на обмене — намеренное ли это
  действие. Пока оно стоит, у карточки Taler нет живой цены, а значит нет капитализации в
  списке и строки в основном списке главной; открывать торговлю обратно или оставить как
  есть — его решение. Остальные долги прежние: ручка счёта у службы оплаты (пункт 6
  порядка), сводная ручка объёмов у dex-03, запас CoinPaprika, потолок рассылки акций,
  спор цены у Neutron.

## Разбор FN — почему Taler закрыт на обмене, и два разных выключателя

Шипнуто 2026-12-11. Спеки нет: прямая просьба владельца «выясни, почему Талер закрыт и
выкинут из торгов». Ответ целиком получен чтением живой цепи и живой страницы обмена —
доступа к машинам обмена у нас по-прежнему нет (SSH до `rpc1`/`rpc2` отвечает таймаутом,
проверено снова).

**Что произошло, с точностью до блока.** В реестре обмена закрыли **монету** TAL
(`coin.open = false`, монета номер 9 — TAL в сети Taler, мост `talerBridge`). Бинарный
поиск по истории цепи: последний блок с открытой монетой — **916111, 2026-12-10 06:28:42
UTC**, первый с закрытой — **916112, 06:28:48 UTC**. Между ними в целом реестре изменился
**один байт**: 819-й в ответе `SwapApi_coins`, `0x01 → 0x00`; тикеры и пары — байт в байт
те же. То есть это не поломка и не побочный эффект, а одно нажатие.

**Кто нажал.** В закрывающем блоке один подписанный экстринсик, подпись Sr25519 от
`trnsj98M58MyvTKa5GyKMR81EozjD1aX1xbssJbPVkoWKM6gY` (SS58 215, префикс Trientes), вызов
`13 00` с полезной частью `d4 15 09 00`. Смысл последних двух байт доказан живым
сравнением, а не догадкой: **тот же** счёт в 14:00 того же дня послал `d4 15 0c 01`,
`d4 15 0d 01`, `d4 15 0e 01` — и в реестре разом **открылись** монеты 12 (BNB), 13
(USDT.bnb) и 14 (USDC.bnb), закрытые днём ранее. Значит `<id> <флаг>`, и это рабочий
выключатель оператора: монеты закрывают и открывают на время работ с мостом. BNB-троицу
открыли обратно за сутки, TAL оставили закрытым.

**Сеть Taler тут ни при чём, и это проверено, а не предположено:** `node.taler.uno`
отвечает, 14 узлов, не синхронизируется, блоки идут (два блока за 14 с), финализация в
двух блоках от головы, рантайм `taler/12 tx 2`. За тридцать суток до 10 декабря монета
стояла открытой непрерывно (обход истории шагом 12 ч).

**Актив при этом торгуют — обёрткой.** Тикер TAL открыт, пара `TAL/USDT` в реестре на
месте, и живая страница обмена `#/swap/USDT.ethereum-TAL.trientes` показывает стакан
`TTAL/USDT` «ИЗ ЦЕПИ · РАБОТАЕТ»: середина **11 641,8 USDT**, 11 583,6 / 11 700 по
сторонам, запас до 1 113 442 USDT. В списке монет настоящего TAL больше нет вовсе (у DOT
стоит «2 сети», у TAL — только `tTAL · Trientes`), а адрес `#/swap/USDT-TAL` молча
уезжает на BTC. Сам рантайм на малых суммах котирует и монету 9, и монету 27 (`tTAL`) —
`SwapApi_quote` считает по тикеру и флага `open` не спрашивает; флаг решает, примут ли
заявку, а не посчитают ли цену.

**Почему цена всё равно не возвращается в карточку.** Из `tTAL` единственный выход —
обмен `tTAL → TAL` (так написано и на самой странице обмена), а это ровно закрытая
монета: внести настоящий TAL нельзя, вывести нельзя. Цена односторонней обёртки ценой
монеты не является, поэтому решение FM — строка рынка без цены — остаётся, и в этом
смысле прод говорит правду.

**Что в коде изменилось: выключателя два, и кода стало два.** `coin_closed` — закрыта
монета в её сети (ввод и вывод), `asset_closed` — закрыт сам тикер, то есть актив не
торгуют ни в какой обёртке. Тикер спрашивается первым (`tickerOpen`), оба кода стирают
цену (купить настоящую монету нельзя ни при том, ни при другом), оба считаются счётчиком
`closed`, а ночной отчёт называет беду **словами**, а не кодом: «TAL — закрыт ввод и
вывод в её сети», «EURE — актив закрыт, не торгуют вовсе». Один код на два выключателя
говорил бы про TAL то, что верно только для EURE.

**Попутно исправлены две неверные записи FM.** Там стояло «`open: false` у монеты и у её
тикера» — тикер открыт. И EURE там назван закрытым наравне с TAL, а живая история
показала другое: тикера EURE в реестре **не было вовсе** до 10 декабря 07:40 — его завёл
тот же счёт через 72 минуты после закрытия TAL, и завёл **сразу закрытым**. Это не
«закрыли торговлю», а «ещё не открывали»; наш реестр их не различает, но карточки EURE у
нас нет, так что на экран это не выходит.

**Фикстура тестов — тот же живой снимок 10 декабря**, и она держит оба состояния разом: у
TAL закрыта монета при открытом тикере, у EURE закрыты и тикер, и монета. Своего хекса
руками не собирали.

**Ждёт владельца, не кода:** спросить оператора обмена (dex-03), намеренно ли TAL
оставлен закрытым и когда открывать — причина на их стороне нам не видна ни одним
чтением. Пока он закрыт, у карточки Taler нет живой цены, а значит нет капитализации и
строки в основном списке главной.

## Уборка FO — долги под ноль: имена стран, служебная почта, очередь в отчёте, дверь перезапуска

Шипнуто 2026-12-11. Спеки нет: просьба владельца «выполняй всё по очереди, все грехи, закрой
под ноль». Ни одной новой возможности — восемь мест, где прод либо показывал неправду, либо
молчал о себе, либо копил мусор. Два долга закрылись доказательством, а не кодом.

**Имена стран расходились у сервера и у браузера — и это была ошибка #418, висевшая долгом
с EP и ER.** Диагноз снят не глазом: прод-страница правки паспорта сравнена с её же серверным
HTML по текстовым узлам (`fetch` той же страницы + обход `TreeWalker`), и расхождение нашлось
дословно — сервер пишет «Фолклендские о-ва», браузер «Фолклендские (Мальвинские) о-ва»;
сервер «Гонконг (САР)», браузер «Гонконг». Причина: `Intl.DisplayNames` в **клиентских**
компонентах, а у Node и у браузера свои версии ICU. Для React это расхождение текста при
гидратации, для человека — два разных имени одной страны на одном экране (слайс EI чинил это
словами, не зная причины). Теперь имя считает **сервер** (`src/lib/country-label.ts`,
`CountryNamesProvider` в раскладке локали, хук `useCountryName()`), у значения один автор
(правило BI), и шесть клиентских компонентов (поля паспорта, выбор стран, оптовый прайс и его
витрина, страновые условия, профили стран, «где есть рядом») переведены на него; пять
серверных мест тоже зовут общую `countryLabel`, чтобы второго расчёта не осталось вовсе.
**Код вне реестра показывается как есть:** ICU отвечает на `ZZ` заполнителем «Неизвестный
регион», а такая строка в карточке не говорит человеку ничего и мешает увидеть, что в базе
мусор. Граница — `tests/country-names.test.ts`: региональный `Intl.DisplayNames` в файле с
`"use client"` не компилируется мимо. Живая проверка после выкладки: #418 нет, расхождений
текста нет (остались только кнопки «Сканировать» и «Диктовать», появляющиеся после
монтирования — это не расхождение), имена одни.

**Ящик заявок копил служебную почту.** Правило CI «письмо без доказанного домена остаётся
непрочитанным» верно для человека и неверно для машины: за отчётом DMARC человека нет вовсе,
заявкой он не станет никогда, а копится и через месяц упирается в `MAX_FETCH`, вытесняя
настоящие письма. Теперь `serviceMailKind` (`src/lib/claims/service-mail.ts`) узнаёт отчёт
DMARC, отбивку, автоответ и TLS-RPT, и такое письмо уходит в архив со своей причиной
(`service_dmarc_report` в логе прогона — «ящик копит отчёты» и «кто-то бомбит отбивками»
разные беды). Правило **узкое нарочно**: ошибка «оставить» стоит одной непрочитанной строки,
ошибка «убрать» — потерянной заявки, поэтому по адресу `postmaster@` не судим вовсе (с него
пишет живой человек проекта), а тема отчёта проверяется всеми тремя кусками RFC 7489
(`Report domain:` + `Submitter:` + `Report-ID:`): одного слова «report» в теме мало. Проверка
стоит **до** доказательства домена: у отчёта DMARC подпись как раз есть, он приходит с домена
Google. Живая проверка на всех 18 письмах архива: 7 настоящих отчётов узнаны, 11 остальных
(наши письма, пробное, приветственное) не тронуты; настоящий отчёт, положенный в INBOX,
прогон убрал (`1 read, service_dmarc_report: 1`), а обычное письмо осталось непрочитанным
(`no_proof`) — поведение CI не сломано.
**Запись CI о «2–4 отчётах в сутки» была догадкой:** живой ящик за девять дней после включения
не получил ни одного (последние отчёты — 9 и 18 ноября), то есть беда ещё не наступила, а
дверь к ней закрыта.

**Ночной отчёт говорил «ждут модерации: ничего» при живой просроченной заявке.** Он считал
карточки монет и точки — и **не считал предприятия вовсе**, поэтому заявка предприятия
(`KUKU`, PENDING) висела незамеченной, а дело по ней уже просрочено. Теперь главное число —
**открытые дела** (`ComplianceCase`): они покрывают все типы заявок разом, то есть новый тип
не выпадет из отчёта молча (мотив AT: «очередь обещает всё, что ждёт решения»), а просрочка
стоит своей строкой — «дела 3» о нарушенном сроке не говорит.

**Громкая строка расхода чужих служб каждую ночь была ложной тревогой.** У службы без
месячного запаса (CoinGecko, Coinlore, DefiLlama) громкость считалась сравнением **суммы фона
и страниц** с месячной долей фона — то есть дневной всплеск посетителей выглядел как
перерасход прогонов (ровно то, от чего предостерегает BL: два счётчика и два окна, путать
нельзя). У такой службы запаса нет вовсе, ограничена только частота, и беда у неё одна и
наблюдаемая: **фон выбрал свою суточную долю**, то есть прогоны начали отставать. Это и
печатаем (`VERDICT_LOUD_DAY_SHARE = 0.9`); `budgetVerdict` принимает теперь разбивку расхода,
а не одно число. Живой отчёт после правки: «запасы в норме» — и это правда по всем четырём
службам.

**Дверь перезапуска стала одна** — `scripts/pm2-restart.sh`: сверяет живой лимит памяти с
`ecosystem.config.js` (сошёлся — обычный `restart`, разошёлся — пересоздаёт процесс из файла с
вычищенной переменной) и **отказывается поднимать веб без `.next/BUILD_ID`**. Второе я добавил
не из осторожности, а потому что сам в это упал: перезапустил веб **до** проверки кода сборки,
`npm run build` упал на типизации и оставил `.next` без `BUILD_ID` — прод отдавал 502 четыре
минуты. Ловушка записана в EW, и память человека её не удержала; теперь держит скрипт.
Рецидив лимита замечает сам отчёт (`src/lib/health-pm2.ts`): живой лимит против конфига,
строка — только при расхождении, с числами и с дверью починки; pm2 не ответил — так и сказано
(«не проверяли», а не «в согласии», правило BJ).

**Отбор по рубрике в публичном API.** Слайс EM отдавал `rubric_id` и отбора по нему не делал,
хотя собственный комментарий обещал «отдельный ключ» — то есть документация обещала больше,
чем код (найдено при сборке справочника интеграции 10 декабря и записано там же как «не
чинилось»). Теперь `?rubric=` работает **тем же** правилом, что на сайте: раздел — все его
направления, направление — себя, стиль — паспорта направления с этим стилем; выдуманный ключ
отбором не считается (правило DC). Живая проверка: `fitness` → 1, раздел `sport` → 1,
`yoga` → 0, `nonsense` → все 9. Справочник интеграции (ru/en) исправлен.

**Два долга закрыты доказательством, а не кодом.**
- **«Спор цены у Neutron» спором не был.** Живой замер: Gate отвечает `currency NTRN is
  delisted`, MEXC символа не знает, DefiLlama не знает ни одного ключа NTRN, а пара
  `NTRNUSDT` на Binance **замершая** — окно закрылось 19 ноября (529 часов назад), `count`
  ровно 4001 (та же подпись, что у `ACA/USDT` в AV), статус символа `BREAK`. Охранник
  `dropFrozen` выбрасывает её верно, живых пар нет ни одной, и карточка без рынка — верное
  состояние, а не дефект. Из посева не снимаем: факты сети у неё читаются, а «только
  карточка» — законная страница (слайс V).
- **«Запас CoinPaprika исчерпан» — запись, устаревшая с 1 декабря.** Живой счёт 11 декабря:
  4756 из 16000 за месяц, прогноз 13403, в отчёт не идёт. Платных тарифов по-прежнему не
  берём (решение BL), и стены больше нет: её убрали предел дозаказа (CY) и перенос чисел
  бирж на CoinGecko (CZ).
- **DefiLlama с нулём вызовов за месяц — честный ноль, а не мёртвый код:** запасная опора
  спрашивается только у карточек с ветхой опорой, а их сейчас одна (Taler, у которого строки
  `Coin` нет по замыслу). Починка AU («свои цены карточным монетам») работает.

**Уборка:** три показа `/share` сняты (prototype 3 декабря, class 6 декабря, yoga 10 декабря
— все согласованы, копии в артефактах, и за всё время логов их **не открывал никто, кроме
самого сервера**); остался один — `pay` от 10 декабря, его владелец ещё не смотрел.

**Что осталось и почему** (проверено, а не по памяти): оплата по позиции — у
`pay.trientes.com` есть только регистрация магазина и ссылка магазина, `/api/payments` и
`/api/invoice` отвечают 404; сводная ручка суточных объёмов — задание у dex-03 с 5 декабря,
не исполнено; блокчейн, аукцион и шлюз связи Taler ID — чужие службы. Решения владельца:
открывать ли TAL на обмене (пока закрыт, у карточки нет живой цены и строки в основном
списке), машинный перевод содержимого, умолчания доступа продавцов и видимости остатков,
потолок рассылки акций, экономика ядра и страны запуска, шесть решений йога-прототипа —
и **живая заявка предприятия KUKU, ждущая решения в очереди**.

**Названо, но не чинилось** (нужно решение, а не код): семь опубликованных паспортов услуг
Sangita стоят без продавца — предложения ушли с удалённой заявкой `biotecbank` (уборка AU), и
вернуть их можно одним прогоном посева, но цена — обещание студии, а не наше; главная
страница отдаёт **3 МБ** HTML, потому что словарь переводов (800 КБ у ru) вшивается в разметку
целиком — это отдельная работа по весу страницы, а не починка одного места.

## Слайс FX — порядок создания паспорта: чьё это, одна ось, четыре этапа

Шипнуто 2026-12-12. Спека `docs/superpowers/specs/2026-12-12-wpp-wizard-order-design.md`,
прототип `/home/dv/trientes-artifacts/prototype-20261212-passport/` (согласован владельцем
голосом: «да, отлично, начинай работать»). Жалоба дословно: «в категориях сразу же
появляется йога, фитнес, пилатес, бокс, программирование… потом продукты питания, напитки,
одежда, дом и сад — это всё неактивно, вообще нифига неактивно» и «первое: он добавляет
продукцию своего предприятия или оформляет паспорт чужой продукции — вот этот вопрос нужно
задавать изначально».

- **Живые адреса:** `/{locale}/cabinet/companies/[id]/products/new` (тот же адрес, новый
  порядок экранов), `?draft=` и `?sell=` работают как прежде.
- **Миграции нет:** слайс не заводит ни одной колонки. `own` («чьё это») в базу **не
  пишется** — это свойство пути, а не вещи: паспорт принадлежит миру (BB), а права
  производителя доказывает заявка `ProductClaim` со своими доказательствами (FC).
- **Что было неверно — пять вещей, все проверены живым прогоном.** Полоса рисовала **все
  десять шагов кнопками**, и `needsPassport` гасил шесть **без единого слова** (дефект
  класса BG/BF — владелец перечислил эти десять пунктов дословно); на шаге «Категория»
  подряд шли **две разные оси**, вторая без заголовка (13 направлений справочника DX и 13
  групп каталога), причём товарных направлений нет вовсе (решение FW), то есть лавке
  верхняя половина экрана не нужна ни одной строкой; `emptyProduct` ставил `category:
  "other"`, и шаг проходился насквозь с самой бесполезной группой; вопроса «чьё это» не
  было, а первый шаг просил искать штрихкод; «Тип позиции» — наша внутренняя ось — стоял
  третьим, раньше, чем человек сказал, что он заводит.
- **Первый вопрос — чьё это.** `mine` — паспорт с нуля, поиска чужого не предлагаем вовсе;
  `resale` — сперва поиск в облаке, нашли → **6 шагов вместо 13** (живой прогон: «Шаг 3 из
  6» сразу на «Где продаётся»). **Заявку производителя автоматически не подаём:** форма FC
  просит номер товарного знака, ведомство и адрес реестра, а пустая заявка у модератора —
  работа, которой он не заслужил; на финальном экране у `mine` стоит кнопка «Подтвердить,
  что это ваш бренд».
- **Мастер знает род занятий** (`kindsForBusiness` в `src/lib/products/kind-order.ts`,
  реестр в коде, как виды заведения BN и типы DG): лавка первыми видит «Физические товары»
  и «Услугу», студия — «Занятие» и «Абонемент», остальное за строкой «Другое».
  **Это подсказка, а не калитка** (fail-open): ни один тип не теряется, незнакомый род
  занятий получает общий порядок — иначе род, о котором мы не подумали, отнимал бы у
  продавца то, что он продаёт. Накрыто тестом «ни один тип не теряется и не показывается
  дважды».
- **Одна ось на экране** (`axisFor`): занятие и абонемент — направление › стиль, прочее —
  группа каталога. Две оси разом не показываются **никогда**. Живой прогон: у лавки на
  шаге выбора йоги нет вовсе (`yogaVisible: 0`), у студии нет групп (`foodTile: 0`).
  Умолчание `category` снято — пока не выбрали, выбранной плитки нет.
- **Порядок наполнения — как человек рассказывает о вещи:** `photos → name → desc → attrs
  → voice`. Фото первым (его делают телефоном у полки, и оно же обложка L1), озвучка после
  описания (читать ей нечего, пока текста нет). **Строка паспорта заводится на шаге
  «Название»** — `createProduct` отверг бы её без имени; фото, набранные раньше, уходят в
  тот же `productPayload`.
- **Четыре этапа вместо десяти кнопок** (`WIZARD_PHASES`, `phaseProgress`): прогресс
  показывает этап, а не обещает нажатие. Серых кнопок-обманок больше нет; «Продолжить»
  по-прежнему никогда не гаснет молча (семь кодов отказа своими словами).
- **Чего в мастере больше нет:** шаг «Участники» (нужен единицам, дверь к ним есть в форме
  паспорта ED и в рабочем пространстве FF); «Политика» — только когда у предприятия **два
  и больше** своих шаблонов (выбор из одного переключать нечем, правило DY), иначе цепочку
  считает сервер и на шаге проверки стоит строка, какая политика применилась; гарантия,
  таможня, ссылки бренда и происхождение ушли в форму паспорта — до публикации они не
  нужны ни одному правилу. **Группы ограничений (EH) остались:** они держат публикацию.
- **Проверка отделена от подписи:** `check` — карточка глазами покупателя, уровень полноты
  и ИИ-проверка; `finish` — окно согласия. Одним экраном это читалось как «подпишите то,
  что внизу».
- **Пять дефектов, которые поймал только живой прогон, все починены:** «Шаг 1 из 1» на
  первом экране (пока не ответили, пути ещё нет — счётчик не печатаем); заголовок
  «Направление» над плитками групп каталога (подпись-ложь, правило AI — теперь заголовок
  зависит от оси); **озвучка черновика висела «Собираем главы…» вечно** — `gateFor` в
  `product-audio.ts` искал паспорт среди `VISIBLE_PRODUCT`, то есть **только
  опубликованный**, и шаг озвучки в мастере не мог работать по построению (теперь черновик
  тоже озвучивается, право решает `editKind`, а отказ называется словами); на шаге
  предпросмотра кнопка обещала «Сохранить и продолжить», хотя шаг ничего не меняет (теперь
  поля правят ровно четыре шага); под заголовком «Направление» стояла вторая подпись
  «Рубрика занятия» — одна вещь двумя именами (болезнь BQ).
- **Живой прогон 12 декабря** (временные лавка и студия одного владельца, точка, полка и
  чужой опубликованный паспорт — `scripts/fx-live-seed.ts` / `fx-live-clean.ts`, всё
  убрано за собой; настоящий браузер с настоящим сеансом, 390 px по-русски через живой
  домен): путь «своё» прошёл все двенадцать шагов до окна публикации (черновик завёлся на
  шаге имени, «Черновик сохранён», уровень честно сказал «до L1 не хватает: хотя бы одно
  фото», потому что фото я пропустил кнопкой); студия озвучки собрала главу «Что это» с
  голосами и подачей; путь «продаю чужое» нашёл паспорт по штрихкоду и привёл на «Где
  продаётся» шагом 3 из 6; у студии первыми стоят занятие и абонемент, а групп каталога
  нет; горизонтальной прокрутки нет на 280/320/390 px
  (`tests/e2e/cabinet-no-hscroll.spec.ts` зелёный), 392 файла тестов и 5122 проверки
  зелёные.
- **Чего в слайсе нет намеренно:** товарного дерева рубрик и маппинга в GS1 GPC/UNSPSC
  (решение FW не отменяется — это отдельная большая работа); второй двери к созданию
  (правило BW); правки чужого паспорта в мастере (решение DK); оплаты по позиции; своего
  экрана «участники» где-либо ещё (он уже есть в двух местах).

## Слайс FY — карточка позиции: ящики вместо ленты

Шипнуто 2026-12-13. Спека `docs/superpowers/specs/2026-12-13-product-card-front-and-payment-design.md`,
прототип `/home/dv/trientes-artifacts/prototype-20261213-card/` (вариант **A · Ящики**
согласован владельцем голосом: «реализуем этот вариант… он хороший, мне понравился»).
Первый из двух слайсов согласованного прототипа; второй — оплата записи.

- **Замер живой карточки `hatha-yoga` до правки:** 3664 px страницы и **2883 px самой
  карточки** на экране 390 — девять экранов прокрутки. Описание лежало пятым блоком,
  карта «где есть рядом» стояла развёрнутой выше него, запись — седьмым. После слайса
  те же числа: **2218 и 1437** (карточка ровно вдвое короче; остаток страницы — подвал
  сайта).
- **Живые адреса:** `/{locale}/product/[slug]` — баннер и цена на месте, всё остальное в
  ящиках; якоря прежние (`#schedule`, `#where-to-buy`, `#reviews`, `#nearby`, плюс новые
  `#overview`, `#specs`, `#ask`, `#docs`, `#service`).
- **Миграции нет:** слайс не заводит ни одного поля.
- **Ящик — нативный `<details>`**, а не состояние React: содержимое остаётся в разметке
  (его видит поисковик и находит поиск по странице), раскрытие работает без JavaScript, а
  «открыт ровно один» — надстройка поверх (`BoxGroup`), а не условие существования
  раздела. `toggle` **не всплывает**, поэтому слушается в фазе перехвата.
- **Якорь открывает свой ящик и ведёт к нему.** Свёрнутый `<details>` браузер к себе не
  прокрутит, а ссылка на уже открытый якорь `hashchange` не вызывает — ловится сам клик
  (иначе кнопка «Где купить» второй раз не делала бы ничего, дефект класса BG). Адреса —
  **те же**, что были у разделов: по ним ведут главное действие карточки и ссылки из
  кабинета отзывов, второго набора не заводим.
- **Порядок и отсев — чистая `cardBoxes`** (`src/lib/products/card-boxes.ts`): страница
  отвечает на один вопрос — «есть ли чем наполнить», правило живёт в одном месте (урок BX
  о двух сборках витрины). Про что страница промолчала, считается пустым (fail-closed:
  забытый флаг не должен рисовать пустой раздел), а пустой ящик не рисуется вовсе
  (правило BI). Открыт по умолчанию **«Обзор»**, а не главное действие: кнопка действия
  уже стоит выше и сама открывает нужный ящик (просьба владельца дословно).
- **Расписание и уроки стоят выше «где купить»:** там, где они есть, они и есть главное
  действие, а цена названа строкой расписания.
- **Навигатор уехал внутрь ящика «Где есть рядом»** — это уточнение порядка DS, а не его
  отмена: блок остался, переехало место. Карта раскрывается по нажатию, а не занимает
  пол-экрана у того, кто ещё не решил, идёт ли он.
- **Группы ограничений остались на виду** (ТЗ 12.4, EH): «18+» и «алкоголь» — это
  предупреждение, а не справка, и прятать его за раскрытием нельзя. Там же остались
  плашка отзыва партии (DV) и возрастная заслонка.
- **Пять компонентов потеряли свою `<section id>` и заголовок** (`WhereToBuy`,
  `ReviewsSection`, `Nearby`, `CourseSection`, `ClassSchedule`), `ServiceBlock` потерял
  собственный `<details>`: заголовок теперь даёт ящик, а два элемента с одним `id` на
  странице — дубль. Все шесть используются только на этой странице (проверено обходом).
- **Канал баннера «Обзор» переименован в «Фотографии»:** ящик «Обзор» несёт описание, и
  одна вещь двумя именами — болезнь BQ. Ключ пришлось удалить из двенадцати локалей,
  иначе идемпотентный прогон переводов не освежает изменённую английскую строку (находка
  BQ). Подзаголовок «Описание» внутри ящика «Обзор» убран по той же причине.
- **Новый ящик «Спросить продавца»** (`AskSeller`): та же нитка «покупатель ↔ магазин»
  (BQ), второй модели переписки не заводим. Сессию читает сам — тащить признак «вошёл ли»
  через полдюжины пропсов ради одной кнопки незачем (приём `/ad/[id]`). Свой же магазин
  получает строку словами, а не пустой ящик.
- **Ширина ящиков ограничена 860 px:** на 1100 px строка текста не читается, а
  строки-заголовки разъезжаются.
- **Три дефекта, которые поймал только живой прогон, все починены:** карта осталась **и в
  шапке, и в ящике** — дубль `id` и лишние 450 px (моя же сборка скопировала блок, не
  удалив исходный); подзаголовок «Описание» дублировал имя ящика; `Date.now()` в JSX —
  нечистый вызов в рендере (у двух сертификатов он давал бы два разных «сейчас»), стал
  одним штампом на отрисовку.
- **Живой прогон 13 декабря** (временные владелец, предприятие с залом, занятие с тремя
  живыми занятиями и товар со свойствами, сеткой, гарантией, сертификатом и HS-кодом —
  `scripts/fy-live-seed.ts` / `fy-live-clean.ts`, всё убрано за собой; настоящий браузер,
  280/320/390 и 1280 px по-русски): у занятия восемь ящиков, открыт «Обзор» с описанием
  внутри; «Записаться» ведёт на `#schedule`, открывает его и **закрывает остальные**;
  нажатие на «Характеристики» закрывает расписание; `#reviews` в адресе открывает отзывы;
  у товара ящик «Характеристики» несёт свойства, размерную сетку и гарантию, а
  «Документы и соответствие» — сертификат CE и таможенный код; горизонтальной прокрутки
  нет на 280/320/390 px, ошибок страницы нет.
- **Граница:** `tests/card-boxes.test.ts` (порядок, отсев по типу, незнакомый тип,
  умолчание открытого) и `tests/e2e/product-no-hscroll.spec.ts` — в него добавлены
  **раскрытые** ящики по якорям: свёрнутый ящик это одна строка, и прокрутку в нём не
  поймать (находка CC).
- **Чего в слайсе нет намеренно:** оплаты записи и способов оплаты (следующий слайс
  согласованного прототипа); закладок и короткой карточки (варианты B и C прототипа —
  владелец выбрал A); настройки состава ящиков продавцом (раскладка — свойство типа, а не
  вкус продавца, решение FV); второго уровня вложенности ящиков.
