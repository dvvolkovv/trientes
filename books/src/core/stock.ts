import type { Prisma, PrismaClient, StockDocKind, Tenant } from "@prisma/client";
import { audit, type Actor } from "../audit.js";
import type { CostMethod } from "./crypto-lots.js";
import { parseDate } from "./journal.js";
import { Dec, sum } from "./money.js";
import { PostError, dateGuard, postEntry, reverseEntry, type EntryInput, type PostFail } from "./post.js";
import { accountBalance, applyChart } from "./routes.js";
import {
  ISSUE_ACCOUNT, ISSUE_REASONS, NOTE_MAX, averageCost, issueCost, itemBook, lastMoveDate, parseDocLines, poolOf,
  warehouseQty, type DocLine, type IssueReason, type RawDocLine, type StockLine,
} from "./stock-rules.js";
import { fiatDecimals } from "./units.js";
import { normGtin } from "./wpp.js";

// Склад (слайс LI). Остаток и стоимость выводятся из строк счёта «Запасы» с позицией и
// количеством; документ пишет одну проводку одной дверью `postEntry` и помнит, что сделали.
// Себестоимость расхода считается из партий в миг записи под замком организации — два
// расхода разом не возьмут одну партию дважды.

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;
export type StockFail = { ok: false; status: number; code: string; line?: number; detail?: string };
const no = (status: number, code: string, line?: number, detail?: string): StockFail => ({ ok: false, status, code, line, detail });
const today = () => new Date().toISOString().slice(0, 10);
const iso = (d: Date) => d.toISOString().slice(0, 10);

class StockAbort extends Error { constructor(readonly f: StockFail) { super(f.code); } }
const abort = (status: number, code: string, line?: number, detail?: string) => new StockAbort(no(status, code, line, detail));

function fromErr(e: unknown): StockFail {
  if (e instanceof StockAbort) return e.f;
  if (e instanceof PostError) { const f: PostFail = e.fail; return no(f.status, f.code, f.line, f.detail); }
  throw e;
}

/** Строки счёта «Запасы» по позициям: со складом строки, номером проводки и сторно. */
export async function readStockLines(db: Db, tenantId: string, itemIds?: readonly string[]): Promise<Map<string, StockLine[]>> {
  const rows = await db.line.findMany({
    where: { tenantId, itemId: itemIds ? { in: [...itemIds] } : { not: null }, account: { systemKey: "inventory" } },
    select: {
      entryId: true, date: true, side: true, qty: true, baseAmount: true, itemId: true,
      entry: { select: { number: true, reversesId: true, reversedBy: { select: { date: true } } } },
      dimensions: { where: { kind: "WAREHOUSE" }, select: { dimensionId: true } },
    },
  });
  const out = new Map<string, StockLine[]>();
  for (const r of rows) {
    const list = out.get(r.itemId!) ?? [];
    list.push({
      entryId: r.entryId, number: r.entry.number, date: iso(r.date), side: r.side, qty: r.qty ?? new Dec(0),
      base: r.baseAmount, warehouse: r.dimensions[0]?.dimensionId ?? null,
      reversedOn: r.entry.reversedBy ? iso(r.entry.reversedBy.date) : null, isReversal: !!r.entry.reversesId,
    });
    out.set(r.itemId!, list);
  }
  return out;
}

const methodOf = (t: Pick<Tenant, "stockMethod">): CostMethod => t.stockMethod;

/** Есть ли уже выбытие по позициям — тогда метод заперт. */
export async function stockMethodLocked(db: Db, tenantId: string): Promise<boolean> {
  return (await db.line.count({ where: { tenantId, side: "C", itemId: { not: null }, account: { systemKey: "inventory" } } })) > 0;
}

export async function setStockMethod(db: PrismaClient, tenant: Tenant, actor: Actor, method: unknown, byName?: string) {
  if (method !== "FIFO" && method !== "AVERAGE") return no(400, "method_invalid");
  if (tenant.stockMethod === method) return { ok: true as const };
  if (await stockMethodLocked(db, tenant.id)) return no(409, "stock_method_locked");
  await db.$transaction(async (tx) => {
    await tx.tenant.update({ where: { id: tenant.id }, data: { stockMethod: method } });
    await audit(tx, actor, "STOCK_METHOD_SET", tenant.id, { name: byName, method });
  });
  return { ok: true as const };
}

export type StockItemRow = {
  id: string; name: string; uom: string; gtin: string | null; archived: boolean; trackStock: boolean;
  qty: Dec; cost: Dec; book: Dec; average: Dec | null; byWarehouse: { warehouse: string | null; qty: Dec }[]; lastMove: string | null;
};

/** Остатки на дату: по позициям и складам, стоимость партий, книга позиции. */
export async function stockReport(db: PrismaClient, tenant: Tenant, to = today()) {
  const dp = fiatDecimals(tenant.baseCurrency ?? "EUR");
  const [items, lines, accs] = await Promise.all([
    db.item.findMany({ where: { tenantId: tenant.id }, orderBy: { name: "asc" } }),
    readStockLines(db, tenant.id),
    db.account.findMany({ where: { tenantId: tenant.id, systemKey: "inventory" }, select: { id: true } }),
  ]);
  const rows: StockItemRow[] = [];
  for (const it of items) {
    const ls = lines.get(it.id) ?? [];
    if (!it.trackStock && !ls.length) continue;
    const pool = poolOf(ls, methodOf(tenant), to, dp);
    const wq = warehouseQty(ls, to);
    const byWarehouse = [...wq.entries()].filter(([, q]) => !q.isZero()).map(([w, q]) => ({ warehouse: w || null, qty: q }));
    rows.push({
      id: it.id, name: it.name, uom: it.uom, gtin: it.gtin, archived: !!it.archivedAt, trackStock: it.trackStock,
      qty: sum([...wq.values()]), cost: pool.cost, book: itemBook(ls, to), average: pool.held.gt(0) ? pool.cost.div(pool.held).toDecimalPlaces(8) : null,
      byWarehouse, lastMove: lastMoveDate(ls.filter((l) => l.date <= to)),
    });
  }
  const inventoryBook = accs.length ? sum(await Promise.all(accs.map((a) => accountBalance(db, a.id)))) : new Dec(0);
  const itemsBook = sum(rows.map((r) => r.book));
  return { to, method: tenant.stockMethod, rows, inventoryBook, itemsBook, withoutItem: inventoryBook.minus(itemsBook), totalCost: sum(rows.map((r) => r.cost)) };
}

/** Движения одной позиции — карточка позиции. */
export async function itemCard(db: PrismaClient, tenantId: string, itemId: string) {
  const rows = await db.line.findMany({
    where: { tenantId, itemId, account: { systemKey: "inventory" } },
    orderBy: [{ date: "asc" }, { entry: { number: "asc" } }],
    select: {
      entryId: true, date: true, side: true, qty: true, baseAmount: true, memo: true,
      entry: { select: { number: true, memo: true, docRef: true } },
      dimensions: { where: { kind: "WAREHOUSE" }, select: { dimensionId: true } },
    },
  });
  return rows.map((r) => ({
    entryId: r.entryId, number: r.entry.number, date: iso(r.date), side: r.side, qty: r.qty ?? new Dec(0),
    base: r.baseAmount, memo: r.entry.memo ?? r.memo, warehouse: r.dimensions[0]?.dimensionId ?? null,
  }));
}

export async function warehousesOf(db: Db, tenantId: string) {
  return db.dimension.findMany({ where: { tenantId, kind: "WAREHOUSE" }, orderBy: { code: "asc" } });
}

async function warehouseOk(db: Db, tenantId: string, id: string | null | undefined): Promise<boolean> {
  if (!id) return true;
  const d = await db.dimension.findFirst({ where: { id, tenantId, kind: "WAREHOUSE", archivedAt: null } });
  return !!d;
}

export type DocInput = {
  kind: StockDocKind;
  date?: unknown;
  warehouse?: string | null;
  toWarehouse?: string | null;
  /** Встречный счёт (код): кредит прихода, дебет расхода. */
  account?: string;
  reason?: string;
  note?: string;
  lines: RawDocLine[];
  externalId?: string;
  byName?: string;
};

const MEMO: Record<StockDocKind, { en: string; ru: string }> = {
  RECEIPT: { en: "Stock receipt No. {n}", ru: "Приход на склад № {n}" },
  ISSUE: { en: "Stock issue No. {n}", ru: "Расход со склада № {n}" },
  TRANSFER: { en: "Stock transfer No. {n}", ru: "Перемещение № {n}" },
  COUNT: { en: "Stock count No. {n}", ru: "Инвентаризация № {n}" },
};
export const docMemo = (kind: StockDocKind, locale: string, n: number) => MEMO[kind][locale === "ru" ? "ru" : "en"].replace("{n}", String(n));

const INCLUDE = { lines: { orderBy: { n: "asc" }, include: { item: { select: { name: true, uom: true } } } } } satisfies Prisma.StockDocInclude;
export type StockDocFull = Prisma.StockDocGetPayload<{ include: typeof INCLUDE }>;

/** Счёт, который документ вправе взять встречным: проводимый, в валюте учёта, не сам «Запасы». */
async function counterAccount(db: Db, tenant: Tenant, code: string | undefined, fallbackKey: string) {
  const where = code
    ? { tenantId_code: { tenantId: tenant.id, code } }
    : null;
  const acc = where ? await db.account.findUnique({ where }) : await db.account.findFirst({ where: { tenantId: tenant.id, systemKey: fallbackKey } });
  if (!acc || !acc.postable || acc.archivedAt || acc.systemKey === "inventory") return null;
  if (acc.unit && acc.unit !== tenant.baseCurrency) return null;
  return acc;
}

/** Записать складской документ. */
export async function createStockDoc(db: PrismaClient, tenant: Tenant, actor: Actor, b: DocInput) {
  const t = tenant.id;
  const base = tenant.baseCurrency;
  if (!base) return no(409, "base_currency_required");
  const dp = fiatDecimals(base);
  if (b.externalId) {
    const prev = await db.stockDoc.findUnique({ where: { tenantId_externalId: { tenantId: t, externalId: b.externalId } }, include: INCLUDE });
    if (prev) return { ok: true as const, created: false, doc: prev };
  }
  const date = b.date === undefined || b.date === "" ? today() : parseDate(b.date);
  if (!date) return no(400, "date_invalid");
  const dg = dateGuard(date); if (dg) return no(400, dg);
  const parsed = parseDocLines(b.kind, b.lines, dp);
  if (!Array.isArray(parsed)) return no(400, parsed.code, parsed.line);
  const wh = b.warehouse || null;
  const toWh = b.toWarehouse || null;
  if (!(await warehouseOk(db, t, wh))) return no(400, "warehouse_unknown");
  if (b.kind === "TRANSFER") {
    if (!(await warehouseOk(db, t, toWh))) return no(400, "warehouse_unknown");
    if ((wh ?? "") === (toWh ?? "")) return no(400, "transfer_same_warehouse");
  }
  const note = (b.note ?? "").trim().slice(0, NOTE_MAX) || null;
  let reason: IssueReason | null = null;
  if (b.kind === "ISSUE") {
    reason = (ISSUE_REASONS as readonly string[]).includes(b.reason ?? "") ? (b.reason as IssueReason) : null;
    if (!reason && !b.account) return no(400, "reason_invalid");
  }
  const itemIds = parsed.map((l) => l.item);
  const items = await db.item.findMany({ where: { tenantId: t, id: { in: itemIds } } });
  for (const l of parsed) {
    const it = items.find((x) => x.id === l.item);
    if (!it) return no(400, "item_unknown", l.n);
    if (it.archivedAt) return no(400, "item_archived", l.n);
  }
  await db.$transaction((tx) => applyChart(tx, t, tenant.locale));
  let counter = null;
  if (b.kind === "RECEIPT") {
    if (!b.account) return no(400, "account_required");
    counter = await counterAccount(db, tenant, b.account, "payables");
    if (!counter) return no(400, "account_invalid");
  } else if (b.kind === "ISSUE") {
    counter = await counterAccount(db, tenant, b.account, reason ? ISSUE_ACCOUNT[reason] : "cogs");
    if (!counter) return no(400, "account_invalid");
  }

  try {
    const doc = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${t} FOR UPDATE`;
      const live = await tx.tenant.findUniqueOrThrow({ where: { id: t } });
      const lines = await readStockLines(tx, t, itemIds);
      for (const l of parsed) {
        const last = lastMoveDate(lines.get(l.item) ?? []);
        if (last && date < last) throw abort(409, "stock_backdated", l.n, last);
      }
      const built = await buildDoc(b.kind, parsed, lines, methodOf(live), dp, wh, toWh);
      const { stockDocSeq } = await tx.tenant.update({ where: { id: t }, data: { stockDocSeq: { increment: 1 } }, select: { stockDocSeq: true } });
      const memo = docMemo(b.kind, tenant.locale, stockDocSeq);
      const row = await tx.stockDoc.create({
        data: {
          tenantId: t, number: stockDocSeq, kind: b.kind, date: new Date(date), warehouseId: wh, toWarehouseId: b.kind === "TRANSFER" ? toWh : null,
          account: counter?.code ?? null, reason, note, byName: b.byName ?? null, externalId: b.externalId ?? null,
          lines: { create: built.docLines.map((x) => ({ n: x.n, itemId: x.item, qty: x.qty, cost: x.cost, counted: x.counted, booked: x.booked })) },
        },
      });
      let entryId: string | null = null;
      const postLines = entryLines(b.kind, built.moves, wh, toWh, counter?.code ?? null, memo);
      if (postLines.length) {
        const r = await postEntry(db, live, actor, {
          date, memo, externalId: `stock:${row.id}`, docRef: { kind: "STOCK_DOC", id: row.id }, lines: postLines,
        } as EntryInput, tx);
        if (r.ok) entryId = r.entry.id;
      }
      if (b.kind === "RECEIPT" || b.kind === "COUNT") {
        await tx.item.updateMany({ where: { tenantId: t, id: { in: itemIds }, trackStock: false }, data: { trackStock: true } });
      }
      await audit(tx, actor, "STOCK_DOC_POSTED", t, { name: b.byName, doc: row.id, number: stockDocSeq, kind: b.kind, lines: built.docLines.length });
      return tx.stockDoc.update({ where: { id: row.id }, data: { entryId }, include: INCLUDE });
    });
    return { ok: true as const, created: true, doc };
  } catch (e) {
    if ((e as { code?: string }).code === "P2002" && b.externalId) {
      const prev = await db.stockDoc.findUnique({ where: { tenantId_externalId: { tenantId: t, externalId: b.externalId } }, include: INCLUDE });
      if (prev) return { ok: true as const, created: false, doc: prev };
    }
    return fromErr(e);
  }
}

type Move = { item: string; qty: Dec; cost: Dec; dir: "in" | "out" };
type BuiltDoc = { docLines: { n: number; item: string; qty: Dec; cost: Dec; counted: Dec | null; booked: Dec | null }[]; moves: Move[] };

async function buildDoc(kind: StockDocKind, parsed: DocLine[], lines: Map<string, StockLine[]>, method: CostMethod, dp: number, wh: string | null, toWh: string | null): Promise<BuiltDoc> {
  const docLines: BuiltDoc["docLines"] = [];
  const moves: Move[] = [];
  for (const l of parsed) {
    const ls = lines.get(l.item) ?? [];
    const inWh = warehouseQty(ls, "9999-12-31").get(wh ?? "") ?? new Dec(0);
    if (kind === "RECEIPT") {
      docLines.push({ n: l.n, item: l.item, qty: l.qty, cost: l.cost!, counted: null, booked: null });
      moves.push({ item: l.item, qty: l.qty, cost: l.cost!, dir: "in" });
      continue;
    }
    if (kind === "COUNT") {
      const delta = l.counted!.minus(inWh);
      docLines.push({ n: l.n, item: l.item, qty: delta, cost: new Dec(0), counted: l.counted, booked: inWh });
      if (delta.isZero()) continue;
      if (delta.gt(0)) {
        const cost = l.cost ? l.cost.times(delta).toDecimalPlaces(dp, Dec.ROUND_HALF_UP) : averageCost(poolOf(ls, method, "9999-12-31", dp), delta, dp);
        if (!cost || cost.isZero()) throw abort(400, "count_price_required", l.n);
        docLines.at(-1)!.cost = cost;
        moves.push({ item: l.item, qty: delta, cost, dir: "in" });
      } else {
        const take = delta.neg();
        const c = issueCost(ls, method, take, dp);
        if (c.short.gt(0) || c.cost.isZero()) throw abort(409, "stock_value_short", l.n, c.short.toString());
        docLines.at(-1)!.cost = c.cost.neg();
        moves.push({ item: l.item, qty: take, cost: c.cost, dir: "out" });
      }
      continue;
    }
    if (l.qty.gt(inWh)) throw abort(409, "stock_short", l.n, inWh.toString());
    const c = issueCost(ls, method, l.qty, dp);
    if (c.short.gt(0)) throw abort(409, "stock_short", l.n, inWh.toString());
    if (c.cost.isZero()) throw abort(409, "cost_zero", l.n);
    docLines.push({ n: l.n, item: l.item, qty: l.qty, cost: c.cost, counted: null, booked: null });
    moves.push({ item: l.item, qty: l.qty, cost: c.cost, dir: "out" });
  }
  void toWh;
  return { docLines, moves };
}

type PostLine = EntryInput["lines"][number];

function entryLines(kind: StockDocKind, moves: Move[], wh: string | null, toWh: string | null, counter: string | null, memo: string): PostLine[] {
  const inv = (m: Move, side: "D" | "C", w: string | null): PostLine =>
    ({ accountKey: "inventory", side, amount: m.cost.toString(), qty: m.qty.toString(), item: m.item, dimensions: w ? [w] : undefined, memo } as PostLine);
  const out: PostLine[] = [];
  if (kind === "TRANSFER") {
    for (const m of moves) { out.push(inv(m, "D", toWh)); out.push(inv(m, "C", wh)); }
    return out;
  }
  if (kind === "COUNT") {
    const gain = sum(moves.filter((m) => m.dir === "in").map((m) => m.cost));
    const loss = sum(moves.filter((m) => m.dir === "out").map((m) => m.cost));
    for (const m of moves) out.push(inv(m, m.dir === "in" ? "D" : "C", wh));
    if (gain.gt(0)) out.push({ accountKey: "other_income", side: "C", amount: gain.toString(), memo } as PostLine);
    if (loss.gt(0)) out.push({ accountKey: "shortages", side: "D", amount: loss.toString(), memo } as PostLine);
    return out;
  }
  const total = sum(moves.map((m) => m.cost));
  if (kind === "RECEIPT") {
    for (const m of moves) out.push(inv(m, "D", wh));
    out.push({ account: counter!, side: "C", amount: total.toString(), memo } as PostLine);
  } else {
    out.push({ account: counter!, side: "D", amount: total.toString(), memo } as PostLine);
    for (const m of moves) out.push(inv(m, "C", wh));
  }
  return out;
}

/** Были ли движения по позициям этой проводки после неё — тогда сторно пересчитало бы их себестоимость. */
export async function laterStockMoves(db: Db, tenantId: string, entryId: string): Promise<boolean> {
  const mine = await db.line.findMany({ where: { entryId, itemId: { not: null }, account: { systemKey: "inventory" } }, select: { itemId: true, entry: { select: { number: true } } } });
  if (!mine.length) return false;
  const n = mine[0].entry.number;
  return (await db.line.count({
    where: { tenantId, itemId: { in: [...new Set(mine.map((m) => m.itemId!))] }, account: { systemKey: "inventory" }, entry: { number: { gt: n } } },
  })) > 0;
}

/** Отменить документ сторно. Только если после него по его позициям ничего не двигалось. */
export async function reverseStockDoc(db: PrismaClient, tenant: Tenant, actor: Actor, id: string, b: { reason: string; byName?: string }) {
  const reason = (b.reason ?? "").trim();
  if (reason.length < 3) return no(400, "reason_required");
  const doc = await db.stockDoc.findFirst({ where: { id, tenantId: tenant.id } });
  if (!doc) return no(404, "not_found");
  if (doc.reversedAt) return no(409, "already_reversed");
  try {
    const out = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenant.id} FOR UPDATE`;
      const won = await tx.stockDoc.updateMany({ where: { id, reversedAt: null }, data: { reversedAt: new Date(), reverseReason: reason.slice(0, NOTE_MAX) } });
      if (!won.count) throw abort(409, "already_reversed");
      let reverseEntryId: string | null = null;
      if (doc.entryId) {
        if (await laterStockMoves(tx, tenant.id, doc.entryId)) throw abort(409, "stock_later_moves");
        const r = await reverseEntry(db, tenant, actor, doc.entryId, { memo: `${docMemo(doc.kind, tenant.locale, doc.number)} · storno`, externalId: `stock:${doc.id}:reverse` }, tx);
        if (r.ok) reverseEntryId = r.entry.id;
      }
      await audit(tx, actor, "STOCK_DOC_REVERSED", tenant.id, { name: b.byName, doc: doc.id, number: doc.number, reason: reason.slice(0, 500) });
      return tx.stockDoc.update({ where: { id }, data: { reverseEntryId }, include: INCLUDE });
    });
    return { ok: true as const, doc: out };
  } catch (e) {
    return fromErr(e);
  }
}

export function listStockDocs(db: PrismaClient, tenantId: string, take = 200) {
  return db.stockDoc.findMany({ where: { tenantId }, orderBy: { number: "desc" }, take, include: INCLUDE });
}

export function readStockDoc(db: PrismaClient, tenantId: string, id: string) {
  return db.stockDoc.findFirst({ where: { id, tenantId }, include: INCLUDE });
}

export function stockDocView(d: StockDocFull) {
  return {
    id: d.id, number: d.number, kind: d.kind, date: iso(d.date), warehouse: d.warehouseId, to_warehouse: d.toWarehouseId,
    account: d.account, reason: d.reason, note: d.note, entry: d.entryId, reversed_at: d.reversedAt?.toISOString() ?? null,
    reverse_entry: d.reverseEntryId, reverse_reason: d.reverseReason, by: d.byName,
    lines: d.lines.map((l) => ({ n: l.n, item: l.itemId, name: l.item.name, uom: l.item.uom, qty: l.qty.toString(), cost: l.cost.toString(), counted: l.counted?.toString() ?? null, booked: l.booked?.toString() ?? null })),
  };
}

/**
 * Себестоимость продажи счётом (слайс LI): строки выбытия позиций с остатком. Вызывается
 * выставлением счёта внутри его транзакции под замком организации; не хватает — отказ.
 */
export async function saleCostLines(tx: Tx, tenant: Tenant, date: string, lines: readonly { n: number; item?: string | null; qty: Dec }[], wh: string | null, memo: string): Promise<PostLine[]> {
  const tracked = lines.filter((l) => l.item);
  if (!tracked.length) return [];
  const items = await tx.item.findMany({ where: { tenantId: tenant.id, id: { in: tracked.map((l) => l.item!) }, trackStock: true } });
  const ids = new Set(items.map((i) => i.id));
  const mine = tracked.filter((l) => ids.has(l.item!));
  if (!mine.length) return [];
  await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenant.id} FOR UPDATE`;
  const live = await tx.tenant.findUniqueOrThrow({ where: { id: tenant.id } });
  const dp = fiatDecimals(tenant.baseCurrency!);
  const book = await readStockLines(tx, tenant.id, [...ids]);
  const need = new Map<string, Dec>();
  for (const l of mine) need.set(l.item!, (need.get(l.item!) ?? new Dec(0)).plus(l.qty));
  const out: PostLine[] = [];
  let total = new Dec(0);
  for (const [item, qty] of need) {
    const ls = book.get(item) ?? [];
    const last = lastMoveDate(ls);
    const n = mine.find((l) => l.item === item)!.n;
    if (last && date < last) throw new PostError({ ok: false, status: 409, code: "stock_backdated", line: n, detail: last });
    const inWh = warehouseQty(ls, "9999-12-31").get(wh ?? "") ?? new Dec(0);
    const c = issueCost(ls, methodOf(live), qty, dp);
    if (qty.gt(inWh) || c.short.gt(0)) throw new PostError({ ok: false, status: 409, code: "stock_short", line: n, detail: inWh.toString() });
    if (c.cost.isZero()) throw new PostError({ ok: false, status: 409, code: "cost_zero", line: n });
    total = total.plus(c.cost);
    out.push({ accountKey: "inventory", side: "C", amount: c.cost.toString(), qty: qty.toString(), item, dimensions: wh ? [wh] : undefined, memo } as PostLine);
  }
  return [{ accountKey: "cogs", side: "D", amount: total.toString(), memo } as PostLine, ...out];
}

export { iso as stockIso };

/** Правка позиции: название, единица, учёт остатка, архив. Единицу с движениями не меняют. */
export async function updateItem(db: PrismaClient, tenant: Tenant, actor: Actor, id: string, b: { name?: string; uom?: string; trackStock?: boolean; archived?: boolean; byName?: string }) {
  const it = await db.item.findFirst({ where: { id, tenantId: tenant.id } });
  if (!it) return no(404, "not_found");
  const moved = await db.line.count({ where: { tenantId: tenant.id, itemId: id } });
  if (b.uom && b.uom !== it.uom && moved) return no(409, "uom_locked");
  if (b.trackStock === false && it.trackStock) {
    const held = sum([...warehouseQty((await readStockLines(db, tenant.id, [id])).get(id) ?? [], "9999-12-31").values()]);
    if (!held.isZero()) return no(409, "item_has_stock");
  }
  if (b.archived === true && !it.archivedAt) {
    const held = sum([...warehouseQty((await readStockLines(db, tenant.id, [id])).get(id) ?? [], "9999-12-31").values()]);
    if (!held.isZero()) return no(409, "item_has_stock");
  }
  const item = await db.$transaction(async (tx) => {
    const row = await tx.item.update({
      where: { id },
      data: {
        ...(b.name ? { name: b.name } : {}), ...(b.uom ? { uom: b.uom } : {}),
        ...(b.trackStock !== undefined ? { trackStock: b.trackStock } : {}),
        ...(b.archived !== undefined ? { archivedAt: b.archived ? it.archivedAt ?? new Date() : null } : {}),
      },
    });
    await audit(tx, actor, "ITEM_UPDATED", tenant.id, { name: b.byName, item: id, item_name: row.name });
    return row;
  });
  return { ok: true as const, item };
}

export const UOMS = ["pcs", "kg", "g", "l", "ml", "m", "m2", "m3", "set", "pack", "box", "pair"] as const;

/** Позиция из панели: название, единица и по желанию штрихкод. */
export async function createItem(db: PrismaClient, tenant: Tenant, actor: Actor, b: { name: string; uom: string; gtin?: string; byName?: string }) {
  const name = (b.name ?? "").trim();
  if (!name || name.length > 200) return no(400, "name_required");
  const uom = (b.uom ?? "").trim();
  if (!/^[a-z0-9_]{1,20}$/.test(uom)) return no(400, "uom_invalid");
  let gtin: string | null = null;
  if (b.gtin?.trim()) { gtin = normGtin(b.gtin); if (!gtin) return no(400, "gtin_invalid"); }
  try {
    const item = await db.$transaction(async (tx) => {
      const row = await tx.item.create({ data: { tenantId: tenant.id, name, uom, gtin } });
      await audit(tx, actor, "ITEM_CREATED", tenant.id, { name: b.byName, item: row.id, item_name: name });
      return row;
    });
    return { ok: true as const, item };
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return no(409, "item_exists");
    throw e;
  }
}
