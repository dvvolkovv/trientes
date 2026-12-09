/**
 * Словарь событий предприятия (слайс CO, ТЗ 6.7 «событийная архитектура»). Чистый
 * модуль: ни Prisma, ни сети.
 *
 * Список один на три двери — правила, исходящие оповещения и `GET /api/merchant/v1/events`.
 * Второй словарь «для внешних систем» разошёлся бы с первым (болезнь списка локалей из
 * уборки AU), поэтому его нет.
 *
 * Словарь живёт в коде, а не в enum базы: новый вид события не должен требовать
 * миграции, а негодный отсекается разбором — то же решение, что у листа проверок в AP.
 */

export const AUTOMATION_EVENTS = [
  "SALE_RECORDED",
  "SALE_CANCELLED",
  "STOCK_LOW",
  "STOCK_OUT",
  "STOCK_CHANGED",
  "ORDER_RECEIVED",
  "SUPPLY_ORDER_PLACED",
  "CUSTOMER_MESSAGE",
  /**
   * События паспорта (слайс EO, ТЗ 16.3). Они рождаются у **вещи**, а не у предприятия,
   * поэтому уходят веером: по строке `CompanyEvent` каждому причастному предприятию
   * (`src/lib/products/audience.ts`). Своей таблицы событий паспорта нет — она
   * потребовала бы второй реализации доставки (запрет BI).
   */
  "PASSPORT_UPDATED",
  "PASSPORT_VERSION_LOCKED",
  "PASSPORT_RECALLED",
  "PASSPORT_RECALL_LIFTED",
  "OFFER_PRICE_CHANGED",
  /**
   * Оптовый прайс производителя изменился (слайс EQ, ТЗ WPP 18 п.5 «продавцы получают
   * уведомление заранее»). Уходит не веером по всем причастным, а тем, **кого строка
   * касается**: оптовая цена не публична, и рассылать её конкурентам платформа не
   * обещала (дословно разбор `OFFER_PRICE_CHANGED`).
   */
  "WHOLESALE_PRICE_CHANGED",
  /**
   * Партия подходит к сроку (слайс EY, ТЗ WPP раздел 7). Без этого просроченный товар
   * исчезал бы из продажи молча — дефект того же класса, что погасшая без слов кнопка в
   * BG. Поднимает суточный прогон, а не само движение: срок наступает со временем, а не
   * с действием человека.
   */
  "STOCK_LOT_EXPIRING",
] as const;
export type AutomationEvent = (typeof AUTOMATION_EVENTS)[number];

export function isAutomationEvent(value: string): value is AutomationEvent {
  return (AUTOMATION_EVENTS as readonly string[]).includes(value);
}

/**
 * Откуда событие. `RULE` — следствие действия правила, и такое событие правил **не
 * запускает**: иначе «задача → задача» крутится вечно и первая же ошибка в условиях
 * съедает суточный потолок задач. Один шаг — весь договор слайса.
 */
export const EVENT_SOURCES = ["SYSTEM", "RULE"] as const;
export type EventSource = (typeof EVENT_SOURCES)[number];

/**
 * Снимок фактов события. Имена сняты **на момент события**: по ним правило подставляет
 * слова в задачу, и повтор доставки через шесть часов обязан нести то же тело, даже если
 * товар с тех пор переименовали.
 *
 * Поля необязательные все: у события «кончился товар» нет ни номера, ни суммы, и
 * выдумывать им нули значило бы заявить измерение, которого не было (правило BD о
 * `levelFor(null)`).
 */
export type EventData = {
  /** Касса: номер чека, суммы, способ оплаты продавца. */
  number?: number;
  total?: number;
  currency?: string;
  payment?: string;
  cashbackTotal?: number;
  lines?: { productId: string; name: string; qty: number }[];

  /** Место и полка. */
  pointId?: string | null;
  pointName?: string | null;
  warehouseId?: string | null;
  warehouseName?: string | null;

  /** Товар — у остатка и у строки чека. */
  productId?: string | null;
  productName?: string | null;
  productSlug?: string | null;
  qty?: number;
  onHand?: number;
  minQty?: number;

  /** Поставка. */
  orderId?: string | null;
  supplierId?: string | null;
  supplierName?: string | null;

  /** Покупатель. Имя — `@имя-входа`: наружу человек виден им (решение BT). */
  threadId?: string | null;
  customerName?: string | null;
  firstMessage?: boolean;

  /** Отмена чека, отказ поставщика, причина отзыва партии. */
  reason?: string | null;

  /**
   * Оптовый прайс (слайс EQ): область изменившейся строки и, у принятого торга, сама
   * согласованная цена. Чужих индивидуальных цен событие не несёт — его получает только
   * тот, кого строка касается.
   */
  scope?: string;

  /**
   * Паспорт (слайс EO). `fields` — **список изменённых полей, а не их значения**: иначе
   * веером конкурентам уехало бы то, чего они на карточке не видят. Новое состояние
   * получатель прочтёт открытым API (EM), где правила видимости уже стоят.
   */
  fields?: string[];
  /** Чьё действие: название предприятия или «платформа» (у бесхозного паспорта). */
  actorCompanyName?: string | null;
  /** Какая роль у получателя в этом паспорте: он стюард, продавец или участник. */
  audienceRole?: string;
  /** Новая версия блока (EE): какой блок, номер и хэш. */
  block?: string | null;
  version?: number;
  hash?: string | null;
  /** Отзыв партии (DV): вид, партии и указание покупателю. */
  mode?: string | null;
  batches?: string | null;
  instruction?: string | null;
  /** Цена предложения (EN): что стало и что было. Валюта — в `currency`. */
  price?: number;
  priceBefore?: number | null;
  unit?: string | null;
  /** Движение остатка: вид движения и дельта. `onHand` — остаток после. */
  movement?: string | null;
  delta?: number;
  /** Заявка на закупку (BI): номер заказа и покупатель. */
  orderNumber?: number | null;
  buyerName?: string | null;

  /** Партия (слайс EY): код, срок и сколько её осталось на складе. */
  lotId?: string | null;
  lotCode?: string | null;
  lotExpiresAt?: string | null;
  daysLeft?: number;
};

export type AutomationEventRecord = {
  id: string;
  kind: AutomationEvent;
  source: EventSource;
  subject: string | null;
  data: EventData;
  createdAt: Date;
};

/** Разбор данных события из JSONB. Негодное тело — пустой снимок, а не падение. */
export function parseEventData(raw: unknown): EventData {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as EventData;
}

/**
 * Подстановки, доступные тексту действия. Набор зависит от триггера, и форма показывает
 * его рядом с полем: человек не обязан помнить, что у «кончился товар» нет номера чека.
 */
export const EVENT_VARS: Record<AutomationEvent, readonly string[]> = {
  SALE_RECORDED: ["number", "total", "currency", "point", "warehouse"],
  SALE_CANCELLED: ["number", "total", "currency", "reason"],
  STOCK_LOW: ["product", "warehouse", "point", "onHand", "minQty"],
  STOCK_OUT: ["product", "warehouse", "point"],
  STOCK_CHANGED: ["product", "warehouse", "point", "onHand", "qty"],
  ORDER_RECEIVED: ["supplier", "warehouse"],
  SUPPLY_ORDER_PLACED: ["buyer"],
  CUSTOMER_MESSAGE: ["customer"],
  PASSPORT_UPDATED: ["product", "actorCompany"],
  PASSPORT_VERSION_LOCKED: ["product", "block", "version"],
  PASSPORT_RECALLED: ["product", "batches", "reason"],
  PASSPORT_RECALL_LIFTED: ["product", "reason"],
  OFFER_PRICE_CHANGED: ["product", "price", "currency", "unit"],
  WHOLESALE_PRICE_CHANGED: ["product", "price", "currency"],
  STOCK_LOT_EXPIRING: ["product", "lot", "warehouse", "point", "onHand", "daysLeft"],
};

/** Значения подстановок события. Пустое поле даёт пустую строку, а не слово «null». */
export function eventVars(data: EventData): Record<string, string> {
  const num = (value: number | undefined) =>
    value === undefined || value === null ? "" : String(Number(value.toFixed(3)));
  return {
    number: data.number === undefined ? "" : `#${data.number}`,
    total: num(data.total),
    currency: data.currency ?? "",
    payment: data.payment ?? "",
    point: data.pointName ?? "",
    warehouse: data.warehouseName ?? "",
    product: data.productName ?? "",
    qty: num(data.qty),
    onHand: num(data.onHand),
    minQty: num(data.minQty),
    supplier: data.supplierName ?? "",
    customer: data.customerName ?? "",
    reason: data.reason ?? "",
    actorCompany: data.actorCompanyName ?? "",
    block: data.block ?? "",
    version: data.version === undefined ? "" : String(data.version),
    batches: data.batches ?? "",
    price: num(data.price),
    unit: data.unit ?? "",
    buyer: data.buyerName ?? "",
    lot: data.lotCode ?? "",
    daysLeft: data.daysLeft === undefined ? "" : String(data.daysLeft),
  };
}
