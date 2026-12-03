/**
 * График специалиста: семь дней × три части суток (слайс DB).
 *
 * Так в согласованном макете, и это честнее часов с минутами: мастер на выезде
 * не держит расписание по четверти часа, а «утро / день / вечер» он знает про
 * себя точно. Границы частей — наши, и они названы здесь, а не угаданы на месте.
 *
 * Пояс обязателен (дословно правило BN): сервер стоит в UTC, браузер заказчика —
 * в своём поясе, и ни один из них не пояс специалиста. Нет пояса — «свободен
 * сейчас» не считается вовсе, а не считается наугад.
 */

export const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type DayKey = (typeof DAY_KEYS)[number];

export const SLOT_KEYS = ["morning", "day", "evening"] as const;
export type SlotKey = (typeof SLOT_KEYS)[number];

/** Часы начала и конца части суток, по местному времени специалиста. */
export const SLOT_HOURS: Record<SlotKey, [number, number]> = {
  morning: [6, 12],
  day: [12, 18],
  evening: [18, 23],
};

export type Availability = Record<DayKey, [boolean, boolean, boolean]>;

/** Умолчание нового профиля: будни днём и вечером — самое частое «подработаю». */
export function defaultAvailability(): Availability {
  const week = {} as Availability;
  DAY_KEYS.forEach((d, i) => {
    week[d] = i < 5 ? [false, true, true] : [false, false, false];
  });
  return week;
}

/** Разбор того, что лежит в JSONB: чужая форма читается как «ничего не задано». */
export function parseAvailability(raw: unknown): Availability {
  const week = {} as Availability;
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  DAY_KEYS.forEach((d) => {
    const row = Array.isArray(src[d]) ? (src[d] as unknown[]) : [];
    week[d] = [Boolean(row[0]), Boolean(row[1]), Boolean(row[2])];
  });
  return week;
}

/** Пустой график — это не «работаю всегда», а «не задан»: он никого на карту не выводит. */
export function availabilityEmpty(week: Availability): boolean {
  return DAY_KEYS.every((d) => week[d].every((on) => !on));
}

/** Местные день недели и час специалиста. */
export function localDayHour(now: Date, timezone: string): { day: DayKey; hour: number } | null {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      weekday: "short",
      hour: "2-digit",
      hour12: false,
    }).formatToParts(now);
    const weekday = parts.find((p) => p.type === "weekday")?.value ?? "";
    const hourRaw = parts.find((p) => p.type === "hour")?.value ?? "";
    const map: Record<string, DayKey> = {
      Mon: "mon",
      Tue: "tue",
      Wed: "wed",
      Thu: "thu",
      Fri: "fri",
      Sat: "sat",
      Sun: "sun",
    };
    const day = map[weekday];
    // «24» в полночь отдаёт часть реализаций `hour12: false` — приводим к нулю.
    const hour = Number(hourRaw) % 24;
    if (!day || Number.isNaN(hour)) return null;
    return { day, hour };
  } catch {
    return null;
  }
}

/** Попадает ли текущий местный час в график. Нет пояса или часа — `null`, а не «нет». */
export function onDutyNow(
  week: Availability,
  timezone: string | null | undefined,
  now: Date,
): boolean | null {
  if (!timezone) return null;
  const local = localDayHour(now, timezone);
  if (!local) return null;
  const row = week[local.day];
  return SLOT_KEYS.some((slot, i) => {
    if (!row[i]) return false;
    const [from, to] = SLOT_HOURS[slot];
    return local.hour >= from && local.hour < to;
  });
}

/** Сводка графика словами для карточки: перечень дней с частями суток. */
export function activeSlots(week: Availability): { day: DayKey; slots: SlotKey[] }[] {
  return DAY_KEYS.map((day) => ({
    day,
    slots: SLOT_KEYS.filter((_, i) => week[day][i]),
  })).filter((row) => row.slots.length > 0);
}
