/**
 * Стадия позиции в списке товаров продавца (слайс IP, ТЗ аналитика «Путь продавца»:
 * «список товаров со статусами-плитками сверху: черновики, опубликованы без наличия, на
 * складе, на полке, заканчиваются, нет в наличии»).
 *
 * Стадия **выводится из фактов, а не хранится** (приём лестницы BM и мастера запуска GT):
 * колонка «стадия» разошлась бы с остатком в день первой продажи. Правило одно и чистое,
 * его читают и плитки, и строка списка — вторая копия разошлась бы с первой (урок BX).
 *
 * Стадии идут в порядке пути товара, и стадия одна: позиция на полке не «ещё и на
 * складе», иначе плитки складывались бы в число больше числа товаров.
 */
import { countsPieces, kindSpec } from "@/lib/products/kinds";

export const PRODUCT_STAGES = [
  "draft",
  "noOffer",
  "stopped",
  "noStock",
  "warehouse",
  "shelf",
  "low",
  "out",
  "noSchedule",
  "service",
] as const;
export type ProductStage = (typeof PRODUCT_STAGES)[number];

export function isProductStage(v: unknown): v is ProductStage {
  return typeof v === "string" && (PRODUCT_STAGES as readonly string[]).includes(v);
}

export type StageInput = {
  /** Паспорт опубликован в облако (слайс DH). */
  published: boolean;
  kind: string;
  /** Своё предложение этого предприятия: нет — `null`. */
  offer: { sellable: boolean; lowQty: number | null } | null;
  /** Доступный остаток на полках и онлайн-полках этого предприятия. */
  shelfQty: number;
  /** Доступный остаток на прочих складах (оптовый, сторонний). */
  storeQty: number;
  /** Была ли когда-нибудь строка остатка: «кончилось» и «ещё не поступало» — разное. */
  everStocked: boolean;
  /**
   * Сколько будущих занятий в расписании этого предприятия (слайс IY). У занятия наличие
   * меряет расписание (DG), и без единого слота записаться некуда — звать такую позицию
   * «в продаже» было неправдой, которую нашёл разбор пути студии.
   */
  futureSlots: number;
};

export function productStage(i: StageInput): ProductStage {
  if (!i.published) return "draft";
  if (!i.offer) return "noOffer";
  // Отзыв партии, пауза, отозванное разрешение, экспорт, лицензия — покупатель цены не
  // видит, и звать эту позицию «на полке» было бы неправдой (правило AI).
  if (!i.offer.sellable) return "stopped";
  // У услуги, занятия, брони и абонемента наличия нет по построению (правило BC): их
  // стадия — «в продаже», и склад им не нужен вовсе.
  if (kindSpec(i.kind).meter === "slots" && i.futureSlots === 0) return "noSchedule";
  if (!countsPieces(i.kind)) return "service";
  if (i.shelfQty > 0) {
    return i.offer.lowQty !== null && i.shelfQty <= i.offer.lowQty ? "low" : "shelf";
  }
  if (i.storeQty > 0) return "warehouse";
  return i.everStocked ? "out" : "noStock";
}

/** Сколько позиций в каждой стадии — для плиток. Нулевых плиток не рисуем (правило AA). */
export function stageCounts(stages: readonly ProductStage[]): Partial<Record<ProductStage, number>> {
  const out: Partial<Record<ProductStage, number>> = {};
  for (const s of stages) out[s] = (out[s] ?? 0) + 1;
  return out;
}
