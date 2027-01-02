import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { PrismaClient } from "@prisma/client";
import type { Actor } from "../audit.js";
import { cashFlow, closeChecklist, closePeriod, periodList, reopenPeriod } from "../core/close.js";
import { MONTH_RE, monthBounds, monthsDesc, openItemsOf, prevMonth, type CheckItem } from "../core/close-rules.js";
import type { Dec } from "../core/money.js";
import { fiatDecimals } from "../core/units.js";
import { dateParam, formatAmount, monthStartOf, panelLocale, ymd } from "./format.js";
import { h, page, raw, type PageCtx } from "./html.js";
import { t, type PanelKey } from "./i18n.js";
import { makeWriter, messageOf, type Sess } from "./forms.js";
import { closeYear, reopenYear, yearList } from "../core/year-close.js";

// Закрытие месяца и движение денег в панели (слайс KP). Закрывать и открывать обратно
// может роль EDIT; лист проверки — тот же `closeChecklist`, что проверит сервер.

export type PeriodPageDeps = {
  db: PrismaClient;
  path: (sub?: string) => string;
  session: (req: FastifyRequest, reply: FastifyReply) => Promise<Sess | null>;
  send: (reply: FastifyReply, status: number, html: string) => unknown;
  ctxOf: (s: Sess) => PageCtx;
  actorOf: (s: Sess) => Actor;
  csrfOf: (s: Sess) => string;
};

const thisMonth = () => new Date().toISOString().slice(0, 7);

export function registerPeriodPages(app: FastifyInstance, d: PeriodPageDeps) {
  const { db, path, session, send, ctxOf, actorOf, csrfOf } = d;
  const csrfField = (s: Sess) => h`<input type="hidden" name="csrf" value="${csrfOf(s)}">`;
  const writer = makeWriter(session, csrfOf);

  /** Куда идти, чтобы закрыть пункт листа. */
  const itemLink = (i: CheckItem, month: string) => {
    const { to } = monthBounds(month);
    switch (i.key) {
      case "open_shifts": return path("cash");
      case "bank_open": return path("bank");
      case "draft_invoices": return path("invoices?f=draft");
      case "depreciation_due": return path(`assets?m=${month}`);
      case "crypto_due": return path(`crypto?d=${to}`);
      case "payroll_draft": return path(`payroll/run?m=${month}`);
    }
  };

  app.get<{ Querystring: { m?: string; e?: string; ok?: string; closed?: string; reopened?: string; yc?: string; yr?: string } }>("/panel/periods", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const base = s.tenant.baseCurrency;
    const dp = base ? fiatDecimals(base) : 2;
    const amt = (v: string) => `${formatAmount(v, L, dp)} ${base ?? ""}`;
    const last = prevMonth(thisMonth());
    const { first, rows } = await periodList(db, s.tenant);
    const months = first <= last ? monthsDesc(first, last) : [];
    // По умолчанию — самый ранний открытый месяц: закрывают по порядку.
    const firstOpen = [...months].reverse().find((m) => !rows.get(m)?.closedAt);
    const month = req.query.m && MONTH_RE.test(req.query.m) && months.includes(req.query.m) ? req.query.m : firstOpen ?? months[0];
    const edit = s.role === "EDIT";
    const flash = req.query.closed ? h`<div class="msg ok">${t(L, "period_closed_ok", { m: req.query.closed })}</div>`
      : req.query.reopened ? h`<div class="msg ok">${t(L, "period_reopened_ok", { m: req.query.reopened })}</div>`
      : req.query.yc ? h`<div class="msg ok">${t(L, "year_closed_ok", { y: req.query.yc })}</div>`
      : req.query.yr ? h`<div class="msg ok">${t(L, "year_reopened_ok", { y: req.query.yr })}</div>` : "";
    if (!month) {
      return send(reply, 200, page(ctxOf(s), t(L, "nav_periods"), h`${messageOf(L, req.query)}<p class="muted">${t(L, "periods_intro")}</p><p class="muted">${t(L, "periods_none")}</p>`, "periods"));
    }
    const p = rows.get(month);
    const closed = !!p?.closedAt;
    const items = closed ? [] : openItemsOf(await closeChecklist(db, s.tenant, month));
    const itemText = (i: CheckItem) => t(L, `check_${i.key}` as PanelKey, { n: String(i.count), sum: i.amount ? amt(i.amount) : "" });
    const earlierOpen = months.filter((m) => m < month && !rows.get(m)?.closedAt);
    const recorded = (p?.openItems ?? []) as unknown as CheckItem[];
    const card = closed
      ? h`<div class="card"><div><b class="ok">${t(L, "period_state_closed")}</b> · ${p!.closedAt!.toISOString().slice(0, 16).replace("T", " ")}${p!.closedByName ? h` · ${p!.closedByName}` : ""}</div>
${recorded.length ? h`<div class="muted">${t(L, "period_closed_with")}: ${recorded.map((i) => itemText(i)).join(" · ")}</div>` : ""}
<p class="muted">${t(L, "period_closed_hint")}</p>
${p!.rulesSnapshot ? h`<p class="muted">${t(L, "period_rules_fixed")}</p>` : ""}
${edit ? h`<details><summary>${t(L, "period_reopen")}</summary><form class="f" method="post" action="${path(`periods/${month}/reopen`)}">${csrfField(s)}
<label>${t(L, "period_reopen_reason")}<input name="reason" required minlength="3" maxlength="500"></label><button type="submit" class="ghost">${t(L, "period_reopen_btn")}</button></form></details>` : ""}</div>`
      : h`<div class="card"><div><b>${t(L, "period_state_open")}</b>${p?.reopenedAt ? h` · <span class="muted">${t(L, "period_was_reopened", { reason: p.reopenReason ?? "" })}</span>` : ""}</div>
<h2>${t(L, "checklist_title")}</h2>
${items.length
  ? h`<ul>${items.map((i) => h`<li><a href="${itemLink(i, month)}">${itemText(i)}</a></li>`)}</ul>`
  : h`<p class="ok">${t(L, "checklist_clear")}</p>`}
${earlierOpen.length ? h`<p class="muted">${t(L, "period_earlier_open", { m: earlierOpen.join(", ") })}</p>` : ""}
${edit ? h`<form class="f" method="post" action="${path(`periods/${month}/close`)}">${csrfField(s)}
${items.length ? h`<label class="check"><input type="checkbox" name="force" value="1" required> ${t(L, "period_force")}</label>` : ""}
<button type="submit">${t(L, "period_close_btn", { m: month })}</button></form>` : h`<p class="muted">${t(L, "period_forbidden")}</p>`}</div>`;
    const list = h`<h2>${t(L, "periods_list")}</h2><div class="scroll"><table><tbody>
${months.map((m) => { const r = rows.get(m); return h`<tr><td><a href="${path(`periods?m=${m}`)}"${m === month ? raw(' aria-current="true"') : ""}>${m === month ? h`<b>${m}</b>` : m}</a></td><td>${r?.closedAt ? h`<span class="ok">${t(L, "period_state_closed")}</span>` : t(L, "period_state_open")}</td><td class="muted">${r?.closedByName ?? ""}</td></tr>`; })}
</tbody></table></div>`;
    const years = base ? await yearList(db, s.tenantId) : [];
    const yearBlock = years.length ? h`<h2>${t(L, "year_title")}</h2><p class="muted">${t(L, "year_intro")}</p>
${years.map((y) => { const res = amt(y.result.replace(/^-/, "")); const loss = y.result.startsWith("-"); return h`<div class="card"><div><b>${String(y.year)}</b> · ${y.closed ? h`<span class="ok">${t(L, "year_state_closed")}</span>` : t(L, "year_state_open")} · ${t(L, loss ? "year_loss" : "year_profit", { sum: res })}</div>
${!edit ? "" : y.closed
  ? h`<details><summary>${t(L, "year_reopen")}</summary><form class="f" method="post" action="${path(`years/${y.year}/reopen`)}">${csrfField(s)}<label>${t(L, "period_reopen_reason")}<input name="reason" required minlength="3" maxlength="300"></label><button type="submit" class="ghost">${t(L, "period_reopen_btn")}</button></form></details>`
  : y.result === "0" ? h`<p class="muted">${t(L, "year_nothing")}</p>`
  : h`<form class="f" method="post" action="${path(`years/${y.year}/close`)}">${csrfField(s)}<button type="submit">${t(L, "year_close_btn", { y: String(y.year) })}</button></form>`}</div>`; })}` : "";
    const body = h`${messageOf(L, req.query)}${flash}<p class="muted">${t(L, "periods_intro")}</p><h2>${month}</h2>${card}${list}${yearBlock}`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_periods"), body, "periods"));
  });

  app.post<{ Params: { month: string } }>("/panel/periods/:month/close", async (req, reply) => {
    const month = MONTH_RE.test(req.params.month) ? req.params.month : "";
    const back = path(month ? `periods?m=${month}` : "periods");
    const w = await writer(req, reply, back); if (!w) return;
    const r = await closePeriod(db, w.s.tenant, actorOf(w.s), { month, force: w.f.get("force") === "1", byName: w.s.userName });
    return reply.redirect(r.ok ? path(`periods?m=${month}&closed=${month}`) : `${back}&e=${r.code}`, 303);
  });

  app.post<{ Params: { month: string } }>("/panel/periods/:month/reopen", async (req, reply) => {
    const month = MONTH_RE.test(req.params.month) ? req.params.month : "";
    const back = path(month ? `periods?m=${month}` : "periods");
    const w = await writer(req, reply, back); if (!w) return;
    const r = await reopenPeriod(db, w.s.tenant, actorOf(w.s), { month, reason: w.f.get("reason") ?? "", byName: w.s.userName });
    return reply.redirect(r.ok ? path(`periods?m=${month}&reopened=${month}`) : `${back}&e=${r.code}`, 303);
  });

  app.post<{ Params: { year: string } }>("/panel/years/:year/close", async (req, reply) => {
    const w = await writer(req, reply, path("periods")); if (!w) return;
    const r = await closeYear(db, w.s.tenant, actorOf(w.s), { year: req.params.year, byName: w.s.userName });
    return reply.redirect(r.ok ? path(`periods?yc=${req.params.year}`) : path(`periods?e=${r.code}`), 303);
  });

  app.post<{ Params: { year: string } }>("/panel/years/:year/reopen", async (req, reply) => {
    const w = await writer(req, reply, path("periods")); if (!w) return;
    const r = await reopenYear(db, w.s.tenant, actorOf(w.s), { year: req.params.year, reason: w.f.get("reason") ?? "", byName: w.s.userName });
    return reply.redirect(r.ok ? path(`periods?yr=${req.params.year}`) : path(`periods?e=${r.code}`), 303);
  });

  // ── Движение денег ───────────────────────────────────────────────────────
  app.get<{ Querystring: { from?: string; to?: string } }>("/panel/reports/cash-flow", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const base = s.tenant.baseCurrency;
    if (!base) return send(reply, 200, page(ctxOf(s), t(L, "nav_cf"), h`<p class="muted">${t(L, "no_base")}</p>`, "cf"));
    const dp = fiatDecimals(base);
    const amt = (v: Dec) => formatAmount(v.toString(), L, dp);
    const now = new Date();
    let from = dateParam(req.query.from, monthStartOf(now));
    let to = dateParam(req.query.to, ymd(now));
    if (from > to) [from, to] = [to, from];
    const r = await cashFlow(db, s.tenantId, from, to);
    const body = h`<form class="f" method="get" action="${path("reports/cash-flow")}"><label>${t(L, "from")}<input type="date" name="from" value="${from}"></label><label>${t(L, "to")}<input type="date" name="to" value="${to}"></label><button type="submit">${t(L, "show")}</button></form>
<p class="muted">${t(L, "cf_intro", { cur: base })}</p>
<div class="grid">
<div class="tile"><div class="muted">${t(L, "cf_opening")}</div><div class="v">${amt(r.opening)}</div></div>
<div class="tile"><div class="muted">${t(L, "cf_net")}</div><div class="v">${amt(r.net)}</div></div>
<div class="tile"><div class="muted">${t(L, "cf_closing")}</div><div class="v">${amt(r.closing)}</div></div>
</div>
${r.sections.length ? r.sections.map((sec) => h`<h2>${t(L, `cf_sec_${sec.section}` as PanelKey)}</h2><div class="scroll"><table><thead><tr><th>${t(L, "col_code")}</th><th>${t(L, "col_name")}</th><th class="n">${t(L, "cf_in")}</th><th class="n">${t(L, "cf_out")}</th></tr></thead><tbody>
${sec.lines.map((l) => h`<tr><td>${l.code}</td><td>${l.name}</td><td class="n">${l.amount.gt(0) ? amt(l.amount) : ""}</td><td class="n">${l.amount.lt(0) ? amt(l.amount.neg()) : ""}</td></tr>`)}
<tr class="total"><td></td><td>${t(L, "totals")}</td><td class="n">${amt(sec.inflow)}</td><td class="n">${amt(sec.outflow)}</td></tr></tbody></table></div>`)
  : h`<p class="muted">${t(L, "cf_none")}</p>`}
${r.internal ? h`<p class="muted">${t(L, "cf_internal", { n: String(r.internal) })}</p>` : ""}`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_cf"), body, "cf"));
  });
}
