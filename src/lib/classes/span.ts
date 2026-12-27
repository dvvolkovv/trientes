/**
 * Длина сеанса на выбор покупателя (слайс JM).
 *
 * Время приёма услуги и аренды режется на сеансы по одному месту (JF). Человеку бывает
 * нужно два часа зала, а не один — и вторую запись на соседний сеанс он делать не должен:
 * два билета на одну встречу, две оплаты, две отмены. Поэтому запись на N сеансов подряд
 * **склеивает** их: первый сеанс растягивается до конца последнего, остальные поглощаются.
 * Одна строка — один билет, одна цена (её считает `sessionUnits` по длине и числу сеансов),
 * и всё, что читает расписание (билет, напоминание, календарь, касса), работает без второй
 * реализации (правило BI).
 *
 * Склеивать можно только **соседей**: тот же предложение, встык по времени, то же место,
 * та же комната и тот же ведущий, и каждый свободен. Сколько подряд — решает продавец
 * (`sessionMaxSpan`); без его слова выбора длины нет вовсе.
 */

import { roomKey } from "@/lib/classes/room";

export const MAX_SESSION_SPAN = 8;

export type SpanSlot = {
  id: string;
  startsAt: Date;
  endsAt: Date;
  timezone: string;
  pointId: string | null;
  room: string | null;
  instructorUserId: string | null;
  online: boolean;
  capacity: number | null;
  bookedSeats: number;
  status: string;
  spanCount: number;
  mergedIntoId?: string | null;
};

/** Предел продавца: пусто — выбора нет (`null`), иначе 2…8; прочее — отказ. */
export function parseSpanMax(raw: string | number | null | undefined): { ok: true; value: number | null } | { ok: false } {
  const s = String(raw ?? "").trim();
  if (!s || s === "1") return { ok: true, value: null };
  if (!/^\d+$/.test(s)) return { ok: false };
  const n = Number(s);
  return n >= 2 && n <= MAX_SESSION_SPAN ? { ok: true, value: n } : { ok: false };
}

/** Свободный сеанс, который можно взять или поглотить: живой, на одно место, никем не занят. */
function free(s: SpanSlot): boolean {
  return s.status === "SCHEDULED" && !s.mergedIntoId && s.capacity === 1 && s.bookedSeats === 0 && s.spanCount === 1;
}

function sameResource(a: SpanSlot, b: SpanSlot): boolean {
  const room = (x: string | null) => (x == null ? "" : roomKey(x));
  return (
    a.pointId === b.pointId &&
    a.online === b.online &&
    a.timezone === b.timezone &&
    a.instructorUserId === b.instructorUserId &&
    room(a.room) === room(b.room)
  );
}

/**
 * Соседи, идущие встык за `primary`, — не больше `want − 1`. Возвращает их по порядку;
 * цепочки нужной длины нет — `null`. `others` — сеансы того же предложения в любом порядке.
 */
export function spanChain(primary: SpanSlot, others: readonly SpanSlot[], want: number): SpanSlot[] | null {
  if (!Number.isInteger(want) || want < 1) return null;
  if (!free(primary)) return null;
  const sorted = others.filter((o) => o.id !== primary.id).slice().sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const chain: SpanSlot[] = [];
  let end = primary.endsAt.getTime();
  while (chain.length < want - 1) {
    const next = sorted.find((o) => o.startsAt.getTime() === end);
    if (!next || !free(next) || !sameResource(primary, next)) return null;
    chain.push(next);
    end = next.endsAt.getTime();
  }
  return chain;
}

/** Сколько сеансов подряд можно взять с этого (1 — только он сам), не больше предела продавца. */
export function availableSpan(primary: SpanSlot, others: readonly SpanSlot[], max: number | null): number {
  if (!max || max < 2 || !free(primary)) return 1;
  let n = 1;
  while (n < max && spanChain(primary, others, n + 1)) n += 1;
  return n;
}
