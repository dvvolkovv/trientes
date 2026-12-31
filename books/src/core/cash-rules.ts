import { Dec, parseAmount, places } from "./money.js";

// Правила кассовой смены — чистые (шаг 5, слайс KH). Смена ничего не считает своей
// арифметикой: каждое движение наличных — обычная проводка журнала, а остаток кассы —
// сальдо её счёта. Здесь только то, какие строки проводки рождает каждый шаг.

export type CashLine = {
  moneyAccount?: string;
  accountKey?: string;
  side: "D" | "C";
  amount: string;
  memo?: string;
};

/** Вторая сторона внесения и инкассации: другой денежный счёт или «деньги в пути». */
export type Counter = { moneyAccount: string } | { accountKey: "transit" };

export const TRANSIT = "transit";

/** Сумма из формы: запятая или точка, пробелы разрядов; знаков не больше, чем у единицы. */
export function parseCashAmount(raw: unknown, decimals: number, allowZero = false): Dec | null {
  const s = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.replace(/[\s\u202f]/g, "").replace(",", ".") : "";
  const d = parseAmount(s);
  if (!d) return null;
  if (!allowZero && d.isZero()) return null;
  if (places(d) > decimals) return null;
  return d;
}

/**
 * Расхождение пересчёта с книгой: излишек — в прочие доходы, недостача — в недостачи.
 * Ноль — проводки нет вовсе. У самой первой смены кассы (по счёту ещё нет ни одной
 * проводки) насчитанное — не доход, а вводный остаток: `gainKey = "opening"`.
 */
export function differenceLines(cash: string, diff: Dec, memo: string, gainKey: "other_income" | "opening" = "other_income"): CashLine[] | null {
  if (diff.isZero()) return null;
  const amount = diff.abs().toString();
  return diff.gt(0)
    ? [{ moneyAccount: cash, side: "D", amount, memo }, { accountKey: gainKey, side: "C", amount, memo }]
    : [{ accountKey: "shortages", side: "D", amount, memo }, { moneyAccount: cash, side: "C", amount, memo }];
}

/** Внесение: деньги пришли в кассу; инкассация: ушли из неё. */
export function moveLines(kind: "CASH_IN" | "CASH_OUT", cash: string, counter: Counter, amount: Dec, memo: string): CashLine[] {
  const a = amount.toString();
  const here: CashLine = { moneyAccount: cash, side: kind === "CASH_IN" ? "D" : "C", amount: a, memo };
  const there: CashLine = { ...counter, side: kind === "CASH_IN" ? "C" : "D", amount: a, memo };
  return kind === "CASH_IN" ? [here, there] : [there, here];
}

/**
 * Наличная выручка смены по Z-отчёту гасит расчёты с покупателями: журнал Trientes
 * проводит чек дебетом расчётов с покупателями, а деньги приходят кассой.
 */
export function salesLines(cash: string, amount: Dec, memo: string): CashLine[] {
  const a = amount.toString();
  return [{ moneyAccount: cash, side: "D", amount: a, memo }, { accountKey: "receivables", side: "C", amount: a, memo }];
}

export type ZInput = {
  openingCount: Dec;
  cashIn: Dec;
  cashOut: Dec;
  cashSales: Dec;
  /** Остаток по книге перед пересчётом (после проводки выручки). */
  closingBook: Dec;
  counted: Dec;
};

/**
 * Z-отчёт: сколько должно быть по движениям смены, сколько по книге, сколько насчитали.
 * «Прочее» — движения счёта кассы мимо смены (ручные проводки): их не прячем.
 */
export function zTotals(z: ZInput) {
  const expected = z.openingCount.plus(z.cashIn).minus(z.cashOut).plus(z.cashSales);
  return {
    expected,
    other: z.closingBook.minus(expected),
    difference: z.counted.minus(z.closingBook),
  };
}

export const SHIFT_MEMO = {
  open_diff: { en: "Shift No. {n}: opening count difference", ru: "Смена № {n}: расхождение при открытии" },
  cash_in: { en: "Shift No. {n}: cash in", ru: "Смена № {n}: внесение в кассу" },
  cash_out: { en: "Shift No. {n}: cash collection", ru: "Смена № {n}: инкассация" },
  sales: { en: "Shift No. {n}: cash sales per Z-report", ru: "Смена № {n}: наличная выручка по Z-отчёту" },
  surplus: { en: "Shift No. {n}: cash surplus", ru: "Смена № {n}: излишек в кассе" },
  shortage: { en: "Shift No. {n}: cash shortage", ru: "Смена № {n}: недостача в кассе" },
} as const;

export function shiftMemo(key: keyof typeof SHIFT_MEMO, n: number, locale: string, extra?: string): string {
  const w = SHIFT_MEMO[key];
  const base = (locale === "ru" ? w.ru : w.en).replace("{n}", String(n));
  return extra ? `${base} · ${extra}`.slice(0, 300) : base;
}
