/**
 * Табель и начисления — чистые правила (слайс HL, ТЗ «Сотрудники и рабочее время»).
 *
 * Prisma здесь нет: те же правила читают экран, серверное действие и выгрузка. Главное
 * решение слайса — табель **считается по уже записанным фактам** (занятия DI, задачи BF,
 * акты DE, чеки CK) плюс ручные отметки времени: вторая таблица с теми же часами завела
 * бы второго автора одного числа (правило BI, приём журнала проводок HJ).
 *
 * Спека `docs/superpowers/specs/2026-12-20-timesheet-accruals-design.md`.
 */

import type { RateUnit } from "@prisma/client";

/** Отметка рабочего времени: от минуты до суток. Ноль отметкой не является (правило BD). */
export const WORK_MINUTES_MIN = 1;
export const WORK_MINUTES_MAX = 1440;
export const WORK_NOTE_MAX = 200;

/** Сколько строк каждого источника читаем за раз; усечение называется числом (правило BK). */
export const TIMESHEET_MAX_ROWS = 5000;

/** Единицы ставки, у которых начисление вообще считается (`PERCENT` добавлен слайсом HL). */
export const RATE_UNITS_WITH_ACCRUAL = ["HOUR", "DAY", "MONTH", "PERCENT"] as const;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Источник строки табеля. Каждый — уже записанный факт, кроме `manual`. */
export const TIMESHEET_SOURCES = ["manual", "class", "task", "order", "sale"] as const;
export type TimesheetSource = (typeof TIMESHEET_SOURCES)[number];

export type TimesheetFact = {
  source: TimesheetSource;
  /** Календарный день в поясе предприятия. */
  day: string;
  /** Минуты, если длительность известна. У задачи, акта и чека её нет вовсе. */
  minutes: number | null;
  /** Сумма чека — только у продаж: по ней считается процент с продаж. */
  amount: number | null;
  /** Что это было, словами самого факта: название занятия, задачи, номер чека. */
  label: string;
  /** Примечание кадровика у ручной отметки. */
  note?: string | null;
  /** Адрес факта, если на него можно перейти. */
  href?: string | null;
};

/** Итог человека за месяц. Все числа выводятся из фактов; хранимого итога нет. */
export type TimesheetTotals = {
  /** Дни, в которых был хотя бы один факт или отметка. */
  workDays: number;
  /** Минуты там, где длительность известна. */
  minutes: number;
  /** Сколько фактов пришло без длительности — названо числом, а не спрятано. */
  factsWithoutDuration: number;
  classes: number;
  tasks: number;
  orders: number;
  sales: number;
  /** Сумма чеков кассира за месяц (в валюте чеков — она у предприятия одна на чек). */
  salesTotal: number;
};

export function emptyTotals(): TimesheetTotals {
  return {
    workDays: 0,
    minutes: 0,
    factsWithoutDuration: 0,
    classes: 0,
    tasks: 0,
    orders: 0,
    sales: 0,
    salesTotal: 0,
  };
}

/** Свёртка фактов в итог. Трудодень — календарный день с хотя бы одним фактом. */
export function totalsOf(facts: readonly TimesheetFact[]): TimesheetTotals {
  const totals = emptyTotals();
  const days = new Set<string>();
  for (const fact of facts) {
    days.add(fact.day);
    if (typeof fact.minutes === "number") totals.minutes += fact.minutes;
    else totals.factsWithoutDuration += 1;
    if (fact.source === "class") totals.classes += 1;
    else if (fact.source === "task") totals.tasks += 1;
    else if (fact.source === "order") totals.orders += 1;
    else if (fact.source === "sale") {
      totals.sales += 1;
      totals.salesTotal += fact.amount ?? 0;
    }
  }
  totals.workDays = days.size;
  return totals;
}

/** Почему начисления нет. Каждая причина названа словами — молчание читалось бы как ноль. */
export type AccrualBlocker = "no_rate" | "no_hours" | "no_days" | "no_sales" | "partial_month";

export type Accrual = {
  amount: number | null;
  currency: string | null;
  unit: RateUnit | null;
  blocker: AccrualBlocker | null;
  /** Из чего сложилось число: часы, дни или сумма продаж. */
  basis: { minutes?: number; days?: number; salesTotal?: number } | null;
};

export function noAccrual(blocker: AccrualBlocker): Accrual {
  return { amount: null, currency: null, unit: null, blocker, basis: null };
}

/**
 * Начисление за месяц по ставке договора.
 *
 * Месячный оклад **не делится по дням**: действовал договор не весь месяц — начисления
 * нет, и названо, сколько дней он действовал. Деление оклада это наше вычисление, а не
 * факт: у каждой страны свои правила про неполные месяцы (разборы DR и EP).
 */
export function computeAccrual(input: {
  rateAmount: number | null;
  rateCurrency: string | null;
  rateUnit: RateUnit | null;
  totals: TimesheetTotals;
  /** Договор действовал весь календарный месяц. */
  fullMonth: boolean;
}): Accrual {
  const { rateAmount, rateCurrency, rateUnit, totals } = input;
  if (!rateAmount || rateAmount <= 0 || !rateCurrency || !rateUnit) return noAccrual("no_rate");

  if (rateUnit === "HOUR") {
    if (totals.minutes <= 0) return noAccrual("no_hours");
    return {
      amount: round2((totals.minutes / 60) * rateAmount),
      currency: rateCurrency,
      unit: rateUnit,
      blocker: null,
      basis: { minutes: totals.minutes },
    };
  }

  if (rateUnit === "DAY") {
    if (totals.workDays <= 0) return noAccrual("no_days");
    return {
      amount: round2(totals.workDays * rateAmount),
      currency: rateCurrency,
      unit: rateUnit,
      blocker: null,
      basis: { days: totals.workDays },
    };
  }

  if (rateUnit === "MONTH") {
    if (!input.fullMonth) return noAccrual("partial_month");
    return {
      amount: round2(rateAmount),
      currency: rateCurrency,
      unit: rateUnit,
      blocker: null,
      basis: null,
    };
  }

  // PERCENT — процент с продаж по его же чекам.
  if (totals.salesTotal <= 0) return noAccrual("no_sales");
  return {
    amount: round2((totals.salesTotal * rateAmount) / 100),
    currency: rateCurrency,
    unit: rateUnit,
    blocker: null,
    basis: { salesTotal: totals.salesTotal },
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Границы календарного месяца строками дней: `2026-12` → `2026-12-01`…`2026-12-31`. */
export function monthDays(month: string): { fromDay: string; toDay: string; days: number } {
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  return { fromDay: `${y}-${mm}-01`, toDay: `${y}-${mm}-${String(days).padStart(2, "0")}`, days };
}

/**
 * Разбор месяца из запроса. Негодное значение читается как текущий месяц, а не как
 * пустой экран (правило DC: выдуманный ключ отбором не считается).
 */
export function resolveMonth(raw: string | null | undefined, todayDay: string): string {
  const value = (raw ?? "").trim();
  if (MONTH_RE.test(value)) return value;
  return todayDay.slice(0, 7);
}

/** Соседний месяц: `2026-01` − 1 → `2025-12`. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Сколько дней месяца договор действовал и был ли он живым весь месяц.
 *
 * Начало — день выхода на работу, конец — последний рабочий день (если он назначен или
 * уже прошёл). Договор, начавшийся позже конца месяца или окончившийся раньше его начала,
 * в табеле этого месяца не участвует вовсе.
 */
export function contractDaysInMonth(input: {
  month: string;
  startDay: string;
  lastDay?: string | null;
}): { days: number; fullMonth: boolean; active: boolean } {
  const { fromDay, toDay, days: monthLength } = monthDays(input.month);
  const start = input.startDay > fromDay ? input.startDay : fromDay;
  const end = input.lastDay && input.lastDay < toDay ? input.lastDay : toDay;
  if (start > end) return { days: 0, fullMonth: false, active: false };
  const span = dayNumber(end) - dayNumber(start) + 1;
  return { days: span, fullMonth: span >= monthLength, active: true };
}

function dayNumber(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

/** Часы и минуты словами чисел: 95 → `1:35`. Единицы подставляет экран. */
export function splitMinutes(minutes: number): { hours: number; minutes: number } {
  const total = Math.max(0, Math.round(minutes));
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}

export type WorkEntryInput = { day: string; minutes: number; note: string | null };
export type WorkEntryParse =
  | { ok: true; value: WorkEntryInput }
  | { ok: false; reason: "day_invalid" | "day_out_of_month" | "minutes_invalid" | "note_too_long" };

/**
 * Разбор отметки рабочего времени. Проверяет и то, что день лежит в правимом месяце:
 * иначе отметка уехала бы в месяц, которого человек на экране не видел.
 */
export function parseWorkEntry(raw: { day?: string; minutes?: unknown; note?: string }, month: string): WorkEntryParse {
  const day = (raw.day ?? "").trim();
  if (!DAY_RE.test(day)) return { ok: false, reason: "day_invalid" };
  if (day.slice(0, 7) !== month) return { ok: false, reason: "day_out_of_month" };

  const minutes = typeof raw.minutes === "number" ? raw.minutes : Number.parseInt(String(raw.minutes ?? ""), 10);
  if (!Number.isFinite(minutes) || !Number.isInteger(minutes)) return { ok: false, reason: "minutes_invalid" };
  if (minutes < WORK_MINUTES_MIN || minutes > WORK_MINUTES_MAX) return { ok: false, reason: "minutes_invalid" };

  const note = (raw.note ?? "").trim();
  if (note.length > WORK_NOTE_MAX) return { ok: false, reason: "note_too_long" };

  return { ok: true, value: { day, minutes, note: note || null } };
}

/**
 * Часы «1,5» или «90 мин» одним полем: человек у стойки набирает то, чем меряет сам.
 * Дробная часть — только часы («1.5» → 90 мин), целое больше 24 читается как минуты.
 */
export function parseDuration(raw: string): number | null {
  const value = raw.trim().replace(",", ".");
  if (!value) return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  if (!Number.isInteger(num)) return Math.round(num * 60);
  return num <= 24 ? num * 60 : Math.round(num);
}
