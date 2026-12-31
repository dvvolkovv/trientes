import type { Prisma, PrismaClient, Tenant } from "@prisma/client";
import { audit, type Actor } from "../audit.js";
import {
  TRANSIT, differenceLines, moveLines, parseCashAmount, salesLines, shiftMemo, type CashLine, type Counter,
} from "./cash-rules.js";
import { Dec } from "./money.js";
import { PostError, postEntry, type EntryInput, type PostFail } from "./post.js";
import { accountBalance, applyChart, createMoneyAccount } from "./routes.js";
import { fiatDecimals, isFiat } from "./units.js";

// Кассы и смены (шаг 5, слайс KH): служба, которую зовут и API организации, и панель.
// Касса — аналитика CASH_DESK плюс денежный счёт наличных при ней. Смена хранит то, чего
// нет в журнале: кто считал, что насчитал, что сказал Z-отчёт; деньги двигают проводки.

type Tx = Prisma.TransactionClient;
export type CashFail = { ok: false; status: number; code: string; line?: number; detail?: string };
const no = (status: number, code: string): CashFail => ({ ok: false, status, code });
const today = () => new Date().toISOString().slice(0, 10);

export const NOTE_MAX = 500;
export const MEMO_MAX = 200;

/** Кассы организации: денежные счета наличных, остаток по книге и открытая смена. */
export async function listDesks(db: PrismaClient, tenantId: string) {
  const rows = await db.moneyAccount.findMany({
    where: { tenantId, kind: "CASH" },
    orderBy: { createdAt: "asc" },
    include: { dimension: { select: { id: true, name: true, parent: { select: { name: true } } } } },
  });
  const open = await db.cashShift.findMany({ where: { tenantId, status: "OPEN" }, select: { id: true, number: true, moneyAccountId: true, openedAt: true, openedByName: true } });
  const byMoney = new Map(open.map((s) => [s.moneyAccountId, s]));
  const out = [];
  for (const m of rows) {
    out.push({
      id: m.id, name: m.name, unit: m.unit, archived: !!m.archivedAt,
      desk: m.dimension?.id ?? null, point: m.dimension?.parent?.name ?? null,
      balance: (await accountBalance(db, m.accountId)).toString(),
      open_shift: byMoney.get(m.id) ?? null,
    });
  }
  return out;
}

/** Новая касса: аналитика CASH_DESK (под точкой или филиалом, если назван) и счёт наличных. */
export async function createDesk(db: PrismaClient, tenant: Tenant, actor: Actor, b: { name: string; unit?: string; parent?: string; byName?: string }) {
  const name = b.name.trim();
  if (!name || name.length > 120) return no(400, "name_required");
  const unit = (b.unit ?? tenant.baseCurrency ?? "").trim().toUpperCase();
  if (!isFiat(unit)) return no(400, "desk_needs_fiat");
  let parentId: string | null = null;
  if (b.parent) {
    const p = await db.dimension.findFirst({ where: { id: b.parent, tenantId: tenant.id, archivedAt: null } });
    if (!p || (p.kind !== "POINT" && p.kind !== "BRANCH")) return no(400, "parent_kind_invalid");
    parentId = p.id;
  }
  const row = await db.$transaction(async (tx) => {
    const n = await tx.dimension.count({ where: { tenantId: tenant.id, kind: "CASH_DESK" } });
    let code = "";
    for (let i = n + 1; i < n + 100; i++) {
      code = `K${i}`;
      if (!(await tx.dimension.findUnique({ where: { tenantId_kind_code: { tenantId: tenant.id, kind: "CASH_DESK", code } } }))) break;
    }
    const d = await tx.dimension.create({ data: { tenantId: tenant.id, kind: "CASH_DESK", code, name, parentId } });
    const m = await createMoneyAccount(tx, tenant.id, tenant.locale, actor, { kind: "CASH", name, unit, dimension: d.id, byName: b.byName });
    await audit(tx, actor, "CASH_DESK_CREATED", tenant.id, { name: b.byName, desk: d.id, money: m.row.id, desk_name: name, unit });
    return m.row;
  });
  return { ok: true as const, money_account: row.id, unit: row.unit };
}

async function cashOf(db: PrismaClient | Tx, tenantId: string, moneyAccountId: string) {
  return db.moneyAccount.findFirst({ where: { id: moneyAccountId, tenantId, kind: "CASH" } });
}

function fromPost(e: unknown): CashFail {
  if (e instanceof PostError) { const f: PostFail = e.fail; return { ok: false, status: f.status, code: f.code, line: f.line, detail: f.detail }; }
  if (e && typeof e === "object" && "cash" in e) return (e as { cash: CashFail }).cash;
  throw e;
}
const abort = (status: number, code: string) => Object.assign(new Error(code), { cash: no(status, code) });

function entry(date: string, memo: string, externalId: string, kind: string, id: string, lines: CashLine[], dims: string[]): EntryInput {
  return { date, memo, externalId, docRef: { kind, id }, dimensions: dims.length ? dims : undefined, lines } as EntryInput;
}

/** Открыть смену: пересчёт наличных при открытии; расхождение с книгой — проводкой сразу. */
export async function openShift(db: PrismaClient, tenant: Tenant, actor: Actor, b: { moneyAccount: string; count: unknown; byName: string }) {
  const cash = await cashOf(db, tenant.id, b.moneyAccount);
  if (!cash) return no(404, "desk_unknown");
  if (cash.archivedAt) return no(409, "desk_archived");
  if (!tenant.baseCurrency) return no(409, "base_currency_required");
  const count = parseCashAmount(b.count, fiatDecimals(cash.unit), true);
  if (!count) return no(400, "count_invalid");
  await db.$transaction((tx) => applyChart(tx, tenant.id, tenant.locale));
  try {
    const shift = await db.$transaction(async (tx) => {
      const book = await accountBalance(tx, cash.accountId);
      const { shiftSeq } = await tx.tenant.update({ where: { id: tenant.id }, data: { shiftSeq: { increment: 1 } }, select: { shiftSeq: true } });
      const s = await tx.cashShift.create({
        data: {
          tenantId: tenant.id, number: shiftSeq, moneyAccountId: cash.id, openKey: cash.id,
          openedBy: actor.id ?? "", openedByName: b.byName, openingCount: count, openingBook: book,
        },
      });
      const fresh = (await tx.line.count({ where: { moneyAccountId: cash.id } })) === 0;
      const lines = differenceLines(cash.id, count.minus(book), shiftMemo("open_diff", shiftSeq, tenant.locale), fresh ? "opening" : "other_income");
      let openEntryId: string | null = null;
      if (lines) {
        const r = await postEntry(db, tenant, actor, entry(today(), shiftMemo("open_diff", shiftSeq, tenant.locale), `shift:${s.id}:open`, "CASH_SHIFT", s.id, lines, cash.dimensionId ? [cash.dimensionId] : []), tx);
        if (r.ok) openEntryId = r.entry.id;
      }
      await audit(tx, actor, "CASH_SHIFT_OPENED", tenant.id, { name: b.byName, shift: s.id, number: shiftSeq, count: count.toString(), book: book.toString() });
      return tx.cashShift.update({ where: { id: s.id }, data: { openEntryId } });
    });
    return { ok: true as const, shift };
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return no(409, "shift_already_open");
    return fromPost(e);
  }
}

/** Внесение или инкассация в открытой смене. */
export async function moveCash(
  db: PrismaClient, tenant: Tenant, actor: Actor,
  b: { shift: string; kind: "CASH_IN" | "CASH_OUT"; amount: unknown; counter?: string; memo?: string; byName: string },
) {
  const shift = await db.cashShift.findFirst({ where: { id: b.shift, tenantId: tenant.id }, include: { moneyAccount: true } });
  if (!shift) return no(404, "shift_unknown");
  if (shift.status !== "OPEN") return no(409, "shift_closed");
  const cash = shift.moneyAccount;
  const amount = parseCashAmount(b.amount, fiatDecimals(cash.unit));
  if (!amount) return no(400, "amount_invalid");
  const memoText = (b.memo ?? "").trim().slice(0, MEMO_MAX);
  let counter: Counter;
  if (!b.counter || b.counter === TRANSIT) counter = { accountKey: "transit" };
  else {
    const other = await db.moneyAccount.findFirst({ where: { id: b.counter, tenantId: tenant.id, archivedAt: null } });
    if (!other || other.id === cash.id) return no(400, "counter_unknown");
    if (other.unit !== cash.unit) return no(400, "counter_unit_mismatch");
    counter = { moneyAccount: other.id };
  }
  const memo = shiftMemo(b.kind === "CASH_IN" ? "cash_in" : "cash_out", shift.number, tenant.locale, memoText || undefined);
  try {
    const move = await db.$transaction(async (tx) => {
      const live = await tx.cashShift.findUnique({ where: { id: shift.id }, select: { status: true } });
      if (live?.status !== "OPEN") throw abort(409, "shift_closed");
      const m = await tx.cashMove.create({
        data: {
          shiftId: shift.id, kind: b.kind, amount, counter: "moneyAccount" in counter ? counter.moneyAccount : TRANSIT,
          memo: memoText || null, entryId: "", byName: b.byName,
        },
      });
      const r = await postEntry(db, tenant, actor, entry(today(), memo, `shift:${shift.id}:move:${m.id}`, "CASH_MOVE", m.id, moveLines(b.kind, cash.id, counter, amount, memo), cash.dimensionId ? [cash.dimensionId] : []), tx);
      if (!r.ok) throw abort(r.status, r.code);
      await audit(tx, actor, b.kind === "CASH_IN" ? "CASH_IN" : "CASH_OUT", tenant.id, { name: b.byName, shift: shift.id, amount: amount.toString() });
      return tx.cashMove.update({ where: { id: m.id }, data: { entryId: r.entry.id } });
    });
    return { ok: true as const, move };
  } catch (e) {
    return fromPost(e);
  }
}

/**
 * Закрыть смену (Z-отчёт): наличная выручка по Z-отчёту гасит расчёты с покупателями,
 * затем пересчёт; расхождение с книгой — недостача или излишек проводкой. Всё одним целым.
 */
export async function closeShift(
  db: PrismaClient, tenant: Tenant, actor: Actor,
  b: { shift: string; cashSales: unknown; counted: unknown; note?: string; byName: string },
) {
  const shift = await db.cashShift.findFirst({ where: { id: b.shift, tenantId: tenant.id }, include: { moneyAccount: true } });
  if (!shift) return no(404, "shift_unknown");
  if (shift.status !== "OPEN") return no(409, "shift_closed");
  const cash = shift.moneyAccount;
  const dp = fiatDecimals(cash.unit);
  const sales = b.cashSales === "" || b.cashSales === undefined ? new Dec(0) : parseCashAmount(b.cashSales, dp, true);
  if (!sales) return no(400, "sales_invalid");
  const counted = parseCashAmount(b.counted, dp, true);
  if (!counted) return no(400, "count_invalid");
  const note = (b.note ?? "").trim().slice(0, NOTE_MAX) || null;
  const dims = cash.dimensionId ? [cash.dimensionId] : [];
  try {
    const closed = await db.$transaction(async (tx) => {
      // Два закрытия одной смены разом: проходит одно.
      const won = await tx.cashShift.updateMany({ where: { id: shift.id, status: "OPEN" }, data: { status: "CLOSED", openKey: null } });
      if (won.count === 0) throw abort(409, "shift_closed");
      let salesEntryId: string | null = null;
      if (!sales.isZero()) {
        const memo = shiftMemo("sales", shift.number, tenant.locale);
        const r = await postEntry(db, tenant, actor, entry(today(), memo, `shift:${shift.id}:sales`, "CASH_SHIFT", shift.id, salesLines(cash.id, sales, memo), dims), tx);
        if (r.ok) salesEntryId = r.entry.id;
      }
      const book = await accountBalance(tx, cash.accountId);
      const diff = counted.minus(book);
      let diffEntryId: string | null = null;
      if (!diff.isZero()) {
        const memo = shiftMemo(diff.gt(0) ? "surplus" : "shortage", shift.number, tenant.locale);
        const r = await postEntry(db, tenant, actor, entry(today(), memo, `shift:${shift.id}:close`, "CASH_SHIFT", shift.id, differenceLines(cash.id, diff, memo)!, dims), tx);
        if (r.ok) diffEntryId = r.entry.id;
      }
      await audit(tx, actor, "CASH_SHIFT_CLOSED", tenant.id, { name: b.byName, shift: shift.id, number: shift.number, sales: sales.toString(), counted: counted.toString(), difference: diff.toString() });
      return tx.cashShift.update({
        where: { id: shift.id },
        data: {
          cashSales: sales, salesEntryId, closedAt: new Date(), closedBy: actor.id, closedByName: b.byName,
          closingBook: book, countedCash: counted, difference: diff, diffEntryId, note,
        },
      });
    });
    return { ok: true as const, shift: closed };
  } catch (e) {
    return fromPost(e);
  }
}

/** Смена с движениями — для Z-отчёта. */
export async function readShift(db: PrismaClient, tenantId: string, id: string) {
  return db.cashShift.findFirst({
    where: { id, tenantId },
    include: { moves: { orderBy: { at: "asc" } }, moneyAccount: { include: { dimension: { select: { name: true, parent: { select: { name: true } } } } } } },
  });
}

export async function listShifts(db: PrismaClient, tenantId: string, moneyAccountId?: string, take = 30) {
  return db.cashShift.findMany({
    where: { tenantId, ...(moneyAccountId ? { moneyAccountId } : {}) },
    orderBy: { number: "desc" }, take,
    include: { moneyAccount: { select: { name: true, unit: true } } },
  });
}

export function shiftView(s: Prisma.CashShiftGetPayload<{ include: { moves: true } }> | Prisma.CashShiftGetPayload<object>) {
  const str = (d: Dec | null) => (d == null ? null : d.toString());
  const moves = "moves" in s ? (s.moves as { kind: string; amount: Dec; counter: string; memo: string | null; entryId: string; byName: string; at: Date }[]) : undefined;
  return {
    id: s.id, number: s.number, money_account: s.moneyAccountId, status: s.status,
    opened_at: s.openedAt.toISOString(), opened_by: s.openedByName,
    opening_count: str(s.openingCount), opening_book: str(s.openingBook), open_entry: s.openEntryId,
    cash_sales: str(s.cashSales), sales_entry: s.salesEntryId,
    closed_at: s.closedAt?.toISOString() ?? null, closed_by: s.closedByName,
    closing_book: str(s.closingBook), counted: str(s.countedCash), difference: str(s.difference), diff_entry: s.diffEntryId,
    note: s.note,
    moves: moves?.map((m) => ({ kind: m.kind, amount: m.amount.toString(), counter: m.counter, memo: m.memo, entry: m.entryId, by: m.byName, at: m.at.toISOString() })),
  };
}
