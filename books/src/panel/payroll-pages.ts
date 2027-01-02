import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { PrismaClient } from "@prisma/client";
import type { Actor } from "../audit.js";
import { Dec } from "../core/money.js";
import {
  createEmployee, draftRun, editLine, listEmployees, listRuns, payRun, payrollRates, postRun, readRun, runTotals, unpostRun, updateEmployee,
} from "../core/payroll.js";
import { FIELDS, type Field } from "../core/payroll-rules.js";
import { fiatDecimals } from "../core/units.js";
import { formatAmount, formatDate, panelLocale, ymd, type PanelLocale } from "./format.js";
import { h, page, raw, type Html, type PageCtx } from "./html.js";
import { t, type PanelKey } from "./i18n.js";
import { makeWriter, messageOf, type Sess } from "./forms.js";

// Зарплата в панели (слайс LJ). Смотреть может любой вошедший, писать — роль EDIT.

export type PayrollPageDeps = {
  db: PrismaClient;
  path: (sub?: string) => string;
  session: (req: FastifyRequest, reply: FastifyReply) => Promise<Sess | null>;
  send: (reply: FastifyReply, status: number, html: string) => unknown;
  ctxOf: (s: Sess) => PageCtx;
  actorOf: (s: Sess) => Actor;
  csrfOf: (s: Sess) => string;
};

const ID = /^[a-z0-9]{20,40}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const thisMonth = () => new Date().toISOString().slice(0, 7);
const FIELD_KEY: Record<Field, PanelKey> = { gross: "pay_gross", siEmployee: "pay_si_employee", tax: "pay_tax", siEmployer: "pay_si_employer" };

function errorOf(L: PanelLocale, q: { e?: string; detail?: string }): Html {
  if (!q.e) return raw("");
  const key = `err_${q.e}` as PanelKey;
  const text = /^[a-z_A-Z]{2,40}$/.test(q.e) && t(L, key) !== key ? t(L, key) : t(L, "err_generic");
  return h`<div class="msg bad">${text}${q.detail ? h` (${q.detail.slice(0, 120)})` : ""}</div>`;
}

export function registerPayrollPages(app: FastifyInstance, d: PayrollPageDeps) {
  const { db, path, session, send, ctxOf, actorOf, csrfOf } = d;
  const csrfField = (s: Sess) => h`<input type="hidden" name="csrf" value="${csrfOf(s)}">`;
  const writer = makeWriter(session, csrfOf);

  app.get<{ Querystring: { e?: string; ok?: string; detail?: string } }>("/panel/payroll", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const base = s.tenant.baseCurrency;
    if (!base) return send(reply, 200, page(ctxOf(s), t(L, "nav_payroll"), h`<p class="muted">${t(L, "no_base")}</p>`, "payroll"));
    const dp = fiatDecimals(base);
    const amt = (v: Dec | null) => (v ? `${formatAmount(v.toString(), L, dp)} ${base}` : "—");
    const [emps, runs, rates] = await Promise.all([listEmployees(db, s.tenantId), listRuns(db, s.tenantId), payrollRates(db, s.tenant)]);
    const edit = s.role === "EDIT";
    const today = ymd(new Date());
    const pct = (v: number | null) => (v === null ? t(L, "pay_not_set") : `${formatAmount(String(v), L, 0)} %`);
    const body = h`${errorOf(L, req.query)}${req.query.ok ? messageOf(L, { ok: "1" }) : ""}<p class="muted">${t(L, "pay_intro")}</p>
<div class="card"><div><b>${t(L, "pay_rules")}</b></div><dl class="z">
<dt>${t(L, "pay_si_employee")}</dt><dd>${pct(rates.siEmployee)}</dd>
<dt>${t(L, "pay_si_employer")}</dt><dd>${pct(rates.siEmployer)}</dd>
<dt>${t(L, "pay_ceiling")}</dt><dd>${amt(rates.ceiling)}</dd>
<dt>${t(L, "pay_tax")}</dt><dd>${t(L, rates.taxMode === "brackets" ? "pay_tax_brackets" : "pay_tax_manual")}</dd>
</dl><p class="muted">${t(L, "pay_rules_hint")} <a href="${path("country")}">${t(L, "nav_country")}</a></p></div>
<h2>${t(L, "pay_runs")}</h2>
<form class="f" method="get" action="${path("payroll/run")}"><label>${t(L, "dep_month")}<input type="month" name="m" value="${thisMonth()}" max="${thisMonth()}"></label><button type="submit">${t(L, "pay_open_month")}</button></form>
${runs.length ? h`<div class="scroll"><table><thead><tr><th>${t(L, "dep_month")}</th><th>${t(L, "pay_status")}</th><th class="n">${t(L, "pay_gross")}</th><th class="n">${t(L, "pay_net")}</th></tr></thead><tbody>
${runs.map((r) => { const x = runTotals(r); return h`<tr><td><a href="${path(`payroll/run?m=${r.month}`)}">${r.month}</a></td><td>${t(L, r.status === "DRAFT" ? "pay_status_DRAFT" : r.payEntryId ? "pay_status_PAID" : "pay_status_POSTED")}</td><td class="n">${amt(x.gross)}</td><td class="n">${amt(x.net)}</td></tr>`; })}
</tbody></table></div>` : h`<p class="muted">${t(L, "pay_runs_none")}</p>`}
<h2>${t(L, "pay_employees")}</h2>
${emps.length ? h`<div class="scroll"><table><thead><tr><th>${t(L, "col_no")}</th><th>${t(L, "pay_person")}</th><th>${t(L, "pay_pay")}</th><th>${t(L, "pay_period")}</th></tr></thead><tbody>
${emps.map((e) => h`<tr><td class="n">${e.number}</td><td><a href="${path(`payroll/employees/${e.id}`)}">${e.name}</a>${e.position ? h` <span class="muted">· ${e.position}</span>` : ""}</td>
<td class="n">${e.payType === "MONTHLY" ? amt(e.grossMonthly) : h`${amt(e.hourlyRate)} / ${t(L, "pay_hour")}`}</td>
<td>${formatDate(ymd(e.startDate), L)}${e.endDate ? h` — ${formatDate(ymd(e.endDate), L)}` : ""}</td></tr>`)}
</tbody></table></div>` : h`<p class="muted">${t(L, "pay_employees_none")}</p>`}
${edit ? h`<h2>${t(L, "pay_employee_new")}</h2><form class="f" method="post" action="${path("payroll/employees")}">${csrfField(s)}
<label>${t(L, "pay_person")}<input name="name" required maxlength="200"></label>
<label>${t(L, "pay_position")}<input name="position" maxlength="120"></label>
<label>${t(L, "pay_start")}<input type="date" name="start" required value="${today}"></label>
<label>${t(L, "pay_pay_type")}<select name="type"><option value="MONTHLY">${t(L, "pay_type_MONTHLY")}</option><option value="HOURLY">${t(L, "pay_type_HOURLY")}</option></select></label>
<label>${t(L, "pay_monthly", { cur: base })}<input name="gross" inputmode="decimal" size="9"></label>
<label>${t(L, "pay_hourly", { cur: base })}<input name="rate" inputmode="decimal" size="7"></label>
<label>IBAN<input name="iban" maxlength="40" size="22"></label>
<button type="submit">${t(L, "pay_employee_create")}</button></form>
<p class="muted">${t(L, "pay_privacy")}</p>` : ""}`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_payroll"), body, "payroll"));
  });

  app.post("/panel/payroll/employees", async (req, reply) => {
    const back = path("payroll");
    const w = await writer(req, reply, back); if (!w) return;
    const f = w.f;
    const r = await createEmployee(db, w.s.tenant, actorOf(w.s), {
      name: f.get("name") ?? "", position: f.get("position") ?? undefined, startDate: f.get("start") ?? "", payType: f.get("type") ?? "",
      grossMonthly: f.get("gross") ?? "", hourlyRate: f.get("rate") ?? "", iban: f.get("iban") ?? undefined, byName: w.s.userName,
    });
    return reply.redirect(r.ok ? `${back}?ok=1` : `${back}?e=${r.code}`, 303);
  });

  app.get<{ Params: { id: string }; Querystring: { e?: string; ok?: string } }>("/panel/payroll/employees/:id", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const e = ID.test(req.params.id) ? await db.employee.findFirst({ where: { id: req.params.id, tenantId: s.tenantId } }) : null;
    if (!e || !s.tenant.baseCurrency) return send(reply, 404, page(ctxOf(s), t(L, "not_found"), h``, "payroll"));
    const base = s.tenant.baseCurrency;
    const lines = await db.payrollLine.findMany({ where: { employeeId: e.id }, include: { run: { select: { month: true, status: true } } }, orderBy: { run: { month: "desc" } }, take: 36 });
    const dp = fiatDecimals(base);
    const amt = (v: Dec) => `${formatAmount(v.toString(), L, dp)} ${base}`;
    const v = (x: Dec | null) => (x ? x.toString() : "");
    const body = h`${errorOf(L, req.query)}${req.query.ok ? messageOf(L, { ok: "1" }) : ""}
${s.role === "EDIT" ? h`<form class="f" method="post" action="${path(`payroll/employees/${e.id}`)}">${csrfField(s)}
<label>${t(L, "pay_person")}<input name="name" required maxlength="200" value="${e.name}"></label>
<label>${t(L, "pay_position")}<input name="position" maxlength="120" value="${e.position ?? ""}"></label>
<label>${t(L, "pay_start")}<input type="date" name="start" required value="${ymd(e.startDate)}"></label>
<label>${t(L, "pay_end")}<input type="date" name="end" value="${e.endDate ? ymd(e.endDate) : ""}"></label>
<label>${t(L, "pay_pay_type")}<select name="type"><option value="MONTHLY"${e.payType === "MONTHLY" ? raw(" selected") : ""}>${t(L, "pay_type_MONTHLY")}</option><option value="HOURLY"${e.payType === "HOURLY" ? raw(" selected") : ""}>${t(L, "pay_type_HOURLY")}</option></select></label>
<label>${t(L, "pay_monthly", { cur: base })}<input name="gross" inputmode="decimal" size="9" value="${v(e.grossMonthly)}"></label>
<label>${t(L, "pay_hourly", { cur: base })}<input name="rate" inputmode="decimal" size="7" value="${v(e.hourlyRate)}"></label>
<label>IBAN<input name="iban" maxlength="40" size="22" value="${e.iban ?? ""}"></label>
<label>${t(L, "pay_tax_id")}<input name="tax_id" maxlength="40" value="${e.taxId ?? ""}"></label>
<label>${t(L, "pay_social_no")}<input name="social_no" maxlength="40" value="${e.socialNo ?? ""}"></label>
<button type="submit">${t(L, "save")}</button></form><p class="muted">${t(L, "pay_end_hint")}</p>` : h`<div class="card"><dl class="z"><dt>${t(L, "pay_start")}</dt><dd>${formatDate(ymd(e.startDate), L)}</dd>${e.endDate ? h`<dt>${t(L, "pay_end")}</dt><dd>${formatDate(ymd(e.endDate), L)}</dd>` : ""}</dl></div>`}
<h2>${t(L, "pay_history")}</h2>
${lines.length ? h`<div class="scroll"><table><thead><tr><th>${t(L, "dep_month")}</th><th class="n">${t(L, "pay_gross")}</th><th class="n">${t(L, "pay_net")}</th><th></th></tr></thead><tbody>
${lines.map((l) => h`<tr><td><a href="${path(`payroll/run?m=${l.run.month}`)}">${l.run.month}</a></td><td class="n">${amt(l.gross)}</td><td class="n">${amt(l.net)}</td><td><a href="${path(`payroll/slip?m=${l.run.month}&e=${e.id}`)}">${t(L, "pay_slip")}</a></td></tr>`)}
</tbody></table></div>` : h`<p class="muted">${t(L, "pay_history_none")}</p>`}
<p><a class="btn ghost" href="${path("payroll")}">${t(L, "nav_payroll")}</a></p>`;
    return send(reply, 200, page(ctxOf(s), `${e.number} · ${e.name}`, body, "payroll"));
  });

  app.post<{ Params: { id: string } }>("/panel/payroll/employees/:id", async (req, reply) => {
    if (!ID.test(req.params.id)) return reply.redirect(path("payroll"), 303);
    const back = path(`payroll/employees/${req.params.id}`);
    const w = await writer(req, reply, back); if (!w) return;
    const f = w.f;
    const r = await updateEmployee(db, w.s.tenant, actorOf(w.s), req.params.id, {
      name: f.get("name") ?? "", position: f.get("position") ?? "", startDate: f.get("start") ?? "", endDate: f.get("end") ?? "",
      payType: f.get("type") ?? "", grossMonthly: f.get("gross") ?? "", hourlyRate: f.get("rate") ?? "", iban: f.get("iban") ?? "",
      taxId: f.get("tax_id") ?? "", socialNo: f.get("social_no") ?? "", byName: w.s.userName,
    });
    return reply.redirect(r.ok ? `${back}?ok=1` : `${back}?e=${r.code}`, 303);
  });

  // ── Ведомость месяца ────────────────────────────────────────────────────
  app.get<{ Querystring: { m?: string; e?: string; ok?: string; detail?: string } }>("/panel/payroll/run", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const base = s.tenant.baseCurrency;
    const month = req.query.m && MONTH.test(req.query.m) ? req.query.m : thisMonth();
    if (!base) return reply.redirect(path("payroll"), 303);
    const dp = fiatDecimals(base);
    const amt = (v: Dec) => `${formatAmount(v.toString(), L, dp)} ${base}`;
    const run = await readRun(db, s.tenantId, month);
    const edit = s.role === "EDIT";
    const title = t(L, "pay_run_title", { m: month });
    const msg = h`${errorOf(L, req.query)}${req.query.ok ? messageOf(L, { ok: "1" }) : ""}`;
    if (!run) {
      const body = h`${msg}<p class="muted">${t(L, "pay_run_none", { m: month })}</p>${edit ? h`<form class="f" method="post" action="${path("payroll/run/draft")}">${csrfField(s)}<input type="hidden" name="m" value="${month}"><button type="submit">${t(L, "pay_run_draft")}</button></form>` : ""}
<p><a class="btn ghost" href="${path("payroll")}">${t(L, "nav_payroll")}</a></p>`;
      return send(reply, 200, page(ctxOf(s), title, body, "payroll"));
    }
    const tot = runTotals(run);
    const draft = run.status === "DRAFT";
    const money = edit && !draft ? await db.moneyAccount.findMany({ where: { tenantId: s.tenantId, unit: base, archivedAt: null, kind: { in: ["BANK", "CASH"] } }, orderBy: { name: "asc" } }) : [];
    const today = ymd(new Date());
    const cell = (l: (typeof run.lines)[number], f: Field) => draft && edit
      ? h`<td class="n"><input name="${f}:${l.employeeId}" value="${l[f].toString()}" inputmode="decimal" size="8" aria-label="${t(L, FIELD_KEY[f])}"${l.manual.includes(f) ? raw(' style="border-color:#f5a623"') : ""}><input type="hidden" name="o_${f}:${l.employeeId}" value="${l[f].toString()}"></td>`
      : h`<td class="n">${formatAmount(l[f].toString(), L, dp)}</td>`;
    const table = h`<div class="scroll"><table><thead><tr><th>${t(L, "pay_person")}</th><th class="n">${t(L, "pay_hours")}</th>${FIELDS.map((f) => h`<th class="n">${t(L, FIELD_KEY[f])}</th>`)}<th class="n">${t(L, "pay_net")}</th><th></th></tr></thead><tbody>
${run.lines.map((l) => h`<tr><td>${l.employee.name}</td><td class="n">${l.employee.payType === "HOURLY" && draft && edit ? h`<input name="hours:${l.employeeId}" value="${l.hours?.toString() ?? ""}" inputmode="decimal" size="5" aria-label="${t(L, "pay_hours")}"><input type="hidden" name="o_hours:${l.employeeId}" value="${l.hours?.toString() ?? ""}">` : l.hours ? l.hours.toString() : "—"}</td>
${FIELDS.map((f) => cell(l, f))}<td class="n"><b>${formatAmount(l.net.toString(), L, dp)}</b></td><td>${draft ? "" : h`<a href="${path(`payroll/slip?m=${month}&e=${l.employeeId}`)}">${t(L, "pay_slip")}</a>`}</td></tr>`)}
<tr class="total"><td>${t(L, "totals")}</td><td></td>${FIELDS.map((f) => h`<td class="n">${formatAmount(tot[f].toString(), L, dp)}</td>`)}<td class="n">${formatAmount(tot.net.toString(), L, dp)}</td><td></td></tr>
</tbody></table></div>`;
    const payForm = (what: "net" | "dues", done: string | null, label: PanelKey, sumV: Dec) => done
      ? h`<p>${t(L, what === "net" ? "pay_paid_net" : "pay_paid_dues")} · <a href="${path(`entries/${done}`)}">${t(L, "z_entry")}</a></p>`
      : edit && money.length ? h`<form class="f" method="post" action="${path("payroll/run/pay")}">${csrfField(s)}<input type="hidden" name="m" value="${month}"><input type="hidden" name="what" value="${what}">
<label>${t(L, "pay_from")}<select name="money">${money.map((m) => h`<option value="${m.id}">${m.name}</option>`)}</select></label><label>${t(L, "col_date")}<input type="date" name="date" value="${today}" max="${today}"></label>
<button type="submit">${t(L, label, { v: amt(sumV) })}</button></form>` : "";
    const body = h`${msg}<p class="muted">${t(L, draft ? "pay_run_hint_draft" : "pay_run_hint_posted")}</p>
${draft && edit ? h`<form method="post" action="${path("payroll/run/save")}">${csrfField(s)}<input type="hidden" name="m" value="${month}">${table}
<p class="muted">${t(L, "pay_edit_hint")}</p><p class="row"><button class="ghost" type="submit">${t(L, "pay_save_recalc")}</button></p></form>
<form class="f" method="post" action="${path("payroll/run/post")}">${csrfField(s)}<input type="hidden" name="m" value="${month}"><button type="submit">${t(L, "pay_post", { v: amt(tot.net) })}</button></form>` : table}
<div class="grid">
<div class="tile"><div class="muted">${t(L, "pay_cost_total")}</div><div class="v">${amt(tot.gross.plus(tot.siEmployer))}</div></div>
<div class="tile"><div class="muted">${t(L, "pay_to_employees")}</div><div class="v">${amt(tot.net)}</div></div>
<div class="tile"><div class="muted">${t(L, "pay_to_authorities")}</div><div class="v">${amt(tot.siEmployee.plus(tot.siEmployer).plus(tot.tax))}</div></div>
</div>
${draft ? "" : h`<h2>${t(L, "pay_payments")}</h2>${run.entryId ? h`<p>${t(L, "pay_posted_entry")} · <a href="${path(`entries/${run.entryId}`)}">${t(L, "z_entry")}</a></p>` : ""}
${payForm("net", run.payEntryId, "pay_pay_net", tot.net)}${payForm("dues", run.duesEntryId, "pay_pay_dues", tot.siEmployee.plus(tot.siEmployer).plus(tot.tax))}
${edit && !money.length && (!run.payEntryId || !run.duesEntryId) ? h`<p class="muted">${t(L, "pay_no_money")}</p>` : ""}
${edit && !run.payEntryId && !run.duesEntryId ? h`<details><summary>${t(L, "pay_unpost")}</summary><form class="f" method="post" action="${path("payroll/run/unpost")}">${csrfField(s)}<input type="hidden" name="m" value="${month}"><label>${t(L, "close_reason")}<input name="reason" required minlength="3" maxlength="500"></label><button class="danger" type="submit">${t(L, "pay_unpost")}</button></form></details>` : ""}`}
<p><a class="btn ghost" href="${path("payroll")}">${t(L, "nav_payroll")}</a></p>`;
    return send(reply, 200, page(ctxOf(s), title, body, "payroll"));
  });

  const monthOf = (f: URLSearchParams) => { const m = f.get("m") ?? ""; return MONTH.test(m) ? m : thisMonth(); };
  const runBack = (m: string) => path(`payroll/run?m=${m}`);

  app.post("/panel/payroll/run/draft", async (req, reply) => {
    const pre = new URLSearchParams(typeof req.body === "string" ? req.body : "");
    const m = MONTH.test(pre.get("m") ?? "") ? pre.get("m")! : thisMonth();
    const w = await writer(req, reply, runBack(m)); if (!w) return;
    const r = await draftRun(db, w.s.tenant, actorOf(w.s), monthOf(w.f), w.s.userName);
    return reply.redirect(r.ok ? runBack(m) : `${runBack(m)}&e=${r.code}`, 303);
  });

  app.post("/panel/payroll/run/save", async (req, reply) => {
    const pre = new URLSearchParams(typeof req.body === "string" ? req.body : "");
    const m = MONTH.test(pre.get("m") ?? "") ? pre.get("m")! : thisMonth();
    const w = await writer(req, reply, runBack(m)); if (!w) return;
    const f = w.f;
    const run = await readRun(db, w.s.tenantId, m);
    if (!run) return reply.redirect(runBack(m), 303);
    for (const l of run.lines) {
      const b: Record<string, string> = {};
      for (const k of ["hours", ...FIELDS]) {
        const v = f.get(`${k}:${l.employeeId}`); const o = f.get(`o_${k}:${l.employeeId}`);
        if (v === null || v.trim() === (o ?? "").trim()) continue;
        b[k] = v.trim();
      }
      if (!Object.keys(b).length) continue;
      const r = await editLine(db, w.s.tenant, actorOf(w.s), m, l.employeeId, { ...b, byName: w.s.userName });
      if (!r.ok) return reply.redirect(`${runBack(m)}&e=${r.code}&detail=${encodeURIComponent(l.employee.name)}`, 303);
    }
    const r = await draftRun(db, w.s.tenant, actorOf(w.s), m, w.s.userName);
    return reply.redirect(r.ok ? `${runBack(m)}&ok=1` : `${runBack(m)}&e=${r.code}`, 303);
  });

  app.post("/panel/payroll/run/post", async (req, reply) => {
    const pre = new URLSearchParams(typeof req.body === "string" ? req.body : "");
    const m = MONTH.test(pre.get("m") ?? "") ? pre.get("m")! : thisMonth();
    const w = await writer(req, reply, runBack(m)); if (!w) return;
    const r = await postRun(db, w.s.tenant, actorOf(w.s), m, w.s.userName);
    return reply.redirect(r.ok ? `${runBack(m)}&ok=1` : `${runBack(m)}&e=${r.code}${r.detail ? `&detail=${encodeURIComponent(r.detail)}` : ""}`, 303);
  });

  app.post("/panel/payroll/run/unpost", async (req, reply) => {
    const pre = new URLSearchParams(typeof req.body === "string" ? req.body : "");
    const m = MONTH.test(pre.get("m") ?? "") ? pre.get("m")! : thisMonth();
    const w = await writer(req, reply, runBack(m)); if (!w) return;
    const r = await unpostRun(db, w.s.tenant, actorOf(w.s), m, { reason: w.f.get("reason") ?? "", byName: w.s.userName });
    return reply.redirect(r.ok ? `${runBack(m)}&ok=1` : `${runBack(m)}&e=${r.code}`, 303);
  });

  app.post("/panel/payroll/run/pay", async (req, reply) => {
    const pre = new URLSearchParams(typeof req.body === "string" ? req.body : "");
    const m = MONTH.test(pre.get("m") ?? "") ? pre.get("m")! : thisMonth();
    const w = await writer(req, reply, runBack(m)); if (!w) return;
    const what = w.f.get("what") === "dues" ? "dues" : "net";
    const r = await payRun(db, w.s.tenant, actorOf(w.s), m, { what, moneyAccount: w.f.get("money") ?? "", date: w.f.get("date") ?? "", byName: w.s.userName });
    return reply.redirect(r.ok ? `${runBack(m)}&ok=1` : `${runBack(m)}&e=${r.code}`, 303);
  });

  // ── Расчётный листок ────────────────────────────────────────────────────
  app.get<{ Querystring: { m?: string; e?: string } }>("/panel/payroll/slip", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const m = req.query.m && MONTH.test(req.query.m) ? req.query.m : "";
    const run = m ? await readRun(db, s.tenantId, m) : null;
    const l = run?.lines.find((x) => x.employeeId === req.query.e);
    const base = s.tenant.baseCurrency;
    if (!run || !l || !base || run.status !== "POSTED") return send(reply, 404, page(ctxOf(s), t(L, "not_found"), h``, "payroll"));
    const dp = fiatDecimals(base);
    const amt = (v: Dec) => `${formatAmount(v.toString(), L, dp)} ${base}`;
    const e = l.employee;
    const body = h`<div class="card"><dl class="z">
<dt>${t(L, "pay_employer")}</dt><dd>${s.tenant.legalName ?? s.tenant.name}</dd>
<dt>${t(L, "pay_person")}</dt><dd>${e.name} · ${t(L, "col_no")} ${e.number}</dd>
${e.position ? h`<dt>${t(L, "pay_position")}</dt><dd>${e.position}</dd>` : ""}
<dt>${t(L, "dep_month")}</dt><dd>${m}</dd>
${l.hours ? h`<dt>${t(L, "pay_hours")}</dt><dd>${l.hours.toString()}</dd>` : ""}
<dt>${t(L, "pay_gross")}</dt><dd>${amt(l.gross)}</dd>
<dt>− ${t(L, "pay_si_employee")}</dt><dd>${amt(l.siEmployee)}</dd>
<dt>− ${t(L, "pay_tax")}</dt><dd>${amt(l.tax)}</dd>
<dt><b>${t(L, "pay_net")}</b></dt><dd><b>${amt(l.net)}</b></dd>
${e.iban ? h`<dt>IBAN</dt><dd>${e.iban}</dd>` : ""}
<dt class="muted">${t(L, "pay_si_employer")}</dt><dd class="muted">${amt(l.siEmployer)}</dd>
</dl></div><p class="muted">${t(L, "pay_slip_note")}</p>
<p class="row noprint"><a class="btn ghost" href="${path(`payroll/run?m=${m}`)}">${t(L, "pay_run_title", { m })}</a></p>`;
    return send(reply, 200, page(ctxOf(s), t(L, "pay_slip_title", { name: e.name, m }), body, "payroll"));
  });
}
