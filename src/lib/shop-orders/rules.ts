/**
 * Заказ оплаты позиции (слайс FU) — чистые правила, без Prisma и без запросов наружу.
 *
 * Здесь живёт единственный вопрос, от которого зависят деньги покупателя: тот ли это
 * счёт, за который он собирается заплатить. Правило одно и накрыто тестом; вторая копия
 * означала бы второй ответ на тот же вопрос (правило BI).
 */
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";

/** Номер счёта службы оплаты. Регистр значим: это чужой ключ, а не наше слово. */
export const INVOICE_ID = /^inv_[0-9A-Za-z]{22}$/;

/**
 * Валюты, в которых служба выписывает ссылку (задание, § 2.1). Наш список фиатных валит
 * предложения (`OFFER_CURRENCIES`) шире на `JPY`/`CNY`/`CHF` — поэтому кнопка «Купить»
 * возможна лишь у пересечения, и это проверяется, а не предполагается.
 */
export const PAY_FIAT = ["USD", "EUR", "GBP", "JPY", "CNY", "CHF", "RUB"] as const;
export type PayFiat = (typeof PAY_FIAT)[number];

/** Единица, в которой выписана ссылка магазина. */
export type LinkUnit =
  /** Ссылка в долларах: служба отдаёт `amount_usd`. */
  | { kind: "usd" }
  /** Ссылка в валюте: `fiat_amount` + `fiat_currency`. */
  | { kind: "fiat"; currency: PayFiat }
  /** Ссылка в монете: `amount` + тикер. */
  | { kind: "coin"; symbol: string };

/** Единица, в которой названа цена позиции. */
export type OrderUnit = LinkUnit;

/**
 * Сумма как десятичная дробь в виде целого и масштаба. Числом с плавающей точкой суммы
 * не сравниваем: `0.1 + 0.2` уже показало цену такого сравнения, а запись `485778521.58`
 * в double превращается в `…57999998` (живой случай FQ).
 */
export type Scaled = { int: bigint; scale: number };

/** Разбор десятичной записи. `null` — это не сумма (пусто, знак, два разделителя, буквы). */
export function parseScaled(raw: string): Scaled | null {
  const text = raw.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const [whole, frac = ""] = text.split(".");
  if (whole.length > 30 || frac.length > 18) return null;
  return { int: BigInt(whole + frac), scale: frac.length };
}

/**
 * Одна ли это сумма. «10», «10.0» и «10.000» — да; «10.001» — нет. Приводим к общему
 * масштабу, то есть сравниваем целые в минимальных единицах (задание, § 2.4в).
 */
export function sameAmount(a: string, b: string): boolean {
  const x = parseScaled(a);
  const y = parseScaled(b);
  if (!x || !y) return false;
  const scale = Math.max(x.scale, y.scale);
  const ten = BigInt(10);
  const lift = (v: Scaled) => v.int * ten ** BigInt(scale - v.scale);
  return lift(x) === lift(y);
}

const isPayFiat = (v: string): v is PayFiat => (PAY_FIAT as readonly string[]).includes(v);

/**
 * Единица цены позиции словами службы. `null` — ссылкой такую цену не оплатить, и
 * кнопки «Купить» у позиции нет вовсе (правило BI): лучше прежнее «Оплатить» без суммы,
 * чем кнопка, которую служба отвергнет.
 */
export function offerUnit(currency: string): OrderUnit | null {
  const code = currency.toUpperCase();
  if (code === "USD") return { kind: "usd" };
  if (!isPayFiat(code)) return null;
  if (!(OFFER_CURRENCIES as readonly string[]).includes(code)) return null;
  return { kind: "fiat", currency: code };
}

/** Та же единица или нет. Монета сравнивается по тикеру без учёта регистра. */
export function sameUnit(a: OrderUnit, b: OrderUnit): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "fiat" && b.kind === "fiat") return a.currency === b.currency;
  if (a.kind === "coin" && b.kind === "coin") return a.symbol.toUpperCase() === b.symbol.toUpperCase();
  return true;
}

/** Единица ссылки магазина, как её читает CP (`usd` | `coin`), плюс валютная ссылка. */
export function linkUnit(link: { unit: string; coinSymbol?: string | null }): LinkUnit | null {
  if (link.unit === "usd") return { kind: "usd" };
  if (link.unit === "coin") return link.coinSymbol ? { kind: "coin", symbol: link.coinSymbol } : null;
  const code = link.unit.toUpperCase();
  return isPayFiat(code) ? { kind: "fiat", currency: code } : null;
}

/** Статус заказа у нас. */
export type ShopOrderStatusValue =
  | "AWAITING_INVOICE"
  | "AWAITING_PAYMENT"
  | "PROCESSING"
  | "PAID"
  | "UNDERPAID"
  | "EXPIRED"
  | "REFUNDED";

/**
 * Статус службы нашими словами. Незнакомое слово — `null`: прежний статус тогда не
 * трогаем вовсе (правило AB «неполный ответ прежние числа не стирает»), а не считаем
 * его отказом.
 *
 * `payout_sent` для покупателя это «оплачено»: деньги ушли магазину, его часть сделки
 * закончена.
 */
export function mapServiceStatus(status: string): ShopOrderStatusValue | null {
  switch (status) {
    case "new":
      return "AWAITING_PAYMENT";
    case "processing":
      return "PROCESSING";
    case "paid":
    case "payout_sent":
      return "PAID";
    case "underpaid":
      return "UNDERPAID";
    case "expired":
      return "EXPIRED";
    case "refunded":
      return "REFUNDED";
    default:
      return null;
  }
}

/** Конечные статусы: спрашивать службу дальше незачем. */
export const FINAL_STATUSES: readonly ShopOrderStatusValue[] = ["PAID", "EXPIRED", "REFUNDED"];

export const isFinal = (status: ShopOrderStatusValue): boolean => FINAL_STATUSES.includes(status);

/**
 * Что служба сказала о счёте — ровно те поля, которые нам нужны для сверки.
 */
export type InvoiceFacts = {
  invoice: string;
  linkId: string | null;
  status: string;
  /** Сумма и единица счёта как строки: сравнение идёт в масштабе, не числами. */
  amountUsd: string | null;
  amount: string | null;
  fiatAmount: string | null;
  fiatCurrency: string | null;
  coinSymbol: string | null;
  version: number | null;
  expiresAt: Date | null;
};

export type AttachDenial =
  /** Счёт выписан по ссылке другого магазина. */
  | "link_mismatch"
  /** Единица счёта не та, что записана в заказе. */
  | "unit_mismatch"
  /** Сумма счёта не равна сумме заказа. */
  | "amount_mismatch"
  /** Счёт уже не новый: оплачен, просрочен, в работе. */
  | "not_new";

/**
 * Сверка счёта с заказом (задание, § 2.4). Проверки идут в порядке их силы: сперва
 * «чей это счёт», потом «в чём он», потом «сколько», и только в конце «не поздно ли».
 * Иначе отказ называл бы сумму там, где счёт вообще чужой.
 */
export function verifyInvoice(
  order: { linkId: string; unit: OrderUnit; amount: string },
  facts: InvoiceFacts,
): { ok: true } | { ok: false; reason: AttachDenial } {
  if (facts.linkId !== order.linkId) return { ok: false, reason: "link_mismatch" };

  const unit = invoiceUnit(facts);
  if (!unit || !sameUnit(unit, order.unit)) return { ok: false, reason: "unit_mismatch" };

  const amount = invoiceAmount(facts, unit);
  if (!amount || !sameAmount(amount, order.amount)) return { ok: false, reason: "amount_mismatch" };

  if (facts.status !== "new") return { ok: false, reason: "not_new" };
  return { ok: true };
}

/** В чём выписан счёт. `null` — ответ не той формы, и сверять нечего. */
export function invoiceUnit(facts: InvoiceFacts): LinkUnit | null {
  if (facts.fiatCurrency) {
    const code = facts.fiatCurrency.toUpperCase();
    if (!isPayFiat(code)) return null;
    return code === "USD" ? { kind: "usd" } : { kind: "fiat", currency: code };
  }
  if (facts.coinSymbol) return { kind: "coin", symbol: facts.coinSymbol };
  if (facts.amountUsd !== null) return { kind: "usd" };
  return null;
}

/** Сумма счёта в той единице, в которой он выписан. */
export function invoiceAmount(facts: InvoiceFacts, unit: LinkUnit): string | null {
  if (unit.kind === "usd") return facts.fiatAmount ?? facts.amountUsd;
  if (unit.kind === "fiat") return facts.fiatAmount;
  return facts.amount;
}

/**
 * Когда спрашивать службу о счёте (задание, § 2.6): первые полчаса жизни — раз в две
 * минуты, дальше раз в десять. Частый опрос нужен ровно там, где человек смотрит на
 * страницу и ждёт; через час он уже закрыл её.
 */
export const POLL_FAST_MS = 2 * 60 * 1000;
export const POLL_SLOW_MS = 10 * 60 * 1000;
export const POLL_FAST_WINDOW_MS = 30 * 60 * 1000;
/** После срока счёта спрашиваем ещё два часа: оплата могла дойти в последние минуты. */
export const POLL_TAIL_MS = 2 * 60 * 60 * 1000;

/**
 * Пора ли спросить службу об этом заказе. Чистая функция: её читает и прогон воркера, и
 * страница заказа — вторая копия расписания разошлась бы с первой.
 */
export function shouldPoll(
  order: {
    status: ShopOrderStatusValue;
    invoice: string | null;
    createdAt: Date;
    checkedAt: Date | null;
    expiresAt: Date | null;
  },
  now: Date,
): boolean {
  if (!order.invoice) return false;
  if (isFinal(order.status)) return false;
  // Срок вышел больше двух часов назад — счёт мёртв, и служба скажет то же самое.
  if (order.expiresAt && now.getTime() - order.expiresAt.getTime() > POLL_TAIL_MS) return false;
  const age = now.getTime() - order.createdAt.getTime();
  const step = age <= POLL_FAST_WINDOW_MS ? POLL_FAST_MS : POLL_SLOW_MS;
  if (!order.checkedAt) return true;
  return now.getTime() - order.checkedAt.getTime() >= step;
}

/**
 * Можно ли брать новый черновик счёта (задание, § 2.7). Только когда **служба сама**
 * сказала `expired`: свой таймер здесь означал бы, что мы объявляем чужой счёт мёртвым,
 * пока он жив, и покупатель заплатит по нему уже после того, как мы завели второй.
 */
export function canRetry(order: { status: ShopOrderStatusValue }): boolean {
  return order.status === "AWAITING_INVOICE" || order.status === "EXPIRED";
}

/**
 * Можно ли оплатить эту позицию счётом (задание, § 2.1) — чистое правило, и его читают
 * оба места показа: блок цены и строка продавца в «Где купить». Вторая копия разошлась
 * бы с первой (урок BX).
 *
 * Три условия: у предприятия живая ссылка оплаты, у цены есть публичное число (у
 * договорной и «по запросу» платить пока нечего — слайс ER), и единица цены совпадает с
 * единицей ссылки. Не сошлось — кнопки «Купить» нет вовсе, остаётся прежнее «Оплатить»
 * без суммы (CP): кнопка, которую служба отвергнет, хуже её отсутствия (правило BI).
 */
/**
 * Совпадает ли единица цены с единицей ссылки оплаты — без вопроса о том, что продаётся.
 * Её читает шаг «Оплата» мастера (IT): у занятия онлайн-оплата идёт записью (FZ), и
 * спрашивать там «будет ли кнопка «Купить»» неверно.
 */
export function unitPayable(input: {
  currency: string;
  /** `null` — режим обычный (фиксированная цена). */
  priceMode?: string | null;
  payLink: { unit: string; coinSymbol?: string | null; hiddenAt: Date | null } | null | undefined;
}): boolean {
  const link = input.payLink;
  if (!link || link.hiddenAt !== null) return false;
  if (input.priceMode === "NEGOTIABLE" || input.priceMode === "ON_REQUEST") return false;
  const unit = offerUnit(input.currency);
  const shop = linkUnit(link);
  return Boolean(unit && shop && sameUnit(unit, shop));
}

/**
 * Занятие кнопкой «Купить» не оплачивается: заказ по позиции не занимает места, и
 * человек заплатил бы за занятие, на которое не записан. Его оплачивает запись (FZ) —
 * «Записаться и оплатить». Поле обязательное нарочно: забытый тип не должен тихо
 * рисовать кнопку у занятия (правило BE).
 */
export const BUY_BLOCKED_KINDS: readonly string[] = ["CLASS"];

export function buyable(input: Parameters<typeof unitPayable>[0] & { productKind: string | null }): boolean {
  if (input.productKind && BUY_BLOCKED_KINDS.includes(input.productKind)) return false;
  return unitPayable(input);
}
