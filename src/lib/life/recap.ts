/**
 * «Моя жизнь», итоги и значки (слайс JI) — чистые правила над событиями летописи.
 *
 * Итоги считаются из тех же событий, что лента (`readLifeRange`), и скрытые события в
 * них не идут: человек убрал их из летописи, и итог, который их считает, вернул бы их
 * обратно числом. Кэшбэка в итогах нет — начисления в проекте нет (BD, CK), и «вы
 * получили» было бы неправдой.
 */
import { dayKey, monthKey, type LifeEvent } from "./rules";

export type LifeRecap = {
  purchases: number;
  /** Траты по валютам раздельно: валюты не складываются (CK, CL, EI). */
  spend: { currency: string; value: number }[];
  classesAttended: number;
  classesUnmarked: number;
  giftsGiven: number;
  giftsReceived: number;
  marks: number;
  places: number;
  cities: string[];
  /** Самый насыщенный день — только если в нём больше одного события. */
  busiestDay: { day: string; count: number } | null;
  total: number;
};

export function recapOf(events: LifeEvent[], tz: string): LifeRecap {
  const spend = new Map<string, number>();
  const cities = new Map<string, number>();
  const days = new Map<string, number>();
  const places = new Set<string>();
  const r: LifeRecap = {
    purchases: 0,
    spend: [],
    classesAttended: 0,
    classesUnmarked: 0,
    giftsGiven: 0,
    giftsReceived: 0,
    marks: 0,
    places: 0,
    cities: [],
    busiestDay: null,
    total: events.length,
  };
  for (const e of events) {
    if (e.kind === "purchase") {
      r.purchases++;
      if (e.amount) {
        const v = Number(e.amount.value);
        if (Number.isFinite(v)) spend.set(e.amount.currency, (spend.get(e.amount.currency) ?? 0) + v);
      }
    } else if (e.kind === "class") {
      if (e.attendance === "attended") r.classesAttended++;
      else r.classesUnmarked++;
    } else if (e.kind === "giftGiven") r.giftsGiven++;
    else if (e.kind === "giftReceived") r.giftsReceived++;
    else if (e.kind === "mark") r.marks++;
    if (e.lat !== null && e.lon !== null) places.add(`${e.lat},${e.lon}`);
    if (e.city) cities.set(e.city, (cities.get(e.city) ?? 0) + 1);
    const d = dayKey(e.at, tz);
    days.set(d, (days.get(d) ?? 0) + 1);
  }
  r.spend = [...spend.entries()]
    .map(([currency, value]) => ({ currency, value: Math.round(value * 100) / 100 }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
  r.places = places.size;
  r.cities = [...cities.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c);
  let best: { day: string; count: number } | null = null;
  for (const [day, count] of days) {
    if (!best || count > best.count || (count === best.count && day < best.day)) best = { day, count };
  }
  r.busiestDay = best && best.count > 1 ? best : null;
  return r;
}

/** Период итогов: `?p=year&y=YYYY` или месяц `?m=YYYY-MM`; негодное — текущее (правило DC). */
export type RecapPeriod = { kind: "month"; month: string } | { kind: "year"; year: number };

export function parsePeriod(raw: { p?: unknown; m?: unknown; y?: unknown }, now: Date, tz: string): RecapPeriod {
  const cur = monthKey(now, tz);
  if (raw.p === "year") {
    const y = typeof raw.y === "string" && /^\d{4}$/.test(raw.y) ? Number(raw.y) : Number(cur.slice(0, 4));
    return { kind: "year", year: y };
  }
  const m = typeof raw.m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw.m) ? raw.m : cur;
  return { kind: "month", month: m };
}

/**
 * «В этот день год назад»: тот же день месяца прошлого года в поясе человека. 29 февраля
 * в невисокосный год прошлого нет — значит и воспоминания нет, а не 1 марта вместо него.
 */
export function yearAgoDay(now: Date, tz: string): string | null {
  const today = dayKey(now, tz);
  const [y, m, d] = today.split("-").map(Number);
  const py = y - 1;
  const probe = new Date(Date.UTC(py, m - 1, d));
  if (probe.getUTCMonth() !== m - 1) return null;
  return `${py}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export const BADGE_KEYS = ["firstPurchase", "twoCities", "tenClasses", "praise", "firstGift", "firstReview", "fivePlaces"] as const;
export type BadgeKey = (typeof BADGE_KEYS)[number];

export type Badge = {
  key: BadgeKey;
  earned: boolean;
  /** Сколько есть и сколько нужно — у значков со счётом; у прочих null. */
  progress: { have: number; need: number } | null;
  /** Подробность словами продавца или места: город, имя магазина. */
  detail: string | null;
};

export type BadgeFacts = { praised: number; reviews: number };

/**
 * Значки — по нашим фактам и без денег: уровень кэшбэка считается оборотом (IE), а не
 * значками, и значок его не меняет. Бонусов магазинов за отметки нет — это реклама внутри
 * личного дневника.
 */
export function badgesOf(events: LifeEvent[], facts: BadgeFacts, tz: string): Badge[] {
  const purchases = events.filter((e) => e.kind === "purchase").sort((a, b) => a.at.getTime() - b.at.getTime());
  const purchaseCities: string[] = [];
  for (const e of purchases) if (e.city && !purchaseCities.includes(e.city)) purchaseCities.push(e.city);
  const attended = events.filter((e) => e.kind === "class" && e.attendance === "attended").length;
  const gift = events.filter((e) => e.kind === "giftGiven").sort((a, b) => a.at.getTime() - b.at.getTime())[0];
  const perMonth = new Map<string, Set<string>>();
  for (const e of events) {
    if (e.lat === null || e.lon === null) continue;
    const k = monthKey(e.at, tz);
    const set = perMonth.get(k) ?? new Set<string>();
    set.add(`${e.lat},${e.lon}`);
    perMonth.set(k, set);
  }
  const bestPlaces = Math.max(0, ...[...perMonth.values()].map((s) => s.size));
  const count = (have: number, need: number) => ({ have: Math.min(have, need), need });
  return [
    { key: "firstPurchase", earned: purchases.length > 0, progress: null, detail: purchases[0]?.title ?? null },
    {
      key: "twoCities",
      earned: purchaseCities.length >= 2,
      progress: count(purchaseCities.length, 2),
      detail: purchaseCities.length >= 2 ? purchaseCities[1] : null,
    },
    { key: "tenClasses", earned: attended >= 10, progress: count(attended, 10), detail: null },
    { key: "praise", earned: facts.praised > 0, progress: null, detail: null },
    { key: "firstGift", earned: Boolean(gift), progress: null, detail: gift?.title || null },
    { key: "firstReview", earned: facts.reviews > 0, progress: null, detail: null },
    { key: "fivePlaces", earned: bestPlaces >= 5, progress: count(bestPlaces, 5), detail: null },
  ];
}
