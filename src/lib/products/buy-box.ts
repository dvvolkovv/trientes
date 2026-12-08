/**
 * Блок цены и главное действие карточки покупателя (ТЗ WPP, раздел 10, блоки 3 и 4),
 * слайс DS.
 *
 * Правило одно и чистое, потому что его читают **два места сразу**: блок в правом
 * столбце и закреплённая снизу полоса на телефоне. Вторая копия правила в браузере
 * разошлась бы с первой — живой прогон BX уже показал цену двух сборок одной витрины.
 */
import { formatActionKey, type ProductFormat } from "@/lib/products/formats";
import { kindSpec } from "@/lib/products/kinds";
import { allowsNegotiation, hasPublicPrice, type PriceMode } from "@/lib/products/price-modes";

/**
 * Что делает покупатель.
 *
 * `book` — записаться: у занятия наличие меряется местами в слоте, и запись у нас
 * настоящая (слайс DI).
 * `order` — заказать у продавца: услуга и бронь ресурса продаются разговором, брони
 * ресурса в проекте нет вовсе.
 * `book_online` — записаться на трансляцию: то же действие, но слова свои, потому что
 * идти никуда не нужно (ТЗ конструктора занятий, «Переключатель в карточке»).
 * `where` — у кого купить: товар, цифровой товар, абонемент. Видеокурс попадает сюда
 * же: ТЗ просит «Купить курс», а платежа по позиции не существует (слайс DY).
 *
 * Слова «Купить» среди ключей нет намеренно: платежа по позиции не существует ни
 * одного (живой запрос к службе оплаты 5 декабря), а кнопка, за которой нет оплаты,
 * хуже её отсутствия (правило BI).
 */
export type PrimaryActionKey = "book" | "book_online" | "order" | "where" | "ask_price";

export type PrimaryAction = {
  key: PrimaryActionKey;
  /** Куда ведёт: раздел этой же страницы, где действие действительно происходит. */
  anchor: "schedule" | "where-to-buy";
};

/**
 * Ни одного предложения — действия нет вовсе: раздел «Где взять» честно говорит «пока
 * никто не продаёт» (решение BC), и кнопка вела бы в эту пустоту.
 *
 * У занятия действие есть и без предложений: расписание принадлежит продавцу, но
 * строка расписания сама называет цену и место, а предложение могло ещё не появиться.
 */
export function primaryAction({
  kind,
  offerCount,
  format = null,
  priceMode = null,
}: {
  kind: string;
  offerCount: number;
  /** Вид занятия (слайс DY): от него зависят слова на кнопке, но не само действие. */
  format?: ProductFormat | null;
  /**
   * Режим цены **ведущего** предложения (ТЗ WPP 19.1, слайс ER). У договорной цены и
   * «по запросу» публичной цены нет, и главное действие покупателя — попросить её.
   * Ведёт туда же, где запрос действительно подаётся, — к строке продавца.
   */
  priceMode?: PriceMode | null;
}): PrimaryAction | null {
  if (kindSpec(kind).meter === "slots") {
    return { key: formatActionKey(format) ?? "book", anchor: "schedule" };
  }
  if (offerCount === 0) return null;
  // Смешанный режим цену показывает, значит и действие у него обычное: торг открывается
  // от названного объёма, и это сказано строкой рядом с ценой.
  if (priceMode && allowsNegotiation(priceMode) && !hasPublicPrice(priceMode)) {
    return { key: "ask_price", anchor: "where-to-buy" };
  }
  return kind === "SERVICE" || kind === "BOOKING"
    ? { key: "order", anchor: "where-to-buy" }
    : { key: "where", anchor: "where-to-buy" };
}

/**
 * Первая строка раздела 10: «при входе из витрины конкретного предприятия первым стоит
 * его предложение».
 *
 * Предприятия нет в списке (чужой адрес, снятый надзором продавец) — порядок не
 * меняется: пустой страницы из-за неверного параметра быть не должно. Устойчивость
 * обязательна — остальные предложения сохраняют свой порядок, иначе цена «ведущего»
 * менялась бы от перезагрузки.
 */
export function orderOffers<T extends { companyId: string }>(offers: T[], fromCompanyId: string | null): T[] {
  if (!fromCompanyId) return offers;
  const lead = offers.filter((o) => o.companyId === fromCompanyId);
  if (lead.length === 0) return offers;
  return [...lead, ...offers.filter((o) => o.companyId !== fromCompanyId)];
}
