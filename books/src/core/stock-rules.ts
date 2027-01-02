import { runLots, type CoinMove, type CostMethod } from "./crypto-lots.js";
import { Dec, parseAmount, places, roundTo, sum } from "./money.js";

// Склад (слайс LI) — чистые правила, без базы.
//
// Остаток и стоимость не хранятся: они выводятся из строк счёта «Запасы» с позицией и
// количеством (приём партий монет KK — «производная от фактов, а не таблица»). Дебет —
// поступление, кредит — выбытие. Пул стоимости — позиция по организации целиком, а не
// склад: перемещение между складами партий не трогает, количество по складам считается
// отдельно из тех же строк. Расход получает себестоимость из партий методом организации в
// миг записи, поэтому книга позиции и стоимость партий сходятся без поправок.

export type StockLine = {
  entryId: string;
  number: number;
  date: string;
  side: "D" | "C";
  /** Количество строки; у строки без количества (поправка стоимости) — ноль. */
  qty: Dec;
  base: Dec;
  warehouse: string | null;
  reversedOn: string | null;
  isReversal: boolean;
};

const ZERO = new Dec(0);
export const QTY_DP = 6;
export const DOC_LINES_MAX = 200;
export const NOTE_MAX = 500;

/** Движения позиции по проводкам на дату: пара «проводка и её сторно» уходит целиком. */
export function itemMoves(lines: readonly StockLine[], to: string): CoinMove[] {
  const by = new Map<string, CoinMove>();
  for (const l of lines) {
    if (l.date > to || l.isReversal) continue;
    if (l.reversedOn && l.reversedOn <= to) continue;
    const sign = l.side === "D" ? 1 : -1;
    const m = by.get(l.entryId) ?? { entryId: l.entryId, number: l.number, date: l.date, qty: ZERO, base: ZERO };
    m.qty = m.qty.plus(l.qty.times(sign));
    m.base = m.base.plus(l.base.times(sign));
    by.set(l.entryId, m);
  }
  return [...by.values()].sort((a, b) => (a.date === b.date ? a.number - b.number : a.date < b.date ? -1 : 1));
}

/** Количество по складам на дату (ключ "" — без склада). Сторно гасит исходную само. */
export function warehouseQty(lines: readonly StockLine[], to: string): Map<string, Dec> {
  const out = new Map<string, Dec>();
  for (const l of lines) {
    if (l.date > to) continue;
    const k = l.warehouse ?? "";
    out.set(k, (out.get(k) ?? ZERO).plus(l.side === "D" ? l.qty : l.qty.neg()));
  }
  return out;
}

/** Книга позиции (сальдо оценки строк) на дату. */
export function itemBook(lines: readonly StockLine[], to: string): Dec {
  return sum(lines.filter((l) => l.date <= to).map((l) => (l.side === "D" ? l.base : l.base.neg())));
}

/** Последняя дата движения позиции — документ раньше неё пересчитал бы прошлую себестоимость. */
export function lastMoveDate(lines: readonly StockLine[]): string | null {
  return lines.reduce<string | null>((acc, l) => (acc === null || l.date > acc ? l.date : acc), null);
}

export type Pool = { held: Dec; cost: Dec };

/** Остаток пула позиции: количество и стоимость партий на дату. */
export function poolOf(lines: readonly StockLine[], method: CostMethod, to: string, dp: number): Pool {
  const b = runLots(itemMoves(lines, to), method, dp);
  return { held: b.held, cost: b.lotCost };
}

/**
 * Себестоимость выбытия `qty` после всех движений (дата не раньше последней). `short` —
 * сколько не хватило в партиях: такой расход не записывается.
 */
export function issueCost(lines: readonly StockLine[], method: CostMethod, qty: Dec, dp: number): { cost: Dec; short: Dec } {
  const moves = itemMoves(lines, "9999-12-31");
  const probe: CoinMove = { entryId: "__probe__", number: Number.MAX_SAFE_INTEGER, date: "9999-12-31", qty: qty.neg(), base: ZERO };
  const b = runLots([...moves, probe], method, dp);
  const d = b.disposals.at(-1)!;
  return { cost: d.cost, short: d.short };
}

/** Средняя цена пула — ею оценивается излишек при пересчёте. Пула нет — цены нет. */
export function averageCost(pool: Pool, qty: Dec, dp: number): Dec | null {
  if (pool.held.lte(0) || pool.cost.lte(0)) return null;
  return roundTo(pool.cost.times(qty).div(pool.held), dp);
}

export type RawDocLine = { item?: unknown; qty?: unknown; price?: unknown; cost?: unknown; counted?: unknown };
export type DocLine = { n: number; item: string; qty: Dec; cost: Dec | null; counted: Dec | null };
export type DocLineFail = { code: string; line?: number };

function qtyOf(raw: unknown, allowZero = false): Dec | null {
  const v = parseAmount(typeof raw === "string" ? raw.replace(/\s/g, "").replace(",", ".") : raw);
  if (!v || v.isNeg() || places(v) > QTY_DP) return null;
  if (v.isZero() && !allowZero) return null;
  return v;
}

function moneyOf(raw: unknown, dp: number): Dec | null {
  const v = parseAmount(typeof raw === "string" ? raw.replace(/\s/g, "").replace(",", ".") : raw);
  if (!v || v.lte(0) || places(v) > 8) return null;
  return v;
}

/**
 * Строки документа. Пустая строка формы пропускается. У прихода нужна цена за единицу
 * (`price`) или стоимость строки (`cost`); у пересчёта — насчитанное количество (`counted`).
 */
export function parseDocLines(kind: "RECEIPT" | "ISSUE" | "TRANSFER" | "COUNT", raw: readonly RawDocLine[], dp: number): DocLine[] | DocLineFail {
  if (!Array.isArray(raw)) return { code: "lines_required" };
  const out: DocLine[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i] ?? {};
    const item = typeof r.item === "string" ? r.item.trim() : "";
    const blank = (v: unknown) => v === undefined || v === null || String(v).trim() === "";
    if (!item && blank(r.qty) && blank(r.counted) && blank(r.price) && blank(r.cost)) continue;
    const n = i + 1;
    if (!item) return { code: "item_required", line: n };
    if (seen.has(item)) return { code: "item_repeated", line: n };
    seen.add(item);
    if (kind === "COUNT") {
      const counted = qtyOf(r.counted, true);
      if (!counted) return { code: "counted_invalid", line: n };
      const price = blank(r.price) ? null : moneyOf(r.price, dp);
      if (!blank(r.price) && !price) return { code: "price_invalid", line: n };
      out.push({ n, item, qty: ZERO, cost: price, counted });
      continue;
    }
    const qty = qtyOf(r.qty);
    if (!qty) return { code: "qty_invalid", line: n };
    let cost: Dec | null = null;
    if (kind === "RECEIPT") {
      if (!blank(r.cost)) {
        cost = moneyOf(r.cost, dp);
        if (!cost || places(cost) > dp) return { code: "cost_invalid", line: n };
      } else {
        const price = moneyOf(r.price, dp);
        if (!price) return { code: "price_invalid", line: n };
        cost = roundTo(price.times(qty), dp);
        if (cost.isZero()) return { code: "cost_invalid", line: n };
      }
    }
    out.push({ n, item, qty, cost, counted: null });
  }
  if (!out.length) return { code: "lines_required" };
  if (out.length > DOC_LINES_MAX) return { code: "too_many_lines" };
  return out;
}

/** Счёт расхода по причине: продажа вне счёта — себестоимость, списание — недостачи. */
export const ISSUE_REASONS = ["sale", "writeoff", "own_use"] as const;
export type IssueReason = (typeof ISSUE_REASONS)[number];
export const ISSUE_ACCOUNT: Record<IssueReason, string> = { sale: "cogs", writeoff: "shortages", own_use: "other_exp" };
