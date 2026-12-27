/**
 * Расписание занятий — чистые правила, без Prisma. Спека
 * `docs/superpowers/specs/2026-12-04-wpp-class-slots-booking-design.md`.
 *
 * Для занятия расписание и есть наличие (ТЗ WPP 7: «для услуг вместо остатков ведётся
 * расписание: слоты, ёмкость, назначенный исполнитель»). Поэтому здесь живут три
 * вопроса, на которые обязан отвечать один и тот же код у экрана и у действия: годен ли
 * слот, можно ли записаться и можно ли отметить приход. Вторая копия правила в браузере
 * разошлась бы с первой (прецедент `canTransition` в BF).
 */
import { zonedInstant } from "@/lib/reports/period";
import { intlLocale } from "@/lib/locales";
import { ATTENDANCE_OPENS_MIN } from "@/lib/classes/ticket-scan";

/** Глубже полугода расписание человек не ведёт — а двести строк в кабинете читаются. */
export const MAX_FUTURE_SLOTS = 200;
/** Серия за одно нажатие: дальше — повторить, уже видя, что получилось. */
export const MAX_SERIES_WEEKS = 8;
export const MAX_CAPACITY = 200;
export const MIN_MINUTES = 5;
export const MAX_MINUTES = 600;
export const MAX_NOTE = 500;
/** Будущих записей на человека: защита от «занял по месту во всех студиях города». */
export const MAX_USER_FUTURE_BOOKINGS = 20;
/** Публичное расписание паспорта: остаток назван числом, а не обрезан молча (правило BK). */
export const PUBLIC_SLOTS_SHOWN = 30;
/** Порог причины во всём проекте: три знака. */
export const MIN_REASON = 3;

export const WEEKDAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type WeekdayKey = (typeof WEEKDAY_KEYS)[number];

/** `Date.getUTCDay()` считает с воскресенья, наша неделя — с понедельника. */
const WEEKDAY_BY_INDEX: WeekdayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function parseTimeMinutes(raw: string): number | null {
  const m = TIME_RE.exec(raw.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function isDay(raw: string): boolean {
  if (!DAY_RE.test(raw)) return false;
  const [y, m, d] = raw.split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
}

export function shiftDay(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1, d));
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

export function weekdayOf(day: string): WeekdayKey {
  const [y, m, d] = day.split("-").map(Number);
  return WEEKDAY_BY_INDEX[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

export type SeriesInput = {
  /** Первый день серии в поясе слота, `YYYY-MM-DD`. */
  startDay: string;
  /** Время начала «ЧЧ:ММ» в поясе слота. */
  time: string;
  durationMin: number;
  /**
   * Мест на занятии; `null` — без ограничения, и только у онлайна (слайс DZ, ТЗ «мест на
   * слот (опционально)»): в зал бесконечно людей не впустишь.
   */
  capacity: number | null;
  online: boolean;
  timezone: string;
  /** Пусто — одно занятие в `startDay`; иначе дни недели на `weeks` недель вперёд. */
  weekdays: readonly string[];
  weeks: number;
};

export type SeriesReason =
  | "day_invalid"
  | "time_invalid"
  | "duration_invalid"
  | "capacity_invalid"
  | "timezone_invalid"
  | "weeks_invalid"
  | "weekdays_invalid"
  | "past"
  | "series_empty";

export type PlannedSlot = { startsAt: Date; endsAt: Date };

/**
 * Разворот серии в мгновения.
 *
 * Каждое занятие собирается **по локальной дате**, а не прибавлением недели в
 * миллисекундах: при переводе часов внутри серии смещение пояса меняется, и арифметика
 * сдвинула бы половину занятий на час (та же болезнь, от которой CL считает начало суток
 * двумя проходами).
 */
export function expandSeries(
  input: SeriesInput,
  opts: { now: Date; knownTimezone: (tz: string) => boolean; maxMinutes?: number },
): { ok: true; slots: PlannedSlot[] } | { ok: false; reason: SeriesReason } {
  if (!isDay(input.startDay)) return { ok: false, reason: "day_invalid" };
  const minutes = parseTimeMinutes(input.time);
  if (minutes === null) return { ok: false, reason: "time_invalid" };
  if (!Number.isInteger(input.durationMin) || input.durationMin < MIN_MINUTES || input.durationMin > (opts.maxMinutes ?? MAX_MINUTES)) {
    return { ok: false, reason: "duration_invalid" };
  }
  if (input.capacity === null) {
    // Безлимит — свойство онлайн-занятия. У очного ёмкость остаётся обязательной: зал
    // конечен, и «мест без ограничения» в нём было бы обещанием, которого не сдержать.
    if (!input.online) return { ok: false, reason: "capacity_invalid" };
  } else if (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > MAX_CAPACITY) {
    return { ok: false, reason: "capacity_invalid" };
  }
  if (!input.timezone || !opts.knownTimezone(input.timezone)) return { ok: false, reason: "timezone_invalid" };

  const weekdays = input.weekdays.filter((d): d is WeekdayKey => (WEEKDAY_KEYS as readonly string[]).includes(d));
  if (weekdays.length !== input.weekdays.length) return { ok: false, reason: "weekdays_invalid" };

  const days: string[] = [];
  if (weekdays.length === 0) {
    days.push(input.startDay);
  } else {
    if (!Number.isInteger(input.weeks) || input.weeks < 1 || input.weeks > MAX_SERIES_WEEKS) {
      return { ok: false, reason: "weeks_invalid" };
    }
    const chosen = new Set<string>(weekdays);
    for (let i = 0; i < input.weeks * 7; i += 1) {
      const day = shiftDay(input.startDay, i);
      if (chosen.has(weekdayOf(day))) days.push(day);
    }
  }

  const slots: PlannedSlot[] = [];
  for (const day of days) {
    const startsAt = zonedInstant(day, minutes, input.timezone);
    // Прошедшее занятие в расписание не ставим: записаться на него нельзя, а строка
    // «свободно 12 мест» во вчерашнем дне — обещание, которого никто не давал.
    if (startsAt.getTime() <= opts.now.getTime()) continue;
    slots.push({ startsAt, endsAt: new Date(startsAt.getTime() + input.durationMin * 60_000) });
  }
  // Одно занятие в прошлом — это «past» (человек ошибся датой); серия, целиком
  // оказавшаяся в прошлом, — то же самое, но сказать об этом надо иначе.
  if (slots.length === 0) return { ok: false, reason: days.length === 1 ? "past" : "series_empty" };
  return { ok: true, slots };
}

export type SlotView = {
  status: "SCHEDULED" | "CANCELLED";
  startsAt: Date;
  /** `null` — мест без ограничения (слайс DZ). */
  capacity: number | null;
  bookedSeats: number;
};

export type BookingStatus = "BOOKED" | "CANCELLED" | "ATTENDED" | "NO_SHOW";

/**
 * Сколько мест осталось. `null` означает «без ограничения» и **не** ноль: ноль здесь
 * значил бы «мест не осталось», то есть ровно обратное (приём `passVisits` в DJ).
 */
export function seatsLeft(slot: SlotView): number | null {
  if (slot.capacity === null) return null;
  return Math.max(0, slot.capacity - slot.bookedSeats);
}

export type BookReason = "slot_cancelled" | "slot_started" | "slot_full" | "already_booked" | "too_many";

/** Можно ли записаться. Один ответ на экран (рисовать ли кнопку) и на действие. */
export function bookingAllowed(
  slot: SlotView,
  ctx: { now: Date; alreadyBooked: boolean; futureBookings: number },
): { ok: true } | { ok: false; reason: BookReason } {
  if (slot.status !== "SCHEDULED") return { ok: false, reason: "slot_cancelled" };
  if (slot.startsAt.getTime() <= ctx.now.getTime()) return { ok: false, reason: "slot_started" };
  if (ctx.alreadyBooked) return { ok: false, reason: "already_booked" };
  const left = seatsLeft(slot);
  if (left !== null && left <= 0) return { ok: false, reason: "slot_full" };
  if (ctx.futureBookings >= MAX_USER_FUTURE_BOOKINGS) return { ok: false, reason: "too_many" };
  return { ok: true };
}

/** Срок своевременной отмены, часов до начала: верх — неделя, ниже уже не срок. */
export const CANCEL_CUTOFF_MAX_HOURS = 168;
export const MAX_CANCEL_POLICY = 1000;

/**
 * Мгновение, до которого отмена считается своевременной (слайс EA). `null` — срока нет,
 * и тогда любая отмена своевременна: молчание продавца правилом не является (прецедент
 * «пустое поле снимает ставку, а не пишет ноль» в BD).
 */
export function cancelCutoffAt(
  slot: { startsAt: Date },
  cutoffHours: number | null | undefined,
): Date | null {
  if (cutoffHours === null || cutoffHours === undefined) return null;
  if (!Number.isFinite(cutoffHours) || cutoffHours <= 0) return null;
  return new Date(slot.startsAt.getTime() - cutoffHours * 3_600_000);
}

/**
 * Поздняя ли отмена. Значение ложится **снимком** на саму запись: срок продавец меняет, а
 * то, что отмена была поздней, — неизменяемый факт (приём снимка ставки кэшбэка в CK).
 */
export function isLateCancel(
  slot: { startsAt: Date },
  cutoffHours: number | null | undefined,
  now: Date,
): boolean {
  const at = cancelCutoffAt(slot, cutoffHours);
  if (!at) return false;
  return now.getTime() > at.getTime();
}

/**
 * Можно ли человеку снять свою запись. Порога-**запрета** «не позже чем за N часов» нет
 * намеренно: порог существует ради денег — удержать плату за срыв, — а платежа по позиции
 * у нас нет ни одного, и запрет отменить за час сделал бы место мёртвым вместо
 * освободившегося. Срок отмены (слайс EA) поэтому **предупреждает и помечает**, а не
 * запирает дверь: решение DI тут сохранено в главном.
 */
export function cancelBookingAllowed(
  booking: { status: BookingStatus },
  slot: SlotView,
  now: Date,
): boolean {
  if (booking.status !== "BOOKED") return false;
  return slot.startsAt.getTime() > now.getTime();
}

/**
 * Можно ли отменить занятие.
 *
 * Только до начала — и это нашёл живой прогон: прошедшее занятие либо состоялось, либо
 * нет, и честная запись об этом — отметки прихода, а не слово «отменено». Иначе на
 * экране человека рядом стояли «посещение отмечено» и «причина: инструктор заболел»,
 * то есть карточка противоречила себе.
 */
export function slotCancellable(slot: SlotView, now: Date): boolean {
  if (slot.status !== "SCHEDULED") return false;
  return slot.startsAt.getTime() > now.getTime();
}

/**
 * Можно ли отметить приход.
 *
 * Окно открывается за `ATTENDANCE_OPENS_MIN` минут до начала — **названная правка DI**
 * (слайс HP): там оно начиналось ровно с `startsAt`, и живой прогон FL это записал — «до
 * начала кнопок нет». Для списка безразлично, для двери неверно: люди приходят за
 * десять-пятнадцать минут, и «ещё рано» означало бы не сканировать их вовсе. Правило одно
 * на страницу билета, рабочий лист и сканер.
 *
 * Отменённый слот и отменённую запись не отмечаем вовсе.
 */
export function canMarkAttendance(
  booking: { status: BookingStatus },
  slot: SlotView,
  now: Date,
): boolean {
  if (slot.status !== "SCHEDULED") return false;
  if (booking.status === "CANCELLED") return false;
  return slot.startsAt.getTime() - ATTENDANCE_OPENS_MIN * 60_000 <= now.getTime();
}

/**
 * Кто ведёт слот. Право `classes: EDIT` — администратор расписания; **назначенный
 * инструктор ведёт свой слот без права вовсе** (дословно правило BF «без уровня видно и
 * ведётся только своё»): назначение, которого исполнитель не видит, не назначение.
 */
export function slotManagedBy(
  slot: { instructorUserId: string | null },
  ctx: { userId: string | null; canEdit: boolean },
): boolean {
  if (!ctx.userId) return false;
  if (ctx.canEdit) return true;
  return slot.instructorUserId === ctx.userId;
}

/**
 * Время занятия словами — в поясе слота, а не смотрящего: занятие происходит там, и
 * «19:00 по Вене» факт, тогда как «20:00 у вас» догадка о том, где человек будет
 * (разбор BN). Пояс подписывается рядом строкой перевода.
 */
export function formatZoneClock(at: Date, timezone: string, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(at);
}

export function formatSlotTime(
  slot: { startsAt: Date; endsAt: Date; timezone: string },
  locale: string,
): { day: string; time: string } {
  const day = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: slot.timezone,
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
  }).format(slot.startsAt);
  const from = formatZoneClock(slot.startsAt, slot.timezone, locale);
  const to = formatZoneClock(slot.endsAt, slot.timezone, locale);
  return { day, time: `${from}–${to}` };
}

/**
 * «Мест в группе» из характеристик паспорта (слайс FV).
 *
 * Поле `capacity` шаблона рубрики (DX) было **текстом**: живая карточка говорила
 * «Максимум участников — 15 мест», а ёмкость занятия задавалась отдельно и начиналась с
 * двенадцати. У числа оказалось два автора, и жалоба владельца 11 декабря звучала как
 * «бухгалтерия должна считать: записался один — осталось четырнадцать».
 *
 * Теперь паспорт подставляет это число новому занятию. Не подставляет, а **задаёт
 * намертво**, потому что зал бывает другой: продавец правит ёмкость руками, и его
 * значение сильнее (правило BI «у числа один автор», подстановка — не второй автор).
 */
export function capacityFromAttributes(attributes: unknown): number | null {
  if (!Array.isArray(attributes)) return null;
  for (const row of attributes) {
    const r = (row ?? {}) as Record<string, unknown>;
    if (r.key !== "capacity") continue;
    const n = Number(String(r.value ?? "").replace(",", "."));
    if (!Number.isFinite(n)) return null;
    const rounded = Math.floor(n);
    return rounded >= 1 && rounded <= MAX_CAPACITY ? rounded : null;
  }
  return null;
}

/**
 * Сколько единиц цены в одном сеансе (слайс JF). Аренда стоит «за час», а сеанс бывает
 * на два часа: человек платит за два часа, а не за один. У всего остального единица —
 * сама запись (место, услуга), и сеанс это одна единица. Чек пишет это количеством
 * строки, цену за единицу — как есть: касса сверяет её с витринной (CK).
 */
export function sessionUnits(unit: string | null | undefined, startsAt: Date, endsAt: Date, span: number = 1): number {
  // Склеенная запись на N сеансов (слайс JM): «за услугу» — это N услуг, а «за час» и так
  // считается по длине, которая уже растянута до конца последнего сеанса.
  if (unit !== "hour") return span > 1 ? span : 1;
  const hours = (endsAt.getTime() - startsAt.getTime()) / 3_600_000;
  return hours > 0 ? Math.round(hours * 100) / 100 : 1;
}

/** Цена сеанса: цена единицы × единиц в сеансе, до цента. */
export function sessionPrice(price: number, units: number): number {
  return Math.round(price * units * 100) / 100;
}
