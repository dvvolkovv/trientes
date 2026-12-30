/**
 * Пульт товара (слайс JP): состояния и места одной позиции у одного предприятия.
 *
 * Чистые правила без базы. Числа берутся из `StockBalance` — единственного автора остатка
 * (правило BI), а действия пульта пишут через ту же дверь `writeMovement`, что страница
 * склада, массовые действия IS и ключ API EN: второго пути к остатку пульт не заводит.
 *
 * Состояние партии — то же, что у кассы и витрины: отзыв старше срока (EZ), просроченная
 * в наличие не идёт (EY). Отрицательный остаток не прячем — он сигнал незаписанного
 * прихода, и продавцу его надо видеть (правило BC).
 */

import type { LotState } from "@/lib/warehouse/lots";

/** Состояние — то же правило, что у склада и кассы (`lotState`, EY/EZ). */
export type PultLotState = LotState;

export function sellableState(state: PultLotState): boolean {
  return state === "live" || state === "soon";
}

export type PultLot = {
  lotId: string | null;
  code: string | null;
  /** Срок годности; `null` — партия без срока. */
  expiresAt: Date | null;
  qty: number;
  state: PultLotState;
};

export type PultPlaceKind = "WHOLESALE" | "SHELF" | "THIRD_PARTY";

export type PultPlace = {
  warehouseId: string;
  name: string;
  kind: PultPlaceKind;
  online: boolean;
  pointName: string | null;
  lots: PultLot[];
};

export type PultTransit = {
  movementId: string;
  qty: number;
  toName: string | null;
  carrierName: string | null;
  expectedAt: Date | null;
};

export type PultTotals = {
  /** Можно продать: на полках и складах, не просрочено и не отозвано. */
  available: number;
  /** Из доступного — уже на полках (там, где продаёт касса и витрина). */
  onShelf: number;
  /** Лежит, но не продаётся: истёк срок или партия отозвана. */
  blocked: number;
  inTransit: number;
};

export function placeQty(place: PultPlace): number {
  return place.lots.reduce((sum, l) => sum + l.qty, 0);
}

export function pultTotals(places: readonly PultPlace[], transit: readonly PultTransit[]): PultTotals {
  let available = 0;
  let onShelf = 0;
  let blocked = 0;
  for (const p of places) {
    for (const l of p.lots) {
      if (sellableState(l.state)) {
        available += l.qty;
        if (p.kind === "SHELF") onShelf += l.qty;
      } else if (l.qty > 0) {
        blocked += l.qty;
      }
    }
  }
  return { available, onShelf, blocked, inTransit: transit.reduce((s, t) => s + t.qty, 0) };
}

/** Партии места по ближайшему сроку; бессрочные последними (порядок FEFO, EY). */
export function sortLots(lots: readonly PultLot[]): PultLot[] {
  const time = (l: PultLot) => (l.expiresAt ? l.expiresAt.getTime() : Number.POSITIVE_INFINITY);
  return [...lots].sort((a, b) => time(a) - time(b) || (a.code ?? "").localeCompare(b.code ?? ""));
}

/** Места: сперва полки (там продажа), потом склады; внутри — по остатку. */
export function sortPlaces(places: readonly PultPlace[]): PultPlace[] {
  const rank = (p: PultPlace) => (p.kind === "SHELF" ? 0 : p.kind === "WHOLESALE" ? 1 : 2);
  return [...places].sort((a, b) => rank(a) - rank(b) || placeQty(b) - placeQty(a) || a.name.localeCompare(b.name));
}

export type PultAction = "receive" | "shelf" | "recount" | "writeoff" | "return";

/**
 * Какие кнопки у места. Кнопка, которой нечего сделать, не рисуется (правило BI):
 * «на полку» — только у склада с годным остатком и при живой полке, «пересчитать» —
 * только там, где есть что считать или поставить.
 */
export function placeActions(place: PultPlace, ctx: { shelfCount: number }): PultAction[] {
  const actions: PultAction[] = ["receive"];
  const sellable = place.lots.some((l) => sellableState(l.state) && l.qty > 0);
  if (place.kind !== "SHELF" && sellable && ctx.shelfCount > 0) actions.push("shelf");
  actions.push("recount");
  // Списать можно любую партию с остатком — просроченную и отозванную как раз и списывают
  // (слайс JQ).
  if (place.lots.some((l) => l.qty > 0)) actions.push("writeoff");
  // Возврат поставщику — тот же акт списания с причиной `return_supplier` (JQ), своей
  // кнопкой: «списать» это потеря, а возврат — долг поставщика, и прятать его за потерей
  // значило бы, что возврат не находят.
  if (place.lots.some((l) => l.qty > 0)) actions.push("return");
  return actions;
}

/**
 * Пересчёт проводит только разницу: насчитали 7 при записанных 10 — поправка −3.
 * Совпало — движения нет вовсе (`same`). Негодное число — отказ, а не ноль.
 */
export function recountDelta(current: number, countedRaw: string):
  | { ok: true; delta: number }
  | { ok: false; reason: "qty_invalid" | "same" } {
  const text = countedRaw.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,3})?$/.test(text)) return { ok: false, reason: "qty_invalid" };
  const counted = Number(text);
  const delta = Math.round((counted - current) * 1000) / 1000;
  if (delta === 0) return { ok: false, reason: "same" };
  return { ok: true, delta };
}
