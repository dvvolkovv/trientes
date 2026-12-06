/**
 * Исключения серии — снятие занятий за период (слайс EA, ТЗ «Расписание: слоты, повторы,
 * исключения»).
 *
 * Повторяющегося расписания как сущности в проекте нет (решение DI: «правка слота —
 * отмена и новое занятие»), и заводить его ради исключений означало бы переписать
 * модель. Поэтому исключение выражается тем, чем оно является для живой студии: «с 24 по
 * 31 декабря занятий нет» — один диапазон, одна причина, одна весть человеку.
 *
 * **День считается в поясе самого занятия**, а не в UTC и не в поясе смотрящего: занятие
 * происходит там, где его ведут (разбор BN, дословно повторён в DI). У слотов одного
 * предложения пояса бывают разные, поэтому широкое окно выбирается запросом, а точный
 * день — этой функцией в коде.
 */
import { isDay, shiftDay } from "@/lib/classes/rules";

/** Длиннее трёх месяцев период не бывает: это уже не исключение, а закрытие студии. */
export const MAX_RANGE_DAYS = 90;
/** Сторож пачки: больше сотни занятий за одно нажатие — не исключение, а авария. */
export const MAX_RANGE_CANCEL = 100;

/** Причины отказа списком — тест границы требует подпись каждой (приём DZ/CE). */
export const RANGE_REASONS = ["day_invalid", "range_backwards", "range_too_long"] as const;
export type RangeReason = (typeof RANGE_REASONS)[number];

/** Локальная дата занятия в его же поясе, `YYYY-MM-DD`. */
export function slotLocalDay(startsAt: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(startsAt);
  // `en-CA` даёт ровно `YYYY-MM-DD`; разделитель на всякий случай нормализуем.
  return parts.replace(/\//g, "-");
}

export function rangeContains(day: string, from: string, to: string): boolean {
  return day >= from && day <= to;
}

export function validateRange(
  from: string,
  to: string,
): { ok: true; value: { from: string; to: string; days: number } } | { ok: false; reason: RangeReason } {
  if (!isDay(from) || !isDay(to)) return { ok: false, reason: "day_invalid" };
  if (to < from) return { ok: false, reason: "range_backwards" };
  let days = 1;
  for (let d = from; d !== to; d = shiftDay(d, 1)) {
    days += 1;
    if (days > MAX_RANGE_DAYS) return { ok: false, reason: "range_too_long" };
  }
  return { ok: true, value: { from, to, days } };
}

/**
 * Окно выборки с запасом в сутки на каждую сторону: границы периода названы в поясе
 * занятия, а пояса у слотов разные — точный отбор делает `slotLocalDay` в коде, а это
 * условие только сужает запрос (приём `offerVisible` в BC).
 */
export function rangeWindow(from: string, to: string): { gte: Date; lt: Date } {
  const [fy, fm, fd] = shiftDay(from, -1).split("-").map(Number);
  const [ty, tm, td] = shiftDay(to, 2).split("-").map(Number);
  return {
    gte: new Date(Date.UTC(fy, fm - 1, fd)),
    lt: new Date(Date.UTC(ty, tm - 1, td)),
  };
}
