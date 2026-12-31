import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { PanelSession, PrismaClient, Tenant } from "@prisma/client";
import type { Actor } from "../audit.js";
import { closeShift, createDesk, listDesks, listShifts, moveCash, openShift, readShift } from "../core/cash.js";
import { TRANSIT, zTotals } from "../core/cash-rules.js";
import { accountBalance } from "../core/routes.js";
import { Dec } from "../core/money.js";
import { fiatDecimals } from "../core/units.js";
import { formatAmount, formatDate, panelLocale, ymd, type PanelLocale } from "./format.js";
import { h, page, raw, type Html, type PageCtx } from "./html.js";
import { t, type PanelKey } from "./i18n.js";

// Кассы и смены в панели (шаг 5, слайс KH). Писать может роль EDIT; формы несут токен,
// выведенный из сеанса (сам сеанс — в cookie HttpOnly, его не знает чужая страница).

type Sess = PanelSession & { tenant: Tenant };
export type CashPageDeps = {
  db: PrismaClient;
  path: (sub?: string) => string;
  session: (req: FastifyRequest, reply: FastifyReply) => Promise<Sess | null>;
  send: (reply: FastifyReply, status: number, html: string) => unknown;
  ctxOf: (s: Sess) => PageCtx;
  actorOf: (s: Sess) => Actor;
  csrfOf: (s: Sess) => string;
};

const ID = /^[a-z0-9]{20,40}$/;
const dt = (d: Date, L: PanelLocale) => `${formatDate(ymd(d), L)} ${d.toISOString().slice(11, 16)} UTC`;

function form(body: unknown): URLSearchParams {
  return new URLSearchParams(typeof body === "string" ? body : "");
}

export function registerCashPages(app: FastifyInstance, d: CashPageDeps) {
  const { db, path, session, send, ctxOf, actorOf, csrfOf } = d;
  const csrfField = (s: Sess) => h`<input type="hidden" name="csrf" value="${csrfOf(s)}">`;
  const amt = (v: Dec | string | null | undefined, L: PanelLocale, unit: string) =>
    v == null ? "" : `${formatAmount(v.toString(), L, fiatDecimals(unit))} ${unit}`;

  function messageOf(L: PanelLocale, q: { e?: string; ok?: string }): Html {
    if (q.ok) return h`<div class="msg ok">${t(L, "saved")}</div>`;
    if (!q.e) return raw("");
    const key = `err_${q.e}` as PanelKey;
    const text = /^[a-z_]{2,40}$/.test(q.e) && t(L, key) !== key ? t(L, key) : t(L, "err_generic");
    return h`<div class="msg bad">${text}</div>`;
  }

  /** Писать — только роли EDIT и только формой этого сеанса. */
  async function writer(req: FastifyRequest, reply: FastifyReply, back: string): Promise<{ s: Sess; f: URLSearchParams } | null> {
    const s = await session(req, reply); if (!s) return null;
    const f = form(req.body);
    if (f.get("csrf") !== csrfOf(s)) { reply.redirect(`${back}?e=csrf`, 303); return null; }
    if (s.role !== "EDIT") { reply.redirect(`${back}?e=forbidden`, 303); return null; }
    return { s, f };
  }

  // ── Список касс ──────────────────────────────────────────────────────────
  app.get<{ Querystring: { e?: string; ok?: string } }>("/panel/cash", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const desks = (await listDesks(db, s.tenantId)).filter((x) => !x.archived);
    const places = s.role === "EDIT"
      ? await db.dimension.findMany({ where: { tenantId: s.tenantId, kind: { in: ["POINT", "BRANCH"] }, archivedAt: null }, orderBy: { name: "asc" } })
      : [];
    const cur = s.tenant.baseCurrency ?? "EUR";
    const body = h`${messageOf(L, req.query)}<p class="muted">${t(L, "cash_intro")}</p>
${desks.length
  ? h`<div class="grid">${desks.map((x) => h`<div class="tile"><div><b>${x.name}</b>${x.point ? h` <span class="muted">· ${x.point}</span>` : ""}</div>
<div class="muted">${t(L, "desk_balance")}</div><div class="v">${amt(x.balance, L, x.unit)}</div>
<div class="muted">${x.open_shift ? t(L, "desk_open_shift", { n: x.open_shift.number, who: x.open_shift.openedByName, at: dt(x.open_shift.openedAt, L) }) : t(L, "desk_no_shift")}</div>
<p><a class="btn ghost" href="${path(`cash/${x.id}`)}">${t(L, "desk_go")}</a></p></div>`)}</div>`
  : h`<p class="muted">${t(L, "cash_none")}</p>`}
${s.role === "EDIT"
  ? h`<h2>${t(L, "desk_new")}</h2><form class="f" method="post" action="${path("cash")}">${csrfField(s)}
<label>${t(L, "desk_name")}<input name="name" required maxlength="120"></label>
<label>${t(L, "desk_unit")}<input name="unit" value="${cur}" maxlength="3" size="4"></label>
<label>${t(L, "desk_point")}<select name="parent"><option value="">${t(L, "desk_point_none")}</option>${places.map((p) => h`<option value="${p.id}">${p.name}</option>`)}</select></label>
<button type="submit">${t(L, "desk_create")}</button></form>`
  : h`<p class="muted">${t(L, "cash_forbidden")}</p>`}`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_cash"), body, "cash"));
  });

  app.post("/panel/cash", async (req, reply) => {
    const back = path("cash");
    const w = await writer(req, reply, back); if (!w) return;
    const r = await createDesk(db, w.s.tenant, actorOf(w.s), {
      name: w.f.get("name") ?? "", unit: w.f.get("unit") || undefined, parent: w.f.get("parent") || undefined, byName: w.s.userName,
    });
    return reply.redirect(r.ok ? path(`cash/${r.money_account}?ok=1`) : `${back}?e=${r.code}`, 303);
  });

  // ── Касса ────────────────────────────────────────────────────────────────
  app.get<{ Params: { id: string }; Querystring: { e?: string; ok?: string } }>("/panel/cash/:id", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const m = ID.test(req.params.id)
      ? await db.moneyAccount.findFirst({ where: { id: req.params.id, tenantId: s.tenantId, kind: "CASH" }, include: { dimension: { select: { name: true, parent: { select: { name: true } } } } } })
      : null;
    if (!m) return send(reply, 404, page(ctxOf(s), t(L, "not_found"), h``, "cash"));
    const unit = m.unit;
    const book = await accountBalance(db, m.accountId);
    const open = await db.cashShift.findFirst({ where: { moneyAccountId: m.id, status: "OPEN" }, include: { moves: { orderBy: { at: "asc" } } } });
    const history = await listShifts(db, s.tenantId, m.id, 30);
    const counters = open && s.role === "EDIT"
      ? await db.moneyAccount.findMany({ where: { tenantId: s.tenantId, unit, archivedAt: null, id: { not: m.id } }, orderBy: { createdAt: "asc" } })
      : [];
    const counterName = new Map(counters.map((c) => [c.id, c.name]));
    const nameOfCounter = async (c: string) => c === TRANSIT ? t(L, "counter_transit")
      : counterName.get(c) ?? (await db.moneyAccount.findUnique({ where: { id: c }, select: { name: true } }))?.name ?? c;
    const moveRows: Html[] = [];
    for (const mv of open?.moves ?? []) {
      moveRows.push(h`<tr><td class="n">${mv.at.toISOString().slice(11, 16)}</td><td>${t(L, mv.kind === "CASH_IN" ? "move_CASH_IN" : "move_CASH_OUT")}${mv.memo ? h`<div class="muted">${mv.memo}</div>` : ""}</td><td>${await nameOfCounter(mv.counter)}</td><td>${mv.byName}</td><td class="n">${mv.kind === "CASH_OUT" ? "−" : ""}${amt(mv.amount, L, unit)}</td><td><a href="${path(`entries/${mv.entryId}`)}">${t(L, "z_entry")}</a></td></tr>`);
    }
    const dp = fiatDecimals(unit);
    const plain = (v: Dec) => v.toFixed(dp);
    const edit = s.role === "EDIT";
    const openBlock = open
      ? h`<div class="card"><h2>${t(L, "shift_current", { n: open.number })}</h2>
<p class="muted">${t(L, "shift_opened", { at: dt(open.openedAt, L), who: open.openedByName, count: amt(open.openingCount, L, unit) })}</p>
<p><a href="${path(`shifts/${open.id}`)}">${t(L, "z_title", { n: open.number })}</a></p>
<h2>${t(L, "shift_moves")}</h2>
${moveRows.length ? h`<div class="scroll"><table><tbody>${moveRows}</tbody></table></div>` : h`<p class="muted">${t(L, "moves_none")}</p>`}
${edit ? h`<h2>${t(L, "move_title")}</h2><form class="f" method="post" action="${path(`shifts/${open.id}/move`)}">${csrfField(s)}
<label>${t(L, "move_kind")}<select name="kind"><option value="CASH_IN">${t(L, "move_CASH_IN")}</option><option value="CASH_OUT">${t(L, "move_CASH_OUT")}</option></select></label>
<label>${t(L, "move_amount", { cur: unit })}<input name="amount" inputmode="decimal" required size="10"></label>
<label>${t(L, "move_counter")}<select name="counter"><option value="${TRANSIT}">${t(L, "counter_transit")}</option>${counters.map((c) => h`<option value="${c.id}">${c.name}</option>`)}</select></label>
<label>${t(L, "move_memo")}<input name="memo" maxlength="200"></label>
<button type="submit">${t(L, "move_btn")}</button></form>
<h2>${t(L, "close_title")}</h2><p class="muted">${t(L, "close_hint")}</p>
<form class="f" method="post" action="${path(`shifts/${open.id}/close`)}">${csrfField(s)}
<label>${t(L, "close_sales", { cur: unit })}<input name="cash_sales" inputmode="decimal" size="10"></label>
<label>${t(L, "close_counted", { cur: unit })}<input name="counted" inputmode="decimal" required size="10"></label>
<label>${t(L, "close_note")}<input name="note" maxlength="500"></label>
<button type="submit">${t(L, "close_btn")}</button></form>` : ""}</div>`
      : edit
        ? h`<div class="card"><h2>${t(L, "shift_open_title")}</h2><p class="muted">${t(L, "shift_open_hint")}</p>
<form class="f" method="post" action="${path(`cash/${m.id}/open`)}">${csrfField(s)}
<label>${t(L, "shift_count", { cur: unit })}<input name="count" inputmode="decimal" required size="10" value="${plain(book)}"></label>
<button type="submit">${t(L, "shift_open_btn")}</button></form></div>`
        : h`<p class="muted">${t(L, "desk_no_shift")} · ${t(L, "cash_forbidden")}</p>`;
    const body = h`${messageOf(L, req.query)}
<p class="muted">${m.dimension?.parent?.name ?? ""}</p>
<div class="tile"><div class="muted">${t(L, "desk_balance")}</div><div class="v">${amt(book, L, unit)}</div></div>
${openBlock}
<h2>${t(L, "shifts_history")}</h2>
${history.length ? h`<div class="scroll"><table><thead><tr><th>${t(L, "col_no")}</th><th>${t(L, "z_opened")}</th><th>${t(L, "z_closed")}</th><th class="n">${t(L, "z_counted")}</th><th class="n">${t(L, "z_surplus")} / ${t(L, "z_shortage")}</th></tr></thead><tbody>
${history.map((x) => h`<tr><td><a href="${path(`shifts/${x.id}`)}">№ ${x.number}</a> · ${t(L, x.status === "OPEN" ? "shift_state_OPEN" : "shift_state_CLOSED")}</td><td>${dt(x.openedAt, L)} · ${x.openedByName}</td><td>${x.closedAt ? h`${dt(x.closedAt, L)} · ${x.closedByName ?? ""}` : ""}</td><td class="n">${amt(x.countedCash, L, unit)}</td><td class="n">${x.difference && !x.difference.isZero() ? amt(x.difference, L, unit) : ""}</td></tr>`)}
</tbody></table></div>` : h`<p class="muted">${t(L, "shifts_none")}</p>`}
<p><a class="btn ghost" href="${path("cash")}">${t(L, "nav_cash")}</a></p>`;
    return send(reply, 200, page(ctxOf(s), m.name, body, "cash"));
  });

  app.post<{ Params: { id: string } }>("/panel/cash/:id/open", async (req, reply) => {
    if (!ID.test(req.params.id)) return reply.redirect(path("cash"), 303);
    const back = path(`cash/${req.params.id}`);
    const w = await writer(req, reply, back); if (!w) return;
    const r = await openShift(db, w.s.tenant, actorOf(w.s), { moneyAccount: req.params.id, count: w.f.get("count") ?? "", byName: w.s.userName });
    return reply.redirect(r.ok ? `${back}?ok=1` : `${back}?e=${r.code}`, 303);
  });

  async function shiftDesk(id: string, tenantId: string) {
    return ID.test(id) ? db.cashShift.findFirst({ where: { id, tenantId }, select: { id: true, moneyAccountId: true } }) : null;
  }

  app.post<{ Params: { id: string } }>("/panel/shifts/:id/move", async (req, reply) => {
    const s0 = await session(req, reply); if (!s0) return;
    const sh = await shiftDesk(req.params.id, s0.tenantId);
    if (!sh) return reply.redirect(path("cash"), 303);
    const back = path(`cash/${sh.moneyAccountId}`);
    const w = await writer(req, reply, back); if (!w) return;
    const kind = w.f.get("kind") === "CASH_OUT" ? "CASH_OUT" : "CASH_IN";
    const r = await moveCash(db, w.s.tenant, actorOf(w.s), {
      shift: sh.id, kind, amount: w.f.get("amount") ?? "", counter: w.f.get("counter") || undefined, memo: w.f.get("memo") ?? undefined, byName: w.s.userName,
    });
    return reply.redirect(r.ok ? `${back}?ok=1` : `${back}?e=${r.code}`, 303);
  });

  app.post<{ Params: { id: string } }>("/panel/shifts/:id/close", async (req, reply) => {
    const s0 = await session(req, reply); if (!s0) return;
    const sh = await shiftDesk(req.params.id, s0.tenantId);
    if (!sh) return reply.redirect(path("cash"), 303);
    const back = path(`cash/${sh.moneyAccountId}`);
    const w = await writer(req, reply, back); if (!w) return;
    const r = await closeShift(db, w.s.tenant, actorOf(w.s), {
      shift: sh.id, cashSales: w.f.get("cash_sales") ?? "", counted: w.f.get("counted") ?? "", note: w.f.get("note") ?? undefined, byName: w.s.userName,
    });
    return reply.redirect(r.ok ? path(`shifts/${sh.id}?ok=1`) : `${back}?e=${r.code}`, 303);
  });

  // ── Z-отчёт ──────────────────────────────────────────────────────────────
  app.get<{ Params: { id: string }; Querystring: { ok?: string } }>("/panel/shifts/:id", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const z = ID.test(req.params.id) ? await readShift(db, s.tenantId, req.params.id) : null;
    if (!z) return send(reply, 404, page(ctxOf(s), t(L, "not_found"), h``, "cash"));
    const unit = z.moneyAccount.unit;
    const sumOf = (k: "CASH_IN" | "CASH_OUT") => z.moves.filter((m) => m.kind === k).reduce((a, m) => a.plus(m.amount), new Dec(0));
    const cashIn = sumOf("CASH_IN"), cashOut = sumOf("CASH_OUT");
    const row = (k: PanelKey, v: Dec | null | undefined) => h`<dt>${t(L, k)}</dt><dd>${amt(v ?? new Dec(0), L, unit)}</dd>`;
    const entryLink = (id: string | null) => id ? h` · <a href="${path(`entries/${id}`)}">${t(L, "z_entry")}</a>` : "";
    let closing: Html = h`<p class="muted">${t(L, "z_still_open")}</p>`;
    if (z.status === "CLOSED" && z.closingBook && z.countedCash && z.difference) {
      const tot = zTotals({ openingCount: z.openingCount, cashIn, cashOut, cashSales: z.cashSales ?? new Dec(0), closingBook: z.closingBook, counted: z.countedCash });
      const diff = z.difference;
      closing = h`${row("z_sales", z.cashSales)}${row("z_expected", tot.expected)}
${tot.other.isZero() ? "" : row("z_other", tot.other)}
${row("z_closing_book", z.closingBook)}${row("z_counted", z.countedCash)}
<dt><b>${t(L, diff.isZero() ? "z_exact" : diff.gt(0) ? "z_surplus" : "z_shortage")}</b>${entryLink(z.diffEntryId)}</dt><dd><b class="${diff.isZero() ? "ok" : "bad"}">${diff.isZero() ? "" : amt(diff.abs(), L, unit)}</b></dd>`;
    }
    const openDiff = z.openingCount.minus(z.openingBook);
    const body = h`${req.query.ok ? h`<div class="msg ok">${t(L, "saved")}</div>` : ""}
<div class="card"><dl class="z">
<dt>${t(L, "z_desk")}</dt><dd>${z.moneyAccount.name}${z.moneyAccount.dimension?.parent?.name ? ` · ${z.moneyAccount.dimension.parent.name}` : ""}</dd>
<dt>${t(L, "z_opened")}</dt><dd>${dt(z.openedAt, L)} · ${z.openedByName}</dd>
${z.closedAt ? h`<dt>${t(L, "z_closed")}</dt><dd>${dt(z.closedAt, L)} · ${z.closedByName ?? ""}</dd>` : ""}
${row("z_opening_book", z.openingBook)}
<dt>${t(L, "z_opening_count")}${openDiff.isZero() ? "" : entryLink(z.openEntryId)}</dt><dd>${amt(z.openingCount, L, unit)}</dd>
${row("z_cash_in", cashIn)}${row("z_cash_out", cashOut)}
${z.status === "CLOSED" ? closing : ""}
${z.note ? h`<dt>${t(L, "z_note")}</dt><dd>${z.note}</dd>` : ""}
</dl>${z.status === "OPEN" ? closing : ""}</div>
<p class="muted noprint">${t(L, "z_print")}</p>
<p class="noprint"><a class="btn ghost" href="${path(`cash/${z.moneyAccountId}`)}">${z.moneyAccount.name}</a></p>`;
    return send(reply, 200, page(ctxOf(s), t(L, "z_title", { n: z.number }), body, "cash"));
  });
}
