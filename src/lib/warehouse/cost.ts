/**
 * Себестоимость партии и маржа по продаже — чистые правила, без Prisma. Слайс HI, спека
 * `docs/superpowers/specs/2026-12-19-lot-cost-margin-design.md`.
 *
 * Три решения живут здесь, и остальной код опирается на них:
 *
 * 1. **Цена и валюта — пара.** Число без валюты неизвестно в чём (правило EI), поэтому
 *    разбор отдаёт либо обе, либо ничего.
 * 2. **Маржа считается только внутри одной валюты.** Закупили в USD, продаём в EUR —
 *    маржу мы посчитать не можем: курса сделки мы не наблюдали, а пересчёт по своему
 *    курсу был бы нашим вычислением, выданным за факт продавца (CK, CL, EI). Такая строка
 *    считается **несравнимой**, а не «неизвестной»: это разные беды, и на экране они
 *    названы по-разному.
 * 3. **Маржа — от базы без налога.** Налог в цене не выручка продавца (слайс DR): он
 *    выделяется по строке, и вычитать его обязан тот же счёт.
 */
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";

/** Себестоимость за единицу. Потолок — сторож от опечатки в порядке, а не норма. */
export const COST_MAX = 1_000_000;

export type CostReason = "cost_invalid" | "cost_currency_required" | "cost_currency_invalid";

export type CostValue = { unitCost: number; costCurrency: string };

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Разбор себестоимости из формы или из API.
 *
 * Пустая цена — «не названа» (валюта сама по себе ничего не утверждает: в форме это
 * селект с умолчанием). **Ноль принимается**: «досталось бесплатно» — настоящее
 * утверждение о партии, и отличается оно от «не названо» пустым полем, а не числом. Этим
 * себестоимость отличается от порога страны в HA, где ноль был неотличим от молчания.
 */
export function parseUnitCost(input: {
  unitCost: string | number | null | undefined;
  costCurrency: string | null | undefined;
}): { ok: true; value: CostValue | null } | { ok: false; reason: CostReason } {
  const raw = typeof input.unitCost === "number" ? String(input.unitCost) : (input.unitCost ?? "").trim();
  if (!raw) return { ok: true, value: null };

  const cost = Number(raw.replace(",", "."));
  if (!Number.isFinite(cost) || cost < 0 || cost > COST_MAX) return { ok: false, reason: "cost_invalid" };

  const currency = (input.costCurrency ?? "").trim().toUpperCase();
  if (!currency) return { ok: false, reason: "cost_currency_required" };
  if (!(OFFER_CURRENCIES as readonly string[]).includes(currency)) {
    return { ok: false, reason: "cost_currency_invalid" };
  }
  // Четыре знака — это цена за единицу: ящик 12 штук за 10,00 даёт 0,8333.
  return { ok: true, value: { unitCost: Math.round(cost * 10_000) / 10_000, costCurrency: currency } };
}

export type CostedLine = {
  qty: number;
  price: number;
  taxAmount?: number | null;
  unitCost?: number | null;
  costCurrency?: string | null;
};

/** Себестоимость строки в валюте чека. `null` — неизвестна или названа в другой валюте. */
export function lineCost(line: CostedLine, saleCurrency: string): number | null {
  if (line.unitCost === null || line.unitCost === undefined) return null;
  if (!line.costCurrency || line.costCurrency !== saleCurrency) return null;
  return round2(line.qty * line.unitCost);
}

/** Выручка строки без налога — то, из чего вычитается себестоимость (решение 3). */
export function lineNet(line: CostedLine): number {
  return round2(line.qty * line.price - (line.taxAmount ?? 0));
}

/** Маржа строки. `null` — себестоимости нет или она несравнима с валютой чека. */
export function lineMargin(line: CostedLine, saleCurrency: string): number | null {
  const cost = lineCost(line, saleCurrency);
  if (cost === null) return null;
  return round2(lineNet(line) - cost);
}

export type CostRollup = {
  /** Себестоимость проданного в валюте чека. */
  cost: number;
  /** Выручка без налога минус себестоимость — только по строкам, где она известна. */
  margin: number;
  /** Строк, по которым маржа посчитана. */
  costedLines: number;
  /** Строк всего — без этого числа маржа читалась бы как полная картина (правило BK). */
  lines: number;
  /** Строк, где себестоимость названа в другой валюте: это не «неизвестно». */
  mismatchedLines: number;
};

export function emptyCostRollup(): CostRollup {
  return { cost: 0, margin: 0, costedLines: 0, lines: 0, mismatchedLines: 0 };
}

/** Сложить строку в сводку себестоимости. Отменённые чеки сюда не идут (правило CL). */
export function addLineToRollup(rollup: CostRollup, line: CostedLine, saleCurrency: string): void {
  rollup.lines += 1;
  const cost = lineCost(line, saleCurrency);
  if (cost === null) {
    if (line.unitCost !== null && line.unitCost !== undefined && line.costCurrency) rollup.mismatchedLines += 1;
    return;
  }
  rollup.cost = round2(rollup.cost + cost);
  rollup.margin = round2(rollup.margin + (lineNet(line) - cost));
  rollup.costedLines += 1;
}

export type CostedStockRow = { qty: number; unitCost: number | null; costCurrency: string | null };

/**
 * Стоимость остатка: по валютам раздельно (складывать их нельзя), плюс количество, у
 * которого себестоимости нет вовсе — иначе сумма читалась бы как стоимость всего склада.
 */
export function stockValue(rows: readonly CostedStockRow[]): {
  byCurrency: { currency: string; amount: number }[];
  unknownQty: number;
} {
  const map = new Map<string, number>();
  let unknownQty = 0;
  for (const r of rows) {
    if (r.qty <= 0) continue;
    if (r.unitCost === null || r.unitCost === undefined || !r.costCurrency) {
      unknownQty = round2(unknownQty + r.qty);
      continue;
    }
    map.set(r.costCurrency, round2((map.get(r.costCurrency) ?? 0) + r.qty * r.unitCost));
  }
  return {
    byCurrency: [...map.entries()]
      .map(([currency, amount]) => ({ currency, amount }))
      .sort((a, b) => b.amount - a.amount || a.currency.localeCompare(b.currency)),
    unknownQty,
  };
}
