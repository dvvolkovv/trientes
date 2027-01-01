import { createHash } from "node:crypto";
import { billingState, limitsOf, monthStart } from "../billing.js";
import type { Account, Prisma, PrismaClient, Tenant } from "@prisma/client";
import type { z } from "zod";
import type { Actor } from "../audit.js";
import type { entryBody } from "./bodies.js";
import { buildLines, monthOf, parseDate, reverseSide, type BuildCtx } from "./journal.js";
import { Dec } from "./money.js";
import { fiatDecimals, resolveUnit } from "./units.js";
import { taxCodesFor } from "../country/tax-code-book.js";

// Запись проводки — одна дверь (шаг 5, слайс KH): её зовут и маршрут `POST /v1/entries`,
// и кассовая смена. Вторая копия правил записи разошлась бы с первой первой же правкой.

type Tx = Prisma.TransactionClient;
export type EntryInput = z.infer<typeof entryBody>;

/** Курс берётся не старше этого числа дней до даты проводки. */
export const RATE_MAX_AGE_DAYS = 10;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const s = (d: Dec | null | undefined) => (d == null ? null : d.toString());

export const ENTRY_INCLUDE = {
  lines: {
    orderBy: { n: "asc" },
    include: { account: { select: { code: true } }, dimensions: { select: { kind: true, dimensionId: true } } },
  },
  reversedBy: { select: { id: true } },
} satisfies Prisma.EntryInclude;
export type EntryFull = Prisma.EntryGetPayload<{ include: typeof ENTRY_INCLUDE }>;

export function entryView(e: EntryFull) {
  return {
    id: e.id, number: e.number, date: iso(e.date), memo: e.memo, external_id: e.externalId,
    doc_ref: e.docRef, reverses_id: e.reversesId, reversed_by: e.reversedBy?.id ?? null,
    created_at: e.createdAt.toISOString(),
    lines: e.lines.map((l) => ({
      n: l.n, account: l.account.code, side: l.side, amount: s(l.amount), unit: l.unit,
      base_amount: s(l.baseAmount), rate: s(l.rate), qty: s(l.qty), item: l.itemId,
      counterparty: l.counterpartyId, money_account: l.moneyAccountId, memo: l.memo,
      tax_rate: s(l.taxRate), tax_base: s(l.taxBase), tax_code: l.taxCode,
      dimensions: l.dimensions.map((d) => ({ kind: d.kind, id: d.dimensionId })),
    })),
  };
}

export function bodyHash(v: unknown): string {
  return createHash("sha256").update(JSON.stringify(v)).digest("hex");
}

export async function assetsOf(db: PrismaClient | Tx, tenantId: string) {
  return new Map((await db.cryptoAsset.findMany({ where: { tenantId } })).map((a) => [a.code, a]));
}

export async function periodClosed(db: Tx | PrismaClient, tenantId: string, date: string) {
  const p = await db.period.findUnique({ where: { tenantId_month: { tenantId, month: monthOf(date) } } });
  return !!p?.closedAt;
}

export function dateGuard(date: string): string | null {
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  return date > tomorrow ? "date_future" : null;
}

/**
 * Тариф держит запись проводок двумя правилами (слайс KO): подписка, у которой кончилась
 * отсрочка, принимает только чтение; и предел документов в месяц. Отказ, а не обрезание:
 * проводка — утверждение, и молча не записать её нельзя.
 */
async function planGuard(db: PrismaClient | Tx, tenant: Tenant): Promise<{ status: number; code: string } | null> {
  const plan = await db.plan.findUnique({ where: { key: tenant.planKey } });
  if (!plan) return null;
  if (billingState(plan, tenant).state === "lapsed") return { status: 402, code: "subscription_lapsed" };
  const lim = limitsOf(plan.limits).documentsPerMonth;
  if (!lim) return null;
  const used = await db.entry.count({ where: { tenantId: tenant.id, createdAt: { gte: monthStart() } } });
  return used >= lim ? { status: 402, code: "plan_limit" } : null;
}

async function buildCtx(db: PrismaClient | Tx, tenant: Tenant, date: string, lines: EntryInput["lines"]): Promise<BuildCtx | null> {
  const base = tenant.baseCurrency;
  if (!base) return null;
  const t = tenant.id;
  const [accounts, money, dims, assets] = await Promise.all([
    db.account.findMany({ where: { tenantId: t } }),
    db.moneyAccount.findMany({ where: { tenantId: t, id: { in: lines.flatMap((l) => (l.moneyAccount ? [l.moneyAccount] : [])) } } }),
    db.dimension.findMany({ where: { tenantId: t } }),
    assetsOf(db, t),
  ]);
  const itemIds = lines.flatMap((l) => (l.item ? [l.item] : []));
  const cpIds = lines.flatMap((l) => (l.counterparty ? [l.counterparty] : []));
  const [items, cps] = await Promise.all([
    itemIds.length ? db.item.findMany({ where: { tenantId: t, id: { in: itemIds } }, select: { id: true } }) : [],
    cpIds.length ? db.counterparty.findMany({ where: { tenantId: t, id: { in: cpIds } }, select: { id: true } }) : [],
  ]);
  const ref = (a: Account) => ({ id: a.id, code: a.code, postable: a.postable, archived: !!a.archivedAt, unit: a.unit, systemKey: a.systemKey });
  const accById = new Map(accounts.map((a) => [a.id, ref(a)]));
  const moneyMap = new Map(money.map((m) => [m.id, { id: m.id, accountId: m.accountId, unit: m.unit, archived: !!m.archivedAt, dimensionId: m.dimensionId }]));
  const unitsNeeded = new Set<string>();
  for (const l of lines) {
    if (l.rate !== undefined || l.baseAmount !== undefined) continue;
    const u = l.unit ?? (l.moneyAccount ? moneyMap.get(l.moneyAccount)?.unit : undefined)
      ?? (l.account ? accounts.find((a) => a.code === l.account)?.unit ?? undefined : undefined);
    if (u && u.toUpperCase() !== base) unitsNeeded.add(u.toUpperCase());
  }
  const day = new Date(date);
  const from = new Date(day.getTime() - RATE_MAX_AGE_DAYS * 86_400_000);
  const rates = new Map<string, Dec>();
  for (const u of unitsNeeded) {
    const r = await db.rate.findFirst({
      where: { tenantId: t, unit: u, quote: base, date: { lte: day, gte: from } }, orderBy: { date: "desc" },
    });
    if (r) rates.set(u, r.rate);
  }
  return {
    baseCurrency: base,
    baseDecimals: fiatDecimals(base),
    accountsByCode: new Map(accounts.map((a) => [a.code, ref(a)])),
    accountsById: accById,
    money: moneyMap,
    unit: (c) => resolveUnit(c, assets),
    rateOf: (u) => rates.get(u) ?? null,
    dims: new Map(dims.map((d) => [d.id, { id: d.id, kind: d.kind, parentId: d.parentId, archived: !!d.archivedAt }])),
    items: new Set(items.map((i) => i.id)),
    counterparties: new Set(cps.map((c) => c.id)),
    // Коды читаются, только когда строкам они нужны: названы или угадываются по ставке.
    taxCodes: lines.some((l) => l.taxCode || l.taxRate !== undefined) ? await taxCodesFor(db, tenant) : undefined,
    date,
  };
}

export type PostOk = { ok: true; created: boolean; entry: EntryFull };
export type PostFail = { ok: false; status: number; code: string; line?: number; detail?: string };

/** Отказ внутри чужой транзакции: бросается, чтобы откатить её целиком. */
export class PostError extends Error {
  constructor(readonly fail: PostFail) { super(fail.code); }
}

/**
 * Записать проводку. Без `tx` — своей транзакцией; с `tx` — внутри чужой (смена кассы
 * пишет свою строку и проводки одним целым), и тогда отказ бросается `PostError`.
 */
/** `opts.yearClose` — проводка закрытия года (KY): закрытый декабрь её не держит, ведь год закрывают после месяцев. */
export type PostOpts = { yearClose?: boolean };

export async function postEntry(db: PrismaClient, tenant: Tenant, actor: Actor, b: EntryInput, tx?: Tx, opts: PostOpts = {}): Promise<PostOk | PostFail> {
  const t = tenant;
  const r = db as PrismaClient | Tx;
  const reader = tx ?? r;
  const hash = bodyHash(b);
  const fail = (status: number, code: string, extra: { line?: number; detail?: string } = {}): PostFail => {
    const f: PostFail = { ok: false, status, code, ...extra };
    if (tx) throw new PostError(f);
    return f;
  };
  if (b.externalId) {
    const prev = await reader.entry.findUnique({ where: { tenantId_externalId: { tenantId: t.id, externalId: b.externalId } }, include: ENTRY_INCLUDE });
    if (prev) {
      if (prev.bodyHash !== hash) return fail(409, "external_id_conflict");
      return { ok: true, created: false, entry: prev };
    }
  }
  const date = parseDate(b.date);
  if (!date) return fail(400, "date_invalid");
  const dg = dateGuard(date); if (dg) return fail(400, dg);
  if (!t.baseCurrency) return fail(409, "base_currency_required");
  if (!opts.yearClose && (await periodClosed(reader, t.id, date))) return fail(409, "period_closed");
  const pg = await planGuard(reader, t); if (pg) return fail(pg.status, pg.code);
  const keyed = b.lines.filter((l) => l.accountKey);
  if (keyed.some((l) => l.account)) return fail(400, "account_and_key");
  let lines = b.lines;
  if (keyed.length) {
    const rows = await reader.account.findMany({
      where: { tenantId: t.id, systemKey: { in: [...new Set(keyed.map((l) => l.accountKey!))] } },
      select: { systemKey: true, code: true },
    });
    const byKey = new Map(rows.map((x) => [x.systemKey!, x.code]));
    const missing = b.lines.findIndex((l) => l.accountKey && !byKey.has(l.accountKey));
    if (missing >= 0) return fail(400, "account_key_unknown", { line: missing + 1 });
    lines = b.lines.map((l) => (l.accountKey ? { ...l, account: byKey.get(l.accountKey)!, accountKey: undefined } : l));
  }
  const bctx = await buildCtx(reader, t, date, lines);
  if (!bctx) return fail(409, "base_currency_required");
  const built = buildLines(lines, bctx, b.dimensions ?? []);
  if (!Array.isArray(built)) return fail(400, built.code, { line: built.line, detail: built.detail });

  const write = async (w: Tx) => {
    if (!opts.yearClose && (await periodClosed(w, t.id, date))) throw new PostError({ ok: false, status: 409, code: "period_closed" });
    const { entrySeq } = await w.tenant.update({ where: { id: t.id }, data: { entrySeq: { increment: 1 } }, select: { entrySeq: true } });
    const entry = await w.entry.create({
      data: {
        tenantId: t.id, number: entrySeq, date: new Date(date), memo: b.memo ?? null, externalId: b.externalId ?? null,
        bodyHash: hash, docRef: b.docRef ?? undefined, actorKind: actor.kind, actorId: actor.id,
      },
    });
    for (const l of built) {
      await w.line.create({
        data: {
          entryId: entry.id, tenantId: t.id, date: new Date(date), n: l.n, accountId: l.accountId, side: l.side,
          amount: l.amount, unit: l.unit, baseAmount: l.baseAmount, rate: l.rate, qty: l.qty,
          itemId: l.itemId, counterpartyId: l.counterpartyId, moneyAccountId: l.moneyAccountId, memo: l.memo,
          taxRate: l.taxRate, taxBase: l.taxBase, taxCode: l.taxCode,
          dimensions: { create: l.dims.map((d) => ({ dimensionId: d.dimensionId, kind: d.kind })) },
        },
      });
    }
    return w.entry.findUniqueOrThrow({ where: { id: entry.id }, include: ENTRY_INCLUDE });
  };
  if (tx) return { ok: true, created: true, entry: await write(tx) };
  try {
    return { ok: true, created: true, entry: await db.$transaction(write) };
  } catch (err) {
    if (err instanceof PostError) return err.fail;
    if ((err as { code?: string }).code === "P2002" && b.externalId) {
      const prev = await db.entry.findUnique({ where: { tenantId_externalId: { tenantId: t.id, externalId: b.externalId } }, include: ENTRY_INCLUDE });
      if (prev) return prev.bodyHash === hash ? { ok: true, created: false, entry: prev } : { ok: false, status: 409, code: "external_id_conflict" };
    }
    throw err;
  }
}

export type ReverseInput = { date?: string; memo?: string; externalId?: string };

/**
 * Сторно проводки — одна дверь (слайс KI): маршрут журнала, отмена счёта и отмена оплаты.
 * Те же строки обратной стороной; один раз и не раньше исходной даты. С `tx` — внутри чужой
 * транзакции, отказ бросается `PostError`.
 */
export async function reverseEntry(db: PrismaClient, tenant: Tenant, actor: Actor, entryId: string, b: ReverseInput, tx?: Tx, opts: PostOpts = {}): Promise<PostOk | PostFail> {
  const t = tenant;
  const reader = tx ?? db;
  const fail = (status: number, code: string): PostFail => {
    const f: PostFail = { ok: false, status, code };
    if (tx) throw new PostError(f);
    return f;
  };
  const orig = await reader.entry.findFirst({ where: { id: entryId, tenantId: t.id }, include: ENTRY_INCLUDE });
  if (!orig) return fail(404, "not_found");
  if (orig.reversesId) return fail(409, "is_reversal");
  if (orig.reversedBy) return fail(409, "already_reversed");
  // Закрытие года сторнирует только «Открыть год» — иначе сторно попало бы в прибыли и убытки.
  if (orig.closingYear != null && !opts.yearClose) return fail(409, "year_close_entry");
  const date = b.date ? parseDate(b.date) : new Date().toISOString().slice(0, 10);
  if (!date) return fail(400, "date_invalid");
  const dg = dateGuard(date); if (dg) return fail(400, dg);
  if (date < iso(orig.date)) return fail(400, "date_before_original");
  if (!opts.yearClose && (await periodClosed(reader, t.id, date))) return fail(409, "period_closed");
  const raw = await reader.line.findMany({ where: { entryId: orig.id }, orderBy: { n: "asc" }, include: { dimensions: true } });
  const write = async (w: Tx) => {
    const { entrySeq } = await w.tenant.update({ where: { id: t.id }, data: { entrySeq: { increment: 1 } }, select: { entrySeq: true } });
    const entry = await w.entry.create({
      data: {
        tenantId: t.id, number: entrySeq, date: new Date(date), memo: b.memo ?? `Storno #${orig.number}`,
        externalId: b.externalId ?? null, reversesId: orig.id, actorKind: actor.kind, actorId: actor.id,
      },
    });
    for (const l of raw) {
      await w.line.create({
        data: {
          entryId: entry.id, tenantId: t.id, date: new Date(date), n: l.n, accountId: l.accountId, side: reverseSide(l.side),
          amount: l.amount, unit: l.unit, baseAmount: l.baseAmount, rate: l.rate, qty: l.qty, itemId: l.itemId,
          counterpartyId: l.counterpartyId, moneyAccountId: l.moneyAccountId, memo: l.memo,
          taxRate: l.taxRate, taxBase: l.taxBase, taxCode: l.taxCode,
          dimensions: { create: l.dimensions.map((d) => ({ dimensionId: d.dimensionId, kind: d.kind })) },
        },
      });
    }
    return w.entry.findUniqueOrThrow({ where: { id: entry.id }, include: ENTRY_INCLUDE });
  };
  if (tx) return { ok: true, created: true, entry: await write(tx) };
  try {
    return { ok: true, created: true, entry: await db.$transaction(write) };
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") return { ok: false, status: 409, code: "already_reversed" };
    throw err;
  }
}

/** Курс единицы к валюте учёта на дату: не старше `RATE_MAX_AGE_DAYS` — то же правило, что у проводки. */
export async function rateOn(db: PrismaClient | Tx, tenantId: string, unit: string, base: string, date: string): Promise<Dec | null> {
  if (unit === base) return new Dec(1);
  const day = new Date(date);
  const from = new Date(day.getTime() - RATE_MAX_AGE_DAYS * 86_400_000);
  const r = await db.rate.findFirst({ where: { tenantId, unit, quote: base, date: { lte: day, gte: from } }, orderBy: { date: "desc" } });
  return r?.rate ?? null;
}
