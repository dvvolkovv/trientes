import type { FastifyInstance } from "fastify";
import { LETTER_LOCALES, letterAmount, letterDate, letterNo, letterParts, letterText, readDebtor, readDebtors, recordReminder } from "../core/reminders.js";
import { fiatDecimals } from "../core/units.js";
import { formatAmount, formatDate, panelLocale, ymd, type PanelLocale } from "./format.js";
import { makeWriter, messageOf } from "./forms.js";
import { h, page, raw } from "./html.js";
import { t } from "./i18n.js";
import type { InvoicePageDeps } from "./invoice-pages.js";

// Напоминания должникам в панели (слайс KX): список должников с уровнем следующего
// напоминания, письмо под печать или почтовую программу и отметка «отправлено».
// Своей почты у сервиса нет — письмо уходит из рук человека, и это сказано на экране.

const ID = /^[a-z0-9]{20,40}$/;

export function registerReminderPages(app: FastifyInstance, d: InvoicePageDeps) {
  const { db, path, session, send, ctxOf, actorOf, csrfOf } = d;
  const writer = makeWriter(session, csrfOf);
  const money = (v: { toString(): string }, L: PanelLocale, unit: string) => `${formatAmount(v.toString(), L, fiatDecimals(unit))} ${unit}`;
  const letterLocaleOf = (raw: unknown, fallback: string) =>
    (LETTER_LOCALES as readonly string[]).includes(String(raw)) ? String(raw) : (LETTER_LOCALES as readonly string[]).includes(fallback) ? fallback : "en";

  app.get<{ Querystring: { e?: string; ok?: string } }>("/panel/invoices/reminders", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const rows = await readDebtors(db, s.tenantId);
    const body = h`${messageOf(L, req.query)}<p class="muted">${t(L, "rm_intro")}</p>
${rows.length ? rows.map((r) => h`<div class="card"><div><b>${r.counterparty.name}</b> · ${money(r.total, L, r.unit)}</div>
<div class="muted">${t(L, "rm_invoices", { n: r.invoices.length })} · ${t(L, "rm_oldest", { n: r.invoices[0].daysOverdue })}${r.lastReminder ? h` · ${t(L, "rm_last", { level: r.lastReminder.level, d: formatDate(r.lastReminder.date, L) })}` : h` · ${t(L, "rm_never")}`}</div>
<p><a class="btn${r.nextLevel === 3 ? "" : " ghost"}" href="${path(`invoices/reminders/${r.counterparty.id}?u=${r.unit}`)}">${t(L, `rm_level_${r.nextLevel}` as "rm_level_1")}</a></p></div>`) : h`<p class="muted">${t(L, "rm_none")}</p>`}`;
    return send(reply, 200, page(ctxOf(s), t(L, "rm_title"), body, "invoices"));
  });

  app.get<{ Params: { cp: string }; Querystring: { u?: string; lang?: string; e?: string; ok?: string } }>("/panel/invoices/reminders/:cp", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const unit = /^[A-Z]{3}$/.test(req.query.u ?? "") ? req.query.u! : s.tenant.baseCurrency ?? "EUR";
    const debtor = ID.test(req.params.cp) ? await readDebtor(db, s.tenantId, req.params.cp, unit) : null;
    if (!debtor) return send(reply, 404, page(ctxOf(s), t(L, "rm_title"), h`<p>${t(L, "rm_nothing")}</p><p><a class="btn ghost" href="${path("invoices/reminders")}">${t(L, "rm_title")}</a></p>`, "invoices"));
    const lang = letterLocaleOf(req.query.lang, s.tenant.locale ?? "en");
    const p = letterParts(debtor.nextLevel, lang, debtor.counterparty.name);
    const ten = s.tenant;
    const signer = ten.legalName ?? ten.name;
    const dp = fiatDecimals(debtor.unit);
    const rows = debtor.invoices.map((i) => ({ no: letterNo(i.number, lang), date: letterDate(i.date, lang), due: letterDate(i.dueDate, lang), open: letterAmount(i.due, lang, dp, debtor.unit) }));
    const total = letterAmount(debtor.total, lang, dp, debtor.unit);
    const text = letterText(p, rows, total, signer);
    const mail = debtor.counterparty.email ? `mailto:${encodeURIComponent(debtor.counterparty.email)}?subject=${encodeURIComponent(p.subject)}&body=${encodeURIComponent(text)}` : null;
    const addr = [ten.street, [ten.postalCode, ten.city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
    const langs = LETTER_LOCALES.map((x) => h`<a class="btn ${x === lang ? "" : "ghost"} small" href="${path(`invoices/reminders/${debtor.counterparty.id}?u=${debtor.unit}&lang=${x}`)}">${x.toUpperCase()}</a>`);
    const body = h`${messageOf(L, req.query)}
<p class="row noprint">${t(L, "rm_letter_lang")}: ${langs}</p>
<div class="card">
<p><b>${signer}</b>${addr ? h`<br><span class="muted">${addr}</span>` : ""}</p>
<p>${letterDate(ymd(new Date()), lang)}</p>
<h2>${p.subject}</h2>
<p>${p.greeting}</p><p>${p.body}</p>
<div class="scroll"><table><thead><tr>${p.table.map((c, i) => h`<th${i === 3 ? raw(' class="n"') : ""}>${c}</th>`)}</tr></thead><tbody>
${rows.map((r) => h`<tr><td>${r.no}</td><td>${r.date}</td><td>${r.due}</td><td class="n">${r.open}</td></tr>`)}
<tr class="total"><td></td><td></td><td>${p.total}</td><td class="n">${total}</td></tr></tbody></table></div>
<p>${p.paid}</p><p>${p.close}<br>${signer}</p></div>
<div class="noprint">
<p class="muted">${t(L, "rm_how")}</p>
<p class="row">${mail ? h`<a class="btn ghost" href="${mail}">${t(L, "rm_mail", { to: debtor.counterparty.email ?? "" })}</a>` : h`<span class="muted">${t(L, "rm_no_email")}</span>`}</p>
${s.role === "EDIT" ? h`<form class="f" method="post" action="${path(`invoices/reminders/${debtor.counterparty.id}`)}"><input type="hidden" name="csrf" value="${csrfOf(s)}"><input type="hidden" name="u" value="${debtor.unit}"><input type="hidden" name="lang" value="${lang}">
<button type="submit">${t(L, "rm_mark_sent", { level: debtor.nextLevel })}</button></form>` : ""}
<p><a class="btn ghost" href="${path("invoices/reminders")}">${t(L, "rm_title")}</a></p></div>`;
    return send(reply, 200, page(ctxOf(s), `${t(L, "rm_title")} · ${debtor.counterparty.name}`, body, "invoices"));
  });

  app.post<{ Params: { cp: string } }>("/panel/invoices/reminders/:cp", async (req, reply) => {
    if (!ID.test(req.params.cp)) return reply.redirect(path("invoices/reminders"), 303);
    const pre = new URLSearchParams(typeof req.body === "string" ? req.body : "");
    const unit = /^[A-Z]{3}$/.test(pre.get("u") ?? "") ? pre.get("u")! : "";
    const back = path(`invoices/reminders/${req.params.cp}?u=${unit}`);
    const w = await writer(req, reply, back); if (!w) return;
    const r = await recordReminder(db, w.s.tenant, actorOf(w.s), { counterparty: req.params.cp, unit, locale: w.f.get("lang") ?? "en", byName: w.s.userName });
    if (!r.ok) return reply.redirect(`${path("invoices/reminders")}?e=${r.code}`, 303);
    return reply.redirect(`${path("invoices/reminders")}?ok=1`, 303);
  });
}
