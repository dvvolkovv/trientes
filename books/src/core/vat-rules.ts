import { Dec, sum } from "./money.js";

// Сводка НДС за период (слайс KS) — чистые правила, без базы. Своей арифметики налога у
// сводки нет: она раскладывает обороты счетов «налог к уплате» и «налог к возмещению»
// по ставкам, которые несут сами строки. Строка без ставки — своей строкой «ставка не
// названа», а не растворена в чужой: иначе сводка утверждала бы ставку, которой не было.

export type VatPeriodKind = "month" | "quarter" | "year";
export type VatPeriod = { key: string; kind: VatPeriodKind; from: string; to: string };

const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** `2026-12`, `2026-Q4` или `2026`. */
export function parseVatPeriod(raw: string | null | undefined): VatPeriod | null {
  const s = (raw ?? "").trim().toUpperCase();
  let m = /^(\d{4})-(\d{2})$/.exec(s);
  if (m) {
    const y = +m[1], mo = +m[2];
    if (mo < 1 || mo > 12 || y < 2000 || y > 2099) return null;
    return { key: `${y}-${pad(mo)}`, kind: "month", from: `${y}-${pad(mo)}-01`, to: `${y}-${pad(mo)}-${pad(lastDay(y, mo))}` };
  }
  m = /^(\d{4})-Q([1-4])$/.exec(s);
  if (m) {
    const y = +m[1], q = +m[2];
    if (y < 2000 || y > 2099) return null;
    const a = (q - 1) * 3 + 1, b = a + 2;
    return { key: `${y}-Q${q}`, kind: "quarter", from: `${y}-${pad(a)}-01`, to: `${y}-${pad(b)}-${pad(lastDay(y, b))}` };
  }
  m = /^(\d{4})$/.exec(s);
  if (m) {
    const y = +m[1];
    if (y < 2000 || y > 2099) return null;
    return { key: `${y}`, kind: "year", from: `${y}-01-01`, to: `${y}-12-31` };
  }
  return null;
}

/** Вид периода из правила страны `vat_filing_period`. Не названо — месяц. */
export function kindOfFiling(v: unknown): VatPeriodKind {
  return v === "quarterly" ? "quarter" : v === "yearly" ? "year" : "month";
}

/** Период вида `kind`, в который попадает дата. */
export function periodOf(kind: VatPeriodKind, date: string): VatPeriod {
  const y = +date.slice(0, 4), mo = +date.slice(5, 7);
  if (kind === "month") return parseVatPeriod(`${y}-${pad(mo)}`)!;
  if (kind === "quarter") return parseVatPeriod(`${y}-Q${Math.ceil(mo / 3)}`)!;
  return parseVatPeriod(`${y}`)!;
}

/** Предыдущий период того же вида. */
export function prevPeriod(p: VatPeriod): VatPeriod {
  const d = new Date(p.from + "T00:00:00Z");
  d.setUTCDate(0);
  return periodOf(p.kind, d.toISOString().slice(0, 10));
}

/** Последние `n` периодов вида, начиная с того, где стоит `today`. */
export function recentPeriods(kind: VatPeriodKind, today: string, n: number): VatPeriod[] {
  const out: VatPeriod[] = [periodOf(kind, today)];
  while (out.length < n) out.push(prevPeriod(out[out.length - 1]));
  return out;
}

export type VatLine = {
  entryId: string;
  /** Чей это налог: к уплате (выставлен покупателям) или к возмещению (предъявлен поставщиками). */
  key: "vat_output" | "vat_input";
  side: "D" | "C";
  /** Оценка строки в валюте учёта. */
  base: Dec;
  taxRate: Dec | null;
  taxBase: Dec | null;
  taxCode?: string | null;
};

/**
 * Строка не налога с налоговым кодом (слайс KZ): освобождённая продажа, поставка в ЕС.
 * Налога у неё нет — есть только облагаемый оборот, и он нужен декларации своей графой.
 * Чей оборот, решает счёт: доходы — выставленный, прочее — полученный.
 */
export type VatCodeLine = { entryId: string; code: string; income: boolean; side: "D" | "C"; base: Dec };

export type VatCodeRow = {
  code: string;
  direction: "output" | "input";
  base: Dec;
  tax: Dec;
  lines: number;
};

export type VatRateRow = {
  /** Ставка строкой (`20`, `10`) или `null` — ставку строки не назвали. */
  rate: string | null;
  /** База по ставке; `null`, если ставки нет — выдумывать её нечем. */
  base: Dec | null;
  tax: Dec;
  lines: number;
};

export type VatSummary = {
  output: VatRateRow[];
  input: VatRateRow[];
  outputTax: Dec;
  inputTax: Dec;
  /** К уплате за период: больше нуля — платить, меньше — к возмещению. */
  payable: Dec;
  /** Расчёты с бюджетом в периоде: больше нуля — уплачено, меньше — возмещено. В сводку не входят. */
  settled: Dec;
  settlementEntries: number;
  lines: number;
  /** Обороты по налоговым кодам; строки налога без кода — кодом `null` не считаются. */
  codes: VatCodeRow[];
  /** Строк налога без кода: их декларации разнести нечем. */
  uncoded: number;
};

/**
 * Сводка. `settlement` — проводки расчёта с бюджетом (в них кроме счетов налога только
 * деньги): уплата налога уменьшает сальдо, но налогом периода не является.
 * Знак: налог к уплате считается кредитом, к возмещению — дебетом; сторно приходит
 * обратной стороной и вычитается само.
 */
export function vatSummary(lines: readonly VatLine[], settlement: ReadonlySet<string>, codeLines: readonly VatCodeLine[] = []): VatSummary {
  const groups = { vat_output: new Map<string, VatRateRow>(), vat_input: new Map<string, VatRateRow>() };
  let settled = new Dec(0);
  const sEntries = new Set<string>();
  let counted = 0;
  let uncoded = 0;
  const codes = new Map<string, VatCodeRow>();
  const codeRow = (code: string, direction: VatCodeRow["direction"]) => {
    const k = `${direction}|${code}`;
    const r = codes.get(k) ?? { code, direction, base: new Dec(0), tax: new Dec(0), lines: 0 };
    codes.set(k, r);
    return r;
  };
  for (const l of lines) {
    const positive = l.key === "vat_output" ? l.side === "C" : l.side === "D";
    const sign = positive ? 1 : -1;
    if (settlement.has(l.entryId)) {
      // Уплата в бюджет — дебет налога к уплате: сальдо к уплате уменьшается.
      settled = settled.plus(l.base.times(l.key === "vat_output" ? -sign : sign));
      sEntries.add(l.entryId);
      continue;
    }
    counted += 1;
    const k = l.taxRate ? l.taxRate.toString() : "";
    const g = groups[l.key].get(k) ?? { rate: l.taxRate ? l.taxRate.toString() : null, base: l.taxRate ? new Dec(0) : null, tax: new Dec(0), lines: 0 };
    g.tax = g.tax.plus(l.base.times(sign));
    if (g.base && l.taxBase) g.base = g.base.plus(l.taxBase.times(sign));
    g.lines += 1;
    groups[l.key].set(k, g);
    if (l.taxCode) {
      const r = codeRow(l.taxCode, l.key === "vat_output" ? "output" : "input");
      r.tax = r.tax.plus(l.base.times(sign));
      if (l.taxBase) r.base = r.base.plus(l.taxBase.times(sign));
      r.lines += 1;
    } else uncoded += 1;
  }
  for (const l of codeLines) {
    if (settlement.has(l.entryId)) continue;
    const positive = l.income ? l.side === "C" : l.side === "D";
    const r = codeRow(l.code, l.income ? "output" : "input");
    r.base = r.base.plus(l.base.times(positive ? 1 : -1));
    r.lines += 1;
  }
  const codeRows = [...codes.values()]
    .filter((r) => !r.base.isZero() || !r.tax.isZero())
    .sort((a, b) => (a.direction === b.direction ? a.code.localeCompare(b.code) : a.direction === "output" ? -1 : 1));
  const order = (rows: VatRateRow[]) => rows
    .filter((r) => !r.tax.isZero() || (r.base && !r.base.isZero()))
    .sort((a, b) => (a.rate === null ? 1 : b.rate === null ? -1 : new Dec(b.rate).comparedTo(new Dec(a.rate))));
  const output = order([...groups.vat_output.values()]);
  const input = order([...groups.vat_input.values()]);
  const outputTax = sum(output.map((r) => r.tax));
  const inputTax = sum(input.map((r) => r.tax));
  return { output, input, outputTax, inputTax, payable: outputTax.minus(inputTax), settled, settlementEntries: sEntries.size, lines: counted, codes: codeRows, uncoded };
}

/**
 * Проводка — расчёт с бюджетом, если в ней кроме счетов налога только денежные счета
 * (касса, банк, деньги в пути). Продажа, покупка и их сторно несут выручку, расход или
 * расчёты с контрагентом и расчётом не считаются.
 */
export function isSettlement(lines: readonly { tax: boolean; money: boolean }[]): boolean {
  return lines.some((l) => l.tax) && lines.some((l) => l.money) && lines.every((l) => l.tax || l.money);
}
