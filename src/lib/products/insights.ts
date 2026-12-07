/**
 * Аналитика для производителя — чистые правила счёта (слайс EL, ТЗ WPP 12.8; спека
 * `docs/superpowers/specs/2026-12-07-wpp-producer-insights-design.md`).
 *
 * Почему функция, а не пять `groupBy`: одно правило счёта служит экрану и тесту (приём
 * сводки продаж CL). Три решения, которые нельзя трогать:
 *
 * - **Валюты не складываются** (CK, CL, EI): ни выручки, ни диапазона цен поверх валют.
 * - **Чужая выручка считается только с согласия продавца** (`shareSalesWithOwner`):
 *   свои продажи производитель видит всегда — это его касса, — а продажи
 *   несогласившегося не идут ни в строку, ни в итог. Складывать «всех» нельзя: при одном
 *   продавце общий итог и есть его тайна (прецеденты BC и CN).
 * - **Отмены из выручки молча не вычитаются** (дословно CL): стоят рядом своим числом, а
 *   «частота возвратов» ТЗ — это их доля, и названа она так, а не «возвраты»: возврата
 *   денег в проекте нет ни одного (CK).
 */

/** Потолок строк продаж за период; усечение называется вслух (правило BK). */
export const INSIGHTS_MAX_LINES = 5000;

export type InsightsLine = {
  companyId: string;
  currency: string;
  status: "COMPLETED" | "CANCELLED";
  saleId: string;
  qty: number;
  /** Фактическая выручка строки: цена × количество (витринная цена рядом не нужна). */
  amount: number;
};

export type InsightsOffer = {
  offerId: string;
  companyId: string;
  companyName: string;
  logoUrl: string | null;
  price: number;
  currency: string;
  unit: string;
  /** Публично ли предложение сейчас (`offerVisible`): пауза и четыре свёртки. */
  sellable: boolean;
  /** Страны продаж — заявление продавца (EG); пусто читается как страна предприятия. */
  countries: string[];
  /** Цены страновых условий (EI) — тоже публичные цены, и в диапазон они входят. */
  countryPrices: { currency: string; price: number }[];
  shareSalesWithOwner: boolean;
};

export type InsightsPlace = {
  companyId: string;
  pointId: string | null;
  name: string;
  city: string | null;
  countryCode: string | null;
};

export type InsightsReviewStat = {
  companyId: string;
  count: number;
  /** Средняя по звёздам; `null` недостижим — строка заводится только при count > 0. */
  avg: number;
};

export type CurrencySum = { currency: string; qty: number; revenue: number; receipts: number };

export type SellerInsight = {
  companyId: string;
  companyName: string;
  logoUrl: string | null;
  price: number;
  currency: string;
  unit: string;
  sellable: boolean;
  countries: string[];
  places: { name: string; city: string | null; countryCode: string | null; pointId: string | null }[];
  reviews: { count: number; avg: number } | null;
  /** Своё предприятие смотрящего: его числа видны всегда. */
  isSelf: boolean;
  sharesSales: boolean;
  /**
   * `null` означает «продавец не делится» — это не ноль продаж. Отличать обязательно:
   * ноль и «не знаем» — разные утверждения (правило BD о пустой ставке).
   */
  sales: { receipts: number; cancelled: number; byCurrency: CurrencySum[] } | null;
};

export type ProducerInsights = {
  sellers: SellerInsight[];
  /** Сколько продавцов всего и сколько из них делится продажами. */
  sellerCount: number;
  sharingCount: number;
  /** Итог — только по своим и согласившимся. */
  totals: { receipts: number; cancelled: number; byCurrency: CurrencySum[] };
  /** Доля отменённых чеков среди посчитанных; `null` — чеков не было вовсе. */
  cancelRate: number | null;
  /** Диапазон цен по валютам: витринные цены предложений плюс страновые условия. */
  priceRange: { currency: string; min: number; max: number }[];
  countries: string[];
  places: { name: string; city: string | null; countryCode: string | null }[];
  reviews: { count: number; avg: number | null; stars: Record<number, number> };
  truncated: boolean;
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function addToCurrency(map: Map<string, CurrencySum>, line: InsightsLine, receipts: Set<string>) {
  const row = map.get(line.currency) ?? { currency: line.currency, qty: 0, revenue: 0, receipts: 0 };
  // Отменённый чек ни в количество, ни в выручку, ни в число чеков не идёт: он стоит
  // рядом своим числом (дословно CL). Считать его здесь — значит разойтись с итогом.
  if (line.status === "COMPLETED") {
    row.qty = round2(row.qty + line.qty);
    row.revenue = round2(row.revenue + line.amount);
    receipts.add(`${line.currency}|${line.saleId}`);
  }
  map.set(line.currency, row);
}

function currencyRows(map: Map<string, CurrencySum>, receiptKeys: Set<string>): CurrencySum[] {
  for (const row of map.values()) {
    row.receipts = [...receiptKeys].filter((key) => key.startsWith(`${row.currency}|`)).length;
  }
  return [...map.values()].sort((a, b) => b.revenue - a.revenue || a.currency.localeCompare(b.currency));
}

export function aggregateProducerInsights(input: {
  offers: readonly InsightsOffer[];
  lines: readonly InsightsLine[];
  places: readonly InsightsPlace[];
  reviews: readonly InsightsReviewStat[];
  starCounts: Readonly<Record<number, number>>;
  /** Предприятия смотрящего: их числа видны без согласия. */
  selfCompanyIds: readonly string[];
  truncated: boolean;
}): ProducerInsights {
  const self = new Set(input.selfCompanyIds);

  // Предложение у предприятия на семью вариантов бывает не одно (модель и размер).
  // Строка продавца одна: производителю важен продавец, а не его строка цены.
  const byCompany = new Map<string, InsightsOffer[]>();
  for (const offer of input.offers) {
    const list = byCompany.get(offer.companyId) ?? [];
    list.push(offer);
    byCompany.set(offer.companyId, list);
  }

  const priceMap = new Map<string, { currency: string; min: number; max: number }>();
  const addPrice = (currency: string, price: number) => {
    const row = priceMap.get(currency) ?? { currency, min: price, max: price };
    row.min = Math.min(row.min, price);
    row.max = Math.max(row.max, price);
    priceMap.set(currency, row);
  };

  const reviewByCompany = new Map(input.reviews.map((r) => [r.companyId, r]));
  const placesByCompany = new Map<string, InsightsPlace[]>();
  for (const place of input.places) {
    const list = placesByCompany.get(place.companyId) ?? [];
    list.push(place);
    placesByCompany.set(place.companyId, list);
  }

  const linesByCompany = new Map<string, InsightsLine[]>();
  for (const line of input.lines) {
    const list = linesByCompany.get(line.companyId) ?? [];
    list.push(line);
    linesByCompany.set(line.companyId, list);
  }

  const sellers: SellerInsight[] = [];
  const totalMap = new Map<string, CurrencySum>();
  const totalReceipts = new Set<string>();
  let totalCompleted = 0;
  let totalCancelled = 0;
  let sharingCount = 0;

  for (const [companyId, offers] of byCompany) {
    const lead = offers.find((o) => o.sellable) ?? offers[0];
    for (const offer of offers) {
      // В диапазон идут только продаваемые сейчас цены: снятое предложение не обещание.
      if (!offer.sellable) continue;
      addPrice(offer.currency, offer.price);
      for (const term of offer.countryPrices) addPrice(term.currency, term.price);
    }

    const isSelf = self.has(companyId);
    const shares = offers.some((o) => o.shareSalesWithOwner);
    if (shares) sharingCount += 1;

    const own = linesByCompany.get(companyId) ?? [];
    let sales: SellerInsight["sales"] = null;
    if (isSelf || shares) {
      const map = new Map<string, CurrencySum>();
      const receipts = new Set<string>();
      const done = new Set<string>();
      const cancelled = new Set<string>();
      for (const line of own) {
        addToCurrency(map, line, receipts);
        (line.status === "COMPLETED" ? done : cancelled).add(line.saleId);
        addToCurrency(totalMap, line, totalReceipts);
      }
      sales = { receipts: done.size, cancelled: cancelled.size, byCurrency: currencyRows(map, receipts) };
      totalCompleted += done.size;
      totalCancelled += cancelled.size;
    }

    const review = reviewByCompany.get(companyId) ?? null;
    sellers.push({
      companyId,
      companyName: lead.companyName,
      logoUrl: lead.logoUrl,
      price: lead.price,
      currency: lead.currency,
      unit: lead.unit,
      sellable: offers.some((o) => o.sellable),
      countries: [...new Set(offers.flatMap((o) => o.countries))].sort(),
      places: (placesByCompany.get(companyId) ?? []).map((p) => ({
        name: p.name,
        city: p.city,
        countryCode: p.countryCode,
        pointId: p.pointId,
      })),
      reviews: review ? { count: review.count, avg: review.avg } : null,
      isSelf,
      sharesSales: shares,
      sales,
    });
  }

  // Порядок: сперва делящиеся продажами (о них есть что читать), дальше по цене.
  sellers.sort((a, b) => {
    const left = a.sales ? 1 : 0;
    const right = b.sales ? 1 : 0;
    if (left !== right) return right - left;
    return a.price - b.price || a.companyName.localeCompare(b.companyName);
  });

  const reviewCount = input.reviews.reduce((sum, r) => sum + r.count, 0);
  const starSum = Object.entries(input.starCounts).reduce((sum, [stars, n]) => sum + Number(stars) * n, 0);
  const starTotal = Object.values(input.starCounts).reduce((sum, n) => sum + n, 0);

  const countedReceipts = totalCompleted + totalCancelled;

  return {
    sellers,
    sellerCount: byCompany.size,
    sharingCount,
    totals: { receipts: totalCompleted, cancelled: totalCancelled, byCurrency: currencyRows(totalMap, totalReceipts) },
    cancelRate: countedReceipts > 0 ? Math.round((totalCancelled / countedReceipts) * 1000) / 10 : null,
    priceRange: [...priceMap.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
    countries: [...new Set(input.offers.filter((o) => o.sellable).flatMap((o) => o.countries))].sort(),
    places: [...new Map(input.places.map((p) => [`${p.name}|${p.city ?? ""}`, p])).values()]
      .map((p) => ({ name: p.name, city: p.city, countryCode: p.countryCode }))
      .sort((a, b) => (a.city ?? "").localeCompare(b.city ?? "") || a.name.localeCompare(b.name)),
    reviews: {
      count: reviewCount,
      avg: starTotal > 0 ? Math.round((starSum / starTotal) * 10) / 10 : null,
      stars: { ...input.starCounts },
    },
    truncated: input.truncated,
  };
}

/**
 * Кто вправе смотреть аналитику (ТЗ 12.8, последняя фраза: «продавец видит такую же
 * аналитику только по своему предложению»). Правило чистое, потому что экран без
 * серверной проверки не защита (дыра BA).
 *
 * У **опубликованного бесхозного** паспорта аналитики нет ни у кого, включая модератора
 * платформы: она не служит ни одному его решению, а право, за которым нет действия, —
 * обещание, а не доступ (правило BE; тот же разбор, которым DV и EF не дали бесхозному
 * паспорту хозяина).
 */
export function insightsActor(
  product: { publishedAt: Date | null; ownerCompanyId: string | null; createdByCompanyId: string | null },
  viewer: { companyId: string; hasOffer: boolean; canSeeProducts: boolean; canSeePricing: boolean },
): "OWNER" | "SELLER" | null {
  const steward = product.ownerCompanyId ?? (product.publishedAt ? null : product.createdByCompanyId);
  if (steward && steward === viewer.companyId && viewer.canSeeProducts) return "OWNER";
  if (viewer.hasOffer && (viewer.canSeePricing || viewer.canSeeProducts)) return "SELLER";
  return null;
}
