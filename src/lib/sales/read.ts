/**
 * Чтение для кассы и чеков. Правила — в `rules.ts`, здесь только выборка.
 */
import { prisma } from "@/lib/prisma";
import { SELLABLE_OFFER } from "@/lib/products/offers-rules";
import { effectiveCashback } from "@/lib/loyalty/rates";
import { readCompanyRates } from "@/lib/loyalty/read";
import { isService, type OfferedProduct } from "@/lib/sales/rules";
import { taxSummary, type TaxRegime } from "@/lib/tax/vat";
import { offerTermsFor } from "@/lib/products/country-terms";
import { availableStockWhere } from "@/lib/warehouse/lots";

/**
 * Что касса умеет продать: товар с живым предложением этого предприятия. Ставка
 * считается действующей (товар → категория → предприятие) один раз на весь список, а не
 * запросом на строку — тот же дефект, что слайс AD поймал на снимках монет.
 *
 * Остаток приходит по выбранной полке: кассиру надо видеть, сколько на ней лежит. У
 * услуги остатка нет вовсе, и это не ноль, а «не про неё».
 */
export type TillProduct = OfferedProduct & {
  /**
   * Условия по странам (ТЗ WPP 12.5, слайс EI). Касса продаёт по условиям **страны
   * полки**: иначе витрина обещает одну цену, а чек печатает другую (разбор BC
   * «витрина — обещание»).
   *
   * Полку кассир выбирает в браузере, а запись делает сервер той же функцией со
   * `warehouseId`, поэтому карта готовых чисел отдаётся сразу: ключ — код страны,
   * пустой ключ — условия самого предложения. Числа считает сервер (лестницу кэшбэка
   * BD в браузере не воспроизвести), а не вторая копия правила.
   */
  byCountry: Record<string, { price: number; currency: string; taxPercent: number | null; cashbackPercent: number | null }>;
  slug: string;
  stock: number | null;
  category: string;
  /** Тип позиции (DG): касса выпускает абонемент только у `PASS` (слайс DJ). */
  kind: string;
  offerId: string;
  passVisits: number | null;
  passValidDays: number | null;
  passAppliesToProductId: string | null;
};

export async function readTillProducts(
  companyId: string,
  warehouseId: string | null,
): Promise<TillProduct[]> {
  // Страна полки (слайс EI): по ней касса считает цену и ставку налога. Берётся у самой
  // полки — это поле у неё уже есть, — иначе у её точки, иначе у предприятия. Полки нет
  // (кассир её ещё не выбрал) — страна предприятия: экран пересчитает выбор сам.
  const place = warehouseId
    ? await prisma.warehouse.findFirst({
        where: { id: warehouseId, companyId },
        select: { countryCode: true, point: { select: { countryCode: true } } },
      })
    : null;
  const owner = await prisma.company.findUnique({
    where: { id: companyId },
    select: { countryCode: true, country: true },
  });
  const country =
    (place?.countryCode ?? place?.point?.countryCode ?? owner?.countryCode ?? owner?.country ?? "")
      .trim()
      .toUpperCase() || null;

  const [offers, rates] = await Promise.all([
    prisma.productOffer.findMany({
      where: {
        companyId,
        // Отозванную вещь продать нельзя — `recallHoldAt` держит предложение, пока отзыв
        // жив или пока продавец не подтвердил проверку партий (слайс DV).
        ...SELLABLE_OFFER,
        product: { deletedAt: null, mergedIntoId: null, suspendedAt: null },
      },
      orderBy: { product: { name: "asc" } },
      take: 400,
      select: {
        productId: true,
        price: true,
        currency: true,
        unit: true,
        cashbackPercent: true,
        taxPercent: true,
        id: true,
        passVisits: true,
        passValidDays: true,
        passAppliesToProductId: true,
        /** Учёт партий (слайс EY): включён — строка чека обязана назвать партию. */
        lotTracking: true,
        // Режим цены и ступени (слайс ER): касса продаёт по ступени набранного
        // количества, а у договорного режима требует цену рукой.
        priceMode: true,
        priceTiers: { select: { minQty: true, price: true, discountPercent: true } },
        // Живая акция продавца (слайс EU). Применяется **после** ступени, поэтому здесь
        // она только читается: порядок считает одно правило на кассу и на предпросмотр.
        offerPromos: {
          where: { stoppedAt: null, endsAt: { gt: new Date() } },
          orderBy: { createdAt: "desc" as const },
          take: 1,
          select: {
            id: true,
            discountPercent: true,
            cashbackPercent: true,
            bulkDeal: true,
            urgent: true,
            note: true,
            warehouseId: true,
            startsAt: true,
            endsAt: true,
            stoppedAt: true,
          },
        },
        countryTerms: {
          select: {
            country: true,
            price: true,
            currency: true,
            taxPercent: true,
            cashbackPercent: true,
            deliveryDays: true,
            deliveryNote: true,
            returnDays: true,
            returnPolicy: true,
          },
        },
        product: { select: { name: true, slug: true, category: true, kind: true } },
      },
    }),
    readCompanyRates(companyId),
  ]);
  if (offers.length === 0) return [];

  const balances = warehouseId
    ? await prisma.stockBalance.findMany({
        // Доступный остаток: просроченные партии в него не входят (слайс EY) — остаток,
        // который нельзя продать, наличием не является.
        where: { warehouseId, productId: { in: offers.map((o) => o.productId) }, ...availableStockWhere() },
        select: { productId: true, qty: true },
      })
    : [];
  const stock = new Map<string, number>();
  for (const b of balances) stock.set(b.productId, (stock.get(b.productId) ?? 0) + Number(b.qty));

  // Партии выбранной полки (слайс EY). Читает их **то же** чтение, что цены: иначе
  // разбор чека не знал бы партий вовсе и отвергал любую выбранную («этой партии нет на
  // этой полке») — ровно это поймал живой прогон EY.
  const lotsByProduct = warehouseId ? await readShelfLots(companyId, [warehouseId]) : {};
  const shelfLots = warehouseId ? (lotsByProduct[warehouseId] ?? {}) : {};

  return offers.map((o) => {
    const terms = o.countryTerms.map((t) => ({
      country: t.country,
      price: t.price === null ? null : Number(t.price),
      currency: t.currency,
      taxPercent: t.taxPercent === null ? null : Number(t.taxPercent),
      cashbackPercent: t.cashbackPercent === null ? null : Number(t.cashbackPercent),
      deliveryDays: t.deliveryDays,
      deliveryNote: t.deliveryNote,
      returnDays: t.returnDays,
      returnPolicy: t.returnPolicy,
      // Гарантию и возврат касса не показывает и из базы не читает: чек печатает цену,
      // налог и кэшбэк, а обещания продавца живут на карточке покупателя (слайс EJ).
      // Поля обязательны в типе нарочно — забытый `select` на витрине должен падать на
      // сборке, а не тихо показывать «гарантии нет».
      warrantyMonths: null,
      warrantyTerms: null,
    }));
    // Условия страны полки — той же чистой функцией, что читает витрина: вторая копия
    // правила разошлась бы с первой (урок BX).
    const effective = offerTermsFor({
      base: {
        price: Number(o.price),
        currency: o.currency,
        taxPercent: o.taxPercent === null ? null : Number(o.taxPercent),
        cashbackPercent: o.cashbackPercent === null ? null : Number(o.cashbackPercent),
        warrantyMonths: null,
        warrantyTerms: null,
        returnDays: null,
        returnPolicy: null,
      },
      terms,
      country,
    });
    const rateFor = (percent: number | null) =>
      effectiveCashback({
        offer: percent,
        category: rates.byCategory[o.product.category] ?? null,
        company: rates.base,
      })?.percent ?? null;
    const rate = { percent: rateFor(effective.cashbackPercent) };
    const base = {
      price: Number(o.price),
      currency: o.currency,
      taxPercent: o.taxPercent === null ? null : Number(o.taxPercent),
      cashbackPercent: o.cashbackPercent === null ? null : Number(o.cashbackPercent),
      warrantyMonths: null,
      warrantyTerms: null,
      returnDays: null,
      returnPolicy: null,
    };
    const byCountry: TillProduct["byCountry"] = {
      "": { price: base.price, currency: base.currency, taxPercent: base.taxPercent, cashbackPercent: rateFor(base.cashbackPercent) },
    };
    for (const row of terms) {
      const t = offerTermsFor({ base, terms, country: row.country });
      byCountry[row.country] = {
        price: t.price,
        currency: t.currency,
        taxPercent: t.taxPercent,
        cashbackPercent: rateFor(t.cashbackPercent),
      };
    }
    return {
      productId: o.productId,
      name: o.product.name,
      slug: o.product.slug,
      category: o.product.category,
      unit: o.unit,
      currency: effective.currency,
      listPrice: effective.price,
      cashbackPercent: rate?.percent ?? null,
      taxPercent: effective.taxPercent,
      stock: isService(o.unit) ? null : (stock.get(o.productId) ?? 0),
      kind: o.product.kind,
      priceMode: o.priceMode,
      priceTiers: o.priceTiers.map((t) => ({
        minQty: Number(t.minQty),
        price: t.price === null ? null : Number(t.price),
        discountPercent: t.discountPercent === null ? null : Number(t.discountPercent),
      })),
      // Акция продавца (слайс EU): строка как есть плюс действующая ставка кэшбэка при
      // ней — лестницу BD считает чтение, у него есть ставки категории и предприятия.
      sale: o.offerPromos[0]
        ? {
            id: o.offerPromos[0].id,
            discountPercent:
              o.offerPromos[0].discountPercent === null ? null : Number(o.offerPromos[0].discountPercent),
            cashbackPercent:
              o.offerPromos[0].cashbackPercent === null ? null : Number(o.offerPromos[0].cashbackPercent),
            bulkDeal: o.offerPromos[0].bulkDeal,
            urgent: o.offerPromos[0].urgent,
            note: o.offerPromos[0].note,
            warehouseId: o.offerPromos[0].warehouseId,
            startsAt: o.offerPromos[0].startsAt,
            endsAt: o.offerPromos[0].endsAt,
            stoppedAt: o.offerPromos[0].stoppedAt,
          }
        : null,
      saleCashbackPercent:
        o.offerPromos[0] && o.offerPromos[0].cashbackPercent !== null
          ? rateFor(Number(o.offerPromos[0].cashbackPercent))
          : null,
      offerId: o.id,
      passVisits: o.passVisits,
      passValidDays: o.passValidDays,
      passAppliesToProductId: o.passAppliesToProductId,
      lotTracking: o.lotTracking,
      lots: (shelfLots[o.productId] ?? []).map((l) => ({
        lotId: l.lotId,
        code: l.code,
        expiresAt: l.expiresAt,
        qty: l.qty,
        // Отозванная партия кассе видна и отключена со своими словами: «просрочена» и
        // «отозвана производителем» — разные вещи (правило BG). Поле то же, что читает
        // `lotState` на сервере: иначе браузер отключал бы, а проверка пропускала.
        recallId: l.recallId,
      })),
      byCountry,
    };
  });
}

/**
 * Остатки по полкам: касса показывает число той полки, которую выбрал кассир. Числа
 * нельзя снять по одной полке заранее — полку выбирают в браузере, а «0 на полке» у
 * товара, который на ней лежит, — это ложь на экране.
 */
export async function readShelfStock(
  companyId: string,
  shelfIds: readonly string[],
): Promise<Record<string, Record<string, number>>> {
  if (shelfIds.length === 0) return {};
  const rows = await prisma.stockBalance.findMany({
    where: {
      warehouseId: { in: [...shelfIds] },
      product: { offers: { some: { companyId, status: "ACTIVE" } } },
      // Просроченные партии не продаются, значит и в число на полке не идут (слайс EY).
      ...availableStockWhere(),
    },
    select: { warehouseId: true, productId: true, qty: true },
  });
  const out: Record<string, Record<string, number>> = {};
  for (const r of rows) {
    out[r.warehouseId] ??= {};
    // Строк по товару столько, сколько партий: число полки — их сумма.
    out[r.warehouseId][r.productId] = (out[r.warehouseId][r.productId] ?? 0) + Number(r.qty);
  }
  return out;
}

/**
 * Партии товаров на полках кассы (слайс EY): код, срок и остаток **именно этой партии**.
 * Строка чека — одна партия, поэтому кассир выбирает её, а не получает сумму по складу;
 * просроченные отдаются тоже и помечены сроком — продавец должен видеть, что они есть,
 * и списать их, а не удивляться пропавшему остатку.
 */
export async function readShelfLots(
  companyId: string,
  shelfIds: readonly string[],
): Promise<
  Record<string, Record<string, { lotId: string; code: string; expiresAt: Date | null; qty: number; recallId: string | null }[]>>
> {
  if (shelfIds.length === 0) return {};
  // stock-all: просроченные партии кассе отдаются тоже и помечены сроком — продавец
  // должен видеть, что они есть, и списать их, а не удивляться пропавшему остатку.
  // Продать их не даст `validateSale`.
  const rows = await prisma.stockBalance.findMany({
    where: {
      warehouseId: { in: [...shelfIds] },
      lotId: { not: null },
      qty: { gt: 0 },
      product: { offers: { some: { companyId, status: "ACTIVE" } } },
    },
    orderBy: { expiresAt: "asc" },
    select: {
      warehouseId: true,
      productId: true,
      qty: true,
      lot: { select: { id: true, code: true, expiresAt: true, recallId: true } },
    },
    take: 2000,
  });
  const out: Record<
    string,
    Record<string, { lotId: string; code: string; expiresAt: Date | null; qty: number; recallId: string | null }[]>
  > = {};
  for (const r of rows) {
    if (!r.lot) continue;
    out[r.warehouseId] ??= {};
    out[r.warehouseId][r.productId] ??= [];
    out[r.warehouseId][r.productId].push({
      lotId: r.lot.id,
      code: r.lot.code,
      expiresAt: r.lot.expiresAt,
      recallId: r.lot.recallId,
      qty: Number(r.qty),
    });
  }
  return out;
}

export type ReceiptLine = {
  name: string;
  unit: string;
  qty: number;
  listPrice: number;
  price: number;
  cashbackPercent: number | null;
  cashbackAmount: number;
  /** Снимок налога строки (слайс DR); `null` — ставки не было или продавец не плательщик. */
  taxPercent: number | null;
  taxAmount: number;
  productSlug: string | null;
  /**
   * Партия и её срок снимком (слайс EY). Печатаются и продавцу, и покупателю: при отзыве
   * партии человек с чеком в руках должен понять, его ли это партия — иначе оповещение
   * «партии L-SOON и L-FAR отозваны» ему ничего не говорит.
   */
  lotCode: string | null;
  lotExpiresAt: Date | null;
};

export type Receipt = {
  id: string;
  number: number;
  createdAt: Date;
  currency: string;
  listTotal: number;
  total: number;
  discount: number;
  cashbackTotal: number;
  /** Налог чека (слайс DR): сумма, база, режим продавца на день продажи и его номер. */
  taxTotal: number;
  net: number;
  taxRegime: TaxRegime;
  taxNumber: string | null;
  /** Разбивка по ставкам — её требует документ с НДС в ЕС; считается из строк. */
  taxByRate: { percent: number; gross: number; net: number; tax: number }[];
  payment: "CASH" | "CARD" | "TRANSFER" | "CRYPTO" | "OTHER" | "CERTIFICATE";
  payCoin: string | null;
  payRate: number | null;
  payCoinAmount: number | null;
  /** Слайс CR: видны **только продавцу** — ссылка на чек это предъявитель, и адрес
   * получения в ней стал бы известен любому, кто её держит. */
  payAddress: string | null;
  payTxHash: string | null;
  payNote: string | null;
  /** Счёт службы оплаты, подтвердившей платёж (слайс FZ). */
  serviceInvoice: string | null;
  /** Часть чека, погашенная подарочным сертификатом (слайс IU). */
  certificate: { number: number; amount: number; reversed: boolean } | null;
  status: "COMPLETED" | "CANCELLED";
  cancelledAt: Date | null;
  cancelReason: string | null;
  note: string | null;
  warehouseName: string | null;
  pointName: string | null;
  pointId: string | null;
  sellerName: string;
  sellerId: string;
  sellerLogoUrl: string | null;
  cashierName: string | null;
  buyerUserId: string | null;
  buyerClaimedAt: Date | null;
  lines: ReceiptLine[];
};

const RECEIPT_SELECT = {
  id: true,
  number: true,
  createdAt: true,
  currency: true,
  listTotal: true,
  total: true,
  cashbackTotal: true,
  taxTotal: true,
  taxRegime: true,
  taxNumber: true,
  payment: true,
  payCoin: true,
  payRate: true,
  payCoinAmount: true,
  payAddress: true,
  payTxHash: true,
  payNote: true,
  serviceInvoice: true,
  certificateRedemption: { select: { amount: true, reversedAt: true, certificate: { select: { number: true } } } },
  status: true,
  cancelledAt: true,
  cancelReason: true,
  note: true,
  buyerUserId: true,
  buyerClaimedAt: true,
  warehouse: { select: { name: true } },
  point: { select: { id: true, name: true } },
  company: { select: { id: true, displayName: true, logoUrl: true } },
  createdBy: { select: { name: true, username: true } },
  lines: {
    select: {
      name: true,
      unit: true,
      qty: true,
      listPrice: true,
      price: true,
      cashbackPercent: true,
      cashbackAmount: true,
      taxPercent: true,
      taxAmount: true,
      lotCode: true,
      lotExpiresAt: true,
      product: { select: { slug: true } },
    },
  },
} as const;

type Row = {
  id: string;
  number: number;
  createdAt: Date;
  currency: string;
  listTotal: unknown;
  total: unknown;
  cashbackTotal: unknown;
  taxTotal: unknown;
  taxRegime: TaxRegime;
  taxNumber: string | null;
  payment: "CASH" | "CARD" | "TRANSFER" | "CRYPTO" | "OTHER" | "CERTIFICATE";
  payCoin: string | null;
  payRate: unknown;
  payCoinAmount: unknown;
  payAddress: string | null;
  payTxHash: string | null;
  payNote: string | null;
  serviceInvoice: string | null;
  certificateRedemption: { amount: unknown; reversedAt: Date | null; certificate: { number: number } } | null;
  status: "COMPLETED" | "CANCELLED";
  cancelledAt: Date | null;
  cancelReason: string | null;
  note: string | null;
  buyerUserId: string | null;
  buyerClaimedAt: Date | null;
  warehouse: { name: string } | null;
  point: { id: string; name: string } | null;
  company: { id: string; displayName: string; logoUrl: string | null };
  createdBy: { name: string | null; username: string | null } | null;
  lines: {
    name: string;
    unit: string;
    qty: unknown;
    listPrice: unknown;
    price: unknown;
    cashbackPercent: unknown;
    cashbackAmount: unknown;
    taxPercent: unknown;
    taxAmount: unknown;
    lotCode: string | null;
    lotExpiresAt: Date | null;
    product: { slug: string } | null;
  }[];
};

function shape(row: Row): Receipt {
  const listTotal = Number(row.listTotal);
  const total = Number(row.total);
  const taxTotal = Number(row.taxTotal);
  return {
    id: row.id,
    number: row.number,
    createdAt: row.createdAt,
    currency: row.currency,
    listTotal,
    total,
    // Скидка выводится, а не хранится: третье число разошлось бы с первыми двумя.
    discount: Math.round((listTotal - total) * 100) / 100,
    cashbackTotal: Number(row.cashbackTotal),
    taxTotal,
    net: Math.round((total - taxTotal) * 100) / 100,
    taxRegime: row.taxRegime,
    taxNumber: row.taxNumber,
    // Разбивка собирается из снимков строк, а не считается заново по сегодняшним
    // ставкам: чек неизменяем (правило CK).
    taxByRate: taxSummary(
      row.lines.map((l) => ({
        sum: Math.round(Number(l.price) * Number(l.qty) * 100) / 100,
        taxPercent: l.taxPercent === null ? null : Number(l.taxPercent),
      })),
      row.taxRegime,
    ).byRate,
    payment: row.payment,
    payCoin: row.payCoin,
    payRate: row.payRate === null ? null : Number(row.payRate),
    payCoinAmount: row.payCoinAmount === null ? null : Number(row.payCoinAmount),
    payAddress: row.payAddress,
    payTxHash: row.payTxHash,
    payNote: row.payNote,
    serviceInvoice: row.serviceInvoice,
    certificate: row.certificateRedemption
      ? {
          number: row.certificateRedemption.certificate.number,
          amount: Number(row.certificateRedemption.amount),
          reversed: Boolean(row.certificateRedemption.reversedAt),
        }
      : null,
    status: row.status,
    cancelledAt: row.cancelledAt,
    cancelReason: row.cancelReason,
    note: row.note,
    warehouseName: row.warehouse?.name ?? null,
    pointName: row.point?.name ?? null,
    pointId: row.point?.id ?? null,
    sellerName: row.company.displayName,
    sellerId: row.company.id,
    sellerLogoUrl: row.company.logoUrl,
    cashierName: row.createdBy?.name ?? row.createdBy?.username ?? null,
    buyerUserId: row.buyerUserId,
    buyerClaimedAt: row.buyerClaimedAt,
    lines: row.lines.map((l) => ({
      name: l.name,
      unit: l.unit,
      qty: Number(l.qty),
      listPrice: Number(l.listPrice),
      price: Number(l.price),
      cashbackPercent: l.cashbackPercent === null ? null : Number(l.cashbackPercent),
      cashbackAmount: Number(l.cashbackAmount),
      taxPercent: l.taxPercent === null ? null : Number(l.taxPercent),
      taxAmount: Number(l.taxAmount),
      productSlug: l.product?.slug ?? null,
      lotCode: l.lotCode,
      lotExpiresAt: l.lotExpiresAt,
    })),
  };
}

export async function readSale(companyId: string, saleId: string): Promise<Receipt | null> {
  const row = await prisma.sale.findFirst({ where: { id: saleId, companyId }, select: RECEIPT_SELECT });
  return row ? shape(row as unknown as Row) : null;
}

/** Чек по ссылке-предъявителю: ищем по sha256, самого токена в базе нет. */
export async function readSaleByTokenHash(hash: string): Promise<Receipt | null> {
  const row = await prisma.sale.findUnique({ where: { receiptTokenHash: hash }, select: RECEIPT_SELECT });
  return row ? shape(row as unknown as Row) : null;
}

/** Свой чек глазами покупателя: право — в самой записи (`buyerUserId`). */
export async function readBuyerSale(userId: string, saleId: string): Promise<Receipt | null> {
  const row = await prisma.sale.findFirst({ where: { id: saleId, buyerUserId: userId }, select: RECEIPT_SELECT });
  return row ? shape(row as unknown as Row) : null;
}

export type SaleRow = {
  id: string;
  number: number;
  createdAt: Date;
  currency: string;
  total: number;
  cashbackTotal: number;
  payment: "CASH" | "CARD" | "TRANSFER" | "CRYPTO" | "OTHER" | "CERTIFICATE";
  status: "COMPLETED" | "CANCELLED";
  lineCount: number;
  pointName: string | null;
  buyerClaimed: boolean;
  sellerName: string;
  sellerId: string;
};

/** Чеки предприятия. Участок сотрудника сужает список по точке полки (правило BE). */
export async function readSales(
  companyId: string,
  opts: { scope?: readonly string[]; take?: number } = {},
): Promise<SaleRow[]> {
  const scope = opts.scope ?? [];
  const rows = await prisma.sale.findMany({
    where: { companyId, ...(scope.length > 0 ? { pointId: { in: [...scope] } } : {}) },
    orderBy: { createdAt: "desc" },
    take: opts.take ?? 50,
    select: {
      id: true,
      number: true,
      createdAt: true,
      currency: true,
      total: true,
      cashbackTotal: true,
      payment: true,
      status: true,
      buyerUserId: true,
      point: { select: { name: true } },
      company: { select: { id: true, displayName: true } },
      _count: { select: { lines: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    createdAt: r.createdAt,
    currency: r.currency,
    total: Number(r.total),
    cashbackTotal: Number(r.cashbackTotal),
    payment: r.payment,
    status: r.status,
    lineCount: r._count.lines,
    pointName: r.point?.name ?? null,
    buyerClaimed: Boolean(r.buyerUserId),
    sellerName: r.company.displayName,
    sellerId: r.company.id,
  }));
}

/** Свои чеки покупателя — те, что он сам привязал, перейдя по ссылке. */
export async function readBuyerReceipts(userId: string, take = 100): Promise<SaleRow[]> {
  const rows = await prisma.sale.findMany({
    where: { buyerUserId: userId },
    orderBy: { createdAt: "desc" },
    take,
    select: {
      id: true,
      number: true,
      createdAt: true,
      currency: true,
      total: true,
      cashbackTotal: true,
      payment: true,
      status: true,
      buyerUserId: true,
      point: { select: { name: true } },
      company: { select: { id: true, displayName: true } },
      _count: { select: { lines: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    createdAt: r.createdAt,
    currency: r.currency,
    total: Number(r.total),
    cashbackTotal: Number(r.cashbackTotal),
    payment: r.payment,
    status: r.status,
    lineCount: r._count.lines,
    pointName: r.point?.name ?? null,
    buyerClaimed: true,
    sellerName: r.company.displayName,
    sellerId: r.company.id,
  }));
}

export function countBuyerReceipts(userId: string): Promise<number> {
  return prisma.sale.count({ where: { buyerUserId: userId } });
}
