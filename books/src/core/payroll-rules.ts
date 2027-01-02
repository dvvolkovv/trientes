import type { Bracket } from "../country/params.js";
import { Dec, roundTo } from "./money.js";

// Зарплата (слайс LJ) — чистые правила, без базы.
//
// Расчёт — оценка, которую проверяет человек: ставки взносов, потолок и шкала налога берутся
// из правил страны (подсказка пакета или своё значение организации), и каждое число строки
// ведомости можно поправить руками. Своего налогового калькулятора страны ядро не держит:
// где закон считает налог не шкалой (Германия — официальная программа расчёта), налог
// вводится руками, и это сказано на экране.

export type TaxMode = "brackets" | "manual";
export type PayrollRates = {
  siEmployee: number | null;
  siEmployer: number | null;
  ceiling: Dec | null;
  floor: Dec | null;
  taxMode: TaxMode;
  brackets: Bracket[] | null;
  perYear: number;
  /** Валюта денежных чисел правил; не совпала с валютой учёта — потолок и шкала не применяются. */
  currency: string | null;
};

export type LineNumbers = { gross: Dec; siEmployee: Dec; tax: Dec; net: Dec; siEmployer: Dec };
export const FIELDS = ["gross", "siEmployee", "tax", "siEmployer"] as const;
export type Field = (typeof FIELDS)[number];

const ZERO = new Dec(0);
const pct = (base: Dec, rate: number | null, dp: number) => (rate ? roundTo(base.times(rate).div(100), dp) : ZERO);

/** Налог за год по шкале: каждая ступень облагает часть дохода выше своего порога. */
export function bracketTax(annual: Dec, brackets: readonly Bracket[]): Dec {
  let tax = ZERO;
  for (let i = 0; i < brackets.length; i++) {
    const from = new Dec(brackets[i].from);
    if (annual.lte(from)) break;
    const to = i + 1 < brackets.length ? new Dec(brackets[i + 1].from) : null;
    const part = (to && annual.gt(to) ? to : annual).minus(from);
    tax = tax.plus(part.times(brackets[i].rate).div(100));
  }
  return tax;
}

/**
 * Числа строки по правилам. Взносы — от зарплаты до потолка; ниже порога работник взносов
 * не платит. Налог по шкале — от облагаемой месячной (зарплата минус взносы работника),
 * пересчитанной на год двенадцатью месяцами: особые правила 13-й и 14-й зарплаты у каждой
 * страны свои, их ядро не угадывает. `keep` — числа, поправленные руками: они остаются.
 */
export function computeLine(gross: Dec, r: PayrollRates, dp: number, keep: Partial<Record<Field, Dec>> = {}): LineNumbers {
  const g = keep.gross ?? gross;
  const base = r.ceiling && g.gt(r.ceiling) ? r.ceiling : g;
  const exempt = r.floor ? g.lte(r.floor) : false;
  const siEmployee = keep.siEmployee ?? (exempt ? ZERO : pct(base, r.siEmployee, dp));
  const siEmployer = keep.siEmployer ?? pct(base, r.siEmployer, dp);
  let tax = keep.tax ?? ZERO;
  if (keep.tax === undefined && r.taxMode === "brackets" && r.brackets) {
    const taxable = g.minus(siEmployee);
    tax = taxable.gt(0) ? roundTo(bracketTax(taxable.times(12), r.brackets).div(12), dp) : ZERO;
  }
  const net = g.minus(siEmployee).minus(tax);
  return { gross: g, siEmployee, tax, net, siEmployer };
}

/** Строка годна к проведению: ничего отрицательного, удержаний не больше зарплаты. */
export function lineProblem(n: LineNumbers): string | null {
  if (n.gross.isNeg() || n.siEmployee.isNeg() || n.tax.isNeg() || n.siEmployer.isNeg()) return "negative";
  if (n.net.isNeg()) return "deductions_exceed_gross";
  return null;
}

/** Работал ли работник в этом месяце: принят не позже конца, уволен не раньше начала. */
export function activeIn(start: string, end: string | null, month: string): boolean {
  const from = `${month}-01`;
  const to = monthEnd(month);
  return start <= to && (!end || end >= from);
}

export function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Начисленная зарплата за месяц: оклад — доля дней работы при неполном месяце, почасовая — часы × ставка. */
export function baseGross(e: { payType: "MONTHLY" | "HOURLY"; grossMonthly: Dec | null; hourlyRate: Dec | null; startDate: string; endDate: string | null }, month: string, hours: Dec | null, dp: number): Dec {
  if (e.payType === "HOURLY") return hours && e.hourlyRate ? roundTo(hours.times(e.hourlyRate), dp) : ZERO;
  if (!e.grossMonthly) return ZERO;
  const first = `${month}-01`, last = monthEnd(month);
  const from = e.startDate > first ? e.startDate : first;
  const to = e.endDate && e.endDate < last ? e.endDate : last;
  const days = Number(last.slice(8, 10));
  const worked = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1);
  return worked >= days ? e.grossMonthly : roundTo(e.grossMonthly.times(worked).div(days), dp);
}
