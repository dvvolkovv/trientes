import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { InvoiceKind, PrismaClient } from "@prisma/client";
import type { Actor } from "../audit.js";
import { BUCKETS, invoiceTotals, type InvLine, type Totals } from "../core/invoice-rules.js";
import {
  agingReport, cancelInvoice, createInvoice, deleteDraft, invoiceState, issueInvoice, lineAccounts, listInvoices,
  payInvoice, payInvoices, readInvoice, reversePayment, type ListFilter,
} from "../core/invoices.js";
import { registerReminderPages } from "./reminder-pages.js";
import { E_PROFILES, ZERO_CATEGORIES, endpointText, type EBlock, type EProfile } from "../core/einvoice.js";
import { einvoiceFile, einvoiceFileName, prepareEInvoice, saveBuyer, saveInvoiceE, saveSellerSettings } from "../core/einvoice-store.js";
import { audit } from "../audit.js";
import { Dec, sum } from "../core/money.js";
import { fiatDecimals, isFiat } from "../core/units.js";
import { formatAmount, formatDate, panelLocale, ymd, type PanelLocale } from "./format.js";
import { makeWriter, messageOf, type Sess } from "./forms.js";
import { vatRatesOn } from "../country/rules.js";
import { h, page, raw, type Html, type PageCtx } from "./html.js";
import { t, type PanelKey } from "./i18n.js";

// Счета продажи и покупки в панели (шаг 5, слайс KI): список с отбором и старением долгов,
// новый счёт, карточка счёта под печать с оплатами и отменой. Пишет роль EDIT.

export type InvoicePageDeps = {
  db: PrismaClient;
  path: (sub?: string) => string;
  session: (req: FastifyRequest, reply: FastifyReply) => Promise<Sess | null>;
  send: (reply: FastifyReply, status: number, html: string) => unknown;
  ctxOf: (s: Sess) => PageCtx;
  actorOf: (s: Sess) => Actor;
  csrfOf: (s: Sess) => string;
};

const ID = /^[a-z0-9]{20,40}$/;
const FORM_ROWS = 6;
const kindOf = (raw: unknown): InvoiceKind => (raw === "purchase" ? "PURCHASE" : "SALE");
const slug = (k: InvoiceKind) => (k === "PURCHASE" ? "purchase" : "sale");
const FILTERS: readonly ListFilter[] = ["open", "overdue", "draft", "all"];
/** Кого предлагать в счёте: покупателю — не чистого поставщика, и наоборот. */
const CP_KINDS: Record<InvoiceKind, ("CUSTOMER" | "SUPPLIER" | "BOTH" | "EMPLOYEE" | "OTHER")[]> = {
  SALE: ["CUSTOMER", "BOTH", "OTHER"],
  PURCHASE: ["SUPPLIER", "BOTH", "OTHER", "EMPLOYEE"],
};

export function registerInvoicePages(app: FastifyInstance, d: InvoicePageDeps) {
  const { db, path, session, send, ctxOf, actorOf, csrfOf } = d;
  const writer = makeWriter(session, csrfOf);
  const csrfField = (s: Sess) => h`<input type="hidden" name="csrf" value="${csrfOf(s)}">`;
  const amt = (v: Dec | string | null | undefined, L: PanelLocale, unit: string) =>
    v == null ? "" : `${formatAmount(v.toString(), L, fiatDecimals(unit))} ${unit}`;
  const no = (inv: { number: number | null; isCredit?: boolean }, L: PanelLocale) =>
    inv.number ? (inv.isCredit ? t(L, "cn_no", { n: inv.number }) : `№ ${inv.number}`) : t(L, "inv_draft_no");

  function stateLabel(L: PanelLocale, inv: { status: string }, st: ReturnType<typeof invoiceState>): Html {
    if (inv.status === "DRAFT") return h`<span class="muted">${t(L, "inv_state_draft")}</span>`;
    if (inv.status === "CANCELLED") return h`<span class="muted">${t(L, "inv_state_cancelled")}</span>`;
    if ((inv as { isCredit?: boolean }).isCredit) return h`<span>${t(L, "cn_state_issued")}</span>`;
    if (st.pay === "paid") return h`<span class="ok">${t(L, "inv_state_paid")}</span>`;
    const base = t(L, st.pay === "partial" ? "inv_state_partial" : "inv_state_open");
    return st.overdue ? h`<span class="bad">${base} · ${t(L, "inv_overdue_days", { n: st.daysOverdue })}</span>` : h`${base}`;
  }

  // ── Список ───────────────────────────────────────────────────────────────
  app.get<{ Querystring: { k?: string; f?: string; e?: string; ok?: string } }>("/panel/invoices", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const kind = kindOf(req.query.k);
    const filter = FILTERS.find((f) => f === req.query.f) ?? "open";
    const rows = await listInvoices(db, s.tenantId, kind, filter);
    const aging = await agingReport(db, s.tenantId, kind);
    const q = (k: InvoiceKind, f: ListFilter) => path(`invoices?k=${slug(k)}&f=${f}`);
    const pill = (href: string, on: boolean, label: string) => h`<a class="btn ${on ? "" : "ghost"}" href="${href}">${label}</a>`;
    const tabs = h`<p class="row">${pill(q("SALE", filter), kind === "SALE", t(L, "inv_tab_SALE"))} ${pill(q("PURCHASE", filter), kind === "PURCHASE", t(L, "inv_tab_PURCHASE"))}</p>
<p class="row">${FILTERS.map((f) => h`${pill(q(kind, f), f === filter, t(L, `inv_filter_${f}` as PanelKey))} `)}</p>`;
    const totals = new Map<string, { open: Dec; overdue: Dec }>();
    for (const r of aging) {
      const x = totals.get(r.unit) ?? { open: new Dec(0), overdue: new Dec(0) };
      x.open = x.open.plus(r.total);
      x.overdue = x.overdue.plus(sum(BUCKETS.filter((b) => b !== "current").map((b) => r.buckets[b])));
      totals.set(r.unit, x);
    }
    const tiles = totals.size
      ? h`<div class="grid">${[...totals].map(([unit, x]) => h`<div class="tile"><div class="muted">${t(L, kind === "SALE" ? "inv_owed_to_us" : "inv_we_owe")}</div><div class="v">${amt(x.open, L, unit)}</div>
<div class="muted">${t(L, "inv_of_them_overdue")}: <span class="${x.overdue.isZero() ? "" : "bad"}">${amt(x.overdue, L, unit)}</span></div></div>`)}</div>`
      : raw("");
    const table = rows.length
      ? h`<div class="scroll"><table><thead><tr><th>${t(L, "col_no")}</th><th>${t(L, "inv_date")}</th><th>${t(L, "inv_counterparty")}</th><th>${t(L, "inv_due_date")}</th><th class="n">${t(L, "inv_total")}</th><th class="n">${t(L, "inv_left")}</th><th>${t(L, "inv_state")}</th></tr></thead><tbody>
${rows.map(({ row, st }) => h`<tr><td><a href="${path(`invoices/${row.id}`)}">${no(row, L)}</a>${row.supplierRef ? h`<div class="muted">${row.supplierRef}</div>` : ""}</td><td>${formatDate(ymd(row.date), L)}</td><td>${row.counterparty.name}</td><td>${formatDate(ymd(row.dueDate), L)}</td>
<td class="n">${amt(row.gross ?? draftGross(row), L, row.unit)}</td><td class="n">${row.status === "ISSUED" && st.due ? amt(st.due, L, row.unit) : ""}</td><td>${stateLabel(L, row, st)}</td></tr>`)}
</tbody></table></div>`
      : h`<p class="muted">${t(L, `inv_none_${filter}` as PanelKey)}</p>`;
    const agingTable = aging.length
      ? h`<h2>${t(L, "inv_aging")}</h2><p class="muted">${t(L, "inv_aging_hint")}</p><div class="scroll"><table><thead><tr><th>${t(L, "inv_counterparty")}</th>${BUCKETS.map((b) => h`<th class="n">${t(L, `inv_bucket_${b}` as PanelKey)}</th>`)}<th class="n">${t(L, "inv_total")}</th></tr></thead><tbody>
${aging.map((r) => h`<tr><td>${r.name}</td>${BUCKETS.map((b) => h`<td class="n${b !== "current" && !r.buckets[b].isZero() ? " bad" : ""}">${r.buckets[b].isZero() ? "" : amt(r.buckets[b], L, r.unit)}</td>`)}<td class="n"><b>${amt(r.total, L, r.unit)}</b></td></tr>`)}
</tbody></table></div>`
      : raw("");
    const body = h`${messageOf(L, req.query)}<p class="muted">${t(L, kind === "SALE" ? "inv_intro_SALE" : "inv_intro_PURCHASE")}</p>${tabs}
${s.role === "EDIT" ? h`<p class="row"><a class="btn" href="${path(`invoices/new?k=${slug(kind)}`)}">${t(L, kind === "SALE" ? "inv_new_SALE" : "inv_new_PURCHASE")}</a>${kind === "SALE" ? h` <a class="btn ghost" href="${path("invoices/reminders")}">${t(L, "rm_nav")}</a>` : ""}</p>` : h`<p class="muted">${t(L, "inv_forbidden")}</p>`}
${tiles}${table}${agingTable}`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_invoices"), body, "invoices"));
  });

  function readFormLines(f: URLSearchParams) {
    const descs = f.getAll("desc"), qtys = f.getAll("qty"), prices = f.getAll("price"), taxes = f.getAll("tax"), accts = f.getAll("acct"), items = f.getAll("item");
    return descs.map((desc, i) => ({ description: desc, qty: qtys[i], price: prices[i], taxPercent: taxes[i], account: accts[i], item: items[i] || undefined }))
      // В пустом ряду формы стоит лишь выбранный по умолчанию счёт — это не строка.
      .map((l) => (!l.description.trim() && !l.item && !(l.qty ?? "").trim() && !(l.price ?? "").trim() && !(l.taxPercent ?? "").trim() ? { ...l, account: undefined } : l));
  }

  /** Позиция выбрана, а описание пусто — описанием становится название позиции. */
  async function fillItemNames(tenantId: string, lines: ReturnType<typeof readFormLines>) {
    const ids = lines.flatMap((l) => (l.item && !l.description.trim() ? [l.item] : []));
    if (!ids.length) return lines;
    const rows = await db.item.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, name: true } });
    const name = new Map(rows.map((r) => [r.id, r.name]));
    return lines.map((l) => (l.item && !l.description.trim() ? { ...l, description: name.get(l.item) ?? "" } : l));
  }

  function draftGross(row: { lines: { n: number; description: string; qty: Dec; price: Dec; taxPercent: Dec }[]; pricesIncludeTax: boolean; unit: string }): Dec | null {
    const tot = invoiceTotals(row.lines.map(toInvLine), row.pricesIncludeTax, fiatDecimals(row.unit));
    return "code" in tot ? null : tot.gross;
  }
  const toInvLine = (l: { n: number; description: string; qty: Dec; price: Dec; taxPercent: Dec }): InvLine =>
    ({ n: l.n, description: l.description, qty: l.qty, price: l.price, taxPercent: l.taxPercent });

  // ── Новый счёт ───────────────────────────────────────────────────────────
  app.get<{ Querystring: { k?: string; e?: string; line?: string; credit?: string } }>("/panel/invoices/new", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const orig = req.query.credit && ID.test(req.query.credit) ? await readInvoice(db, s.tenantId, req.query.credit) : null;
    const kind = orig ? orig.kind : kindOf(req.query.k);
    if (s.role !== "EDIT") return reply.redirect(path(`invoices?k=${slug(kind)}&e=forbidden`), 303);
    if (req.query.credit && (!orig || orig.isCredit || orig.status !== "ISSUED")) return reply.redirect(path(`invoices?k=${slug(kind)}&e=not_found`), 303);
    const origSt = orig ? invoiceState(orig) : null;
    const cps = await db.counterparty.findMany({ where: { tenantId: s.tenantId, archivedAt: null, kind: { in: CP_KINDS[kind] } }, orderBy: { name: "asc" }, take: 500 });
    const accs = await lineAccounts(db, s.tenantId, kind);
    const defKey = kind === "SALE" ? "sales" : "other_exp";
    const today = ymd(new Date());
    const cur = s.tenant.baseCurrency ?? "EUR";
    // Ставки страны на сегодня — подсказкой полю налога (правила страны, слайс KM).
    const rates = await vatRatesOn(db, s.tenant, today);
    const [items, warehouses] = await Promise.all([
      db.item.findMany({ where: { tenantId: s.tenantId, archivedAt: null }, orderBy: { name: "asc" }, take: 500, select: { id: true, name: true, uom: true } }),
      db.dimension.findMany({ where: { tenantId: s.tenantId, kind: "WAREHOUSE", archivedAt: null }, orderBy: { code: "asc" }, select: { id: true, name: true } }),
    ]);
    const itemCell = items.length ? h`<td><select name="item" aria-label="${t(L, "inv_line_item")}"><option value="">—</option>${items.map((i) => h`<option value="${i.id}">${i.name} · ${i.uom}</option>`)}</select></td>` : raw("");
    const err = req.query.e ? h`${messageOf(L, { e: req.query.e })}${req.query.line && /^\d{1,3}$/.test(req.query.line) ? h`<p class="bad">${t(L, "inv_line_n", { n: req.query.line })}</p>` : ""}` : raw("");
    const rows: Html[] = [];
    for (let i = 0; i < FORM_ROWS; i++) {
      rows.push(h`<tr><td><input name="desc" maxlength="300" aria-label="${t(L, "inv_line_desc")}"></td><td><input name="qty" inputmode="decimal" size="5" aria-label="${t(L, "inv_line_qty")}"></td>
<td><input name="price" inputmode="decimal" size="8" aria-label="${t(L, "inv_line_price")}"></td><td><input name="tax" inputmode="decimal" size="4" list="vat-rates" aria-label="${t(L, "inv_line_tax")}"></td>
<td><select name="acct" aria-label="${t(L, "inv_line_account")}">${accs.map((a) => h`<option value="${a.code}"${a.systemKey === defKey ? raw(" selected") : ""}>${a.code} · ${a.name}</option>`)}</select></td>${itemCell}</tr>`);
    }
    const head = orig
      ? h`<input type="hidden" name="credit" value="${orig.id}"><div class="card"><p>${t(L, "cn_for", { n: orig.number ?? 0, cp: orig.counterparty.name })}</p>
<p class="muted">${t(L, "cn_left", { v: amt(origSt!.due, L, orig.unit) })} · ${t(L, "cn_hint")}</p>
<div class="f"><label>${t(L, "inv_date")}<input type="date" name="date" value="${today}"></label>
${kind === "PURCHASE" ? h`<label>${t(L, "inv_supplier_ref")}<input name="ref" maxlength="60" size="14"></label>` : ""}</div>
${orig.pricesIncludeTax ? h`<p class="muted">${t(L, "inv_prices_incl")}</p>` : ""}</div>`
      : null;
    const body = h`${err}<datalist id="vat-rates">${rates.map((r) => h`<option value="${String(r)}">`)}</datalist><form method="post" action="${path("invoices")}">${csrfField(s)}<input type="hidden" name="kind" value="${slug(kind)}">
${head ?? h`<div class="card"><div class="f">
<label>${t(L, "inv_counterparty")}<select name="cp"><option value="">${t(L, "inv_cp_pick")}</option>${cps.map((c) => h`<option value="${c.id}">${c.name}${c.taxId ? ` · ${c.taxId}` : ""}</option>`)}<option value="new">${t(L, "inv_cp_new")}</option></select></label>
<label>${t(L, "inv_cp_new_name")}<input name="cp_name" maxlength="200"></label>
<label>${t(L, "inv_cp_new_tax")}<input name="cp_tax" maxlength="40" size="14"></label>
</div><p class="muted">${t(L, "inv_cp_hint")}</p>
<div class="f">
<label>${t(L, "inv_date")}<input type="date" name="date" value="${today}"></label>
<label>${t(L, "inv_due_date")}<input type="date" name="due"></label>
<label>${t(L, "inv_currency")}<input name="unit" value="${cur}" maxlength="3" size="4"></label>
${kind === "PURCHASE" ? h`<label>${t(L, "inv_supplier_ref")}<input name="ref" maxlength="60" size="14"></label>` : ""}
<label class="check"><span><input type="checkbox" name="incl" value="1"> ${t(L, "inv_prices_incl")}</span></label>
${warehouses.length ? h`<label>${t(L, "inv_warehouse")}<select name="wh"><option value="">${t(L, "stock_no_warehouse")}</option>${warehouses.map((w) => h`<option value="${w.id}">${w.name}</option>`)}</select></label>` : ""}
</div><p class="muted">${t(L, "inv_due_hint")}</p></div>`}
<h2>${t(L, "inv_lines")}</h2>
<div class="scroll"><table><thead><tr><th>${t(L, "inv_line_desc")}</th><th>${t(L, "inv_line_qty")}</th><th>${t(L, "inv_line_price")}</th><th>${t(L, "inv_line_tax")}</th><th>${t(L, "inv_line_account")}</th>${items.length ? h`<th>${t(L, "inv_line_item")}</th>` : ""}</tr></thead><tbody>${rows}</tbody></table></div>
<p class="muted">${t(L, "inv_lines_hint")}</p>${items.length ? h`<p class="muted">${t(L, orig ? "inv_stock_hint_credit" : kind === "SALE" ? "inv_stock_hint_SALE" : "inv_stock_hint_PURCHASE")}</p>` : ""}
<label>${t(L, "inv_note")}<textarea name="note" maxlength="500" rows="2"></textarea></label>
<p class="row"><button type="submit" name="action" value="issue">${t(L, orig ? "cn_issue" : kind === "SALE" ? "inv_issue_SALE" : "inv_issue_PURCHASE")}</button> <button class="ghost" type="submit" name="action" value="draft">${t(L, "inv_save_draft")}</button></p>
</form>`;
    return send(reply, 200, page(ctxOf(s), t(L, orig ? "cn_new" : kind === "SALE" ? "inv_new_SALE" : "inv_new_PURCHASE"), body, "invoices"));
  });

  app.post("/panel/invoices", async (req, reply) => {
    const s0 = await session(req, reply); if (!s0) return;
    const pre = new URLSearchParams(typeof req.body === "string" ? req.body : "");
    const kind = kindOf(pre.get("kind"));
    const credit = pre.get("credit") ?? "";
    const back = credit && ID.test(credit) ? path(`invoices/new?credit=${credit}`) : path(`invoices/new?k=${slug(kind)}`);
    const w = await writer(req, reply, back); if (!w) return;
    const { s, f } = w;
    const actor = actorOf(s);
    if (credit && ID.test(credit)) {
      const lines = await fillItemNames(s.tenantId, readFormLines(f));
      const r = await createInvoice(db, s.tenant, actor, { kind, counterparty: "", date: f.get("date") || undefined, supplierRef: f.get("ref") ?? undefined, note: f.get("note") ?? undefined, lines, byName: s.userName, creditOf: credit });
      if (!r.ok) return reply.redirect(`${back}&e=${r.code}${r.line ? `&line=${r.line}` : ""}`, 303);
      if (f.get("action") === "issue") {
        const i = await issueInvoice(db, s.tenant, actor, r.invoice.id, s.userName);
        if (!i.ok) return reply.redirect(path(`invoices/${r.invoice.id}?e=${i.code}`), 303);
      }
      return reply.redirect(path(`invoices/${r.invoice.id}?ok=1`), 303);
    }
    let cp = f.get("cp") ?? "";
    if (cp === "new" || (!cp && (f.get("cp_name") ?? "").trim())) {
      const name = (f.get("cp_name") ?? "").trim();
      if (!name || name.length > 200) return reply.redirect(`${back}&e=cp_name_required`, 303);
      const taxId = (f.get("cp_tax") ?? "").trim().slice(0, 40) || null;
      // Тот же контрагент с тем же названием уже есть (повтор формы после отказа) — берём его.
      const same = await db.counterparty.findFirst({ where: { tenantId: s.tenantId, archivedAt: null, name: { equals: name, mode: "insensitive" }, kind: { in: CP_KINDS[kind] } } });
      cp = same?.id ?? (await db.counterparty.create({ data: { tenantId: s.tenantId, kind: kind === "SALE" ? "CUSTOMER" : "SUPPLIER", name, taxId } })).id;
    }
    if (!cp) return reply.redirect(`${back}&e=counterparty_required`, 303);
    const unit = (f.get("unit") ?? "").trim().toUpperCase();
    if (unit && !isFiat(unit)) return reply.redirect(`${back}&e=unit_must_be_fiat`, 303);
    const lines = await fillItemNames(s.tenantId, readFormLines(f));
    const r = await createInvoice(db, s.tenant, actor, {
      warehouse: f.get("wh") || undefined,
      kind, counterparty: cp, date: f.get("date") || undefined, dueDate: f.get("due") || undefined, unit: unit || undefined,
      pricesIncludeTax: f.get("incl") === "1", supplierRef: f.get("ref") ?? undefined, note: f.get("note") ?? undefined, lines, byName: s.userName,
    });
    if (!r.ok) return reply.redirect(`${back}&e=${r.code}${r.line ? `&line=${r.line}` : ""}`, 303);
    const id = r.invoice.id;
    if (f.get("action") === "issue") {
      const i = await issueInvoice(db, s.tenant, actor, id, s.userName);
      if (!i.ok) return reply.redirect(path(`invoices/${id}?e=${i.code}`), 303);
    }
    return reply.redirect(path(`invoices/${id}?ok=1`), 303);
  });

  // ── Карточка счёта ───────────────────────────────────────────────────────
  app.get<{ Params: { id: string }; Querystring: { e?: string; ok?: string } }>("/panel/invoices/:id", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const inv = ID.test(req.params.id) ? await readInvoice(db, s.tenantId, req.params.id) : null;
    if (!inv) return send(reply, 404, page(ctxOf(s), t(L, "not_found"), h``, "invoices"));
    const st = invoiceState(inv);
    const unit = inv.unit;
    const tot = invoiceTotals(inv.lines.map(toInvLine), inv.pricesIncludeTax, fiatDecimals(unit));
    const T = "code" in tot ? null : (tot as Totals);
    const edit = s.role === "EDIT";
    const title = inv.isCredit ? (inv.number ? t(L, "cn_no", { n: inv.number }) : t(L, "cn_new")) : `${t(L, inv.kind === "SALE" ? "inv_title_SALE" : "inv_title_PURCHASE")} ${no(inv, L)}`;
    const cp = inv.counterparty;
    const lineRows = inv.lines.map((l, i) => h`<tr><td>${l.n}</td><td>${l.description}<div class="muted noprint">${l.account}</div></td><td class="n">${formatAmount(l.qty.toString(), L, 0)}</td><td class="n">${amt(l.price, L, unit)}</td><td class="n">${formatAmount(l.taxPercent.toString(), L, 0)} %</td><td class="n">${T ? amt(T.lines[i].net, L, unit) : ""}</td></tr>`);
    const moneys = edit && inv.status === "ISSUED" && !inv.isCredit && st.pay !== "paid"
      ? await db.moneyAccount.findMany({ where: { tenantId: s.tenantId, unit, archivedAt: null }, orderBy: { createdAt: "asc" } })
      : [];
    const plain = (v: Dec) => v.toFixed(fiatDecimals(unit));
    const actions: Html[] = [];
    if (edit && inv.status === "DRAFT") {
      actions.push(h`<form class="f noprint" method="post" action="${path(`invoices/${inv.id}/issue`)}">${csrfField(s)}<button type="submit">${t(L, inv.kind === "SALE" ? "inv_issue_SALE" : "inv_issue_PURCHASE")}</button></form>
<form class="f noprint" method="post" action="${path(`invoices/${inv.id}/delete`)}">${csrfField(s)}<button class="ghost" type="submit">${t(L, "inv_delete_draft")}</button></form>`);
    }
    const others = edit && inv.status === "ISSUED" && !inv.isCredit && st.pay !== "paid"
      ? await db.invoice.count({ where: { tenantId: s.tenantId, kind: inv.kind, counterpartyId: inv.counterpartyId, unit, status: "ISSUED", isCredit: false, id: { not: inv.id } } })
      : 0;
    if (edit && inv.status === "ISSUED" && !inv.isCredit && st.pay !== "paid") {
      if (others) actions.push(h`<p class="noprint"><a class="btn ghost" href="${path(`invoices/pay-many?cp=${inv.counterpartyId}&k=${slug(inv.kind)}&u=${unit}`)}">${t(L, "pm_link")}</a></p>`);
      actions.push(h`<p class="noprint"><a class="btn ghost" href="${path(`invoices/new?credit=${inv.id}`)}">${t(L, "cn_make")}</a></p>`);
      actions.push(moneys.length
        ? h`<h2 class="noprint">${t(L, inv.kind === "SALE" ? "inv_pay_title_SALE" : "inv_pay_title_PURCHASE")}</h2><form class="f noprint" method="post" action="${path(`invoices/${inv.id}/pay`)}">${csrfField(s)}
<label>${t(L, "inv_pay_money")}<select name="money">${moneys.map((m) => h`<option value="${m.id}">${m.name}</option>`)}</select></label>
<label>${t(L, "inv_pay_amount", { cur: unit })}<input name="amount" inputmode="decimal" size="10" value="${st.due ? plain(st.due) : ""}"></label>
<label>${t(L, "inv_pay_date")}<input type="date" name="date" value="${ymd(new Date())}"></label>
<button type="submit">${t(L, "inv_pay_btn")}</button></form>`
        : h`<p class="muted noprint">${t(L, "inv_pay_no_money", { cur: unit })}</p>`);
    }
    const liveCredits = inv.creditNotes.filter((c) => c.status === "ISSUED");
    if (edit && inv.status === "ISSUED" && !st.paid.isZero()) actions.push(h`<p class="muted noprint">${t(L, "inv_cancel_has_payments")}</p>`);
    else if (edit && inv.status === "ISSUED" && liveCredits.length) actions.push(h`<p class="muted noprint">${t(L, "cn_cancel_has_credits")}</p>`);
    if (edit && inv.status === "ISSUED" && st.paid.isZero() && !liveCredits.length) {
      actions.push(h`<details class="noprint"><summary>${t(L, "inv_cancel_open")}</summary><form class="f" method="post" action="${path(`invoices/${inv.id}/cancel`)}">${csrfField(s)}
<label>${t(L, "inv_cancel_reason")}<input name="reason" minlength="3" maxlength="500" required></label><button class="ghost" type="submit">${t(L, "inv_cancel_btn")}</button></form><p class="muted">${t(L, "inv_cancel_hint")}</p></details>`);
    }
    const einvoice = inv.kind === "SALE" && inv.status === "ISSUED" ? await einvoiceSection(s, L, inv.id) : h``;
    const payRows = inv.payments.map((p) => h`<tr${p.reversedAt ? raw(' class="muted"') : ""}><td>${formatDate(ymd(p.date), L)}</td><td>${p.moneyAccount.name}</td><td>${p.byName}</td><td class="n">${amt(p.amount, L, unit)}</td>
<td>${p.reversedAt ? t(L, "inv_pay_reversed") : h`<a href="${path(`entries/${p.entryId}`)}">${t(L, "z_entry")}</a>${edit && inv.status === "ISSUED" ? h` <form class="inline noprint" method="post" action="${path(`invoices/${inv.id}/payments/${p.id}/reverse`)}">${csrfField(s)}<button class="ghost small" type="submit">${t(L, "inv_pay_reverse")}</button></form>` : ""}`}</td></tr>`);
    const body = h`${messageOf(L, req.query)}
<div class="card"><dl class="z">
<dt>${t(L, "inv_state")}</dt><dd>${stateLabel(L, inv, st)}</dd>
<dt>${t(L, inv.kind === "SALE" ? "inv_buyer" : "inv_supplier")}</dt><dd>${cp.name}${cp.taxId ? h`<div class="muted">${cp.taxId}</div>` : ""}</dd>
${inv.supplierRef ? h`<dt>${t(L, "inv_supplier_ref")}</dt><dd>${inv.supplierRef}</dd>` : ""}
<dt>${t(L, "inv_date")}</dt><dd>${formatDate(ymd(inv.date), L)}</dd>
<dt>${t(L, "inv_due_date")}</dt><dd>${formatDate(ymd(inv.dueDate), L)}</dd>
</dl></div>
<div class="scroll"><table><thead><tr><th>${t(L, "col_no")}</th><th>${t(L, "inv_line_desc")}</th><th class="n">${t(L, "inv_line_qty")}</th><th class="n">${t(L, "inv_line_price")}</th><th class="n">${t(L, "inv_line_tax")}</th><th class="n">${t(L, "inv_line_net")}</th></tr></thead><tbody>${lineRows}</tbody></table></div>
${T ? h`<div class="card"><dl class="z"><dt>${t(L, "inv_net")}</dt><dd>${amt(T.net, L, unit)}</dd>
${T.byRate.filter((g) => !g.tax.isZero()).map((g) => h`<dt>${t(L, "inv_tax_at", { p: formatAmount(g.percent.toString(), L, 0) })}</dt><dd>${amt(g.tax, L, unit)}</dd>`)}
<dt><b>${t(L, "inv_total")}</b></dt><dd><b>${amt(T.gross, L, unit)}</b></dd>
${inv.status === "ISSUED" && !inv.isCredit ? h`${st.credited.isZero() ? "" : h`<dt>${t(L, "cn_credited")}</dt><dd>${amt(st.credited, L, unit)}</dd>`}<dt>${t(L, "inv_paid")}</dt><dd>${amt(st.paid, L, unit)}</dd><dt><b>${t(L, "inv_left")}</b></dt><dd><b>${amt(st.due ?? new Dec(0), L, unit)}</b></dd>` : ""}
${inv.grossBase && unit !== s.tenant.baseCurrency ? h`<dt>${t(L, "inv_in_base")}</dt><dd>${amt(inv.grossBase, L, s.tenant.baseCurrency!)}</dd>` : ""}
</dl>${inv.pricesIncludeTax ? h`<p class="muted">${t(L, "inv_prices_incl")}</p>` : ""}</div>` : ""}
${inv.creditOf ? h`<p>${t(L, "cn_to")} <a href="${path(`invoices/${inv.creditOf.id}`)}">№ ${inv.creditOf.number ?? ""}</a></p>` : ""}
${inv.creditNotes.length ? h`<h2>${t(L, "cn_list")}</h2><div class="scroll"><table><tbody>${inv.creditNotes.map((c) => h`<tr${c.status === "ISSUED" ? "" : raw(' class="muted"')}><td><a href="${path(`invoices/${c.id}`)}">${c.number ? t(L, "cn_no", { n: c.number }) : t(L, "inv_draft_no")}</a></td><td>${formatDate(ymd(c.date), L)}</td><td class="n">${amt(c.gross, L, unit)}</td><td>${t(L, c.status === "ISSUED" ? "cn_state_issued" : c.status === "DRAFT" ? "inv_state_draft" : "inv_state_cancelled")}</td></tr>`)}</tbody></table></div>` : ""}
${inv.note ? h`<p>${inv.note}</p>` : ""}
${inv.cancelReason ? h`<div class="msg bad">${t(L, "inv_cancelled_because", { r: inv.cancelReason })}</div>` : ""}
${inv.entryId ? h`<p class="muted noprint"><a href="${path(`entries/${inv.entryId}`)}">${t(L, "inv_issue_entry")}</a>${inv.cancelEntryId ? h` · <a href="${path(`entries/${inv.cancelEntryId}`)}">${t(L, "inv_cancel_entry")}</a>` : ""}</p>` : ""}
${inv.payments.length ? h`<h2>${t(L, "inv_payments")}</h2><div class="scroll"><table><tbody>${payRows}</tbody></table></div><p class="muted noprint">${t(L, "pm_reverse_note")}</p>` : ""}
${actions}
${einvoice}
<p class="muted noprint">${t(L, "z_print")}</p>
<p class="noprint"><a class="btn ghost" href="${path(`invoices?k=${slug(inv.kind)}`)}">${t(L, inv.kind === "SALE" ? "inv_tab_SALE" : "inv_tab_PURCHASE")}</a></p>`;
    return send(reply, 200, page(ctxOf(s), title, body, "invoices"));
  });

  // ── Одна оплата на несколько счетов ──────────────────────────────────────
  app.get<{ Querystring: { cp?: string; k?: string; u?: string; e?: string } }>("/panel/invoices/pay-many", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const kind = kindOf(req.query.k);
    const unit = /^[A-Z]{3}$/.test(req.query.u ?? "") ? req.query.u! : s.tenant.baseCurrency ?? "EUR";
    if (s.role !== "EDIT") return reply.redirect(path(`invoices?k=${slug(kind)}&e=forbidden`), 303);
    const cp = req.query.cp && ID.test(req.query.cp) ? await db.counterparty.findFirst({ where: { id: req.query.cp, tenantId: s.tenantId } }) : null;
    if (!cp) return reply.redirect(path(`invoices?k=${slug(kind)}&e=not_found`), 303);
    const rows = (await listInvoices(db, s.tenantId, kind, "open", 500)).filter((x) => x.row.counterpartyId === cp.id && x.row.unit === unit)
      .sort((a, b) => a.row.dueDate.getTime() - b.row.dueDate.getTime()); // платят обычно с самого старого
    const moneys = await db.moneyAccount.findMany({ where: { tenantId: s.tenantId, unit, archivedAt: null }, orderBy: { createdAt: "asc" } });
    const dp = fiatDecimals(unit);
    const body = h`${messageOf(L, req.query)}<p>${t(L, "pm_intro", { cp: cp.name, cur: unit })}</p>
${rows.length && moneys.length ? h`<form method="post" action="${path("invoices/pay-many")}">${csrfField(s)}<input type="hidden" name="cp" value="${cp.id}"><input type="hidden" name="k" value="${slug(kind)}"><input type="hidden" name="u" value="${unit}">
<div class="scroll"><table><thead><tr><th></th><th>${t(L, "col_no")}</th><th>${t(L, "inv_due_date")}</th><th class="n">${t(L, "inv_left")}</th><th class="n">${t(L, "pm_amount", { cur: unit })}</th></tr></thead><tbody>
${rows.map(({ row, st }) => h`<tr><td><input type="checkbox" name="inv" value="${row.id}" checked aria-label="${no(row, L)}"></td><td>${no(row, L)}</td><td${st.overdue ? raw(' class="bad"') : ""}>${formatDate(ymd(row.dueDate), L)}</td><td class="n">${amt(st.due, L, unit)}</td><td class="n"><input name="amt_${row.id}" inputmode="decimal" size="10" value="${st.due ? st.due.toFixed(dp) : ""}"></td></tr>`)}
</tbody></table></div>
<div class="f"><label>${t(L, "inv_pay_money")}<select name="money">${moneys.map((m) => h`<option value="${m.id}">${m.name}</option>`)}</select></label>
<label>${t(L, "inv_pay_date")}<input type="date" name="date" value="${ymd(new Date())}"></label>
<button type="submit">${t(L, "pm_btn")}</button></div><p class="muted">${t(L, "pm_hint")}</p></form>`
  : h`<p class="muted">${t(L, rows.length ? "inv_pay_no_money" : "pm_none", { cur: unit })}</p>`}`;
    return send(reply, 200, page(ctxOf(s), t(L, "pm_title"), body, "invoices"));
  });

  app.post("/panel/invoices/pay-many", async (req, reply) => {
    const pre = new URLSearchParams(typeof req.body === "string" ? req.body : "");
    const back = path(`invoices/pay-many?cp=${encodeURIComponent(pre.get("cp") ?? "")}&k=${pre.get("k") === "purchase" ? "purchase" : "sale"}&u=${encodeURIComponent(pre.get("u") ?? "")}`);
    const w = await writer(req, reply, back); if (!w) return;
    const { s, f } = w;
    const ids = f.getAll("inv").filter((x) => ID.test(x));
    if (!ids.length) return reply.redirect(`${back}&e=allocations_required`, 303);
    const r = await payInvoices(db, s.tenant, actorOf(s), {
      moneyAccount: f.get("money") ?? "", date: f.get("date") || undefined, byName: s.userName,
      allocations: ids.map((id) => ({ invoice: id, amount: f.get(`amt_${id}`) ?? "" })),
    });
    if (!r.ok) return reply.redirect(`${back}&e=${r.code}`, 303);
    return reply.redirect(path(`entries/${r.payments[0].entryId}?ok=1`), 303);
  });


  // ── Электронный счёт (слайс LG) ──────────────────────────────────────────
  async function einvoiceSection(s: Sess, L: PanelLocale, id: string): Promise<Html> {
    const preps = await Promise.all(E_PROFILES.map(async (p) => ({ p, r: await prepareEInvoice(db, s.tenant, id, p) })));
    const first = preps[0].r;
    if (!first.ok) return h``;
    const cp = await db.invoice.findUnique({ where: { id }, select: { counterparty: true } }).then((x) => x!.counterparty);
    const state = (p: EProfile, blocks: EBlock[]) => blocks.length
      ? h`<p>${t(L, "ei_missing")}</p><ul>${blocks.map((b) => h`<li>${t(L, `ei_block_${b}` as PanelKey)}</li>`)}</ul>`
      : h`<p class="ok">${t(L, "ei_ready")}</p><p><a class="btn" href="${path(`invoices/${id}/einvoice.${p === "zugferd" ? "pdf" : "xml"}?p=${p}`)}">${t(L, "ei_download", { f: t(L, `ei_profile_${p}` as PanelKey) })}</a></p>`;
    const profiles = preps.map(({ p, r }) => h`<h3>${t(L, `ei_profile_${p}` as PanelKey)}</h3>${r.ok ? state(p, r.blocks) : ""}`);
    const edit = s.role === "EDIT";
    const input = (name: string, label: PanelKey, value: string | null | undefined, max = 200) =>
      h`<label>${t(L, label)}<input name="${name}" value="${value ?? ""}" maxlength="${max}"></label>`;
    let forms: Html = h``;
    if (edit) {
      const banks = await db.moneyAccount.findMany({ where: { tenantId: s.tenantId, archivedAt: null, iban: { not: null } }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, iban: true } });
      const se = first.seller;
      const ie = first.invoiceE;
      const buyerForm = h`<details${first.blocks.some((b) => b.startsWith("buyer_") && b !== "buyer_reference") ? raw(" open") : ""}><summary>${t(L, "ei_buyer_form")}</summary>
<form method="post" action="${path(`invoices/${id}/einvoice/buyer`)}">${csrfField(s)}<div class="row">
${input("street", "ei_street", cp.street)}${input("postalCode", "ei_postal", cp.postalCode, 20)}${input("city", "ei_city", cp.city, 100)}${input("country", "ei_country", cp.country, 2)}
${input("taxId", "ei_tax_id", cp.taxId, 40)}${input("endpoint", "ei_endpoint", endpointText(cp.endpointScheme, cp.endpointId), 210)}${input("buyerReference", "ei_buyer_reference_default", cp.buyerReference, 100)}</div>
<p class="muted">${t(L, "ei_endpoint_hint")} ${t(L, "ei_buyer_hint")}</p><p><button type="submit">${t(L, "ei_save")}</button></p></form></details>`;
      const zeroSelect = first.hasZero
        ? h`<label>${t(L, "ei_zero_category")}<select name="zeroCategory"><option value="">${t(L, "ei_zero_none")}</option>${ZERO_CATEGORIES.map((c) => h`<option value="${c}"${ie.zero?.category === c ? raw(" selected") : ""}>${t(L, `ei_zero_${c}` as PanelKey)}</option>`)}</select></label>${input("zeroReason", "ei_zero_reason", ie.zero?.reason, 300)}`
        : h``;
      const invForm = h`<details${first.blocks.some((b) => b === "buyer_reference" || b.startsWith("zero_")) ? raw(" open") : ""}><summary>${t(L, "ei_invoice_form")}</summary>
<form method="post" action="${path(`invoices/${id}/einvoice/invoice`)}">${csrfField(s)}<div class="row">${input("buyerReference", "ei_buyer_reference", ie.buyerReference, 100)}${zeroSelect}</div>
<p class="muted">${t(L, "ei_buyer_reference_hint")}</p><p><button type="submit">${t(L, "ei_save")}</button></p></form></details>`;
      const sellerForm = h`<details${first.blocks.some((b) => b.startsWith("seller_") || b === "payment_missing") ? raw(" open") : ""}><summary>${t(L, "ei_seller_form")}</summary>
<form method="post" action="${path(`invoices/${id}/einvoice/seller`)}">${csrfField(s)}<div class="row">
${input("contactName", "ei_contact_name", se.contactName, 100)}${input("contactPhone", "ei_contact_phone", se.contactPhone, 40)}${input("contactEmail", "ei_contact_email", se.contactEmail)}${input("endpoint", "ei_endpoint", endpointText(se.endpointScheme, se.endpointId), 210)}
${banks.length ? h`<label>${t(L, "ei_money")}<select name="moneyAccountId"><option value="">${t(L, "ei_money_none")}</option>${banks.map((b) => h`<option value="${b.id}"${se.moneyAccountId === b.id ? raw(" selected") : ""}>${b.name} · ${b.iban}</option>`)}</select></label>` : h`<p class="muted">${t(L, "ei_money_no_iban")}</p>`}</div>
<p class="muted">${t(L, "ei_endpoint_hint")} ${t(L, "ei_seller_hint")} <a href="${path("exports")}">${t(L, "ei_requisites_link")}</a></p><p><button type="submit">${t(L, "ei_save")}</button></p></form></details>`;
      forms = h`${buyerForm}${invForm}${sellerForm}`;
    }
    return h`<h2 class="noprint">${t(L, "ei_title")}</h2><div class="card noprint"><p class="muted">${t(L, "ei_intro")}</p>${profiles}${forms}<p class="muted">${t(L, "ei_checked")}</p></div>`;
  }

  const einvoiceDownload = async (req: FastifyRequest<{ Params: { id: string }; Querystring: { p?: string } }>, reply: FastifyReply) => {
    const s = await session(req, reply); if (!s) return;
    const profile = (req.query.p ?? "") as EProfile;
    if (!ID.test(req.params.id) || !E_PROFILES.includes(profile)) return reply.redirect(path("invoices"), 303);
    const f = await einvoiceFile(db, s.tenant, req.params.id, profile);
    if (!f.ok) return reply.redirect(path(f.code === "not_found" ? "invoices" : `invoices/${req.params.id}?e=einvoice_incomplete`), 303);
    await audit(db, actorOf(s), "PANEL_EXPORTED", s.tenantId, { name: s.userName, file: `einvoice_${profile}`, invoice: req.params.id, number: f.number });
    return reply.header("content-type", f.contentType)
      .header("content-disposition", `attachment; filename="${einvoiceFileName(f, profile)}"`)
      .header("cache-control", "no-store").send(f.body);
  };
  app.get("/panel/invoices/:id/einvoice.xml", einvoiceDownload);
  app.get("/panel/invoices/:id/einvoice.pdf", einvoiceDownload);

  registerReminderPages(app, d);

  const act = (sub: string, run: (w: { s: Sess; f: URLSearchParams }, id: string, extra?: string) => Promise<{ ok: boolean; code?: string }>, done?: (id: string) => string) =>
    async (req: FastifyRequest<{ Params: { id: string; pid?: string } }>, reply: FastifyReply) => {
      const id = req.params.id;
      if (!ID.test(id) || (req.params.pid !== undefined && !ID.test(req.params.pid))) return reply.redirect(path("invoices"), 303);
      const back = path(`invoices/${id}`);
      const w = await writer(req, reply, back); if (!w) return;
      const r = await run(w, id, req.params.pid);
      if (!r.ok) return reply.redirect(`${back}?e=${(r as { code: string }).code}`, 303);
      return reply.redirect(done ? done(id) : `${back}?ok=1`, 303);
    };

  app.post("/panel/invoices/:id/issue", act("issue", (w, id) => issueInvoice(db, w.s.tenant, actorOf(w.s), id, w.s.userName)));
  app.post("/panel/invoices/:id/delete", act("delete", (w, id) => deleteDraft(db, w.s.tenant, actorOf(w.s), id, w.s.userName), () => path("invoices?f=draft&ok=1")));
  app.post("/panel/invoices/:id/pay", act("pay", (w, id) => payInvoice(db, w.s.tenant, actorOf(w.s), id, {
    moneyAccount: w.f.get("money") ?? "", amount: w.f.get("amount") ?? "", date: w.f.get("date") || undefined, byName: w.s.userName,
  })));
  app.post("/panel/invoices/:id/cancel", act("cancel", (w, id) => cancelInvoice(db, w.s.tenant, actorOf(w.s), id, { reason: w.f.get("reason") ?? "", byName: w.s.userName })));
  const fields = (f: URLSearchParams, keys: string[]) => Object.fromEntries(keys.map((k) => [k, f.get(k) ?? ""]));
  app.post("/panel/invoices/:id/einvoice/buyer", act("ei_buyer", async (w, id) => {
    const inv = await db.invoice.findFirst({ where: { id, tenantId: w.s.tenantId }, select: { counterpartyId: true } });
    if (!inv) return { ok: false, code: "not_found" };
    return saveBuyer(db, w.s.tenant, actorOf(w.s), inv.counterpartyId, fields(w.f, ["street", "postalCode", "city", "country", "taxId", "endpoint", "buyerReference"]), w.s.userName);
  }));
  app.post("/panel/invoices/:id/einvoice/invoice", act("ei_invoice", (w, id) => {
    const b = fields(w.f, ["buyerReference", "zeroReason"]);
    const zc = w.f.get("zeroCategory");
    return saveInvoiceE(db, w.s.tenant, actorOf(w.s), id, { ...b, zeroCategory: zc ? zc : null }, w.s.userName);
  }));
  app.post("/panel/invoices/:id/einvoice/seller", act("ei_seller", (w, _id) =>
    saveSellerSettings(db, w.s.tenant, actorOf(w.s), fields(w.f, ["contactName", "contactPhone", "contactEmail", "endpoint", "moneyAccountId"]), w.s.userName)));
  app.post("/panel/invoices/:id/payments/:pid/reverse", act("reverse", (w, id, pid) => reversePayment(db, w.s.tenant, actorOf(w.s), id, pid!, w.s.userName)));
}
