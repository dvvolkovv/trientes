/**
 * Тихие часы и дневной предел — чистые правила. Спека
 * `docs/superpowers/specs/2026-12-14-notification-feed-design.md`, разделы 3–6.
 *
 * Правила гасят **каналы**, а не ленту: лента в кабинете никого не будит, и
 * спрятать от человека запись о событии значило бы потерять её совсем.
 */

import { canonicalTimezone } from "@/lib/timezones";
import { zonedDayKey, zonedStartOfDay } from "@/lib/reports/period";
import { isUrgentSource, type NotifySource } from "@/lib/notifications/sources";

/** Вилка дневного предела — та, что называет ТЗ. */
export const DAILY_LIMIT_MIN = 1;
export const DAILY_LIMIT_MAX = 5;

export type QuietSettings = {
  /** Пояс человека. Без него тихих часов нет вовсе: «22:00» — неизвестно чей вечер. */
  timezone: string | null;
  /** Минуты от полуночи, 0…1439. Оба конца или ни одного. */
  quietFrom: number | null;
  quietTo: number | null;
  /** Сколько прерываний в сутки человек себе разрешил. Пусто — без предела. */
  dailyLimit: number | null;
};

export type ChannelVerdict =
  | { send: true }
  | { send: false; reason: "quiet_hours" | "daily_limit" };

/** Минуты от полуночи в названном поясе. */
export function localMinutes(at: Date, timezone: string): number | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(at);
    const hour = Number(parts.find((p) => p.type === "hour")?.value);
    const minute = Number(parts.find((p) => p.type === "minute")?.value);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
    // 24:00 у некоторых рантаймов означает полночь.
    return (hour % 24) * 60 + minute;
  } catch {
    return null;
  }
}

/**
 * Окно через полночь принадлежит ночи: 22:00–07:00 — это одно окно, а не два
 * (то же правило, что у расписания точки в BN).
 */
export function insideWindow(minutes: number, from: number, to: number): boolean {
  if (from === to) return false; // пустое окно окном не является
  return from < to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
}

export function inQuietHours(settings: QuietSettings, at: Date): boolean {
  const { timezone, quietFrom, quietTo } = settings;
  if (quietFrom == null || quietTo == null) return false;
  if (!timezone) return false; // пояса нет — тихих часов нет вовсе
  const zone = canonicalTimezone(timezone);
  if (!zone) return false;
  const minutes = localMinutes(at, zone);
  if (minutes == null) return false;
  return insideWindow(minutes, quietFrom, quietTo);
}

/**
 * Пускать ли уведомление в каналы. Порядок проверок — порядок их силы: срочное
 * старше всего, тихие часы старше предела (ночью предел значения не имеет).
 */
export function channelVerdict(
  source: NotifySource,
  settings: QuietSettings,
  sentToday: number,
  at: Date,
): ChannelVerdict {
  if (isUrgentSource(source)) return { send: true };
  if (inQuietHours(settings, at)) return { send: false, reason: "quiet_hours" };
  const limit = settings.dailyLimit;
  if (limit != null && sentToday >= limit) return { send: false, reason: "daily_limit" };
  return { send: true };
}

/**
 * Начало календарных суток человека: в его поясе, а без пояса — в UTC. Окно
 * предела считается от неё (приём CL о сутках в поясе точек): границы суток
 * считает один модуль на проект, второй расчёт разошёлся бы с первым.
 */
export function dayStart(at: Date, timezone: string | null): Date {
  const zone = timezone ? canonicalTimezone(timezone) : null;
  if (zone) {
    try {
      return zonedStartOfDay(zonedDayKey(at, zone), zone);
    } catch {
      // Негодная зона — считаем в UTC, а не выдумываем смещение.
    }
  }
  const d = new Date(at);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

/** Разбор «ЧЧ:ММ» из формы. Пустая строка — «не задано», мусор — отказ. */
export function parseClock(raw: unknown): number | null | "invalid" {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return "invalid";
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour > 23 || minute > 59) return "invalid";
  return hour * 60 + minute;
}

/** Обратно в «ЧЧ:ММ» для поля формы. */
export function formatClock(minutes: number | null): string {
  if (minutes == null) return "";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function parseDailyLimit(raw: unknown): number | null | "invalid" {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s || s === "none") return null;
  const n = Number(s);
  if (!Number.isInteger(n) || n < DAILY_LIMIT_MIN || n > DAILY_LIMIT_MAX) return "invalid";
  return n;
}
