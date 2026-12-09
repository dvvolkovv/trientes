/**
 * Выборка аналитики производителя (слайс EL, ТЗ WPP 12.8). Счёт — чистая
 * `aggregateProducerInsights` в `insights.ts`, здесь только чтение.
 *
 * Семья вариантов считается вместе (DT): у модели — она и её варианты, у варианта —
 * только он. Производителю важна модель целиком, а разбивка по размерам уже видна в
 * строках продаж.
 */
import { prisma } from "@/lib/prisma";
import { offerVisible } from "@/lib/products/offers-rules";
import { effectiveSellCountries } from "@/lib/export-control/rules";
import { availableStockWhere } from "@/lib/warehouse/lots";
import {
  INSIGHTS_MAX_LINES,
  aggregateProducerInsights,
  type InsightsLine,
  type InsightsOffer,
  type InsightsPlace,
  type InsightsReviewStat,
  type ProducerInsights,
} from "@/lib/products/insights";

const num = (value: unknown): number => (value === null || value === undefined ? 0 : Number(value));

export async function familyProductIds(product: { id: string; parentId: string | null }): Promise<string[]> {
  if (product.parentId) return [product.id];
  const variants = await prisma.product.findMany({ where: { parentId: product.id }, select: { id: true } });
  return [product.id, ...variants.map((v) => v.id)];
}

export async function readProducerInsights(opts: {
  productIds: readonly string[];
  /** Предприятия смотрящего — их продажи видны без согласия (это его касса). */
  selfCompanyIds: readonly string[];
  /** Продавец видит только себя: выборка сужается, а не фильтруется на экране. */
  onlyCompanyId?: string | null;
  from: Date;
  to: Date;
}): Promise<ProducerInsights> {
  const ids = [...opts.productIds];
  const companyFilter = opts.onlyCompanyId ? { companyId: opts.onlyCompanyId } : {};

  const [offers, shelves, lines, reviewRows, starRows] = await Promise.all([
    prisma.productOffer.findMany({
      where: { productId: { in: ids }, ...companyFilter },
      select: {
        id: true,
        companyId: true,
        price: true,
        currency: true,
        unit: true,
        status: true,
        recallHoldAt: true,
        accessRevokedAt: true,
        exportHoldAt: true,
        licenseHoldAt: true,
        sellCountries: true,
        shareSalesWithOwner: true,
        countryTerms: { select: { currency: true, price: true } },
        company: {
          select: {
            displayName: true,
            logoUrl: true,
            countryCode: true,
            country: true,
            status: true,
            suspendedAt: true,
            deletedAt: true,
          },
        },
        product: {
          select: { publishedAt: true, suspendedAt: true, deletedAt: true, mergedIntoId: true },
        },
      },
    }),
    prisma.stockBalance.findMany({
      where: {
        productId: { in: ids },
        qty: { gt: 0 },
        // Просроченная партия в «где продаётся» не идёт: её не продают (слайс EY).
        ...availableStockWhere(),
        warehouse: { kind: "SHELF", archivedAt: null, ...companyFilter },
      },
      select: {
        warehouse: {
          select: {
            companyId: true,
            name: true,
            countryCode: true,
            point: { select: { id: true, city: true, countryCode: true } },
          },
        },
      },
    }),
    prisma.saleLine.findMany({
      where: { productId: { in: ids }, sale: { createdAt: { gte: opts.from, lt: opts.to }, ...companyFilter } },
      select: {
        qty: true,
        price: true,
        sale: { select: { id: true, companyId: true, currency: true, status: true } },
      },
      take: INSIGHTS_MAX_LINES + 1,
    }),
    // Скрытый сотрудником отзыв (DM) в числа не идёт: его слов на экране нет.
    prisma.productReview.groupBy({
      by: ["companyId"],
      where: { productId: { in: ids }, hiddenAt: null, ...companyFilter },
      _count: { _all: true },
      _avg: { stars: true },
    }),
    prisma.productReview.groupBy({
      by: ["stars"],
      where: { productId: { in: ids }, hiddenAt: null, ...companyFilter },
      _count: { _all: true },
    }),
  ]);

  const offerRows: InsightsOffer[] = offers.map((o) => ({
    offerId: o.id,
    companyId: o.companyId,
    companyName: o.company.displayName,
    logoUrl: o.company.logoUrl,
    price: num(o.price),
    currency: o.currency,
    unit: o.unit,
    sellable: offerVisible(
      {
        status: o.status,
        recallHoldAt: o.recallHoldAt,
        accessRevokedAt: o.accessRevokedAt,
        exportHoldAt: o.exportHoldAt,
        licenseHoldAt: o.licenseHoldAt,
      },
      o.company,
      o.product,
    ),
    countries: effectiveSellCountries({ sellCountries: o.sellCountries }, o.company),
    countryPrices: o.countryTerms
      .filter((t): t is { currency: string; price: typeof t.price } => t.price !== null && t.currency !== null)
      .map((t) => ({ currency: t.currency, price: num(t.price) })),
    shareSalesWithOwner: o.shareSalesWithOwner,
  }));

  const places: InsightsPlace[] = shelves.map((s) => ({
    companyId: s.warehouse.companyId,
    pointId: s.warehouse.point?.id ?? null,
    name: s.warehouse.name,
    city: s.warehouse.point?.city ?? null,
    countryCode: s.warehouse.point?.countryCode ?? s.warehouse.countryCode ?? null,
  }));

  const truncated = lines.length > INSIGHTS_MAX_LINES;
  const lineRows: InsightsLine[] = lines.slice(0, INSIGHTS_MAX_LINES).map((l) => ({
    companyId: l.sale.companyId,
    currency: l.sale.currency,
    status: l.sale.status,
    saleId: l.sale.id,
    qty: num(l.qty),
    amount: Math.round(num(l.qty) * num(l.price) * 100) / 100,
  }));

  const reviews: InsightsReviewStat[] = reviewRows.map((r) => ({
    companyId: r.companyId,
    count: r._count._all,
    avg: Math.round(num(r._avg.stars) * 10) / 10,
  }));
  const starCounts: Record<number, number> = {};
  for (const row of starRows) starCounts[row.stars] = row._count._all;

  return aggregateProducerInsights({
    offers: offerRows,
    lines: lineRows,
    places,
    reviews,
    starCounts,
    selfCompanyIds: opts.selfCompanyIds,
    truncated,
  });
}
