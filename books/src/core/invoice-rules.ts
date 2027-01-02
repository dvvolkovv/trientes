import { Dec, parseAmount, places, roundTo, sum } from "./money.js";

// Правила счетов — чистые (шаг 5, слайс KI). Счёт ничего не держит своей арифметикой:
// выставление — одна проводка, оплата — своя проводка, отмена — сторно. Здесь только
// итоги по строкам и то, какие строки проводки рождает каждый шаг.

export type Kind = "SALE" | "PURCHASE";

export const MAX_INVOICE_LINES = 100;
export const DESC_MAX = 300;
export const DEFAULT_DUE_DAYS = 14;
export const MAX_DUE_DAYS = 366;

export type RawLine = { description?: unknown; qty?: unknown; price?: unknown; taxPercent?: unknown; account?: unknown; item?: unknown };
export type InvLine = { n: number; description: string; qty: Dec; price: Dec; taxPercent: Dec; account?: string; item?: string };
export type LineFail = { code: string; line?: number };

function num(raw: unknown): Dec | null {
  if (typeof raw === "number") return parseAmount(raw);
  if (typeof raw !== "string") return null;
  return parseAmount(raw.replace(/[\s\u202f]/g, "").replace(",", "."));
}

/**
 * Строки счёта из формы или API. Пустая строка формы (всё пусто) пропускается молча:
 * в форме всегда стоит несколько пустых рядов. Ставка налога — 0…99,99 %.
 */
export function parseInvoiceLines(raw: readonly RawLine[], unitDecimals: number): InvLine[] | LineFail {
  const out: InvLine[] = [];
  for (const r of raw) {
    const empty = [r.description, r.qty, r.price, r.taxPercent].every((v) => v === undefined || v === null || (typeof v === "string" && v.trim() === ""));
    if (empty) continue;
    const n = out.length + 1;
    const description = typeof r.description === "string" ? r.description.trim() : "";
    if (!description) return { code: "line_description_required", line: n };
    if (description.length > DESC_MAX) return { code: "line_description_too_long", line: n };
    const qty = r.qty === undefined || (typeof r.qty === "string" && r.qty.trim() === "") ? new Dec(1) : num(r.qty);
    if (!qty || qty.isZero() || places(qty) > 6) return { code: "line_qty_invalid", line: n };
    const price = num(r.price);
    if (!price || places(price) > Math.max(unitDecimals, 6)) return { code: "line_price_invalid", line: n };
    const tax = r.taxPercent === undefined || (typeof r.taxPercent === "string" && r.taxPercent.trim() === "") ? new Dec(0) : num(r.taxPercent);
    if (!tax || tax.gte(100) || places(tax) > 2) return { code: "line_tax_invalid", line: n };
    const account = typeof r.account === "string" && r.account.trim() ? r.account.trim() : undefined;
    const item = typeof r.item === "string" && r.item.trim() ? r.item.trim() : undefined;
    out.push({ n, description, qty, price, taxPercent: tax, account, item });
  }
  if (!out.length) return { code: "lines_required" };
  if (out.length > MAX_INVOICE_LINES) return { code: "too_many_lines" };
  return out;
}

export type LineTotal = { n: number; net: Dec; tax: Dec; gross: Dec };
export type Totals = { lines: LineTotal[]; net: Dec; tax: Dec; gross: Dec; byRate: { percent: Dec; net: Dec; tax: Dec }[] };

/**
 * Итоги: округление по строке (её человек проверяет глазами, и сумма строк обязана
 * сойтись с итогом). Цены без налога — налог сверху; с налогом — налог выделяется.
 */
export function invoiceTotals(lines: readonly InvLine[], pricesIncludeTax: boolean, dp: number): Totals | LineFail {
  const out: LineTotal[] = [];
  for (const l of lines) {
    const amount = roundTo(l.qty.times(l.price), dp);
    if (amount.isZero()) return { code: "line_amount_zero", line: l.n };
    const p = l.taxPercent;
    let net: Dec, tax: Dec;
    if (pricesIncludeTax) {
      tax = roundTo(amount.times(p).div(new Dec(100).plus(p)), dp);
      net = amount.minus(tax);
    } else {
      net = amount;
      tax = roundTo(net.times(p).div(100), dp);
    }
    out.push({ n: l.n, net, tax, gross: net.plus(tax) });
  }
  const groups = new Map<string, { percent: Dec; net: Dec; tax: Dec }>();
  lines.forEach((l, i) => {
    const k = l.taxPercent.toString();
    const g = groups.get(k) ?? { percent: l.taxPercent, net: new Dec(0), tax: new Dec(0) };
    g.net = g.net.plus(out[i].net); g.tax = g.tax.plus(out[i].tax);
    groups.set(k, g);
  });
  return {
    lines: out,
    net: sum(out.map((x) => x.net)),
    tax: sum(out.map((x) => x.tax)),
    gross: sum(out.map((x) => x.gross)),
    byRate: [...groups.values()].sort((a, b) => b.percent.comparedTo(a.percent)),
  };
}

export type PostLine = {
  account?: string;
  dimensions?: string[];
  accountKey?: string;
  moneyAccount?: string;
  side: "D" | "C";
  amount: string;
  unit?: string;
  baseAmount?: string;
  qty?: string;
  item?: string;
  counterparty?: string;
  memo?: string;
  taxRate?: string;
  taxBase?: string;
};

export type Money = { unit: string; base: string; rate: Dec; baseDp: number };

/**
 * Строки выставления. Оценку в валюте учёта считаем сами и передаём явно: округление
 * каждой строки по отдельности иначе дало бы долг, не равный сумме выручки и налога.
 * `grossBase` — сколько долга в валюте учёта: его гасят оплаты.
 */
export function issueLines(kind: Kind, lines: readonly InvLine[], totals: Totals, accountOf: (l: InvLine) => string, cp: string, m: Money, memo: string): { lines: PostLine[]; grossBase: Dec } {
  const foreign = m.unit !== m.base;
  const b = (v: Dec) => (foreign ? roundTo(v.times(m.rate), m.baseDp) : v);
  const revSide = kind === "SALE" ? "C" : "D";
  const debtSide = kind === "SALE" ? "D" : "C";
  const out: PostLine[] = [];
  const bases: Dec[] = [];
  const netBaseByRate = new Map<string, Dec>();
  lines.forEach((l, i) => {
    const t = totals.lines[i];
    const base = b(t.net);
    bases.push(base);
    const k = l.taxPercent.toString();
    netBaseByRate.set(k, (netBaseByRate.get(k) ?? new Dec(0)).plus(base));
    out.push({
      account: accountOf(l), side: revSide, amount: t.net.toString(), unit: m.unit, baseAmount: foreign ? base.toString() : undefined,
      qty: l.qty.toString(), item: l.item, memo: l.description.slice(0, 300),
    });
  });
  for (const g of totals.byRate) {
    if (g.tax.isZero()) continue;
    const base = b(g.tax);
    bases.push(base);
    out.push({
      accountKey: kind === "SALE" ? "vat_output" : "vat_input", side: revSide, amount: g.tax.toString(), unit: m.unit,
      baseAmount: foreign ? base.toString() : undefined, memo: `${memo} · ${g.percent.toString()}%`.slice(0, 300),
      taxRate: g.percent.toString(), taxBase: (netBaseByRate.get(g.percent.toString()) ?? new Dec(0)).toString(),
    });
  }
  const grossBase = sum(bases);
  const debt: PostLine = {
    accountKey: kind === "SALE" ? "receivables" : "payables", side: debtSide, amount: totals.gross.toString(), unit: m.unit,
    baseAmount: foreign ? grossBase.toString() : undefined, counterparty: cp, memo,
  };
  return { lines: kind === "SALE" ? [debt, ...out] : [...out, debt], grossBase };
}

/**
 * Какую долю долга в валюте учёта гасит оплата. Последняя оплата берёт остаток целиком —
 * иначе округление долей оставило бы на счёте копейку, которую никто не должен.
 */
export function baseCleared(amount: Dec, gross: Dec, grossBase: Dec, paidBefore: Dec, clearedBefore: Dec, baseDp: number): Dec {
  if (paidBefore.plus(amount).equals(gross)) return grossBase.minus(clearedBefore);
  return roundTo(grossBase.times(amount).div(gross), baseDp);
}

/**
 * Строки оплаты. Деньги оцениваются по курсу дня оплаты, долг — по курсу выставления;
 * разница — курсовая, своей строкой в валюте учёта.
 */
export function paymentLines(kind: Kind, money: string, cp: string, amount: Dec, m: Money, moneyBase: Dec, cleared: Dec, memo: string): PostLine[] {
  const foreign = m.unit !== m.base;
  const a = amount.toString();
  const debtKey = kind === "SALE" ? "receivables" : "payables";
  const moneyLine: PostLine = { moneyAccount: money, side: kind === "SALE" ? "D" : "C", amount: a, unit: m.unit, baseAmount: foreign ? moneyBase.toString() : undefined, memo };
  const debtLine: PostLine = { accountKey: debtKey, side: kind === "SALE" ? "C" : "D", amount: a, unit: m.unit, baseAmount: foreign ? cleared.toString() : undefined, counterparty: cp, memo };
  const out = kind === "SALE" ? [moneyLine, debtLine] : [debtLine, moneyLine];
  if (!foreign) return out;
  // Продажа: получили больше в валюте учёта, чем числился долг — доход. Покупка — наоборот.
  const gain = kind === "SALE" ? moneyBase.minus(cleared) : cleared.minus(moneyBase);
  if (gain.isZero()) return out;
  out.push(gain.gt(0)
    ? { accountKey: "fx_gain", side: "C", amount: gain.toString(), unit: m.base, memo }
    : { accountKey: "fx_loss", side: "D", amount: gain.abs().toString(), unit: m.base, memo });
  return out;
}

export type PayState = "unpaid" | "partial" | "paid";
export function payState(gross: Dec | null, paid: Dec): PayState {
  if (!gross || paid.isZero()) return "unpaid";
  return paid.gte(gross) ? "paid" : "partial";
}

export const BUCKETS = ["current", "d1_30", "d31_60", "d61_90", "d90p"] as const;
export type Bucket = (typeof BUCKETS)[number];

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000);
}

/** Старение долга: на сколько дней просрочен срок оплаты к дате отчёта. */
export function agingBucket(dueDate: string, today: string): Bucket {
  const d = daysBetween(dueDate, today);
  if (d <= 0) return "current";
  if (d <= 30) return "d1_30";
  if (d <= 60) return "d31_60";
  if (d <= 90) return "d61_90";
  return "d90p";
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(date + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
}

export const INVOICE_MEMO = {
  sale_issue: { en: "Invoice No. {n} · {cp}", ru: "Счёт № {n} · {cp}" },
  purchase_issue: { en: "Supplier invoice No. {n}{ref} · {cp}", ru: "Счёт поставщика № {n}{ref} · {cp}" },
  sale_pay: { en: "Payment of invoice No. {n} · {cp}", ru: "Оплата счёта № {n} · {cp}" },
  purchase_pay: { en: "Payment of supplier invoice No. {n} · {cp}", ru: "Оплата счёта поставщика № {n} · {cp}" },
  cancel: { en: "Invoice No. {n} cancelled", ru: "Отмена счёта № {n}" },
  pay_reverse: { en: "Payment of invoice No. {n} reversed", ru: "Отмена оплаты счёта № {n}" },
  sale_credit: { en: "Credit note No. {n} to invoice No. {ref} · {cp}", ru: "Кредитовый счёт № {n} к счёту № {ref} · {cp}" },
  purchase_credit: { en: "Supplier credit note No. {n} to invoice No. {ref} · {cp}", ru: "Кредитовый счёт поставщика № {n} к счёту № {ref} · {cp}" },
  credit_cancel: { en: "Credit note No. {n} cancelled", ru: "Отмена кредитового счёта № {n}" },
  pay_many: { en: "Payment of invoices {ref} · {cp}", ru: "Оплата счетов {ref} · {cp}" },
} as const;

export function invoiceMemo(key: keyof typeof INVOICE_MEMO, locale: string, v: { n: number; cp?: string; ref?: string | null }): string {
  const w = INVOICE_MEMO[key];
  return (locale === "ru" ? w.ru : w.en)
    .replace("{n}", String(v.n))
    .replace("{cp}", v.cp ?? "")
    .replace("{ref}", v.ref ? (key === "sale_credit" || key === "purchase_credit" || key === "pay_many" ? v.ref : ` (${v.ref})`) : "")
    .slice(0, 500);
}

/** Строки кредитового счёта — строки выставления обратной стороной: долг и выручка (или расход) уменьшаются. */
export function creditLines(built: readonly PostLine[]): PostLine[] {
  return built.map((l) => ({ ...l, side: l.side === "D" ? "C" : "D" }));
}

/**
 * Кредитовый счёт, закрывающий остаток долга целиком, гасит ровно остаток в валюте учёта:
 * сумма оценок строк может разойтись с ним на копейку округления, и копейка уходит курсовой
 * строкой, а не остаётся висеть на расчётах.
 */
export function creditDebtBase(kind: Kind, lines: PostLine[], remainingBase: Dec, base: string, memo: string): PostLine[] {
  const debtKey = kind === "SALE" ? "receivables" : "payables";
  const i = lines.findIndex((l) => l.accountKey === debtKey);
  if (i < 0 || lines[i].baseAmount === undefined) return lines;
  const was = new Dec(lines[i].baseAmount!);
  const diff = remainingBase.minus(was);
  if (diff.isZero()) return lines;
  const out = lines.slice();
  out[i] = { ...out[i], baseAmount: remainingBase.toString() };
  // Продажа: долг уменьшили больше, чем выручку — расход; покупка — наоборот.
  const loss = kind === "SALE" ? diff.gt(0) : diff.lt(0);
  out.push(loss
    ? { accountKey: "fx_loss", side: "D", amount: diff.abs().toString(), unit: base, memo }
    : { accountKey: "fx_gain", side: "C", amount: diff.abs().toString(), unit: base, memo });
  return out;
}
