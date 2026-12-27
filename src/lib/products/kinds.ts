/**
 * Типы позиции мирового паспорта (ТЗ WPP, раздел 4), слайс DG.
 *
 * Тип — не оформление, а **ответ на два вопроса**: чем меряется наличие и какой кнопкой
 * покупатель совершает заказ. Поэтому реестр закрытый и живёт в коде, как лист проверок
 * (AP), лестница уровней (BD) и виды заведения (BN): новый тип приходит с переводом,
 * знаком и единицами сразу, а не пустой строкой на экране.
 *
 * Шесть типов — ровно те, что называет ТЗ. Больше не заводим: тип, за которым нет ни
 * своей единицы наличия, ни своей кнопки, — обещание, а не тип (правило BE о правах, за
 * которыми нет действий).
 */
import type { LineIconName } from "@/components/icons/line-icon";

export const PRODUCT_KINDS = ["GOODS", "DIGITAL", "SERVICE", "CLASS", "BOOKING", "PASS"] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];

/**
 * Чем меряется наличие.
 *
 * `pieces` — остаток на полке, который умеет касса (CK) и склад (BC).
 * `slots` — места в слоте расписания; расписания в проекте пока нет (слайс занятий),
 * поэтому такая позиция остатком не считается и с полки не списывается.
 * `none` — наличие не меряется вовсе: работа мастера, лицензия, бронь ресурса.
 */
export type StockMeter = "pieces" | "slots" | "none";

export type KindSpec = {
  key: ProductKind;
  icon: LineIconName;
  /** Единицы предложения, которые этому типу осмысленны. Первая — умолчание формы. */
  units: readonly string[];
  meter: StockMeter;
};

export const KIND_SPECS: Record<ProductKind, KindSpec> = {
  GOODS: { key: "GOODS", icon: "bag", units: ["pcs", "pack", "set", "kg", "g", "l", "ml", "m", "m2"], meter: "pieces" },
  DIGITAL: { key: "DIGITAL", icon: "download", units: ["license"], meter: "none" },
  SERVICE: { key: "SERVICE", icon: "wrench", units: ["service", "hour"], meter: "none" },
  CLASS: { key: "CLASS", icon: "cal", units: ["place"], meter: "slots" },
  BOOKING: { key: "BOOKING", icon: "clock", units: ["hour", "service"], meter: "none" },
  PASS: { key: "PASS", icon: "ticket", units: ["visit", "service"], meter: "none" },
};

export function isProductKind(v: unknown): v is ProductKind {
  return typeof v === "string" && (PRODUCT_KINDS as readonly string[]).includes(v);
}

export function kindSpec(kind: string): KindSpec {
  return isProductKind(kind) ? KIND_SPECS[kind] : KIND_SPECS.GOODS;
}

/** Единицы, предлагаемые продавцу у этого типа. Полный список остаётся у товара. */
export function unitsForKind(kind: string): readonly string[] {
  return kindSpec(kind).units;
}

/**
 * Считается ли наличие штуками на полке. Для занятия ответ «нет» **не потому, что мест не
 * бывает**, а потому, что их считает расписание, которого в проекте ещё нет: сказать
 * «нет в наличии» у занятия по записи значило бы соврать покупателю.
 */
export function countsPieces(kind: string): boolean {
  return kindSpec(kind).meter === "pieces";
}

/**
 * Можно ли поставить позиции время в расписании (слайс JF). Занятию — обязательно: без
 * занятия в расписании записаться некуда. Индивидуальной услуге и аренде — **по желанию**:
 * у них «время приёма» — окно, нарезанное на сеансы по одному месту, а без него покупатель
 * договаривается о времени в сообщении, как прежде. Наличие у них по-прежнему `none`:
 * «нет в наличии» у услуги без расписания было бы неправдой.
 */
export const SCHEDULABLE_KINDS: readonly ProductKind[] = ["CLASS", "SERVICE", "BOOKING"];

export function isSchedulable(kind: string): boolean {
  return (SCHEDULABLE_KINDS as readonly string[]).includes(kind);
}

/** Время приёма услуги и аренды — по одному человеку на сеанс (одно место, один ресурс). */
export function sessionKind(kind: string): boolean {
  return kind === "SERVICE" || kind === "BOOKING";
}
