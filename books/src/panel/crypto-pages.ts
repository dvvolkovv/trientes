import type { FastifyInstance } from "fastify";
import { postCryptoResult, readCryptoBook, setCryptoMethod, type CoinView } from "../core/crypto.js";
import type { Dec } from "../core/money.js";
import { fiatDecimals } from "../core/units.js";
import type { BankPageDeps } from "./bank-pages.js";
import { dateParam, formatAmount, formatDate, panelLocale, ymd } from "./format.js";
import { makeWriter, messageOf, type Sess } from "./forms.js";
import { h, page, raw } from "./html.js";
import { t } from "./i18n.js";

// Криптоучёт в панели (шаг 6, слайс KK): монеты на дату — остаток, себестоимость партий,
// книжная стоимость, что провести, рыночная оценка; партии и выбытия; метод и проводка
// реализованного результата (роль EDIT).

export function registerCryptoPages(app: FastifyInstance, d: BankPageDeps) {
  const { db, path, session, send, ctxOf, actorOf, csrfOf } = d;
  const writer = makeWriter(session, csrfOf);
  const csrfField = (s: Sess) => h`<input type="hidden" name="csrf" value="${csrfOf(s)}">`;

  app.get<{ Querystring: { d?: string; e?: string; ok?: string; n?: string; short?: string } }>("/panel/crypto", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const date = dateParam(req.query.d, ymd(new Date()));
    const book = await readCryptoBook(db, s.tenant, date);
    if (!book) return send(reply, 200, page(ctxOf(s), t(L, "nav_crypto"), h`<p class="muted">${t(L, "no_base")}</p>`, "crypto"));
    const base = book.base;
    const dp = fiatDecimals(base);
    const money = (v: Dec | null) => (v == null ? "—" : `${formatAmount(v.toString(), L, dp)} ${base}`);
    const coin = (v: Dec, unit: string) => `${formatAmount(v.toString(), L, 0)} ${unit}`;
    const signed = (v: Dec | null) => v == null ? h`—` : h`<span class="${v.lt(0) ? "bad" : v.gt(0) ? "ok" : ""}">${v.gt(0) ? "+" : ""}${money(v)}</span>`;
    const edit = s.role === "EDIT";

    const dateForm = h`<form class="f" method="get" action="${path("crypto")}"><label>${t(L, "crypto_date")}<input type="date" name="d" value="${date}"></label><button class="ghost" type="submit">${t(L, "crypto_show")}</button></form>`;
    const methodName = t(L, book.method === "FIFO" ? "crypto_method_FIFO" : "crypto_method_AVERAGE");
    const methodBlock = edit && !book.locked
      ? h`<div class="card"><form class="f" method="post" action="${path("crypto/method")}">${csrfField(s)}<label>${t(L, "crypto_method")}<select name="method">
<option value="FIFO"${book.method === "FIFO" ? raw(" selected") : ""}>${t(L, "crypto_method_FIFO")}</option>
<option value="AVERAGE"${book.method === "AVERAGE" ? raw(" selected") : ""}>${t(L, "crypto_method_AVERAGE")}</option></select></label>
<button class="ghost" type="submit">${t(L, "crypto_method_save")}</button></form><p class="muted">${t(L, "crypto_method_hint")}</p></div>`
      : h`<div class="card"><p><b>${t(L, "crypto_method")}:</b> ${methodName}</p>${book.locked ? h`<p class="muted">${t(L, "crypto_method_locked")}</p>` : ""}</div>`;

    const card = (c: CoinView) => {
      const tile = (label: string, v: unknown, bad = false) => h`<div class="tile"><div class="muted">${label}</div><div class="v${bad ? " bad" : ""}">${v}</div></div>`;
      const lots = c.lots.length
        ? h`<details><summary>${t(L, "crypto_lots", { n: c.lots.length })}</summary><div class="scroll"><table><thead><tr><th>${t(L, "inv_date")}</th><th class="n">${t(L, "crypto_qty")}</th><th class="n">${t(L, "crypto_cost")}</th></tr></thead><tbody>
${c.lots.map((l) => h`<tr><td>${formatDate(l.date, L)} · <a href="${path(`entries/${l.entryId}`)}">№ ${l.number}</a></td><td class="n">${coin(l.qty, c.unit)}</td><td class="n">${money(l.cost)}</td></tr>`)}</tbody></table></div></details>`
        : raw("");
      const disp = c.disposals.length
        ? h`<details><summary>${t(L, "crypto_disposals", { n: c.disposals.length })}</summary><div class="scroll"><table><thead><tr><th>${t(L, "inv_date")}</th><th class="n">${t(L, "crypto_qty")}</th><th class="n">${t(L, "crypto_proceeds")}</th><th class="n">${t(L, "crypto_cost")}</th><th class="n">${t(L, "crypto_result")}</th></tr></thead><tbody>
${c.disposals.map((x) => h`<tr><td>${formatDate(x.date, L)} · <a href="${path(`entries/${x.entryId}`)}">№ ${x.number}</a></td><td class="n">${coin(x.qty, c.unit)}${x.short.gt(0) ? h`<div class="bad">${t(L, "crypto_short_line", { q: coin(x.short, c.unit) })}</div>` : ""}</td><td class="n">${money(x.proceeds)}</td><td class="n">${money(x.cost)}</td><td class="n">${signed(x.result)}</td></tr>`)}</tbody></table></div></details>`
        : raw("");
      const wallets = h`<div class="muted">${c.wallets.map((w) => `${w.name}: ${coin(w.qty, c.unit)}`).join(" · ")}</div>`;
      return h`<h2>${c.unit} · ${c.name}</h2>${wallets}<div class="grid">
${tile(t(L, "crypto_held"), coin(c.held, c.unit))}
${tile(t(L, "crypto_lot_cost"), money(c.lotCost))}
${tile(t(L, "crypto_book"), money(c.book))}
${tile(t(L, "crypto_to_post"), signed(c.toPost))}
${tile(t(L, "crypto_market"), c.market == null ? t(L, "crypto_no_rate") : money(c.market))}
${tile(t(L, "crypto_unrealized"), signed(c.unrealizedDiff))}
</div>${c.short.gt(0) ? h`<div class="msg bad">${t(L, "crypto_short", { q: coin(c.short, c.unit) })}</div>` : ""}${lots}${disp}`;
    };

    const canPost = book.coins.some((c) => !c.toPost.isZero() && c.short.isZero());
    const post = edit && canPost
      ? h`<form class="f" method="post" action="${path("crypto/post")}">${csrfField(s)}<input type="hidden" name="d" value="${date}">
<button type="submit">${t(L, "crypto_post_btn", { d: formatDate(date, L) })}</button></form><p class="muted">${t(L, "crypto_post_hint")}</p>`
      : raw("");
    const done = req.query.n && /^\d{1,3}$/.test(req.query.n) ? h`<div class="msg ok">${t(L, "crypto_posted", { n: req.query.n })}</div>` : raw("");
    const shortMsg = req.query.short && /^[A-Z0-9.,]{1,200}$/.test(req.query.short) ? h`<div class="msg bad">${t(L, "crypto_short_skipped", { u: req.query.short.split(",").join(", ") })}</div>` : raw("");
    const body = h`${messageOf(L, req.query)}${done}${shortMsg}<p class="muted">${t(L, "crypto_intro")}</p>${dateForm}${methodBlock}
${book.coins.length ? book.coins.map(card) : h`<p class="muted">${t(L, "crypto_none")}</p>`}
${post}${!edit && book.coins.length ? h`<p class="muted">${t(L, "crypto_forbidden")}</p>` : ""}<p class="muted">${t(L, "crypto_unrealized_hint")}</p>`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_crypto"), body, "crypto"));
  });

  app.post("/panel/crypto/method", async (req, reply) => {
    const back = path("crypto");
    const w = await writer(req, reply, back); if (!w) return;
    const r = await setCryptoMethod(db, w.s.tenant, actorOf(w.s), { method: w.f.get("method") ?? "", byName: w.s.userName });
    return reply.redirect(`${back}?${r.ok ? "ok=1" : `e=${r.code}`}`, 303);
  });

  app.post("/panel/crypto/post", async (req, reply) => {
    const w0 = await writer(req, reply, path("crypto")); if (!w0) return;
    const date = dateParam(w0.f.get("d"), ymd(new Date()));
    const back = path(`crypto?d=${date}`);
    const r = await postCryptoResult(db, w0.s.tenant, actorOf(w0.s), { date, byName: w0.s.userName });
    if (!r.ok) return reply.redirect(`${back}&e=${r.code}`, 303);
    return reply.redirect(`${back}&n=${r.posted.length}${r.short.length ? `&short=${encodeURIComponent(r.short.join(","))}` : ""}`, 303);
  });
}

