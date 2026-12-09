/**
 * Чтение акций продавца по предложениям (ТЗ WPP 25), слайс EU.
 *
 * Пределы акции берутся из **двух** цепочек политик — производителя (политика самого
 * паспорта, ТЗ 25.1 «пределы задаёт производитель») и продавца (его собственная политика,
 * ES), — и берётся пересечение: иначе либо продавец обходил бы предел производителя, либо
 * производитель снимал бы ограничение, поставленное владельцем магазина своему
 * маркетологу.
 */
import { prisma } from "@/lib/prisma";
import { readPolicyRows } from "@/lib/policies/read";
import { policyForLimits } from "@/lib/policies/resolve";
import { readSettings, saleLimits, strictestSaleLimits, type SaleLimits } from "@/lib/policies/settings";
import { SALE_STALE_DAYS, isStaleStock, saleState, type SalePromoRow, type SaleState } from "@/lib/promos/offer-sale";
import { availableStockWhere } from "@/lib/warehouse/lots";

const SALE_SELECT = {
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
} as const;

function toRow(r: {
  id: string;
  discountPercent: unknown;
  cashbackPercent: unknown;
  bulkDeal: boolean;
  urgent: boolean;
  note: string | null;
  warehouseId: string | null;
  startsAt: Date;
  endsAt: Date;
  stoppedAt: Date | null;
}): SalePromoRow {
  return {
    id: r.id,
    discountPercent: r.discountPercent === null ? null : Number(r.discountPercent),
    cashbackPercent: r.cashbackPercent === null ? null : Number(r.cashbackPercent),
    bulkDeal: r.bulkDeal,
    urgent: r.urgent,
    note: r.note,
    warehouseId: r.warehouseId,
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    stoppedAt: r.stoppedAt,
  };
}

/** Пределы акции для пары «продавец × паспорт». */
export async function readSaleLimits(productId: string, sellerCompanyId: string): Promise<SaleLimits> {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { category: true, policy: { select: { settings: true } } },
  });
  // Политика паспорта принадлежит его стюарду, и читается она **любая** (в отличие от
  // наследования умолчаний ES, где чужая политика в цепочку не входит): здесь это предел
  // производителя для всех продавцов, а не умолчание для одного.
  const owner = saleLimits(product?.policy ? readSettings(product.policy.settings) : null);
  const own = saleLimits(policyForLimits(await readPolicyRows(sellerCompanyId), product?.category ?? null).settings);
  return strictestSaleLimits(owner, own);
}

export type SaleListRow = SalePromoRow & {
  state: SaleState;
  productId: string;
  productName: string;
  productSlug: string;
  placeName: string | null;
  /** Сколько продано по этой акции (ТЗ 25.3): число строк чеков и их сумма. */
  soldLines: number;
  soldTotal: number;
  currency: string;
};

/**
 * Акции предприятия: живые первыми, дальше по убыванию срока. Прошедшие не удаляются —
 * по ним читается, что и почему уценялось (ТЗ 25.3 «все акции фиксируются в журнале»).
 */
export async function readCompanySales(companyId: string, limit = 50): Promise<SaleListRow[]> {
  const rows = await prisma.offerPromo.findMany({
    where: { companyId },
    orderBy: [{ endsAt: "desc" }],
    take: limit,
    select: {
      ...SALE_SELECT,
      productId: true,
      product: { select: { name: true, slug: true } },
      warehouse: { select: { name: true, point: { select: { name: true } } } },
      offer: { select: { currency: true } },
      saleLines: { select: { price: true, qty: true } },
    },
  });
  const now = new Date();
  return rows.map((r) => {
    const sold = r.saleLines.reduce((sum, l) => sum + Number(l.price) * Number(l.qty), 0);
    return {
      ...toRow(r),
      state: saleState(r, now),
      productId: r.productId,
      productName: r.product.name,
      productSlug: r.product.slug,
      placeName: r.warehouse ? (r.warehouse.point?.name ?? r.warehouse.name) : null,
      soldLines: r.saleLines.length,
      soldTotal: Math.round(sold * 100) / 100,
      currency: r.offer.currency,
    };
  });
}

/** Живая акция этого продавца по этому паспорту — её показывает форма предложения. */
export async function readLiveSale(companyId: string, productId: string): Promise<SalePromoRow | null> {
  const row = await prisma.offerPromo.findFirst({
    where: { companyId, productId, stoppedAt: null, endsAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: SALE_SELECT,
  });
  return row ? toRow(row) : null;
}

export type StaleOffer = {
  productId: string;
  productName: string;
  productSlug: string;
  lastSaleAt: Date | null;
};

/**
 * Подсказка «залежалось» (ТЗ 25.1: «CRM отмечает партии, у которых нет продаж, и
 * предлагает акцию»). Срока годности в данных нет ни одной колонкой (решения BC и DV),
 * поэтому считаем по тому, что есть: остаток на полке лежит, а продаж не было.
 *
 * Рассчитанного размера скидки не предлагаем — это было бы наше число в чужом обещании
 * (правило BD).
 */
export async function readStaleOffers(companyId: string, limit = 20): Promise<StaleOffer[]> {
  const balances = await prisma.stockBalance.findMany({
    where: { warehouse: { companyId, kind: "SHELF", archivedAt: null }, qty: { gt: 0 }, ...availableStockWhere() },
    select: { productId: true, product: { select: { name: true, slug: true } } },
    take: 400,
  });
  if (balances.length === 0) return [];
  const byProduct = new Map(balances.map((b) => [b.productId, b.product]));
  const ids = [...byProduct.keys()];

  // Последняя продажа по каждому товару — одним запросом, а не запросом на строку
  // (дефект производительности AD).
  const lastSales = await prisma.saleLine.groupBy({
    by: ["productId"],
    where: { productId: { in: ids }, sale: { companyId, status: "COMPLETED" } },
    _max: { id: true },
  });
  const saleDates = new Map<string, Date>();
  if (lastSales.length > 0) {
    const rows = await prisma.saleLine.findMany({
      where: { id: { in: lastSales.map((l) => l._max.id!).filter(Boolean) } },
      select: { productId: true, sale: { select: { createdAt: true } } },
    });
    for (const r of rows) if (r.productId) saleDates.set(r.productId, r.sale.createdAt);
  }

  // Товар, по которому акция уже идёт, в подсказке не нужен: продавец её уже объявил.
  const live = await prisma.offerPromo.findMany({
    where: { companyId, productId: { in: ids }, stoppedAt: null, endsAt: { gt: new Date() } },
    select: { productId: true },
  });
  const running = new Set(live.map((l) => l.productId));

  const now = new Date();
  const out: StaleOffer[] = [];
  for (const id of ids) {
    if (running.has(id)) continue;
    const lastSaleAt = saleDates.get(id) ?? null;
    if (!isStaleStock({ inStock: true, lastSaleAt }, now, SALE_STALE_DAYS)) continue;
    const product = byProduct.get(id)!;
    out.push({ productId: id, productName: product.name, productSlug: product.slug, lastSaleAt });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Точки, где у товара с живой акцией есть остаток (фильтр карты `?sale=1`, ТЗ 25.2).
 * Зеркало BTC Map и каталог финтеха не домешиваются: о товарах они не знают (дословно
 * решение BC о `?product=`).
 */
export async function pointIdsWithSale(): Promise<string[]> {
  const sales = await prisma.offerPromo.findMany({
    where: {
      stoppedAt: null,
      endsAt: { gt: new Date() },
      company: { status: "APPROVED", suspendedAt: null, deletedAt: null },
      product: { publishedAt: { not: null }, suspendedAt: null, deletedAt: null, mergedIntoId: null },
      offer: { status: "ACTIVE", recallHoldAt: null, accessRevokedAt: null, exportHoldAt: null, licenseHoldAt: null },
    },
    select: { companyId: true, productId: true, warehouseId: true },
    take: 500,
  });
  if (sales.length === 0) return [];

  const balances = await prisma.stockBalance.findMany({
    where: {
      qty: { gt: 0 },
      ...availableStockWhere(),
      productId: { in: [...new Set(sales.map((s) => s.productId))] },
      warehouse: {
        kind: "SHELF",
        archivedAt: null,
        point: { status: "APPROVED", deletedAt: null, suspendedAt: null },
      },
    },
    select: { productId: true, warehouseId: true, warehouse: { select: { companyId: true, pointId: true } } },
    take: 2000,
  });

  const ids = new Set<string>();
  for (const b of balances) {
    if (!b.warehouse.pointId) continue;
    const match = sales.find(
      (s) =>
        s.productId === b.productId &&
        s.companyId === b.warehouse.companyId &&
        // Привязанная к складу акция действует только на нём: уценка «на складе A» не
        // обещает ничего на складе B (правило места в `saleAppliesHere`).
        (!s.warehouseId || s.warehouseId === b.warehouseId),
    );
    if (match) ids.add(b.warehouse.pointId);
  }
  return [...ids];
}
