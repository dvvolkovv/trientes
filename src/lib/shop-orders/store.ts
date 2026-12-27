/**
 * Заказ оплаты позиции: работа с базой и разговор со службой (слайс FU).
 *
 * Правила «тот ли это счёт» и «пора ли спрашивать» живут в `rules.ts` и накрыты тестом;
 * здесь только запись, чтение и вести. Деление то же, что у ссылки оплаты (CP): правило
 * отдельно от Prisma, иначе его не проверить.
 */
import { createHash, randomBytes } from "node:crypto";
import { Prisma, type ShopOrderStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { readCurrentTerms } from "@/lib/terms/read";
import { SELLABLE_OFFER } from "@/lib/products/offers-rules";
import { VISIBLE_PRODUCT } from "@/lib/products/read";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import {
  INVOICE_ID,
  canRetry,
  isFinal,
  linkUnit,
  mapServiceStatus,
  offerUnit,
  sameUnit,
  shouldPoll,
  verifyInvoice,
  type AttachDenial,
  type OrderUnit,
  BUY_BLOCKED_KINDS,
} from "@/lib/shop-orders/rules";
import { fetchInvoice } from "@/lib/shop-orders/service";
import { effectiveTaxPercent } from "@/lib/tax/vat";

/** Сколько заказов в сутки можно завести с одного адреса: сторож, а не норма. */
export const DAILY_ORDERS_PER_IP = 40;
/** И сколько живых заказов держит один покупатель: больше — это уже не покупка. */
export const OPEN_ORDERS_PER_OWNER = 10;

export type CreateDenial =
  | "offer_unavailable"
  | "no_pay_link"
  | "unit_unsupported"
  | "price_not_public"
  | "needs_booking"
  | "needs_login"
  | "too_many";

export type CreateOutcome =
  | {
      ok: true;
      order: {
        number: string;
        linkId: string;
        amount: string;
        unit: OrderUnit;
        productName: string;
        companyName: string;
      };
    }
  | { ok: false; reason: CreateDenial };

/** Номер заказа: случайные 20 знаков без похожих букв — его диктуют и читают с экрана. */
const NUMBER_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function newOrderNumber(): string {
  const bytes = randomBytes(20);
  let out = "";
  for (const b of bytes) out += NUMBER_ALPHABET[b % NUMBER_ALPHABET.length];
  return out;
}

const hashIp = (ip: string | null): string | null =>
  ip ? createHash("sha256").update(`shop-order:${ip}`).digest("hex").slice(0, 32) : null;

/** Сумма в базу и наружу — строкой: числом с плавающей точкой её сравнивать нельзя. */
const money = (value: Prisma.Decimal): string => value.toFixed();

/**
 * Завести заказ. Цена, единица и номер ссылки берутся **здесь, из базы**, а не из тела
 * запроса: тот же `pl_…`, пришедший от браузера, игнорируется (задание, § 0).
 */
export async function createShopOrder(input: {
  productId: string;
  companyId: string;
  ownerKey: string;
  userId: string | null;
  ip: string | null;
  /**
   * Заказ ради записи на занятие (слайс FZ). Сумма берётся **снимком записи**, а не
   * нынешней ценой предложения: человек собрался платить ту, что ему назвали при записи.
   * Живой заказ у записи один (`classBookingId @unique`) — повторная попытка
   * возвращает тот же заказ, а новый черновик счёта берётся к нему (правило `canRetry`).
   */
  forBooking?: { id: string; amount: string; currency: string } | null;
}): Promise<CreateOutcome> {
  if (input.forBooking) {
    const existing = await prisma.shopOrder.findUnique({
      where: { classBookingId: input.forBooking.id },
      select: {
        number: true,
        linkId: true,
        amount: true,
        unit: true,
        currency: true,
        coinSymbol: true,
        status: true,
        product: { select: { name: true } },
        company: { select: { displayName: true, legalName: true } },
      },
    });
    if (existing) {
      const unit = storedUnit(existing);
      if (!unit) return { ok: false, reason: "unit_unsupported" };
      return {
        ok: true,
        order: {
          number: existing.number,
          linkId: existing.linkId,
          amount: money(existing.amount),
          unit,
          productName: existing.product.name,
          companyName: existing.company.displayName ?? existing.company.legalName,
        },
      };
    }
  }
  const offer = await prisma.productOffer.findFirst({
    where: {
      productId: input.productId,
      companyId: input.companyId,
      ...SELLABLE_OFFER,
      product: VISIBLE_PRODUCT,
      company: PUBLIC_COMPANY,
    },
    select: {
      id: true,
      price: true,
      currency: true,
      unit: true,
      priceMode: true,
      product: { select: { id: true, name: true, kind: true } },
      company: {
        select: {
          id: true,
          displayName: true,
          legalName: true,
          payLink: { select: { linkId: true, unit: true, coinSymbol: true, hiddenAt: true } },
        },
      },
    },
  });
  if (!offer) return { ok: false, reason: "offer_unavailable" };
  // Занятие платится записью (FZ): заказ без записи место не занимает.
  if (!input.forBooking && BUY_BLOCKED_KINDS.includes(offer.product.kind)) {
    return { ok: false, reason: "needs_booking" };
  }
  // Абонемент выпускается на покупателя (слайс JD): без входа его некуда положить, а код
  // активации гостю показать второй раз нечем — он есть только в момент выпуска.
  if (offer.product.kind === "PASS" && !input.userId) return { ok: false, reason: "needs_login" };

  const link = offer.company.payLink;
  if (!link || link.hiddenAt !== null) return { ok: false, reason: "no_pay_link" };

  // Цена без публичного числа (договорная, «по запросу» — слайс ER) оплате по позиции
  // не подлежит: платить нечего, пока она не согласована.
  if (offer.priceMode === "NEGOTIABLE" || offer.priceMode === "ON_REQUEST") {
    return { ok: false, reason: "price_not_public" };
  }

  // Валюта — та, в которой назван платёж: у записи это снимок, иначе цена предложения.
  const unit = offerUnit(input.forBooking?.currency ?? offer.currency);
  const shopUnit = linkUnit(link);
  if (!unit || !shopUnit || !sameUnit(unit, shopUnit)) return { ok: false, reason: "unit_unsupported" };

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const ipHash = hashIp(input.ip);
  // Счёт до работы (приём BC): предел не должен обходиться самой записью.
  const [byIp, openByOwner] = await Promise.all([
    ipHash ? prisma.shopOrder.count({ where: { ipHash, createdAt: { gte: since } } }) : Promise.resolve(0),
    prisma.shopOrder.count({
      where: { ownerKey: input.ownerKey, status: { in: ["AWAITING_INVOICE", "AWAITING_PAYMENT", "PROCESSING"] } },
    }),
  ]);
  if (byIp >= DAILY_ORDERS_PER_IP || openByOwner >= OPEN_ORDERS_PER_OWNER) {
    return { ok: false, reason: "too_many" };
  }

  // Версия правил продажи на момент покупки (слайс HC, ТЗ пункт 4: «версия
  // записывается в чек, старые покупки живут по своей»). Отдельного поля «галочку
  // ставили» нет: версия и есть след согласия (правило BI). Правил нет — версии нет,
  // и галочки на оплате тоже: обманок не заводим (правило BI).
  const terms = await readCurrentTerms(offer.company.id);

  const order = await prisma.shopOrder.create({
    data: {
      number: newOrderNumber(),
      termsVersion: terms?.version ?? null,
      companyId: offer.company.id,
      productId: offer.product.id,
      offerId: offer.id,
      linkId: link.linkId,
      classBookingId: input.forBooking?.id ?? null,
      amount: input.forBooking ? new Prisma.Decimal(input.forBooking.amount) : offer.price,
      unit: unit.kind === "usd" ? "usd" : unit.kind === "coin" ? "coin" : unit.currency,
      currency: unit.kind === "fiat" ? unit.currency : unit.kind === "usd" ? "USD" : null,
      coinSymbol: unit.kind === "coin" ? unit.symbol : null,
      ownerKey: input.ownerKey,
      createdByUserId: input.userId,
      ipHash,
    },
    select: { number: true, linkId: true, amount: true },
  });

  return {
    ok: true,
    order: {
      number: order.number,
      linkId: order.linkId,
      amount: money(order.amount),
      unit,
      productName: offer.product.name,
      companyName: offer.company.displayName ?? offer.company.legalName,
    },
  };
}

/** Единица заказа из записанных полей. */
export function storedUnit(order: { unit: string; currency: string | null; coinSymbol: string | null }): OrderUnit | null {
  if (order.unit === "usd") return { kind: "usd" };
  if (order.unit === "coin") return order.coinSymbol ? { kind: "coin", symbol: order.coinSymbol } : null;
  return linkUnit({ unit: order.unit, coinSymbol: order.coinSymbol });
}

export type AttachOutcome =
  | { ok: true; payUrl: string | null; status: ShopOrderStatus }
  | { ok: false; reason: AttachDenial | "not_found" | "bad_invoice" | "already_attached" | "service_silent" | "taken" };

/**
 * Привязать счёт к заказу (задание, § 2.4). Сервер **сам** спрашивает службу: номеру,
 * сумме и единице, пришедшим от браузера, веры нет.
 */
export async function attachInvoice(input: {
  number: string;
  invoice: string;
  ownerKey: string;
  fetchImpl?: typeof fetch;
}): Promise<AttachOutcome> {
  if (!INVOICE_ID.test(input.invoice)) return { ok: false, reason: "bad_invoice" };

  const order = await prisma.shopOrder.findFirst({
    where: { number: input.number, ownerKey: input.ownerKey },
    select: {
      id: true,
      linkId: true,
      amount: true,
      unit: true,
      currency: true,
      coinSymbol: true,
      invoice: true,
      status: true,
    },
  });
  if (!order) return { ok: false, reason: "not_found" };
  // Живой счёт заменять нельзя: у заказа не больше одного счёта (задание, § 2.4).
  if (order.invoice && !canRetry({ status: order.status })) return { ok: false, reason: "already_attached" };

  const unit = storedUnit(order);
  if (!unit) return { ok: false, reason: "unit_mismatch" };

  const read = await fetchInvoice(input.invoice, { fetchImpl: input.fetchImpl });
  if (read.kind !== "ok") return { ok: false, reason: read.kind === "missing" ? "bad_invoice" : "service_silent" };

  const verdict = verifyInvoice({ linkId: order.linkId, unit, amount: money(order.amount) }, read.facts);
  if (!verdict.ok) return { ok: false, reason: verdict.reason };

  const payUrl = payUrlFor(input.invoice);
  try {
    await prisma.shopOrder.update({
      where: { id: order.id },
      data: {
        invoice: input.invoice,
        payUrl,
        expiresAt: read.facts.expiresAt,
        version: read.facts.version,
        status: "AWAITING_PAYMENT",
        serviceStatus: read.facts.status,
        checkedAt: new Date(),
      },
    });
  } catch (e) {
    // Уникальный индекс: этот счёт уже привязан к другому заказу. Отказ по индексу, а
    // не по чтению — две одновременные привязки иначе прошли бы обе (задание, § 3.2).
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return { ok: false, reason: "taken" };
    }
    throw e;
  }
  return { ok: true, payUrl, status: "AWAITING_PAYMENT" };
}

/** Адрес страницы оплаты. Постоянный шаблон, номер уже проверен (правило `payHref`). */
export function payUrlFor(invoice: string): string {
  return `https://pay.trientes.com/pay/${invoice}`;
}

export type OrderView = {
  number: string;
  status: ShopOrderStatus;
  amount: string;
  unit: OrderUnit | null;
  productName: string;
  productSlug: string;
  companyId: string;
  companyName: string;
  payUrl: string | null;
  invoice: string | null;
  expiresAt: Date | null;
  paidAt: Date | null;
  createdAt: Date;
  /** Пора ли взять новый черновик: только по слову службы (`expired`). */
  canRetry: boolean;
  linkId: string;
  taxPercent: number | null;
};

/** Заказ глазами его владельца. Чужому — `null`, то есть 404 на странице (правило DH). */
export async function readOrder(number: string, ownerKey: string | null): Promise<OrderView | null> {
  if (!ownerKey) return null;
  const order = await prisma.shopOrder.findFirst({
    where: { number, ownerKey },
    select: {
      number: true,
      status: true,
      amount: true,
      unit: true,
      currency: true,
      coinSymbol: true,
      payUrl: true,
      invoice: true,
      expiresAt: true,
      paidAt: true,
      createdAt: true,
      linkId: true,
      product: { select: { name: true, slug: true } },
      company: { select: { id: true, displayName: true, legalName: true, taxRegime: true } },
      offerId: true,
    },
  });
  if (!order) return null;
  const offer = order.offerId
    ? await prisma.productOffer.findUnique({ where: { id: order.offerId }, select: { taxPercent: true } })
    : null;
  return {
    number: order.number,
    status: order.status,
    amount: money(order.amount),
    unit: storedUnit(order),
    productName: order.product.name,
    productSlug: order.product.slug,
    companyId: order.company.id,
    companyName: order.company.displayName ?? order.company.legalName,
    payUrl: order.payUrl,
    invoice: order.invoice,
    expiresAt: order.expiresAt,
    paidAt: order.paidAt,
    createdAt: order.createdAt,
    canRetry: canRetry({ status: order.status }),
    linkId: order.linkId,
    taxPercent: effectiveTaxPercent(
      offer?.taxPercent === null || offer?.taxPercent === undefined ? null : Number(offer.taxPercent),
      order.company.taxRegime,
    ),
  };
}

/**
 * Спросить службу о счёте и записать её слово.
 *
 * Молчание службы прежний статус **не стирает** (правило AB): «не знаем» и «не оплачен»
 * — разные вещи, и вторая стоила бы покупателю повторного платежа. Незнакомое слово
 * службы тоже не трогает статус, но штамп проверки ставится: проверка состоялась.
 */
export async function refreshOrder(
  order: {
    id: string;
    invoice: string | null;
    status: ShopOrderStatus;
    version: number | null;
    /** Запись на занятие, ради которой заведён заказ (слайс FZ). */
    classBookingId?: string | null;
    createdByUserId?: string | null;
  },
  opts: { wait?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<{ status: ShopOrderStatus; changed: boolean; silent: boolean }> {
  if (!order.invoice) return { status: order.status, changed: false, silent: false };
  const read = await fetchInvoice(order.invoice, {
    wait: opts.wait,
    version: order.version,
    fetchImpl: opts.fetchImpl,
  });
  if (read.kind !== "ok") {
    await prisma.shopOrder.update({ where: { id: order.id }, data: { checkedAt: new Date() } });
    return { status: order.status, changed: false, silent: true };
  }
  const next = mapServiceStatus(read.facts.status);
  const now = new Date();
  await prisma.shopOrder.update({
    where: { id: order.id },
    data: {
      checkedAt: now,
      serviceStatus: read.facts.status,
      version: read.facts.version ?? order.version,
      expiresAt: read.facts.expiresAt ?? undefined,
      ...(next && next !== order.status
        ? { status: next, ...(next === "PAID" ? { paidAt: now } : {}) }
        : {}),
    },
  });
  const changed = Boolean(next && next !== order.status);
  // Оплата записи на занятие (слайс FZ): чек рождается от подтверждения службы, а не от
  // нажатия человека. Сбой записи чека статус заказа не роняет — он уже подтверждён
  // службой, и переписывать её слово нашим сбоем нельзя (приём `ensureCase` в AN).
  if (changed && next === "PAID" && order.classBookingId) {
    try {
      const { recordClassPayment } = await import("@/lib/classes/pay-write");
      const coin = (read.facts.coinSymbol ?? "").trim().toUpperCase();
      // Монету называет служба, а не продавец. Не назвала — способ «иное» с запиской:
      // «карта» была бы нашей догадкой о том, чего мы не наблюдали.
      await recordClassPayment({
        bookingId: order.classBookingId,
        method: "ONLINE",
        payment: coin ? "CRYPTO" : "OTHER",
        payCoin: coin || null,
        actorUserId: null,
        serviceInvoice: read.facts.invoice,
        buyerUserId: order.createdByUserId ?? null,
      });
    } catch (e) {
      console.error("class_payment_on_paid_failed", order.id, e);
    }
  }
  // Оплаченный абонемент — это чек и выпуск (слайс JD). Рекомендацию в этом случае
  // засчитывает чек (`writeSale`), поэтому ниже её второй раз не считаем (правило BI).
  let passSale = false;
  if (changed && next === "PAID" && !order.classBookingId) {
    const kind = await prisma.shopOrder.findUnique({ where: { id: order.id }, select: { product: { select: { kind: true } } } });
    if (kind?.product.kind === "PASS") {
      passSale = true;
      try {
        const { recordPassOrderSale } = await import("@/lib/passes/order-sale");
        await recordPassOrderSale({
          orderId: order.id,
          serviceInvoice: read.facts.invoice,
          coinSymbol: read.facts.coinSymbol ?? null,
        });
      } catch (e) {
        console.error("pass_sale_on_paid_failed", order.id, e);
      }
    }
  }
  // Рекомендация, приведшая покупателя (слайс GI). Запись на занятие сюда не идёт: её
  // обещание засчитано в момент записи, а не оплаты — иначе одна покупка засчиталась бы
  // дважды (правило BI «у факта один автор»).
  if (changed && next === "PAID" && !order.classBookingId && !passSale) {
    try {
      const paid = await prisma.shopOrder.findUnique({
        where: { id: order.id },
        select: { companyId: true, productId: true, amount: true, unit: true, currency: true, createdByUserId: true },
      });
      if (paid?.createdByUserId) {
        const { attachReferralPurchase } = await import("@/lib/referrals/attach");
        // Единица счёта бывает монетой (`coin`) и долларом службы: в валюте покупки
        // число есть только у фиатной единицы, иначе обещание считается процентом.
        const fiat = paid.unit !== "coin" ? Number(paid.amount) : null;
        await attachReferralPurchase({
          buyerUserId: paid.createdByUserId,
          companyId: paid.companyId,
          kind: "ORDER",
          purchaseId: order.id,
          items: [
            {
              productId: paid.productId,
              amount: fiat,
              currency: paid.unit === "usd" ? "USD" : (paid.currency ?? null),
            },
          ],
        });
      }
    } catch (e) {
      console.error("referral_attach_on_order_failed", order.id, e);
    }
  }
  return { status: next ?? order.status, changed, silent: false };
}

/** Заказы, которым пора спросить службу (прогон воркера). */
export async function ordersToPoll(now: Date, take = 100) {
  const rows = await prisma.shopOrder.findMany({
    where: { invoice: { not: null }, status: { in: ["AWAITING_PAYMENT", "PROCESSING", "UNDERPAID"] } },
    select: {
      id: true,
      invoice: true,
      status: true,
      version: true,
      createdAt: true,
      checkedAt: true,
      expiresAt: true,
      classBookingId: true,
      createdByUserId: true,
    },
    orderBy: { checkedAt: { sort: "asc", nulls: "first" } },
    take,
  });
  return rows.filter((r) => shouldPoll(r, now));
}

/** Прогон: спросить службу обо всех заказах, которым пора. */
export async function runShopOrderSweep(
  opts: { now?: Date; fetchImpl?: typeof fetch } = {},
): Promise<{ checked: number; changed: number; silent: number }> {
  const now = opts.now ?? new Date();
  const rows = await ordersToPoll(now);
  let changed = 0;
  let silent = 0;
  for (const row of rows) {
    const r = await refreshOrder(row, { fetchImpl: opts.fetchImpl });
    if (r.changed) changed += 1;
    if (r.silent) silent += 1;
  }
  return { checked: rows.length, changed, silent };
}

export { isFinal };
