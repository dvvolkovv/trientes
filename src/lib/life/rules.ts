/**
 * «Моя жизнь» (слайс JH, ТЗ аналитика, этап 7) — чистые правила летописи.
 *
 * Летопись — производная от фактов, а не таблица (приём журнала проводок HJ): чек
 * пишет касса, запись — расписание, подарок — дверь передачи. Своей копии тех же
 * событий нет, иначе отмена чека разошлась бы с летописью в тот же день (правило BI).
 * Хранится только то, чего в фактах нет: отметки «Я здесь» и список скрытого.
 */

export const LIFE_CONSENT_VERSION = "life-1";

export const LIFE_KINDS = ["purchase", "class", "giftGiven", "giftReceived", "mark"] as const;
export type LifeKind = (typeof LIFE_KINDS)[number];

/** Скрыть можно только производное событие; свою отметку человек удаляет. */
export const HIDEABLE_KINDS = ["purchase", "class", "giftGiven", "giftReceived"] as const;
export type HideableKind = (typeof HIDEABLE_KINDS)[number];

export function isHideableKind(v: unknown): v is HideableKind {
  return typeof v === "string" && (HIDEABLE_KINDS as readonly string[]).includes(v);
}

export type LifeEvent = {
  kind: LifeKind;
  /** Номер исходной строки: чека, записи, подарка, отметки. */
  refId: string;
  at: Date;
  lat: number | null;
  lon: number | null;
  /** Где: название точки или подпись отметки. */
  place: string | null;
  city: string | null;
  /** Что: продавец, занятие, подарок. Слова для подписей ставит страница. */
  title: string;
  detail: string | null;
  amount: { value: string; currency: string } | null;
  /** У занятия: отметил ли продавец приход. Неотмеченный — не «пришёл» (правило BD). */
  attendance: "attended" | "unmarked" | null;
  href: string | null;
  /** Адрес фото отметки — только хозяину; у прочих событий фото нет. */
  photo?: string | null;
};

/** Месяц летописи — `YYYY-MM`; негодное значение читается как текущий (правило DC). */
export function parseMonth(raw: unknown, now: Date, tz: string): string {
  if (typeof raw === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) return raw;
  return monthKey(now, tz);
}

export function monthKey(at: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit" }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "01";
  return `${get("year")}-${get("month")}`;
}

export function dayKey(at: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "01";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const idx = y * 12 + (m - 1) + delta;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return `${ny}-${String(nm).padStart(2, "0")}`;
}

/** Пояс человека, если назван; иначе UTC — и экран говорит это словами (приём CL). */
export function lifeTimezone(tz: string | null | undefined): { tz: string; named: boolean } {
  if (tz) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: tz });
      return { tz, named: true };
    } catch {
      /* незнакомый пояс — как не названный */
    }
  }
  return { tz: "UTC", named: false };
}

export type LifeDay = { day: string; events: LifeEvent[] };

/** Лента дней: новые дни сверху, внутри дня — по времени. */
export function groupByDay(events: LifeEvent[], tz: string): LifeDay[] {
  const map = new Map<string, LifeEvent[]>();
  for (const e of events) {
    const k = dayKey(e.at, tz);
    const list = map.get(k);
    if (list) list.push(e);
    else map.set(k, [e]);
  }
  return [...map.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
    .map(([day, list]) => ({ day, events: list.sort((a, b) => a.at.getTime() - b.at.getTime()) }));
}

/** Города месяца — для отбора; порядок — по числу событий, затем по имени. */
export function citiesOf(events: LifeEvent[]): string[] {
  const n = new Map<string, number>();
  for (const e of events) if (e.city) n.set(e.city, (n.get(e.city) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c);
}

/** Дорожка: только события с местом, по времени. Совпадающие подряд точки схлопываются. */
export function pathPoints(events: LifeEvent[]): { lat: number; lon: number; label: string }[] {
  const out: { lat: number; lon: number; label: string }[] = [];
  const sorted = [...events].sort((a, b) => a.at.getTime() - b.at.getTime());
  for (const e of sorted) {
    if (e.lat === null || e.lon === null) continue;
    const last = out[out.length - 1];
    if (last && last.lat === e.lat && last.lon === e.lon) continue;
    out.push({ lat: e.lat, lon: e.lon, label: e.place ?? e.title });
  }
  return out;
}

export const MARK_NOTE_MAX = 2000;
export const MARK_PLACE_MAX = 120;
export const MARKS_PER_DAY = 50;

export type MarkInput = { lat: number | null; lon: number | null; placeLabel: string | null; note: string | null };

/** Отметка: место или слова — хотя бы одно; (0,0) местом не считается (правило DB). */
export function parseMark(raw: {
  lat?: unknown;
  lon?: unknown;
  placeLabel?: unknown;
  note?: unknown;
  /** Фото к отметке: само по себе отметку не пустой делает. */
  hasPhoto?: boolean;
}): { ok: true; value: MarkInput } | { ok: false; reason: string } {
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  let lat = num(raw.lat);
  let lon = num(raw.lon);
  if ((lat === null) !== (lon === null)) return { ok: false, reason: "coords_invalid" };
  if (lat !== null && lon !== null) {
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return { ok: false, reason: "coords_invalid" };
    if (lat === 0 && lon === 0) return { ok: false, reason: "coords_invalid" };
    lat = Math.round(lat * 1e6) / 1e6;
    lon = Math.round(lon * 1e6) / 1e6;
  }
  const str = (v: unknown, max: number) => {
    if (typeof v !== "string") return null;
    const s = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
    return s.length === 0 ? null : s.slice(0, max);
  };
  const placeLabel = str(raw.placeLabel, MARK_PLACE_MAX);
  const note = typeof raw.note === "string" && raw.note.trim().length > MARK_NOTE_MAX ? "too_long" : str(raw.note, MARK_NOTE_MAX);
  if (note === "too_long") return { ok: false, reason: "note_too_long" };
  if (lat === null && !note && !placeLabel && !raw.hasPhoto) return { ok: false, reason: "mark_empty" };
  return { ok: true, value: { lat, lon, placeLabel, note } };
}

export const LIFE_REASONS = ["coords_invalid", "note_too_long", "mark_empty", "too_many_today", "disabled", "not_found", "kind_invalid", "bad_type", "too_large", "bad_form", "unauth", "verify_first"] as const;
