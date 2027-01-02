import { createHash, randomBytes } from "node:crypto";
import { billingState, limitsOf } from "../billing.js";
import { effectiveRole, recordEntry, seatVerdict } from "../core/panel-users.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { PanelSession, PrismaClient, Tenant } from "@prisma/client";
import { audit, type Actor } from "../audit.js";
import { trialBalance, unitBalances } from "../core/routes.js";
import { fiatDecimals } from "../core/units.js";
import { dateParam, formatAmount, formatDate, monthStartOf, panelLocale, ymd, type PanelLocale } from "./format.js";
import { h, page, raw, type Html, type PageCtx } from "./html.js";
import { actionLabel, t, type PanelKey } from "./i18n.js";
import { balanceSheet, csv, profitAndLoss, type ReportBlock, type TBRow } from "./reports.js";
import { registerCashPages } from "./cash-pages.js";
import { registerAssetPages } from "./asset-pages.js";
import { registerStockPages } from "./stock-pages.js";
import { registerPayrollPages } from "./payroll-pages.js";
import { registerInvoicePages } from "./invoice-pages.js";
import { registerBankPages } from "./bank-pages.js";
import { registerCryptoPages } from "./crypto-pages.js";
import { registerCountryPages } from "./country-pages.js";
import { registerTaxCodePages } from "./tax-code-pages.js";
import { registerPeriodPages } from "./period-pages.js";
import { registerUserPages } from "./user-pages.js";
import { registerClientPages } from "./client-pages.js";
import { dimSelect, registerStructurePages } from "./structure-pages.js";
import { reportDimension } from "../core/dimensions.js";
import { registerExportPages } from "./export-pages.js";
import { registerVatPages } from "./vat-pages.js";
import { registerVatReturnPages } from "./vat-return-pages.js";
import { registerEntryPages, reverseForm } from "./entry-pages.js";
import { messageOf } from "./forms.js";
import type { Fetcher } from "../chain/read.js";

// Панель клиента (шаг 4). Входа по паролю нет: платформа своим ключом выдаёт одноразовую
// ссылку тому, кого опознала сама, и называет его права (`VIEW` — смотреть, `EDIT` —
// ещё и выгружать). Ссылка живёт две минуты, сеанс — восемь часов без продления.

export const PANEL_LINK_TTL_MS = 2 * 60_000;
export const PANEL_SESSION_TTL_MS = 8 * 3600_000;
const COOKIE = "tb_panel";
const PAGE = 50;

export const panelHash = (raw: string) => createHash("sha256").update(raw).digest("hex");
export const newPanelToken = () => randomBytes(32).toString("base64url");
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

function cookieOf(req: FastifyRequest): string | null {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) { const val = v.join("="); return TOKEN_RE.test(val) ? val : null; }
  }
  return null;
}

/** Язык, когда сеанса нет: по заголовку браузера, иначе английский. */
function askedLocale(req: FastifyRequest): PanelLocale {
  return /^\s*ru\b/i.test(String(req.headers["accept-language"] ?? "")) ? "ru" : "en";
}

type Sess = PanelSession & { tenant: Tenant };

export function registerPanel(app: FastifyInstance, { db, base, chainFetch, sourceEntry = {} }: { db: PrismaClient; base: string; chainFetch?: Fetcher; sourceEntry?: Record<string, string> }) {
  const path = (sub = "") => `${base}/panel/${sub}`;
  const cookiePath = `${base}/panel`;

  function send(reply: FastifyReply, status: number, html: string) {
    return reply.code(status)
      .header("content-type", "text/html; charset=utf-8")
      .header("cache-control", "no-store")
      .header("x-frame-options", "DENY")
      .header("referrer-policy", "no-referrer")
      .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
      .send(html);
  }
  const ctxOf = (s: Sess): PageCtx => ({ base, locale: panelLocale(s.locale), tenantName: s.tenant.name, userName: s.userName, role: s.role, advisor: s.advisor });
  const actorOf = (s: Sess): Actor => ({ kind: "PANEL_USER", id: s.userRef });

  function notice(reply: FastifyReply, status: number, locale: PanelLocale, title: "enter_failed_title" | "session_gone_title", text: "enter_failed" | "session_gone" | "suspended" | "user_blocked" | "enter_users_limit") {
    return send(reply, status, page({ base, locale }, t(locale, title), h`<p>${t(locale, text)}</p><p><a class="btn" href="/">${t(locale, "back_to_trientes")}</a></p>`));
  }

  async function session(req: FastifyRequest, reply: FastifyReply): Promise<Sess | null> {
    const tok = cookieOf(req);
    const s = tok ? await db.panelSession.findUnique({ where: { hash: panelHash(tok) }, include: { tenant: true } }) : null;
    if (!s || s.endedAt || s.expiresAt.getTime() <= Date.now()) {
      notice(reply, 401, s ? panelLocale(s.locale) : askedLocale(req), "session_gone_title", "session_gone");
      return null;
    }
    if (s.tenant.status !== "ACTIVE") { notice(reply, 403, panelLocale(s.locale), "session_gone_title", "suspended"); return null; }
    return s;
  }

  // ── Вход по одноразовой ссылке ───────────────────────────────────────────
  app.get<{ Querystring: { t?: string } }>("/panel/enter", async (req, reply) => {
    const tok = req.query.t ?? "";
    if (!TOKEN_RE.test(tok)) return notice(reply, 400, askedLocale(req), "enter_failed_title", "enter_failed");
    const hash = panelHash(tok);
    const link = await db.panelLink.findUnique({ where: { hash }, include: { tenant: true } });
    const L = link ? panelLocale(link.locale) : askedLocale(req);
    // Гасим условно: два перехода по одной ссылке — один сеанс.
    const used = link
      ? await db.panelLink.updateMany({ where: { id: link.id, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } })
      : { count: 0 };
    if (!link || used.count === 0) return notice(reply, 410, L, "enter_failed_title", "enter_failed");
    if (link.tenant.status !== "ACTIVE") return notice(reply, 403, L, "enter_failed_title", "suspended");
    // Решение организации проверяется и здесь: между выдачей ссылки и переходом две минуты,
    // и за них человека могли закрыть или занять последнее место (KQ).
    const plan = await db.plan.findUnique({ where: { key: link.tenant.planKey } });
    const seat = await seatVerdict(db, link.tenantId, link.userRef, plan ? limitsOf(plan.limits).users : null);
    if (seat !== "ok") return notice(reply, 403, L, "enter_failed_title", seat === "blocked" ? "user_blocked" : "enter_users_limit");
    const raw = newPanelToken();
    await db.$transaction(async (tx) => {
      const u = await recordEntry(tx, link);
      await tx.panelSession.create({
        data: {
          tenantId: link.tenantId, hash: panelHash(raw), userRef: link.userRef, userName: link.userName,
          role: effectiveRole(link.role, u.roleCap), manager: link.manager, advisor: link.advisor, locale: link.locale,
          expiresAt: new Date(Date.now() + PANEL_SESSION_TTL_MS),
        },
      });
      await audit(tx, { kind: "PANEL_USER", id: link.userRef }, "PANEL_ENTERED", link.tenantId, { name: link.userName, role: effectiveRole(link.role, u.roleCap) });
    });
    return reply
      .header("set-cookie", `${COOKIE}=${raw}; Path=${cookiePath}; HttpOnly; Secure; SameSite=Lax; Max-Age=${PANEL_SESSION_TTL_MS / 1000}`)
      .header("cache-control", "no-store")
      .redirect(path(), 303);
  });

  app.post("/panel/logout", async (req, reply) => {
    const tok = cookieOf(req);
    if (tok) await db.panelSession.updateMany({ where: { hash: panelHash(tok), endedAt: null }, data: { endedAt: new Date() } });
    return reply
      .header("set-cookie", `${COOKIE}=; Path=${cookiePath}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`)
      .header("cache-control", "no-store")
      .redirect(path("bye"), 303);
  });

  app.get("/panel", async (_req, reply) => reply.redirect(path(), 308));

  app.get("/panel/bye", async (_req, reply) =>
    send(reply, 200, page({ base, locale: "en" }, "Trientes Books", h`<p><a class="btn" href="/">${t("en", "back_to_trientes")}</a></p>`)));

  // ── Общие кусочки ────────────────────────────────────────────────────────
  const dpOf = (tenant: Tenant) => (tenant.baseCurrency ? fiatDecimals(tenant.baseCurrency) : 2);
  const money = (s: Sess, v: string) => formatAmount(v, panelLocale(s.locale), dpOf(s.tenant));

  function periodForm(s: Sess, action: string, from: string, to: string, single = false, dim?: DimPick): Html {
    const L = panelLocale(s.locale);
    const sel = dim ? dimSelect(L, dim.all, dim.current?.root.id) : "";
    const note = dim?.current ? h`<p class="muted">${t(L, "dim_report_for", { name: dim.current.root.name, kind: t(L, `dim_one_${dim.current.root.kind}` as PanelKey) })}</p>` : "";
    return single
      ? h`<form class="f" method="get" action="${path(action)}"><label>${t(L, "at")}<input type="date" name="at" value="${to}"></label><button type="submit">${t(L, "show")}</button></form>`
      : h`<form class="f" method="get" action="${path(action)}"><label>${t(L, "from")}<input type="date" name="from" value="${from}"></label><label>${t(L, "to")}<input type="date" name="to" value="${to}"></label>${sel}<button type="submit">${t(L, "show")}</button></form>${note}`;
  }

  type DimPick = { all: Awaited<ReturnType<typeof db.dimension.findMany>>; current: Awaited<ReturnType<typeof reportDimension>> };
  /** Аналитика отчёта из `?dim=`: чужая или выдуманная — вся организация (правило DC). */
  async function dimPick(s: Sess, q: unknown): Promise<DimPick> {
    const id = typeof q === "string" && /^[a-z0-9]{10,40}$/.test(q) ? q : undefined;
    const [all, current] = await Promise.all([
      db.dimension.findMany({ where: { tenantId: s.tenantId }, orderBy: [{ kind: "asc" }, { name: "asc" }] }),
      reportDimension(db, s.tenantId, id),
    ]);
    return { all, current };
  }

  function range(q: { from?: unknown; to?: unknown }) {
    const now = new Date();
    let from = dateParam(q.from, monthStartOf(now));
    let to = dateParam(q.to, ymd(now));
    if (from > to) [from, to] = [to, from];
    return { from, to };
  }

  /** `pnl` — для отчёта о прибылях и убытках: без проводок закрытия года. */
  async function tb(s: Sess, from: string, to: string, dims?: readonly string[], pnl = false): Promise<TBRow[]> {
    return (await trialBalance(db, s.tenantId, from, to, dims, undefined, { excludeClosing: pnl })).accounts as TBRow[];
  }

  function reportTable(s: Sess, title: string, b: ReportBlock): Html {
    const L = panelLocale(s.locale);
    return h`<h2>${title}</h2><div class="scroll"><table><thead><tr><th>${t(L, "col_code")}</th><th>${t(L, "col_name")}</th><th class="n">${t(L, "col_amount")}</th></tr></thead><tbody>
${b.lines.map((l) => h`<tr><td>${l.code}</td><td>${l.name}</td><td class="n">${money(s, l.amount)}</td></tr>`)}
<tr class="total"><td></td><td>${t(L, "totals")}</td><td class="n">${money(s, b.total)}</td></tr></tbody></table></div>`;
  }

  type EntryRow = Awaited<ReturnType<typeof loadEntries>>[number];
  async function loadEntries(tenantId: string, where: { before?: number; id?: string }, take: number) {
    return db.entry.findMany({
      where: { tenantId, ...(where.id ? { id: where.id } : {}), ...(where.before ? { number: { lt: where.before } } : {}) },
      orderBy: { number: "desc" }, take,
      include: {
        lines: { orderBy: { n: "asc" }, include: { account: { select: { code: true, name: true } } } },
        reverses: { select: { number: true } },
        reversedBy: { select: { id: true } },
      },
    });
  }

  function entryBlock(s: Sess, e: EntryRow, link: boolean): Html {
    const L = panelLocale(s.locale);
    const dr = e.docRef as { id?: string; kind?: string } | null;
    const handMade = dr?.kind === "manual" || dr?.kind === "opening";
    // «Документ Trientes» — только у того, что прислал Trientes; у своих документов книги (счёт, касса, выписка) его нет.
    const ref = handMade || e.actorKind !== "PLATFORM_KEY" ? null : dr?.id ?? (e.externalId?.startsWith("hj:") ? e.externalId.slice(3) : null);
    const head = link ? h`<a href="${path(`entries/${e.id}`)}">№ ${e.number}</a>` : h`№ ${e.number}`;
    return h`<div class="card"><div><b>${head}</b> · ${formatDate(ymd(e.date), L)} · ${e.memo ?? ""}</div>
<div class="muted">${[handMade ? t(L, dr?.kind === "opening" ? "me_opening_title" : "me_by_hand") : "", e.reverses ? t(L, "storno_of", { n: e.reverses.number }) : "", e.reversedBy ? t(L, "reversed_by") : "", ref ? t(L, "source_doc", { id: ref }) : ""].filter(Boolean).join(" · ")}</div>
<div class="scroll"><table><thead><tr><th>${t(L, "col_account")}</th><th class="n">${t(L, "col_debit")}</th><th class="n">${t(L, "col_credit")}</th><th class="n">${t(L, "col_amount")}</th></tr></thead><tbody>
${e.lines.map((l) => {
  const v = money(s, l.baseAmount.toString());
  const unitAmt = l.unit !== s.tenant.baseCurrency ? `${formatAmount(l.amount.toString(), L, 0)} ${l.unit}` : "";
  return h`<tr><td>${l.account.code} ${l.account.name}${l.memo ? h`<div class="muted">${l.memo}</div>` : ""}</td><td class="n">${l.side === "D" ? v : ""}</td><td class="n">${l.side === "C" ? v : ""}</td><td class="n">${unitAmt}</td></tr>`;
})}</tbody></table></div></div>`;
  }

  // ── Сводка ───────────────────────────────────────────────────────────────
  app.get("/panel/", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const now = new Date();
    const pl = profitAndLoss(await tb(s, monthStartOf(now), ymd(now), undefined, true));
    const moneyRows = await db.moneyAccount.findMany({ where: { tenantId: s.tenantId, archivedAt: null }, orderBy: { createdAt: "asc" } });
    const bal = await unitBalances(db, moneyRows.map((m) => m.accountId));
    const recent = await loadEntries(s.tenantId, {}, 5);
    const count = await db.entry.count({ where: { tenantId: s.tenantId } });
    const cur = s.tenant.baseCurrency;
    const plan = await db.plan.findUnique({ where: { key: s.tenant.planKey } });
    const bill = plan ? billingState(plan, s.tenant, now) : null;
    const billLine = !bill || bill.state === "free" ? ""
      : h`<div class="msg ${bill.state === "due" || bill.state === "lapsed" ? "bad" : "ok"}">${t(L, `billing_${bill.state}`, { d: bill.until ? formatDate(bill.until, L) : "" })}</div>`;
    const body = h`
${billLine}
<p class="muted">${cur ? t(L, "base_currency", { cur }) : t(L, "no_base")} · ${t(L, "entries_count", { n: count })}</p>
<p class="muted">${t(L, "readonly_note")}</p>
<h2>${t(L, "month_to_date")}</h2>
<div class="grid">
<div class="tile"><div class="muted">${t(L, "income")}</div><div class="v">${money(s, pl.income.total)}</div></div>
<div class="tile"><div class="muted">${t(L, "expenses")}</div><div class="v">${money(s, pl.expense.total)}</div></div>
<div class="tile"><div class="muted">${t(L, "result")}</div><div class="v">${money(s, pl.result)}</div></div>
</div>
<h2>${t(L, "money")}</h2>
${moneyRows.length
  ? h`<div class="grid">${moneyRows.map((m) => {
      const v = (bal.get(m.accountId) ?? 0).toString();
      const shown = m.unit === cur ? money(s, v) : formatAmount(v, L, 0);
      return h`<div class="tile"><div class="muted">${m.name}</div><div class="v">${shown} ${m.unit}</div></div>`;
    })}</div>`
  : h`<p class="muted">${t(L, "money_none")}</p>`}
<h2>${t(L, "recent")}</h2>
${recent.length ? recent.map((e) => entryBlock(s, e, true)) : h`<p class="muted">${t(L, "entries_none")}</p>`}
${recent.length ? h`<p><a class="btn ghost" href="${path("journal")}">${t(L, "all_entries")}</a></p>` : ""}`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_summary"), body, "summary"));
  });

  // ── Журнал ───────────────────────────────────────────────────────────────
  app.get<{ Querystring: { before?: string } }>("/panel/journal", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const before = /^\d{1,9}$/.test(req.query.before ?? "") ? Number(req.query.before) : undefined;
    const rows = await loadEntries(s.tenantId, { before }, PAGE);
    const actions = s.role === "EDIT" && s.tenant.baseCurrency
      ? h`<div class="row"><a class="btn" href="${path("entries/new")}">${t(L, "me_new_title")}</a><a class="btn ghost" href="${path("entries/new?opening=1")}">${t(L, "me_opening_title")}</a></div>` : h``;
    const body = h`${actions}${rows.length ? rows.map((e) => entryBlock(s, e, true)) : h`<p class="muted">${t(L, "entries_none")}</p>`}
${rows.length === PAGE ? h`<p><a class="btn ghost" href="${path(`journal?before=${rows[rows.length - 1].number}`)}">${t(L, "older")}</a></p>` : ""}`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_journal"), body, "journal"));
  });

  app.get<{ Params: { id: string }; Querystring: { e?: string; ok?: string } }>("/panel/entries/:id", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const [e] = await loadEntries(s.tenantId, { id: req.params.id }, 1);
    if (!e) return send(reply, 404, page(ctxOf(s), t(L, "not_found"), h``, "journal"));
    return send(reply, 200, page(ctxOf(s), `№ ${e.number}`, h`${messageOf(L, req.query)}${entryBlock(s, e, false)}${reverseForm(L, path, csrfOf(s), s, e)}`, "journal"));
  });

  // ── План счетов ──────────────────────────────────────────────────────────
  app.get("/panel/accounts", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const rows = await db.account.findMany({ where: { tenantId: s.tenantId }, orderBy: { code: "asc" } });
    const body = h`<div class="scroll"><table><thead><tr><th>${t(L, "col_code")}</th><th>${t(L, "col_name")}</th><th>${t(L, "col_type")}</th></tr></thead><tbody>
${rows.map((a) => h`<tr${a.postable ? "" : raw(' class="group"')}><td>${a.code}</td><td>${a.name}${a.unit ? ` · ${a.unit}` : ""}</td><td>${t(L, `type_${a.type}` as "type_ASSET")}${a.postable ? "" : ` · ${t(L, "group")}`}</td></tr>`)}
</tbody></table></div>`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_accounts"), body, "accounts"));
  });

  // ── Отчёты ───────────────────────────────────────────────────────────────
  app.get<{ Querystring: { from?: string; to?: string; dim?: string } }>("/panel/reports/trial-balance", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const { from, to } = range(req.query);
    const dim = await dimPick(s, req.query.dim);
    const r = await trialBalance(db, s.tenantId, from, to, dim.current?.ids);
    const body = h`${periodForm(s, "reports/trial-balance", from, to, false, dim)}
<div class="scroll"><table><thead><tr><th>${t(L, "col_code")}</th><th>${t(L, "col_name")}</th><th class="n">${t(L, "col_opening")}</th><th class="n">${t(L, "col_debit")}</th><th class="n">${t(L, "col_credit")}</th><th class="n">${t(L, "col_closing")}</th></tr></thead><tbody>
${(r.accounts as TBRow[]).filter((a) => a.postable || a.opening !== "0" || a.debit !== "0" || a.credit !== "0").map((a) => h`<tr${a.postable ? "" : raw(' class="group"')}><td>${a.code}</td><td>${a.name}</td><td class="n">${money(s, a.opening)}</td><td class="n">${money(s, a.debit)}</td><td class="n">${money(s, a.credit)}</td><td class="n">${money(s, a.closing)}</td></tr>`)}
<tr class="total"><td></td><td>${t(L, "totals")}</td><td></td><td class="n">${money(s, r.totals.debit)}</td><td class="n">${money(s, r.totals.credit)}</td><td></td></tr>
</tbody></table></div>`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_tb"), body, "tb"));
  });

  app.get<{ Querystring: { from?: string; to?: string; dim?: string } }>("/panel/reports/pnl", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const { from, to } = range(req.query);
    const dim = await dimPick(s, req.query.dim);
    const pl = profitAndLoss(await tb(s, from, to, dim.current?.ids, true));
    const body = h`${periodForm(s, "reports/pnl", from, to, false, dim)}
${reportTable(s, t(L, "income"), pl.income)}${reportTable(s, t(L, "expenses"), pl.expense)}
<div class="card"><b>${t(L, "pnl_result")}: ${money(s, pl.result)}</b></div>`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_pnl"), body, "pnl"));
  });

  app.get<{ Querystring: { at?: string } }>("/panel/reports/balance", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const at = dateParam(req.query.at, ymd(new Date()));
    const b = balanceSheet(await tb(s, at, at));
    const body = h`${periodForm(s, "reports/balance", at, at, true)}
${reportTable(s, t(L, "assets"), b.assets)}${reportTable(s, t(L, "liabilities"), b.liabilities)}${reportTable(s, t(L, "equity"), b.equity)}
<div class="card"><div>${t(L, "unclosed_result")}: <b>${money(s, b.result)}</b></div>
<div>${t(L, "liabilities")} + ${t(L, "equity")}: <b>${money(s, b.totalRight)}</b></div>
<div class="${b.balanced ? "ok" : "bad"}">${t(L, b.balanced ? "balanced" : "not_balanced")}</div></div>`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_balance"), body, "balance"));
  });

  // ── Выгрузки ─────────────────────────────────────────────────────────────
  async function exportGuard(req: FastifyRequest, reply: FastifyReply): Promise<Sess | null> {
    const s = await session(req, reply); if (!s) return null;
    if (s.role !== "EDIT") {
      const L = panelLocale(s.locale);
      send(reply, 403, page(ctxOf(s), t(L, "nav_exports"), h`<p>${t(L, "export_forbidden")}</p>`, "exports"));
      return null;
    }
    return s;
  }
  function file(reply: FastifyReply, name: string, body: string) {
    return reply.header("content-type", "text/csv; charset=utf-8")
      .header("content-disposition", `attachment; filename="${name}"`)
      .header("cache-control", "no-store").send(body);
  }
  const slug = (s: string) => s.normalize("NFKD").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "books";

  app.get<{ Querystring: { from?: string; to?: string } }>("/panel/exports/journal.csv", async (req, reply) => {
    const s = await exportGuard(req, reply); if (!s) return;
    const { from, to } = range(req.query);
    const lines = await db.line.findMany({
      where: { tenantId: s.tenantId, date: { gte: new Date(from), lte: new Date(to) } },
      orderBy: [{ entry: { number: "asc" } }, { n: "asc" }], take: 50_000,
      include: { account: { select: { code: true, name: true } }, entry: { select: { number: true, memo: true, externalId: true, reversesId: true } } },
    });
    await audit(db, actorOf(s), "PANEL_EXPORTED", s.tenantId, { name: s.userName, file: "journal", from, to, lines: lines.length });
    const body = csv(
      ["entry_no", "date", "memo", "external_id", "is_reversal", "line_no", "account_code", "account_name", "side", "amount", "unit", "base_amount", "base_currency"],
      lines.map((l) => [l.entry.number, ymd(l.date), l.entry.memo, l.entry.externalId, l.entry.reversesId ? "yes" : "no", l.n, l.account.code, l.account.name, l.side, l.amount.toString(), l.unit, l.baseAmount.toString(), s.tenant.baseCurrency]),
    );
    return file(reply, `trientes-books-${slug(s.tenant.name)}-journal-${from}-${to}.csv`, body);
  });

  app.get<{ Querystring: { from?: string; to?: string } }>("/panel/exports/trial-balance.csv", async (req, reply) => {
    const s = await exportGuard(req, reply); if (!s) return;
    const { from, to } = range(req.query);
    const rows = await tb(s, from, to);
    await audit(db, actorOf(s), "PANEL_EXPORTED", s.tenantId, { name: s.userName, file: "trial_balance", from, to });
    const body = csv(
      ["account_code", "account_name", "type", "is_group", "opening", "debit", "credit", "closing", "base_currency"],
      rows.map((r) => [r.code, r.name, r.type, r.postable ? "no" : "yes", r.opening, r.debit, r.credit, r.closing, s.tenant.baseCurrency]),
    );
    return file(reply, `trientes-books-${slug(s.tenant.name)}-trial-balance-${from}-${to}.csv`, body);
  });

  // ── Журнал действий ──────────────────────────────────────────────────────
  app.get("/panel/activity", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const rows = await db.auditEvent.findMany({ where: { tenantId: s.tenantId }, orderBy: { at: "desc" }, take: 100 });
    const who = (r: (typeof rows)[number]) =>
      r.actorKind === "PANEL_USER" ? ((r.meta as { name?: string } | null)?.name ?? r.actorId ?? "") : r.actorKind === "PLATFORM_KEY" ? "Trientes" : r.actorKind;
    const body = rows.length
      ? h`<div class="scroll"><table><thead><tr><th>${t(L, "col_when")}</th><th>${t(L, "col_action")}</th><th>${t(L, "col_who")}</th></tr></thead><tbody>
${rows.map((r) => h`<tr><td class="n">${r.at.toISOString().slice(0, 16).replace("T", " ")}</td><td>${actionLabel(r.action, L)}</td><td>${who(r)}</td></tr>`)}
</tbody></table></div>`
      : h`<p class="muted">${t(L, "activity_none")}</p>`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_activity"), body, "activity"));
  });

  // ── Кассы и смены (шаг 5) ────────────────────────────────────────────────
  const csrfOf = (s: Sess) => panelHash(`csrf:${s.hash}`);
  registerCashPages(app, { db, path, session, send, ctxOf, actorOf, csrfOf });
  registerAssetPages(app, { db, path, session, send, ctxOf, actorOf, csrfOf });
  registerStockPages(app, { db, path, session, send, ctxOf, actorOf, csrfOf });
  registerPayrollPages(app, { db, path, session, send, ctxOf, actorOf, csrfOf });
  registerInvoicePages(app, { db, path, session, send, ctxOf, actorOf, csrfOf });
  registerBankPages(app, { db, path, session, send, ctxOf, actorOf, csrfOf });
  registerCryptoPages(app, { db, path, session, send, ctxOf, actorOf, csrfOf }, chainFetch);
  registerCountryPages(app, { db, path, session, send, ctxOf, actorOf, csrfOf });
  registerTaxCodePages(app, { db, path, session, send, ctxOf, actorOf, csrfOf });
  registerPeriodPages(app, { db, path, session, send, ctxOf, actorOf, csrfOf });
  registerUserPages(app, { db, path, session, send, ctxOf, actorOf, csrfOf });
  // Вход к другому клиенту — через источник (слайс LB): шаблон адреса с {externalId} и {locale}.
  const entryOf = (source: string | null, externalId: string | null, locale: string) => {
    const tpl = source ? sourceEntry[source] : undefined;
    if (!tpl || !externalId) return null;
    return tpl.replaceAll("{externalId}", encodeURIComponent(externalId)).replaceAll("{locale}", encodeURIComponent(locale));
  };
  registerClientPages(app, { db, session, send, ctxOf, entryOf });
  registerStructurePages(app, { db, path, session, send, ctxOf, actorOf, csrfOf });
  registerExportPages(app, { db, path, session, send, ctxOf, actorOf, csrfOf });
  registerVatPages(app, { db, path, session, send, ctxOf, actorOf, csrfOf });
  registerVatReturnPages(app, { db, path, session, send, ctxOf, actorOf, csrfOf });
  registerEntryPages(app, { db, path, session, send, ctxOf, actorOf, csrfOf });
}
