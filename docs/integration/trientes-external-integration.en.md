# Trientes — integrating an external service

**Compiled 10 Dec 2026 from the live production code.** Every number, address and refusal
code is taken from the code rather than from memory; samples marked «live answer» were
fetched from `https://trientes.org` the same day.

---

## 0. What is a contract here, and what is not

Only two address spaces are a stable contract:

| Space | Authentication | For whom |
| --- | --- | --- |
| `GET /api/public/v1/*` | none | any external service |
| `/api/merchant/v1/*` | company key (`Bearer`) | the company's own back-office |

Plus three machine formats: **GS1 Digital Link** (`/01/<GTIN>`), **schema.org Product**
(JSON-LD on the passport page) and **outgoing notifications** (a signed webhook).

Everything else under `/api/` are internal doors of our own front end (map feed, company
card, search, price charts, geocoder). They are open without a key but they are **not a
contract**: they change with the interface, without notice and without a version in the
path. `robots.txt` disallows `/api/` entirely. If the only thing you need lives there,
write to us and we will move it into `public/v1` properly.

What does not exist at all is section 11. It is written plainly, with no «coming soon».

---

## 1. Map of doors

| What you want to do | Door | Section |
| --- | --- | --- |
| read product and service passports, prices, places to buy | `GET /api/public/v1/products[/{ref}]` | 2 |
| resolve a package QR code | `/01/<GTIN>` | 6 |
| pull your shop's receipts and summary into your ERP | `GET /api/merchant/v1/sales`, `/summary` | 3 |
| export and edit your product range | `/catalogue`, `PUT /offers/{ref}` | 3, 4 |
| keep warehouse balances in sync | `GET`/`POST /api/merchant/v1/stock` | 4 |
| learn about sales and changes as they happen | webhook or `GET /events` | 5 |
| sell someone else's passport (ask permission) | `/api/merchant/v1/seller-access` | 4 |
| claim your own page (coin, fintech service, brand) | a letter from your domain to `listing@trientes.org` | 7 |
| accept crypto payments at your place | `pay.trientes.com` + your company card | 8 |
| get listed (coin, exchange, fintech, business) | application forms | 9 |
| crawl the site | `robots.txt` + nginx limits | 10 |

---

## 2. Public passport reading — no key

There is no key by design: a catalogue page shows the same data, and charging registration
for what is already open would be charging for a public page. The rate limit is per address.

### 2.1 Search

```
GET https://trientes.org/api/public/v1/products
```

| Parameter | Meaning |
| --- | --- |
| `q` | search string; **a barcode works too** (EAN-13 / UPC-12 with a valid check digit) |
| `category` | catalogue category key |
| `kind` | `GOODS` \| `DIGITAL` \| `SERVICE` \| `CLASS` \| `BOOKING` \| `PASS` |
| `format` | `onsite` \| `online` \| `course` — service format |
| `rubric` | rubric key: a section (all its directions), a direction, or a style |
| `lang` | the language the passport itself is written in |
| `priceMax` + `cur` | price ceiling; **without a currency the filter is not applied** (currencies are never added up) |
| `cashback` | `1` — only offers with a declared cashback rate |
| `attr.<field>` | a closed-list template value, e.g. `attr.level=beginner` |
| `page`, `limit` | page and size; `limit` ≤ 50, default 24 |
| `locale` | the language the `url` of each row is built in |

An unusable filter value means «no filter», not an empty list: links get edited by hand,
and an empty page would read as «there are no such products».

The rubric filter works as it does on the site: a section means "all its directions", a
direction means itself, a style means passports of that direction carrying the style. The
answer names the rubric as `rubric_id`.

**Live answer** (10 Dec 2026, `?q=sangita&limit=3`):

```json
{"total":7,"page":1,"pages":1,"limit":3,"products":[
  {"id":"cmx0ivknk0017wj1ldbsbhwaw","slug":"sangita-studio-rental",
   "url":"https://trientes.org/en/product/sangita-studio-rental",
   "gtin":null,"gs1_digital_link":null,"name":"Studio Rental",
   "brand":"Sangita Yoga Studio","kind":"BOOKING","category":"services",
   "photo_url":"https://trientes.org/uploads/products/…/7df6d367….jpg",
   "variant_count":0,"formats":[],"lifecycle":"ACTIVE","rubric_id":null}]}
```

### 2.2 A whole passport

```
GET https://trientes.org/api/public/v1/products/{ref}
```

`{ref}` is **any of three keys**: our slug, our id, or the product's barcode. Your system
addresses the product by whichever key it already has.

| Parameter | Meaning |
| --- | --- |
| `format=jsonld` | the same passport as a schema.org `Product` |
| `country=XX` | the buyer's country: per-country offer terms (price, tax, delivery, returns, warranty) |
| `locale` | the language of the built addresses |

We **never guess the country from an IP**: if you do not name it, the leading offer's own
default is used.

The answer carries: name, brand, manufacturer, kind, category, rubric, language,
description, usage, ingredients, attributes, photos, video, documents, passport owner,
warranty, brand links and social pages, size chart, provenance (country of manufacture,
raw materials, supply chain), expert attestations, restriction groups, export control,
lifecycle state with any product recall, model and variants, average rating, **live seller
offers** (price, currency, unit, cashback, countries of sale, places, availability) and
the publish / update timestamps.

### 2.3 Limits and headers

* **120 requests a minute and 2000 an hour per address.** Every answer carries
  `x-ratelimit-limit`, `x-ratelimit-remaining`, `x-ratelimit-reset`; a refusal is `429`
  with `retry-after`. The window shown is **whichever is closer to exhaustion**.
* `access-control-allow-origin: *` — readable from a third-party browser app.
* `cache-control: no-store` — moderation holds and offer holds change within the second.
* If our cache is down we **do not lock the door**: reading keeps working, unmetered.

### 2.4 What is never public

* **the exact stock figure** — that is the seller's own claim and we did not verify it;
  what goes out is «in stock / out / not measured» plus the disclosure level
  (`stock_visibility`);
* **people's names** — outwards a person is visible as `@username`;
* purchase prices, purchase requests, correspondence, internal journals;
* **drafts, passports taken down by moderators and passports merged into another one** —
  they are not in the catalogue either; the answer is `404`.

---

## 3. A company's own data — with a key

### 3.1 The key

Issued by the **company owner** in the cabinet: `Cabinet → company → Reports → API`. The
key is shown **once** (we keep only its sha256 and the first eight characters). Shape:
`tri_<22 base64url chars>`.

```
Authorization: Bearer tri_xxxxxxxxxxxxxxxxxxxxxx
```

A key in the query string is not accepted — it would end up in the nginx log.

* up to **5** live keys per company;
* **600 requests an hour per key**; if Redis is down we do not lock the door;
* a cabinet session is not accepted on these routes, and a key does not work in the
  cabinet: one door, one way of identification;
* `access-control-allow-origin` is **not set** here: a key has no business in a browser;
* a company suspended by our moderators or deleted cannot be read with a key — `403
  company_unavailable`.

### 3.2 Key scopes

Marked by the owner when the key is issued. A key without the scope gets `403
scope_missing` — **not** an empty list: an empty answer would read as «you have no data».

| Scope | What it opens |
| --- | --- |
| `sales:read` | receipts and the period summary |
| `events:read` | the company's event feed |
| `catalogue:read` | your product range, JSON or CSV |
| `offers:write` | prices and offers, requesting permission to sell |
| `stock:write` | **reading balances and recording stock movements** (two sides of one job) |

A key with no scopes at all is not issued.

### 3.3 Receipts

```
GET /api/merchant/v1/sales?from=2026-12-01&to=2026-12-10&limit=50&cursor=<cursor>
```

Scope `sales:read`. The default window is the current month; days are counted **in the
timezone of the company's points** (the timezone is named in the answer; mixed timezones
fall back to UTC and say so). The cursor runs over `(created_at, id)` ascending: your
system picks up the tail instead of re-reading everything. `limit` ≤ 100, default 50.

Each receipt carries: number, time, local day, status, currency, list total, total,
discount, declared cashback, **tax and net** (the rate is stated by the seller; prices
include tax and the tax is split out of them), payment method, coin and the seller's
stated rate for a crypto payment, point, cashier, whether a buyer is attached, the cancel
reason, and lines with snapshots of prices, rates and lot.

The answer carries `notes` — four plain caveats: we take no fee, cashback is declared and
not credited, the only refund we record is a cancelled receipt, and the tax is the
seller's statement.

### 3.4 Summary

```
GET /api/merchant/v1/summary?from=…&to=…
```

Computed by **the very same function** that draws the reports screen: a second counting
rule would diverge from the first within a month. Amounts are **per currency, never
summed** — we did not observe the deal's exchange rate. Within a currency: receipts,
revenue, list total, discount, cashback, tax and net, a split by tax rate, cancellations,
by payment method, by point, by cashier, by day, and top products.

### 3.5 Product range

```
GET /api/merchant/v1/catalogue            # JSON
GET /api/merchant/v1/catalogue?format=csv # byte for byte the cabinet's own export
```

Scope `catalogue:read`. The CSV is identical to the cabinet export, so «export → fix a
column → import» closes through the API as well (the import itself is in the cabinet, see
4.5). The ceiling is 2000 rows and it is stated as a number (`truncated`): silent
truncation would read as «that is the whole range».

This export **is written into the company journal** (`PRODUCTS_EXPORTED`, signed by the
key): taking data out of the platform is a different action from looking at a screen.
Frequent reads of receipts and events are not journalled — they would bury the work of
people; each key carries the time it was last used.

### 3.6 Events (polling)

```
GET /api/merchant/v1/events?type=SALE_RECORDED&limit=50&cursor=<cursor>
```

Scope `events:read`. For anyone who **cannot receive** notifications: the same cursor and
the same record shape as the webhook body — one dictionary for polling and for
subscribing. An unknown `type` is `400 type_unknown`.

---

## 4. Writing — with a key

Every write goes **through the same function the cabinet uses**, so the same guards apply:
the manufacturer's permission to sell, the hard country filter, the licence requirement, an
active product recall, the rule that only a course owner may sell a course, the cashback
ceiling from the company policy, and the daily caps. **A key does not get around a limit a
person cannot get around.**

### 4.1 Offer (price)

```
PUT /api/merchant/v1/offers/{slug|id|gtin}
Content-Type: application/json

{"price":"12.50","currency":"EUR","unit":"pcs","cashback_percent":"3","sku":"A-114"}
```

Scope `offers:write`. **A write is partial: what you do not name does not change.** An
offer carries two dozen more fields (pass terms, live-class terms, course terms, warranty,
returns, price mode, quantity tiers, stock disclosure) your system knows nothing about;
replacing the whole row would wipe them silently. **An unknown field is refused by name**
(`field_invalid` + `field`) rather than ignored: someone who typed `prise` must hear it.

Accepted fields: `price`, `currency`, `unit`, `cashback_percent`, `tax_percent`,
`sale_rules`, `online_url`, `sku`, `status` (`ACTIVE` | `PAUSED`), `sell_countries`,
`sell_channels`, `share_sales_with_owner`, `stock_visibility`
(`BANDS` | `EXACT` | `HIDDEN`), `stock_low_qty`, `lot_tracking`.

The answer says not only «saved» but **whether this is sellable right now**: `sellable`
plus `holds` — four holds (product recall, revoked permission, country filter, licence).
Without them your system would treat a dead price as live.

```
DELETE /api/merchant/v1/offers/{ref}
```

Removes the offer. Balances and movements stay: the seller may have stopped selling the
product, but the warehouse and its history are his.

The body is capped at 64 KB (`413 body_too_big`).

### 4.2 Stock

```
GET  /api/merchant/v1/stock?product=<ref>&warehouse=<id>&limit=100
POST /api/merchant/v1/stock
{"product":"<ref>","kind":"RECEIPT","warehouse":"<id>","qty":24,
 "external_id":"erp-2026-12-10-001","lot":"L-2411","lot_expires_at":"2027-06-30"}
```

Scope `stock:write` for both. To its own company the balance is given **as a number**: the
seller's secret is a secret from buyers and from the neighbour on the shelf, not from his
own till. Each row shows the lot, its expiry and an `expired` flag — expired stock exists
but is not sellable, and those are different things.

* **Movement kinds: `RECEIPT`, `ISSUE`, `ADJUST`.** A correction requires a note
  (`reason_required`) and is the only kind that accepts a negative quantity.
* **There is no transfer over the API**, by decision: a transfer with a carrier is three
  steps with a person responsible for each, and a door that can only do the first would
  leave the goods with the carrier for good. The refusal has its own code,
  `transfer_not_supported`.
* **Idempotency is `external_id`** (your own key, ≤100 chars, unique per company). The
  connection dropped after the write and your system retried — the repeat returns **the
  very same movement** with `duplicate: true` instead of putting the goods on the shelf
  twice.
* A lot is named by its **code** (the one printed on the box), not by our id; the code is
  matched case-insensitively and created if it does not exist yet. Expiry is `YYYY-MM-DD`.
* The daily cap is **500 movements per company** — the same counter a person hits.
* The answer carries the lot balance, the delta and the **available warehouse balance** as
  separate numbers: your system reconciles the first, the reorder point is computed from
  the second.

### 4.3 Permission to sell someone else's passport

```
GET  /api/merchant/v1/seller-access?product=<ref>
POST /api/merchant/v1/seller-access
{"product":"<ref>","price":"5.00","currency":"EUR","unit":"pcs",
 "countries":["AT","DE"],"channels":["offline","online"],
 "note":"…","end_use_note":"…"}
```

Scope `offers:write`: the request *is* asking to be let onto the shelf, and the one who
asks is the one entitled to set a price. `GET` returns the passport's access mode
(`OPEN` | `ON_REQUEST` | `AUTHORIZED`), the state (`allow` | `request` | `pending` |
`rejected` | `revoked` | `deny`) and the request with the manufacturer's decision and
conditions.

«Authorized dealers only» answers with an **automatic refusal** rather than a request left
hanging; a country banned by the manufacturer cannot be worked around by a request; a new
request after a refusal is allowed and overwrites the row.

### 4.4 Refusal codes

| Code | When |
| --- | --- |
| `missing_key` / `invalid_key` / `key_revoked` | `401` — no key, wrong key, revoked key |
| `scope_missing` | `403` — the key lacks the scope |
| `company_unavailable` | `403` — company suspended or deleted |
| `rate_limited` | `429` — the key's hourly budget is spent |
| `body_invalid` / `body_too_big` | not JSON / over 64 KB |
| `field_invalid` (+ `field`) | an unknown or unusable write field |
| `product_not_found` | no such passport, or it is suspended, merged, or someone else's draft |
| `offer_not_found` | pausing an offer that does not exist |
| `cursor_invalid` / `type_unknown` | bad cursor / unknown event type |
| `price_invalid`, `currency_invalid`, `unit_invalid`, `cashback_invalid`, `tax_invalid`, `url_invalid`, `warranty_invalid`, `return_invalid`, `visits_invalid`, `valid_days_invalid`, `cancel_cutoff_invalid`, `stock_visibility_invalid` | offer validation |
| `country_invalid`, `country_embargo`, `channels_empty` | countries and channels of sale |
| `sku_taken`, `pass_target_invalid`, `course_not_yours` | SKU taken, someone else's class, someone else's course |
| `access_request_required`, `access_pending`, `access_rejected`, `access_revoked`, `access_not_authorized` | passport access mode |
| `cashback_forbidden`, `cashback_out_of_range` | the cashback ceiling in the company policy |
| `kind_required`, `kind_invalid`, `transfer_not_supported` | movement kind |
| `warehouse_required`, `warehouse_unknown`, `product_required`, `qty_invalid`, `qty_zero`, `qty_negative` | stock movement |
| `insufficient_stock`, `reason_required`, `lot_required`, `lot_unknown`, `lot_expires_at_invalid`, `external_id_too_long`, `daily_limit`, `forbidden` | stock movement |
| `countries_invalid`, `channels_invalid`, `end_use_required`, `country_banned`, `not_authorized`, `already_pending`, `already_allowed` | permission request |

A refusal arrives as `{"error":"<code>"}`; offer validation uses `422`, malformed bodies
`400`.

### 4.5 What cannot be written — and why

* **the passport itself** (name, description, attributes, media, variants, formats): the
  consent that publishes it into the shared cloud is signed by a person, and an edit of a
  published block goes through approval;
* **receipts and refunds**: a receipt is created only by the cabinet till — a second door
  would mean two authors of the stock figure and two authors of the numbering;
* **warehouses, points, companies**: these are entities created through moderation;
* **goods in transit, purchase requests, delivery statuses**: the platform has no delivery
  model at all;
* **bulk range upload**: it lives in the cabinet (`Products → Bulk upload`), because the
  publish consent is signed by a person;
* **nothing is written into a blockchain**: the project has never sent a transaction.

---

## 5. Outgoing notifications (webhook)

### 5.1 Registering

`Cabinet → company → Automation → Notifications`. Only the **owner** may register an
address: data leaves the platform, so this is granting access.

* **`https`** only (the body carries the company's sales);
* **private addresses are refused** (`localhost`, `10/8`, `127/8`, `172.16/12`,
  `192.168/16`, `169.254/16`, `100.64/10`, `fc00::/7`, `fe80::/10`, a hostname with no
  dot), and the host is **resolved again before every delivery**: a name that passed the
  shape check today may point at `127.0.0.1` tomorrow;
* up to **5** addresses per company; an address with an empty event set is a disabled
  address, not «all events».

### 5.2 The request

```
POST <your address>
content-type: application/json
user-agent: trientes-webhook/1.0
x-trientes-event: SALE_RECORDED
x-trientes-signature: t=1765360000,v1=<hmac_sha256_hex>

{"id":"…","type":"SALE_RECORDED","company_id":"…",
 "created_at":"2026-12-10T09:30:00.000Z","subject":"…","data":{…}}
```

**Signature:** `HMAC-SHA256` with the address secret over the string `"<t>.<raw body>"`,
where `t` is the epoch seconds from the same header. The timestamp is part of the
signature, so an intercepted request is not valid tomorrow; our own verification tolerance
is 300 seconds.

```js
import { createHmac, timingSafeEqual } from "node:crypto";

export function verify(header, rawBody, secret, toleranceSec = 300) {
  const p = Object.fromEntries(header.split(",").map(s => s.trim().split("=")));
  const t = Number(p.t);
  if (!Number.isFinite(t)) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - t) > toleranceSec) return false;
  const want = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest();
  const got = Buffer.from(p.v1 ?? "", "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}
```

We keep the secret **encrypted**, not hashed (the signature is computed from it), and show
it when the address is created.

### 5.3 Retries and how we read your answer

Retries are **spaced in time**, not «five times in a row»: **1 min, 5, 30, 2 h, 6 h**.
Beyond that a notification stops being a notification.

* `2xx` — delivered;
* **`4xx` is your answer** and is not retried (except `408` and `429` — both explicitly
  ask us to come back later);
* `5xx`, `429` and a broken connection mean the line is down; we retry.

One request times out after 8 seconds. One sweep (every two minutes) sends up to 200
deliveries. Events and deliveries older than **30 days** are pruned: the feed is a
debugging door, not an archive.

### 5.4 Event types

| Type | Occasion |
| --- | --- |
| `SALE_RECORDED` | a receipt was recorded |
| `SALE_CANCELLED` | a receipt was cancelled (the only refund we record) |
| `STOCK_LOW` | a balance crossed the reorder point |
| `STOCK_OUT` | a balance ran out |
| `STOCK_CHANGED` | any stock movement (kind, delta, resulting balance) |
| `STOCK_LOT_EXPIRING` | a lot is nearing its expiry (daily sweep) |
| `ORDER_RECEIVED` | an order from a buyer (seen by the supplier) |
| `SUPPLY_ORDER_PLACED` | a purchase request was sent to a supplier |
| `CUSTOMER_MESSAGE` | a message from a customer |
| `PASSPORT_UPDATED` | the passport changed — **the list of changed fields, not the values** |
| `PASSPORT_VERSION_LOCKED` | a block version was locked (block, number, hash) |
| `PASSPORT_RECALLED` / `PASSPORT_RECALL_LIFTED` | a product recall was declared / lifted |
| `OFFER_PRICE_CHANGED` | an offer price (new and previous) |
| `WHOLESALE_PRICE_CHANGED` | the manufacturer's wholesale price list changed |

The `data` snapshot is taken **at the moment of the event**: a retry six hours later
carries the same body even if the product has been renamed since. All fields are optional
— «out of stock» has neither a number nor an amount, and inventing zeros for it would
claim a measurement that never happened. Each event carries `source`: `system` for a fact
of human work, `rule` for the consequence of one of our own rules (such an event does not
trigger rules again).

### 5.5 Who receives what

An address belongs to a company and receives events **only for passports that company is
involved with**: as the steward (owner), as a seller with an offer, or as an invited
contributor. The event names your role (`audienceRole`).

* **another seller's price is never sent to competitors** — only to that seller and to the
  passport steward;
* a **wholesale price** goes to whoever the row concerns, not to everyone;
* **there is no delivery-status event**: the platform has no delivery model, and an event
  with no fact behind it would be a promise rather than an event.

---

## 6. Machine formats and addresses

### 6.1 GS1 Digital Link

```
https://trientes.org/01/<GTIN>[/10/<lot>][/21/<serial>][/22/…][/235/…]
```

The address printed in a package QR code. It answers `307` to the passport page; the
language comes from `Accept-Language` (a QR code is scanned on someone else's phone). `307`
rather than `308`, deliberately: a GTIN link is permanent but the passport's state is not —
a suspended passport must answer `404`, whereas a permanent redirect is cached forever.

**The lot and serial tail is accepted and leads to the same page.** We keep no serial
numbers at all; a lot, if the seller tracks lots, is checked on the page itself —
`?lot=<code>` answers one of four ways: «in the recall» (with the reason and the
instruction), «not in the recall», «expired», «we have no record of this lot». We never
pass silence in our data off as safety.

A bad check digit or an unknown tail is `404`, not a search: «there is a passport behind
this code» must not be a false promise.

### 6.2 schema.org

A `Product` JSON-LD block is embedded in every public passport page and returned by
`?format=jsonld`: name, brand, `gtin13`, category, brand `sameAs`, `countryOfOrigin`,
`material`, rating and offers. Prices are merged into an `AggregateOffer` **only when all
sellers quote one currency** — currencies are never added up. An offer with no public
price (negotiable, on request) produces no `offers` block at all: substituting the base
price would announce a price the seller never promised.

### 6.3 «Accepted here» badge

```
https://trientes.org/{locale}/coin/{slug}/badge.svg
```

An SVG for your own site, cached for an hour. The label width is measured from a character
table so that a translation does not overrun the address.

### 6.4 Sitemap

`https://trientes.org/sitemap.xml` — coins, exchanges, fintech profiles, companies,
passports and catalogues in every language.

---

## 7. Claiming your own page: a letter from your domain

We compile coin cards, fintech profiles and product passports **ourselves** — from public
sources and straight from the networks. If one of them is about your project, take it over:

1. **Write to us from a work address on the same domain** as the website on your page:
   `listing@trientes.org`. The prefix does not matter (`info@`, `listing@`, anything) —
   the domain does.
2. We check **the signature your mail server put on the letter** (DKIM, or DMARC together
   with SPF, in the `Authentication-Results` header), not the `From` line — that one is
   free to fake. A letter without a proven domain **creates no claim at all**.
3. **A person reads every letter**: a proven domain shows us the team, the rest is our
   moderator's call (a checklist and, except for a refusal, two signatures by two
   different people).
4. You get back a **single-use link for each page** (valid 14 days). Follow it and the coin
   card becomes yours to curate; a product passport is transferred to **your company** —
   the world passport is answered for by a verified legal entity, not by a nickname.

A parent domain is accepted (whoever owns the zone owns the subdomain), a subdomain too,
and the case says so in words. Attachments are not needed and are not read.

**If you have an API or a JSON feed** with the same data you give other aggregators, send
the address in your letter. Plainly: **there is no self-service endpoint**; a person reads
the address and an engineer does the wiring. We already read some things without you:
prices and pairs from exchange tickers, on-chain facts straight from your nodes (issuance,
block time, finality) and the transfer fee the node itself quotes — and every number says
where it came from and when it was read.

Brand rights for a passport transfer are proven separately: trademark number and office, a
link to the register, documents in the case thread. We do not validate the number's format
(there are dozens worldwide) — a person does.

---

## 8. Accepting payments

There is no money logic on the site: a payment goes **past the platform**, through a
separate service, `pay.trientes.com`. The site knows exactly one thing about it — the
merchant's link id.

**How an external shop connects:**

1. Register the shop in the payment cabinet (`https://pay.trientes.com/cabinet/#/apply`),
   signing in **with an EVM wallet signature** (SIWE). The site holds no keys and no
   session for that service, and never will.
2. The shop creates a payment link — its id looks like `pl_XXXXXXXXXXX`.
3. The id is entered on the company card on Trientes: `Cabinet → company → Payments`. Only
   the **owner** may change it, and only with a fresh sign-in; a link belonging to a
   **different** merchant is applied after a 24-hour delay (the old one keeps working all
   that time), and the link title must contain a code our page issues — which can only be
   typed in the payment cabinet, where a title edit is signed by the shop's wallet.
4. After that the company card and the navigator show a «Pay» button pointing at
   `https://trientes.org/exchange/?lang=<lang>#/l/<id>`.

**The set of accepted coins is named by the payment service**, not by the seller: the list
comes from `GET https://pay.trientes.com/cabinet/api/register/terms` (live check 2 Dec
2026 — 20 rows, 17 tickers) and is refreshed twice an hour. Silence from the service does
not erase the previous list. Coin ticks a seller may have made earlier are **not read
publicly at all**.

A daily sweep (`40 5 * * *`) hides the button if the service says «no such link», flags
`accepting: false`, and raises an alert to the platform owners on a foreign `merchant_id`;
silence from the service does not erase the previous figures.

**What does not exist:** a payment for a specific item (an invoice for one product, class
or course), payment events on our side, a widget with an amount field, refunds, a platform
wallet, cashback crediting. That is why there is no «Buy» button on a passport — there is
«Where to buy» and «Book»; cashback is declared as a rate and says itself that crediting
starts with payments.

---

## 9. Application forms (a human decides)

| What | Address | Decision |
| --- | --- | --- |
| a coin in the catalogue and its card | `/{locale}/request` | queue `coinCards`, two signatures |
| an exchange | `/{locale}/exchange` | queue `exchanges` |
| a fintech service | `/{locale}/business/fintech` | queue `fintech` |
| a business (merchant) | `/{locale}/business` | queue `companies` + KYB |
| a point on the map | cabinet → company → Points | queue `points` |
| «this is my venue» (a BTC Map mirror point) | `/{locale}/claim/<node:123>` | queue `points` |
| «this is our product» (manufacturer) | `/{locale}/product/{slug}/claim` | queue `products` |
| a rights holder's media claim | `/{locale}/media-claim` | queue `mediaClaims` |

Every form is behind a sign-in except complaints and point reports, which use a captcha.
Decision windows are 2–10 business days depending on the type; every decision has a
checklist and, except for a refusal, **two signatures by two different people**.

---

## 10. Crawling the site

If your service reads **pages** rather than the API:

* `https://trientes.org/robots.txt` — `Disallow: /api/`, `/admin/`, `/cabinet`, `/login`,
  `/register`, `/business/fintech`; search engines and AI search that cites a link may read
  everything else. Fully disallowed: `KeenableBot`, `Amazonbot`, `SemrushBot`, `MJ12bot`,
  `DotBot`, `AhrefsBot`, `Bytespider` — and nginx itself answers `403` to that list (plus
  `BLEXBot`, `PetalBot`, `DataForSeoBot`, `ImagesiftBot`, `Barkrowler`, `serpstatbot`,
  `ZoominfoBot`, `MegaIndex`, `SeekportBot`).
* **Limits are counted per address, not per user agent** (a user agent is forged in one
  line):
  * pages — **30 a minute** (burst 40) and **2500 a day** (then a trickle of ~2 a minute);
  * `/api/` and `/_next/` — **5 a second** (burst 200): those are the bursts of a real
    browser.
* A refusal is `429`. For an honest crawler that means «slow down»: Google, Bing and
  OpenAI read it correctly and come back later. The public API's refusal carries
  `retry-after` — honour it.
* A full sitemap crawl is about 9 000 addresses across twelve languages, i.e. **two days**
  under these limits. If you need it faster, use `public/v1`: the window is four times
  wider and the answer four times cheaper.

---

## 11. What is not here — plainly

* **writing the passport**, its variants and formats; creating warehouses, points and
  companies; receipts and refunds; goods in transit; purchase requests and delivery
  statuses;
* **a sandbox and an SDK**: a sandbox is a second environment with its own database, not a
  page, and promising one we do not run would be worse than saying this;
* **the EU Digital Product Passport format**: the ESPR delegated acts are not published, so
  any export «in that format» would be our own invention;
* **reading the registry from a blockchain and signing API actions in a chain**: the
  project has never sent a single transaction;
* **logistics, insurance, signed laboratory attestations, instalments, customs data**: those
  models do not exist in the platform. The API gives what the interface gives and does not
  promise what it has not got;
* **paid tiers and billing**: there are no payments in the platform at all, so the single
  tier is free;
* **chat and messages over the API**, share-link and QR endpoints: conversations wait for
  the communications gateway, the share link is the card address (already in the answer),
  and the QR is drawn by the client;
* **payment for a specific item and payment events** (section 8);
* **geo push and background geolocation**: we do not store people's coordinates.

---

## 12. Limits at a glance

| What | Value |
| --- | --- |
| public reading | 120/min and 2000/hour per address |
| company key | 600/hour per key; 5 live keys |
| page size | receipts and events ≤ 100 (default 50), passports ≤ 50 (24) |
| product range | 2000 rows, truncation stated in the answer |
| write body | 64 KB |
| stock movements | 500 a day per company |
| `external_id` | 100 characters |
| webhook addresses | 5 per company; 8 s timeout; retries 1/5/30/120/360 min |
| event and delivery retention | 30 days |
| page crawling | 30/min and 2500/day per address; `/api/` and `/_next/` — 5/s |

---

## 13. What to send, and where

* **an integration question, the address of your feed, a request to promote an internal
  door into the public API** — a letter from your work domain to `listing@trientes.org`
  (that also proves your domain, see section 7);
* **the developer portal** (a short version of this document, twelve languages):
  `https://trientes.org/{locale}/developers`;
* liveness check: `GET https://trientes.org/api/health` → `{"ok":true,…}`.

---

### Appendix. State as of 10 Dec 2026

In production: 7 published passports (all of them Sangita Yoga Studio, Vienna), 3 listed
companies, and **not a single API key or notification address issued yet**. The machinery
is built and exercised by live runs, but the first external service has not connected —
which makes this a good moment to tell us what this document is missing for your
integration.
