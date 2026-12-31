import { Dec, roundTo } from "./money.js";

// Основные средства (шаг 7, слайс KN): чистые правила. Метод один — линейный, помесячно,
// с месяца, следующего за вводом в эксплуатацию. Страновые правила (полугодие в Австрии,
// другие сроки по классам) — дело пакета страны и консультанта, ядро их не угадывает.
//
// Начисление считается нарастающим итогом: к концу месяца M должно быть начислено
// round(база × k / срок), где k — число прошедших месяцев. Так округление не копится, а
// последний месяц дотягивает до базы ровно.

export const LIFE_MAX = 1200;
export const NAME_MAX = 200;

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function parseMonth(raw: unknown): string | null {
  return typeof raw === "string" && MONTH.test(raw) ? raw : null;
}

/** Номер месяца от начала эры: разница двух таких чисел — число месяцев между ними. */
export function monthIndex(month: string): number {
  return Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
}

export function monthFromIndex(i: number): string {
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

/** Последний день месяца YYYY-MM как YYYY-MM-DD. */
export function monthEnd(month: string): string {
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7));
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export type Schedule = { cost: Dec; salvage: Dec; lifeMonths: number; inServiceOn: string };

/** Первый месяц начисления — следующий за месяцем ввода. */
export function firstMonth(a: Pick<Schedule, "inServiceOn">): string {
  return monthFromIndex(monthIndex(a.inServiceOn.slice(0, 7)) + 1);
}

export function lastMonth(a: Schedule): string {
  return monthFromIndex(monthIndex(firstMonth(a)) + a.lifeMonths - 1);
}

/** Сколько должно быть начислено к концу месяца (нарастающим итогом). */
export function cumulativeDue(a: Schedule, month: string, dp: number): Dec {
  const base = a.cost.minus(a.salvage);
  if (base.lte(0)) return new Dec(0);
  const k = Math.min(a.lifeMonths, monthIndex(month) - monthIndex(firstMonth(a)) + 1);
  if (k <= 0) return new Dec(0);
  if (k >= a.lifeMonths) return base;
  return roundTo(base.times(k).div(a.lifeMonths), dp);
}

/** Начисление обычного месяца — для показа «в месяц». */
export function monthlyAmount(a: Schedule, dp: number): Dec {
  return cumulativeDue(a, firstMonth(a), dp);
}

/** К проведению за месяц: должно быть к его концу минус уже начисленное. Не меньше нуля. */
export function dueFor(a: Schedule, month: string, posted: Dec, dp: number): Dec {
  const d = cumulativeDue(a, month, dp).minus(posted);
  return d.gt(0) ? d : new Dec(0);
}

/** Строки графика: месяц, начисление, накопленное, остаточная. Не больше `limit` строк. */
export function scheduleRows(a: Schedule, dp: number, limit = 600) {
  const out: { month: string; amount: Dec; accumulated: Dec; net: Dec }[] = [];
  let prev = new Dec(0);
  const start = monthIndex(firstMonth(a));
  for (let i = 0; i < Math.min(a.lifeMonths, limit); i++) {
    const m = monthFromIndex(start + i);
    const acc = cumulativeDue(a, m, dp);
    out.push({ month: m, amount: acc.minus(prev), accumulated: acc, net: a.cost.minus(acc) });
    prev = acc;
  }
  return out;
}

export type DisposeLines = { accountKey: string; side: "D" | "C"; amount: string; memo: string }[];

/**
 * Проводка выбытия: досчитанная амортизация до месяца выбытия, затем списание — накопленная
 * амортизация против стоимости, остаточная стоимость в прочие расходы. Выручку от продажи
 * проводит счёт покупателю (прочие доходы), а не выбытие.
 */
export function disposeLines(cost: Dec, accumulatedBefore: Dec, catchUp: Dec, memo: string): DisposeLines {
  const lines: DisposeLines = [];
  if (catchUp.gt(0)) {
    lines.push({ accountKey: "depreciation_exp", side: "D", amount: catchUp.toString(), memo });
    lines.push({ accountKey: "depreciation_acc", side: "C", amount: catchUp.toString(), memo });
  }
  const acc = accumulatedBefore.plus(catchUp);
  const net = cost.minus(acc);
  if (acc.gt(0)) lines.push({ accountKey: "depreciation_acc", side: "D", amount: acc.toString(), memo });
  if (net.gt(0)) lines.push({ accountKey: "other_exp", side: "D", amount: net.toString(), memo });
  lines.push({ accountKey: "fixed_assets", side: "C", amount: cost.toString(), memo });
  return lines;
}
