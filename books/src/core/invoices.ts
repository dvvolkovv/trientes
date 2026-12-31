import type { Account, Invoice, InvoiceKind, Prisma, PrismaClient, Tenant } from "@prisma/client";
import { audit, type Actor } from "../audit.js";
import {
  BUCKETS, DEFAULT_DUE_DAYS, MAX_DUE_DAYS, addDays, agingBucket, baseCleared, daysBetween, invoiceMemo, invoiceTotals,
  issueLines, parseInvoiceLines, payState, paymentLines, type Bucket, type InvLine, type Kind, type RawLine,
} from "./invoice-rules.js";
import { parseDate } from "./journal.js";
import { Dec, roundTo, sum } from "./money.js";
import { PostError, dateGuard, postEntry, rateOn, reverseEntry, type EntryInput } from "./post.js";
import { applyChart } from "./routes.js";
import { fiatDecimals, isFiat } from "./units.js";

// Счета продажи и покупки (шаг 5, слайс KI): служба, которую зовут и API организации, и
// панель. Черновик — только строка счёта; выставление — проводка «долг ↔ выручка/расход и
// налог», оплата — «деньги ↔ долг» (с курсовой разницей у валютного счёта), отмена — сторно.

type Tx = Prisma.TransactionClient;
export type InvFail = { ok: false; status: number; code: string; line?: number; detail?: string };
const no = (status: number, code: string, line?: number): InvFail => ({ ok: false, status, code, line });
const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);

export const NOTE_MAX = 500;
export const REF_MAX = 60;

/** Счёт продажи по умолчанию — выручка; покупки — прочие расходы. */
const DEFAULT_KEY: Record<Kind, string> = { SALE: "sales", PURCHASE: "other_exp" };
/** Сюда строку покупки не положить: это сами расчёты и налог, а не то, что купили. */
const PURCHASE_FORBIDDEN = new Set(["receivables", "payables", "transit", "vat_input", "vat_output", "client_funds"]);

/** Подходит ли счёт плана для строки счёта этого вида. */
export function lineAccountAllowed(kind: Kind, a: Pick<Account, "type" | "postable" | "archivedAt" | "unit" | "systemKey">, isMoney: boolean): boolean {
  if (!a.postable || a.archivedAt || a.unit || isMoney) return false;
  if (kind === "SALE") return a.type === "INCOME";
  if (a.systemKey && PURCHASE_FORBIDDEN.has(a.systemKey)) return false;
  return a.type === "EXPENSE" || a.type === "ASSET";
}

export async function lineAccounts(db: PrismaClient | Tx, tenantId: string, kind: Kind) {
  const [accs, money] = await Promise.all([
    db.account.findMany({ where: { tenantId }, orderBy: { code: "asc" } }),
    db.moneyAccount.findMany({ where: { tenantId }, select: { accountId: true } }),
  ]);
  const moneyIds = new Set(money.map((m) => m.accountId));
  return accs.filter((a) => lineAccountAllowed(kind, a, moneyIds.has(a.id)));
}

function fromPost(e: unknown): InvFail {
  if (e instanceof PostError) return { ok: false, status: e.fail.status, code: e.fail.code, line: e.fail.line, detail: e.fail.detail };
  if (e && typeof e === "object" && "inv" in e) return (e as { inv: InvFail }).inv;
  throw e;
}
const abort = (status: number, code: string) => Object.assign(new Error(code), { inv: no(status, code) });

export type CreateInput = {
  kind: Kind;
  counterparty: string;
  date?: string;
  dueDate?: string;
  unit?: string;
  pricesIncludeTax?: boolean;
  supplierRef?: string;
  note?: string;
  externalId?: string;
  lines: RawLine[];
  byName: string;
};

/** Новый черновик. Номера нет: его даёт выставление. */
export async function createInvoice(db: PrismaClient, tenant: Tenant, actor: Actor, b: CreateInput) {
  const t = tenant.id;
  if (b.externalId) {
    const prev = await db.invoice.findUnique({ where: { tenantId_externalId: { tenantId: t, externalId: b.externalId } } });
    if (prev) return { ok: true as const, created: false, invoice: prev };
  }
  if (!tenant.baseCurrency) return no(409, "base_currency_required");
  const unit = (b.unit ?? tenant.baseCurrency).trim().toUpperCase();
  if (!isFiat(unit)) return no(400, "unit_must_be_fiat");
  const date = b.date ? parseDate(b.date) : today();
  if (!date) return no(400, "date_invalid");
  const dg = dateGuard(date); if (dg) return no(400, dg);
  const due = b.dueDate ? parseDate(b.dueDate) : addDays(date, DEFAULT_DUE_DAYS);
  if (!due) return no(400, "due_date_invalid");
  if (due < date) return no(400, "due_before_date");
  if (daysBetween(date, due) > MAX_DUE_DAYS) return no(400, "due_too_far");
  const cp = await db.counterparty.findFirst({ where: { id: b.counterparty, tenantId: t } });
  if (!cp) return no(400, "counterparty_unknown");
  if (cp.archivedAt) return no(400, "counterparty_archived");
  const supplierRef = b.kind === "PURCHASE" ? (b.supplierRef ?? "").trim().slice(0, REF_MAX) || null : null;
  const parsed = parseInvoiceLines(b.lines, fiatDecimals(unit));
  if (!Array.isArray(parsed)) return no(400, parsed.code, parsed.line);
  const tot = invoiceTotals(parsed, !!b.pricesIncludeTax, fiatDecimals(unit));
  if ("code" in tot) return no(400, tot.code, tot.line);

  await db.$transaction((tx) => applyChart(tx, t, tenant.locale));
  const allowed = await lineAccounts(db, t, b.kind);
  const byCode = new Map(allowed.map((a) => [a.code, a]));
  const defaultCode = allowed.find((a) => a.systemKey === DEFAULT_KEY[b.kind])?.code;
  const items = parsed.flatMap((l) => (l.item ? [l.item] : []));
  if (items.length) {
    const found = await db.item.count({ where: { tenantId: t, id: { in: items } } });
    if (found !== new Set(items).size) return no(400, "item_unknown");
  }
  const lines: (InvLine & { account: string })[] = [];
  for (const l of parsed) {
    const code = l.account ?? defaultCode;
    if (!code || !byCode.has(code)) return no(400, "line_account_invalid", l.n);
    lines.push({ ...l, account: code });
  }
  try {
    const inv = await db.$transaction(async (tx) => {
      const row = await tx.invoice.create({
        data: {
          tenantId: t, kind: b.kind, counterpartyId: cp.id, date: new Date(date), dueDate: new Date(due), unit,
          pricesIncludeTax: !!b.pricesIncludeTax, supplierRef, note: (b.note ?? "").trim().slice(0, NOTE_MAX) || null,
          externalId: b.externalId ?? null, createdBy: b.byName,
          lines: { create: lines.map((l) => ({ n: l.n, description: l.description, qty: l.qty, price: l.price, taxPercent: l.taxPercent, account: l.account, itemId: l.item ?? null })) },
        },
      });
      await audit(tx, actor, "INVOICE_CREATED", t, { name: b.byName, invoice: row.id, kind: b.kind, counterparty: cp.name, gross: tot.gross.toString(), unit });
      return row;
    });
    return { ok: true as const, created: true, invoice: inv };
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") {
      const target = String((e as { meta?: { target?: unknown } }).meta?.target ?? "");
      if (target.includes("supplierRef")) return no(409, "supplier_ref_taken");
      if (b.externalId) {
        const prev = await db.invoice.findUnique({ where: { tenantId_externalId: { tenantId: t, externalId: b.externalId } } });
        if (prev) return { ok: true as const, created: false, invoice: prev };
      }
    }
    throw e;
  }
}

/** Черновик удаляется целиком: проводок у него нет, номера тоже. */
export async function deleteDraft(db: PrismaClient, tenant: Tenant, actor: Actor, id: string, byName: string) {
  const r = await db.invoice.deleteMany({ where: { id, tenantId: tenant.id, status: "DRAFT" } });
  if (r.count === 0) {
    const inv = await db.invoice.findFirst({ where: { id, tenantId: tenant.id }, select: { status: true } });
    return no(inv ? 409 : 404, inv ? "not_draft" : "not_found");
  }
  await audit(db, actor, "INVOICE_DRAFT_DELETED", tenant.id, { name: byName, invoice: id });
  return { ok: true as const };
}

/** Выставить: номер, итоги снимком и одна проводка. Два выставления разом — проходит одно. */
export async function issueInvoice(db: PrismaClient, tenant: Tenant, actor: Actor, id: string, byName: string) {
  const inv = await db.invoice.findFirst({ where: { id, tenantId: tenant.id }, include: { lines: { orderBy: { n: "asc" } }, counterparty: true } });
  if (!inv) return no(404, "not_found");
  if (inv.status !== "DRAFT") return no(409, "not_draft");
  const base = tenant.baseCurrency;
  if (!base) return no(409, "base_currency_required");
  const date = iso(inv.date);
  const dp = fiatDecimals(inv.unit);
  const lines: InvLine[] = inv.lines.map((l) => ({ n: l.n, description: l.description, qty: l.qty, price: l.price, taxPercent: l.taxPercent, account: l.account, item: l.itemId ?? undefined }));
  const tot = invoiceTotals(lines, inv.pricesIncludeTax, dp);
  if ("code" in tot) return no(400, tot.code, tot.line);
  const rate = await rateOn(db, tenant.id, inv.unit, base, date);
  if (!rate) return no(409, "rate_missing");
  const kind = inv.kind as Kind;
  try {
    const out = await db.$transaction(async (tx) => {
      const won = await tx.invoice.updateMany({ where: { id: inv.id, status: "DRAFT" }, data: { status: "ISSUED" } });
      if (won.count === 0) throw abort(409, "not_draft");
      const seq = await tx.tenant.update({
        where: { id: tenant.id },
        data: kind === "SALE" ? { saleInvoiceSeq: { increment: 1 } } : { purchaseInvoiceSeq: { increment: 1 } },
        select: { saleInvoiceSeq: true, purchaseInvoiceSeq: true },
      });
      const number = kind === "SALE" ? seq.saleInvoiceSeq : seq.purchaseInvoiceSeq;
      const memo = invoiceMemo(kind === "SALE" ? "sale_issue" : "purchase_issue", tenant.locale, { n: number, cp: inv.counterparty.name, ref: inv.supplierRef });
      const built = issueLines(kind, lines, tot, (l) => l.account!, inv.counterpartyId, { unit: inv.unit, base, rate, baseDp: fiatDecimals(base) }, memo);
      const entry: EntryInput = { date, memo, externalId: `inv:${inv.id}:issue`, docRef: { kind: kind === "SALE" ? "INVOICE" : "BILL", id: inv.id }, lines: built.lines } as EntryInput;
      const r = await postEntry(db, tenant, actor, entry, tx);
      if (!r.ok) throw abort(r.status, r.code);
      await audit(tx, actor, "INVOICE_ISSUED", tenant.id, { name: byName, invoice: inv.id, kind, number, gross: tot.gross.toString(), unit: inv.unit });
      return tx.invoice.update({
        where: { id: inv.id },
        data: { number, net: tot.net, tax: tot.tax, gross: tot.gross, grossBase: built.grossBase, rate, entryId: r.entry.id, issuedAt: new Date(), issuedBy: byName },
      });
    });
    return { ok: true as const, invoice: out };
  } catch (e) {
    return fromPost(e);
  }
}

async function lockInvoice(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${id} FOR UPDATE`;
}

async function paidOf(tx: PrismaClient | Tx, invoiceId: string) {
  const live = await tx.invoicePayment.findMany({ where: { invoiceId, reversedAt: null }, select: { amount: true, baseCleared: true } });
  return { paid: sum(live.map((p) => p.amount)), cleared: sum(live.map((p) => p.baseCleared)), count: live.length };
}

export type PayInput = { moneyAccount: string; amount?: unknown; date?: string; externalId?: string; byName: string };

/** Оплата денежным счётом той же валюты. Больше долга — отказ: переплата не наша догадка. */
export async function payInvoice(db: PrismaClient, tenant: Tenant, actor: Actor, id: string, b: PayInput) {
  const inv = await db.invoice.findFirst({ where: { id, tenantId: tenant.id }, include: { counterparty: true } });
  if (!inv) return no(404, "not_found");
  if (b.externalId) {
    const prev = await db.invoicePayment.findUnique({ where: { invoiceId_externalId: { invoiceId: inv.id, externalId: b.externalId } } });
    if (prev) return { ok: true as const, created: false, payment: prev };
  }
  if (inv.status !== "ISSUED") return no(409, inv.status === "DRAFT" ? "not_issued" : "invoice_cancelled");
  const base = tenant.baseCurrency!;
  const money = await db.moneyAccount.findFirst({ where: { id: b.moneyAccount, tenantId: tenant.id } });
  if (!money) return no(400, "money_account_unknown");
  if (money.archivedAt) return no(400, "money_account_archived");
  if (money.unit !== inv.unit) return no(400, "money_unit_mismatch");
  const date = b.date ? parseDate(b.date) : today();
  if (!date) return no(400, "date_invalid");
  const dg = dateGuard(date); if (dg) return no(400, dg);
  if (date < iso(inv.date)) return no(400, "pay_before_invoice");
  const rate = await rateOn(db, tenant.id, inv.unit, base, date);
  if (!rate) return no(409, "rate_missing");
  const dp = fiatDecimals(inv.unit);
  const kind = inv.kind as Kind;
  try {
    const out = await db.$transaction(async (tx) => {
      await lockInvoice(tx, inv.id);
      const live = await tx.invoice.findUniqueOrThrow({ where: { id: inv.id } });
      if (live.status !== "ISSUED") throw abort(409, "invoice_cancelled");
      const p = await paidOf(tx, inv.id);
      const due = live.gross!.minus(p.paid);
      if (due.lte(0)) throw abort(409, "already_paid");
      let amount: Dec;
      if (b.amount === undefined || b.amount === "" || b.amount === null) amount = due;
      else {
        const s = typeof b.amount === "number" ? String(b.amount) : String(b.amount).replace(/[\s\u202f]/g, "").replace(",", ".");
        if (!/^\d{1,24}(\.\d{1,18})?$/.test(s)) throw abort(400, "amount_invalid");
        amount = new Dec(s);
        if (amount.isZero() || amount.decimalPlaces() > dp) throw abort(400, "amount_invalid");
      }
      if (amount.gt(due)) throw abort(400, "amount_exceeds_due");
      const baseDp = fiatDecimals(base);
      const cleared = baseCleared(amount, live.gross!, live.grossBase!, p.paid, p.cleared, baseDp);
      const moneyBase = roundTo(amount.times(rate), baseDp);
      const memo = invoiceMemo(kind === "SALE" ? "sale_pay" : "purchase_pay", tenant.locale, { n: live.number!, cp: inv.counterparty.name });
      const pay = await tx.invoicePayment.create({
        data: { invoiceId: inv.id, moneyAccountId: money.id, date: new Date(date), amount, baseCleared: cleared, entryId: "", byName: b.byName, externalId: b.externalId ?? null },
      });
      const lines = paymentLines(kind, money.id, inv.counterpartyId, amount, { unit: inv.unit, base, rate, baseDp }, moneyBase, cleared, memo);
      const r = await postEntry(db, tenant, actor, { date, memo, externalId: `inv:${inv.id}:pay:${pay.id}`, docRef: { kind: "INVOICE_PAYMENT", id: pay.id }, lines } as EntryInput, tx);
      if (!r.ok) throw abort(r.status, r.code);
      await audit(tx, actor, "INVOICE_PAID", tenant.id, { name: b.byName, invoice: inv.id, payment: pay.id, amount: amount.toString(), unit: inv.unit });
      return tx.invoicePayment.update({ where: { id: pay.id }, data: { entryId: r.entry.id } });
    });
    return { ok: true as const, created: true, payment: out };
  } catch (e) {
    if ((e as { code?: string }).code === "P2002" && b.externalId) {
      const prev = await db.invoicePayment.findUnique({ where: { invoiceId_externalId: { invoiceId: inv.id, externalId: b.externalId } } });
      if (prev) return { ok: true as const, created: false, payment: prev };
    }
    return fromPost(e);
  }
}

/** Отменить оплату: сторно её проводки. Строка оплаты остаётся — с отметкой. */
export async function reversePayment(db: PrismaClient, tenant: Tenant, actor: Actor, invoiceId: string, paymentId: string, byName: string, date?: string) {
  const pay = await db.invoicePayment.findFirst({ where: { id: paymentId, invoiceId, invoice: { tenantId: tenant.id } }, include: { invoice: true } });
  if (!pay) return no(404, "not_found");
  if (pay.reversedAt) return no(409, "already_reversed");
  try {
    const out = await db.$transaction(async (tx) => {
      await lockInvoice(tx, pay.invoiceId);
      const won = await tx.invoicePayment.updateMany({ where: { id: pay.id, reversedAt: null }, data: { reversedAt: new Date() } });
      if (won.count === 0) throw abort(409, "already_reversed");
      const memo = invoiceMemo("pay_reverse", tenant.locale, { n: pay.invoice.number ?? 0 });
      const r = await reverseEntry(db, tenant, actor, pay.entryId, { memo, date, externalId: `inv:${pay.invoiceId}:pay:${pay.id}:rev` }, tx);
      if (!r.ok) throw abort(r.status, r.code);
      await audit(tx, actor, "INVOICE_PAYMENT_REVERSED", tenant.id, { name: byName, invoice: pay.invoiceId, payment: pay.id });
      return tx.invoicePayment.update({ where: { id: pay.id }, data: { reverseEntryId: r.entry.id } });
    });
    return { ok: true as const, payment: out };
  } catch (e) {
    return fromPost(e);
  }
}

/** Отменить выставленный счёт: сторно. С живыми оплатами нельзя — сперва отменить их. */
export async function cancelInvoice(db: PrismaClient, tenant: Tenant, actor: Actor, id: string, b: { reason: string; byName: string }) {
  const reason = (b.reason ?? "").trim();
  if (reason.length < 3) return no(400, "reason_required");
  const inv = await db.invoice.findFirst({ where: { id, tenantId: tenant.id } });
  if (!inv) return no(404, "not_found");
  if (inv.status === "DRAFT") return no(409, "use_delete");
  if (inv.status === "CANCELLED") return no(409, "invoice_cancelled");
  try {
    const out = await db.$transaction(async (tx) => {
      await lockInvoice(tx, inv.id);
      if ((await paidOf(tx, inv.id)).count) throw abort(409, "has_payments");
      const won = await tx.invoice.updateMany({ where: { id: inv.id, status: "ISSUED" }, data: { status: "CANCELLED" } });
      if (won.count === 0) throw abort(409, "invoice_cancelled");
      const memo = invoiceMemo("cancel", tenant.locale, { n: inv.number ?? 0 });
      const r = await reverseEntry(db, tenant, actor, inv.entryId!, { memo, externalId: `inv:${inv.id}:cancel` }, tx);
      if (!r.ok) throw abort(r.status, r.code);
      await audit(tx, actor, "INVOICE_CANCELLED", tenant.id, { name: b.byName, invoice: inv.id, number: inv.number, reason: reason.slice(0, 500) });
      return tx.invoice.update({ where: { id: inv.id }, data: { cancelledAt: new Date(), cancelReason: reason.slice(0, 500), cancelEntryId: r.entry.id } });
    });
    return { ok: true as const, invoice: out };
  } catch (e) {
    return fromPost(e);
  }
}

// ── Чтение ─────────────────────────────────────────────────────────────────

export const INVOICE_INCLUDE = {
  lines: { orderBy: { n: "asc" } },
  counterparty: { select: { id: true, name: true, taxId: true, regNo: true, country: true, email: true } },
  payments: { orderBy: { createdAt: "asc" }, include: { moneyAccount: { select: { name: true } } } },
} satisfies Prisma.InvoiceInclude;
export type InvoiceFull = Prisma.InvoiceGetPayload<{ include: typeof INVOICE_INCLUDE }>;

export function readInvoice(db: PrismaClient, tenantId: string, id: string) {
  return db.invoice.findFirst({ where: { id, tenantId }, include: INVOICE_INCLUDE });
}

/** Сводка счёта: что уплачено, сколько осталось, просрочен ли. «Оплачен» не хранится. */
export function invoiceState(inv: Invoice & { payments: { amount: Dec; reversedAt: Date | null }[] }, at = today()) {
  const paid = sum(inv.payments.filter((p) => !p.reversedAt).map((p) => p.amount));
  const due = inv.gross ? inv.gross.minus(paid) : null;
  const pay = inv.status === "ISSUED" ? payState(inv.gross, paid) : null;
  const overdue = inv.status === "ISSUED" && pay !== "paid" && iso(inv.dueDate) < at;
  return { paid, due, pay, overdue, daysOverdue: overdue ? daysBetween(iso(inv.dueDate), at) : 0 };
}

export function invoiceView(inv: InvoiceFull) {
  const st = invoiceState(inv);
  const s = (d: Dec | null) => (d == null ? null : d.toString());
  return {
    id: inv.id, kind: inv.kind, status: inv.status, number: inv.number, supplier_ref: inv.supplierRef,
    counterparty: inv.counterparty, date: iso(inv.date), due_date: iso(inv.dueDate), unit: inv.unit,
    prices_include_tax: inv.pricesIncludeTax, note: inv.note, external_id: inv.externalId,
    net: s(inv.net), tax: s(inv.tax), gross: s(inv.gross), gross_base: s(inv.grossBase), rate: s(inv.rate),
    paid: st.paid.toString(), due: s(st.due), pay_state: st.pay, overdue: st.overdue, days_overdue: st.daysOverdue,
    entry: inv.entryId, issued_at: inv.issuedAt?.toISOString() ?? null, cancelled_at: inv.cancelledAt?.toISOString() ?? null,
    cancel_reason: inv.cancelReason, cancel_entry: inv.cancelEntryId,
    lines: inv.lines.map((l) => ({ n: l.n, description: l.description, qty: l.qty.toString(), price: l.price.toString(), tax_percent: l.taxPercent.toString(), account: l.account, item: l.itemId })),
    payments: inv.payments.map((p) => ({ id: p.id, date: iso(p.date), amount: p.amount.toString(), money_account: p.moneyAccountId, money_account_name: p.moneyAccount.name, entry: p.entryId, reversed_at: p.reversedAt?.toISOString() ?? null, reverse_entry: p.reverseEntryId, by: p.byName })),
  };
}

export type ListFilter = "open" | "overdue" | "draft" | "all";

export async function listInvoices(db: PrismaClient, tenantId: string, kind: InvoiceKind, filter: ListFilter = "all", take = 200) {
  const where: Prisma.InvoiceWhereInput = { tenantId, kind };
  if (filter === "draft") where.status = "DRAFT";
  if (filter === "open" || filter === "overdue") where.status = "ISSUED";
  if (filter === "overdue") where.dueDate = { lt: new Date(today()) };
  const rows = await db.invoice.findMany({ where, orderBy: [{ date: "desc" }, { createdAt: "desc" }], take, include: INVOICE_INCLUDE });
  const out = rows.map((r) => ({ row: r, st: invoiceState(r) }));
  return filter === "open" || filter === "overdue" ? out.filter((x) => x.st.pay !== "paid") : out;
}

/**
 * Старение открытых долгов по контрагентам: суммы по корзинам просрочки, раздельно по
 * валютам (валюты не складываем).
 */
export async function agingReport(db: PrismaClient, tenantId: string, kind: InvoiceKind, at = today()) {
  const rows = await db.invoice.findMany({ where: { tenantId, kind, status: "ISSUED" }, include: INVOICE_INCLUDE });
  type Row = { counterparty: string; name: string; unit: string; buckets: Record<Bucket, Dec>; total: Dec; count: number };
  const map = new Map<string, Row>();
  for (const inv of rows) {
    const st = invoiceState(inv, at);
    if (!st.due || st.due.lte(0)) continue;
    const key = `${inv.counterpartyId}|${inv.unit}`;
    const r = map.get(key) ?? {
      counterparty: inv.counterpartyId, name: inv.counterparty.name, unit: inv.unit,
      buckets: Object.fromEntries(BUCKETS.map((b) => [b, new Dec(0)])) as Record<Bucket, Dec>, total: new Dec(0), count: 0,
    };
    const b = agingBucket(iso(inv.dueDate), at);
    r.buckets[b] = r.buckets[b].plus(st.due);
    r.total = r.total.plus(st.due);
    r.count++;
    map.set(key, r);
  }
  return [...map.values()].sort((a, b) => a.unit.localeCompare(b.unit) || b.total.comparedTo(a.total));
}
