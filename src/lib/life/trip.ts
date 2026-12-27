/**
 * «Поделиться поездкой» (слайс JL) — чистые правила.
 *
 * Летопись приватна (JH), и ссылка — первая её дверь наружу. Поэтому наружу уходит
 * **меньше**, чем видит сам человек: только места, где он был (покупки с точкой,
 * посещённые занятия, свои отметки), даты и города. Сумм, состава чеков, подарков
 * (в них чужие люди) и неотмеченных занятий (правило BD: «записан» не значит «был»)
 * нет вовсе. Скрытое в летописи не уходит тем более.
 *
 * Ссылка — предъявитель: в базе только sha256 токена, срок 30 суток, отзыв одним
 * нажатием, «новая ссылка» гасит прежнюю (приём копии чека CK).
 */
import { createHash, randomBytes } from "node:crypto";
import type { LifeEvent } from "./rules";

export const TRIP_MAX_DAYS = 31;
export const TRIP_TTL_DAYS = 30;
export const TRIP_LIVE_MAX = 10;
export const TRIP_TITLE_MAX = 60;

export type TripReason = "title_required" | "title_invalid" | "day_invalid" | "range_backwards" | "range_too_long" | "range_future";

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function dayNumber(d: string): number | null {
  if (!DAY.test(d)) return null;
  const [y, m, dd] = d.split("-").map(Number);
  const t = Date.UTC(y, m - 1, dd);
  const back = new Date(t);
  if (back.getUTCMonth() !== m - 1 || back.getUTCDate() !== dd) return null;
  return Math.round(t / 86400000);
}

/** Поездка как её назвал человек: название и дни «с — по» включительно. `today` — сегодня в его поясе. */
export function parseTrip(
  raw: { title?: unknown; fromDay?: unknown; toDay?: unknown },
  today: string,
): { ok: true; title: string; fromDay: string; toDay: string } | { ok: false; reason: TripReason } {
  const title = typeof raw.title === "string" ? raw.title.replace(/\s+/g, " ").trim() : "";
  if (!title) return { ok: false, reason: "title_required" };
  if (title.length > TRIP_TITLE_MAX || /[\u0000-\u001f\u007f]/.test(title) || /https?:|www\.|\.[a-z]{2,}\//i.test(title)) {
    return { ok: false, reason: "title_invalid" };
  }
  const fromDay = typeof raw.fromDay === "string" ? raw.fromDay : "";
  const toDay = typeof raw.toDay === "string" ? raw.toDay : "";
  const a = dayNumber(fromDay);
  const b = dayNumber(toDay);
  const now = dayNumber(today);
  if (a === null || b === null || now === null) return { ok: false, reason: "day_invalid" };
  if (b < a) return { ok: false, reason: "range_backwards" };
  if (b - a + 1 > TRIP_MAX_DAYS) return { ok: false, reason: "range_too_long" };
  if (a > now) return { ok: false, reason: "range_future" };
  return { ok: true, title, fromDay, toDay };
}

export function nextDay(day: string): string {
  const n = dayNumber(day)!;
  return new Date((n + 1) * 86400000).toISOString().slice(0, 10);
}

export function newTripToken(): string {
  return randomBytes(24).toString("base64url");
}

export function tripTokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function tripTokenShaped(token: string): boolean {
  return /^[A-Za-z0-9_-]{32}$/.test(token);
}

export type TripState = "live" | "expired" | "revoked";

export function tripState(t: { expiresAt: Date; revokedAt: Date | null }, now: Date): TripState {
  if (t.revokedAt) return "revoked";
  if (t.expiresAt <= now) return "expired";
  return "live";
}

export type PublicTripEvent = {
  kind: "purchase" | "class" | "mark";
  at: Date;
  lat: number | null;
  lon: number | null;
  place: string | null;
  city: string | null;
  title: string;
  note: string | null;
};

/** Что из летописи уходит по ссылке. Сумм, состава, подарков и неотмеченного нет. */
export function publicTripEvents(events: LifeEvent[]): PublicTripEvent[] {
  const out: PublicTripEvent[] = [];
  for (const e of events) {
    if (e.kind === "purchase") {
      out.push({ kind: "purchase", at: e.at, lat: e.lat, lon: e.lon, place: e.place, city: e.city, title: e.title, note: null });
    } else if (e.kind === "class") {
      if (e.attendance !== "attended") continue;
      out.push({ kind: "class", at: e.at, lat: e.lat, lon: e.lon, place: e.place, city: e.city, title: e.title, note: null });
    } else if (e.kind === "mark") {
      out.push({ kind: "mark", at: e.at, lat: e.lat, lon: e.lon, place: e.place, city: e.city, title: e.title, note: e.detail });
    }
  }
  return out.sort((x, y) => x.at.getTime() - y.at.getTime());
}
