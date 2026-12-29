/**
 * Чтение складов, остатков и движений для кабинета предприятия. Числа здесь — для
 * продавца: он видит остаток числом, покупатель — только наличие (спека, раздел 4.1).
 */
import { prisma } from "@/lib/prisma";
import { firstPhotoUrl } from "@/lib/products/read";
import { transitTotals } from "@/lib/warehouse/rules";
import { sortLots, sortPlaces, type PultPlace, type PultTransit } from "@/lib/warehouse/pult";
import { pointScopeAllows } from "@/lib/company-team/permissions";
import { availableStockWhere, lotState, type LotState } from "@/lib/warehouse/lots";

export type WarehouseRow = {
  id: string;
  kind: "WHOLESALE" | "SHELF" | "THIRD_PARTY";
  name: string;
  pointId: string | null;
  pointName: string | null;
  online: boolean;
  countryCode: string | null;
  address: string | null;
  archivedAt: Date | null;
  positions: number;
  totalQty: number;
};

/**
 * Участок сотрудника (слайс BE): пусто — все склады предприятия; непустой список
 * оставляет только склады на его точках. Склад без точки — общий, и в участок не
 * входит; правило живёт чистой `pointScopeAllows`, условие запроса — её ускорение.
 */
function scopeWhere(scope: readonly string[] | undefined) {
  return scope && scope.length > 0 ? { pointId: { in: [...scope] } } : {};
}

export async function readWarehouses(companyId: string, scope?: readonly string[]): Promise<WarehouseRow[]> {
  const rows = await prisma.warehouse.findMany({
    where: { companyId, ...scopeWhere(scope) },
    orderBy: [{ archivedAt: "asc" }, { kind: "asc" }, { name: "asc" }],
    select: {
      id: true,
      kind: true,
      name: true,
      pointId: true,
      online: true,
      countryCode: true,
      address: true,
      archivedAt: true,
      point: { select: { name: true } },
      balances: { select: { qty: true } },
    },
  });
  return rows.map((w) => {
    const quantities = w.balances.map((b) => Number(b.qty));
    return {
      id: w.id,
      kind: w.kind,
      name: w.name,
      pointId: w.pointId,
      pointName: w.point?.name ?? null,
      online: w.online,
      countryCode: w.countryCode,
      address: w.address,
      archivedAt: w.archivedAt,
      // Позицией считается строка с ненулевым остатком: обнулённая строка остаётся в базе
      // (её историю видно), но складом не числится.
      positions: quantities.filter((q) => q !== 0).length,
      totalQty: quantities.reduce((a, b) => a + b, 0),
    };
  });
}

export async function readWarehouse(companyId: string, id: string, scope?: readonly string[]) {
  return prisma.warehouse.findFirst({
    where: { id, companyId, ...scopeWhere(scope) },
    select: {
      id: true,
      kind: true,
      name: true,
      pointId: true,
      online: true,
      countryCode: true,
      address: true,
      note: true,
      archivedAt: true,
      point: { select: { id: true, name: true, city: true } },
    },
  });
}

export type StockRow = {
  productId: string;
  slug: string;
  name: string;
  brand: string | null;
  photoUrl: string | null;
  qty: number;
  /**
   * Партия и её срок (слайс EY). Пусто — остаток без партии. Продавцу показывается и
   * просроченное: оно есть на полке, его надо списать, а молчание читалось бы как
   * пропавший остаток.
   */
  lotId: string | null;
  lotCode: string | null;
  lotExpiresAt: Date | null;
  lotState: LotState;
  /** Себестоимость единицы партии и её валюта (слайс HI). Пусто — не названа. */
  unitCost: number | null;
  costCurrency: string | null;
};

export async function readWarehouseStock(warehouseId: string): Promise<StockRow[]> {
  // stock-all: продавцу показываем и просроченное — оно лежит на полке и ждёт списания.
  const rows = await prisma.stockBalance.findMany({
    where: { warehouseId },
    // Сперва то, что скоро истечёт: в кабинете это и есть порядок работы кладовщика.
    orderBy: [{ expiresAt: "asc" }, { updatedAt: "desc" }],
    take: 200,
    select: {
      productId: true,
      qty: true,
      product: { select: { slug: true, name: true, brand: true, photos: true } },
      lot: { select: { id: true, code: true, expiresAt: true, recallId: true, unitCost: true, costCurrency: true } },
    },
  });
  return rows.map((r) => ({
    productId: r.productId,
    slug: r.product.slug,
    name: r.product.name,
    brand: r.product.brand,
    photoUrl: firstPhotoUrl(r.product.photos),
    qty: Number(r.qty),
    lotId: r.lot?.id ?? null,
    lotCode: r.lot?.code ?? null,
    lotExpiresAt: r.lot?.expiresAt ?? null,
    // Отозванная партия названа своим состоянием, а не «просроченной»: списывают её по
    // инструкции производителя, и подпись обязана говорить именно это (правило BG).
    lotState: lotState({ expiresAt: r.lot?.expiresAt ?? null, recallId: r.lot?.recallId ?? null }),
    unitCost: r.lot?.unitCost === null || r.lot?.unitCost === undefined ? null : Number(r.lot.unitCost),
    costCurrency: r.lot?.costCurrency ?? null,
  }));
}

/**
 * Партии товаров предприятия — выбор в форме движения и список в кабинете (слайс EY).
 * Остаток считается **по складам**: расход списывает с конкретной полки, и «всего сто»
 * не говорит, есть ли эти сто там, откуда их списывают.
 */
export async function readCompanyLots(
  companyId: string,
  opts: { productId?: string; take?: number } = {},
): Promise<
  {
    lotId: string;
    code: string;
    productId: string;
    productName: string;
    expiresAt: Date | null;
    producedAt: Date | null;
    note: string | null;
    archived: boolean;
    /** Отозвана производителем (слайс EZ): продавец её списывает и возвращает по инструкции. */
    recalled: boolean;
    state: LotState;
    /** Себестоимость единицы партии и её валюта (слайс HI). */
    unitCost: number | null;
    costCurrency: string | null;
    stock: Record<string, number>;
    total: number;
  }[]
> {
  const lots = await prisma.productLot.findMany({
    where: { companyId, ...(opts.productId ? { productId: opts.productId } : {}) },
    orderBy: [{ archivedAt: "asc" }, { expiresAt: "asc" }, { code: "asc" }],
    take: opts.take ?? 300,
    select: {
      id: true,
      code: true,
      productId: true,
      expiresAt: true,
      producedAt: true,
      note: true,
      archivedAt: true,
      recallId: true,
      unitCost: true,
      costCurrency: true,
      product: { select: { name: true } },
      balances: { select: { warehouseId: true, qty: true } },
    },
  });
  return lots.map((l) => {
    const stock: Record<string, number> = {};
    for (const b of l.balances) stock[b.warehouseId] = (stock[b.warehouseId] ?? 0) + Number(b.qty);
    return {
      lotId: l.id,
      code: l.code,
      productId: l.productId,
      productName: l.product.name,
      expiresAt: l.expiresAt,
      producedAt: l.producedAt,
      note: l.note,
      archived: Boolean(l.archivedAt),
      recalled: Boolean(l.recallId),
      state: lotState({ expiresAt: l.expiresAt, recallId: l.recallId }),
      unitCost: l.unitCost === null ? null : Number(l.unitCost),
      costCurrency: l.costCurrency,
      stock,
      total: Object.values(stock).reduce((a, b) => a + b, 0),
    };
  });
}

/**
 * Товары, у которых продавец включил учёт партий (слайс EY). Форма движения по этому
 * списку решает, предлагать ли «без партии»: действие такое движение всё равно отвергнет,
 * а кнопка-обманка хуже отказа (правило BI).
 */
export async function readLotTrackedProducts(companyId: string): Promise<string[]> {
  const rows = await prisma.productOffer.findMany({
    where: { companyId, lotTracking: true },
    select: { productId: true },
    take: 500,
  });
  return rows.map((r) => r.productId);
}

/** Остаток одного товара по складам предприятия — строка под формой паспорта в кабинете. */
export async function readStockByProduct(companyId: string, productId: string) {
  // stock-all: числа продавца — весь остаток, а просрочка названа своим числом рядом.
  const rows = await prisma.stockBalance.findMany({
    where: { productId, warehouse: { companyId } },
    select: {
      qty: true,
      expiresAt: true,
      warehouse: { select: { id: true, name: true, kind: true, archivedAt: true } },
    },
  });
  const transit = await prisma.stockMovement.findMany({
    where: { companyId, productId, status: "IN_TRANSIT" },
    select: { status: true, qty: true, productId: true },
  });
  // Строк по складу столько, сколько партий (слайс EY): показываем сумму, а просрочку —
  // отдельным числом. Ноль просрочки строкой не печатается: это правило экрана.
  const now = new Date();
  const byId = new Map<
    string,
    { warehouseId: string; name: string; kind: string; archived: boolean; qty: number; expired: number }
  >();
  for (const r of rows) {
    const key = r.warehouse.id;
    const row =
      byId.get(key) ??
      {
        warehouseId: r.warehouse.id,
        name: r.warehouse.name,
        kind: r.warehouse.kind,
        archived: Boolean(r.warehouse.archivedAt),
        qty: 0,
        expired: 0,
      };
    row.qty += Number(r.qty);
    if (r.expiresAt.getTime() <= now.getTime()) row.expired += Number(r.qty);
    byId.set(key, row);
  }
  return {
    byWarehouse: [...byId.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name)),
    // «В пути» — своё число, а не остаток склада-получателя.
    inTransit: transitTotals(transit.map((t) => ({ ...t, qty: Number(t.qty) })))[productId] ?? 0,
  };
}

export type MovementRow = {
  id: string;
  kind: "RECEIPT" | "ISSUE" | "TRANSFER" | "ADJUST";
  status: "IN_TRANSIT" | "DONE" | "CANCELLED";
  qty: number;
  productId: string;
  productName: string;
  productSlug: string;
  fromName: string | null;
  toName: string | null;
  carrierName: string | null;
  trackingCode: string | null;
  expectedAt: Date | null;
  arrivedAt: Date | null;
  note: string | null;
  authorName: string | null;
  createdAt: Date;
  /**
   * Себестоимость партии, которую движение привезло или увезло (слайс HI), и то, откуда
   * движение взялось: чек кассы или заказ поставщику. Нужно журналу проводок (слайс HJ);
   * второй выборки движений не заводим — правило участка у неё одно (болезнь AU).
   */
  unitCost: number | null;
  costCurrency: string | null;
  lotCode: string | null;
  saleId: string | null;
  saleNumber: number | null;
  supplierName: string | null;
  /** Акт списания (слайс JQ): журнал проводок решает по его состоянию, а не по движению. */
  writeOff: {
    id: string;
    number: number;
    status: "PENDING" | "DONE" | "REJECTED";
    reason: string;
    unitCost: number | null;
    costCurrency: string | null;
    supplierName: string | null;
  } | null;
};

export async function readMovements(
  companyId: string,
  opts: {
    warehouseId?: string;
    status?: "IN_TRANSIT";
    take?: number;
    scope?: readonly string[];
    /** Период: нужен журналу проводок; экран склада берёт последние движения без него. */
    from?: Date;
    to?: Date;
  } = {},
): Promise<MovementRow[]> {
  const scoped = opts.scope && opts.scope.length > 0 ? [...opts.scope] : null;
  const rows = await prisma.stockMovement.findMany({
    where: {
      companyId,
      ...(opts.status ? { status: opts.status } : {}),
      ...(opts.from && opts.to ? { createdAt: { gte: opts.from, lt: opts.to } } : {}),
      ...(opts.warehouseId
        ? { OR: [{ fromWarehouseId: opts.warehouseId }, { toWarehouseId: opts.warehouseId }] }
        : {}),
      // Оба конца — в участке; пустой конец (приход, расход) участку не противоречит.
      ...(scoped
        ? {
            AND: [
              { OR: [{ fromWarehouseId: null }, { fromWarehouse: { pointId: { in: scoped } } }] },
              { OR: [{ toWarehouseId: null }, { toWarehouse: { pointId: { in: scoped } } }] },
            ],
          }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    take: opts.take ?? 50,
    select: {
      id: true,
      kind: true,
      status: true,
      qty: true,
      productId: true,
      carrierName: true,
      trackingCode: true,
      expectedAt: true,
      arrivedAt: true,
      note: true,
      createdAt: true,
      product: { select: { name: true, slug: true } },
      fromWarehouse: { select: { name: true } },
      toWarehouse: { select: { name: true } },
      createdBy: { select: { username: true, name: true } },
      lot: { select: { code: true, unitCost: true, costCurrency: true } },
      saleId: true,
      sale: { select: { number: true } },
      supplyLine: { select: { order: { select: { supplier: { select: { name: true } } } } } },
      writeOff: {
        select: {
          id: true,
          number: true,
          status: true,
          reason: true,
          unitCost: true,
          costCurrency: true,
          supplier: { select: { name: true } },
        },
      },
    },
  });
  return rows.map((m) => ({
    id: m.id,
    kind: m.kind,
    status: m.status,
    qty: Number(m.qty),
    productId: m.productId,
    productName: m.product.name,
    productSlug: m.product.slug,
    fromName: m.fromWarehouse?.name ?? null,
    toName: m.toWarehouse?.name ?? null,
    carrierName: m.carrierName,
    trackingCode: m.trackingCode,
    expectedAt: m.expectedAt,
    arrivedAt: m.arrivedAt,
    note: m.note,
    authorName: m.createdBy?.name ?? m.createdBy?.username ?? null,
    createdAt: m.createdAt,
    unitCost: m.lot?.unitCost === null || m.lot?.unitCost === undefined ? null : Number(m.lot.unitCost),
    costCurrency: m.lot?.costCurrency ?? null,
    lotCode: m.lot?.code ?? null,
    saleId: m.saleId,
    saleNumber: m.sale?.number ?? null,
    supplierName: m.supplyLine?.order.supplier.name ?? null,
    writeOff: m.writeOff
      ? {
          id: m.writeOff.id,
          number: m.writeOff.number,
          status: m.writeOff.status,
          reason: m.writeOff.reason,
          unitCost: m.writeOff.unitCost === null ? null : Number(m.writeOff.unitCost),
          costCurrency: m.writeOff.costCurrency,
          supplierName: m.writeOff.supplier?.name ?? null,
        }
      : null,
  }));
}

/** Товары, которые предприятие уже трогало движениями или предложением: выбор в форме. */
export async function readMovableProducts(companyId: string, take = 200) {
  const [offers, balances] = await Promise.all([
    prisma.productOffer.findMany({
      where: { companyId, product: { deletedAt: null } },
      // Валюта предложения — умолчание валюты закупки в форме прихода (слайс HI). Живой
      // прогон показал цену этого умолчания: у австрийского продавца, торгующего в евро,
      // в поле стояла первая валюта списка, и себестоимость молча записалась бы в чужой
      // валюте — маржа тогда не считается, а человек узнаёт об этом только в отчёте.
      select: { productId: true, currency: true, product: { select: { name: true, slug: true } } },
      take,
    }),
    // stock-all: выбор товара в форме движения — всё, что предприятие трогало.
    prisma.stockBalance.findMany({
      where: { warehouse: { companyId }, product: { deletedAt: null } },
      select: { productId: true, product: { select: { name: true, slug: true } } },
      take,
    }),
  ]);
  const map = new Map<string, { id: string; name: string; slug: string; currency: string | null }>();
  for (const row of balances) {
    map.set(row.productId, { id: row.productId, name: row.product.name, slug: row.product.slug, currency: null });
  }
  // Предложение сильнее: его валюта и есть умолчание закупки у этого товара.
  for (const row of offers) {
    map.set(row.productId, {
      id: row.productId,
      name: row.product.name,
      slug: row.product.slug,
      currency: row.currency,
    });
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Свои одобренные живые точки — места, на которых может стоять полка. */
export async function readShelfPoints(companyId: string, scope?: readonly string[]) {
  return prisma.companyPoint.findMany({
    where: {
      companyId,
      status: "APPROVED",
      deletedAt: null,
      suspendedAt: null,
      ...(scope && scope.length > 0 ? { id: { in: [...scope] } } : {}),
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true, city: true },
  });
}

/**
 * Что можно «выложить на полку» (слайс IP, ТЗ «Путь продавца», шаг 7): доступный остаток
 * этого товара на оптовых и сторонних складах — построчно по партии, потому что
 * перемещение везёт ту же партию (EY), — и живые полки предприятия.
 */
export async function readShelfOutOptions(companyId: string, productId: string) {
  const [rows, shelves] = await Promise.all([
    prisma.stockBalance.findMany({
      where: {
        productId,
        qty: { gt: 0 },
        ...availableStockWhere(),
        warehouse: { companyId, archivedAt: null, kind: { not: "SHELF" } },
      },
      orderBy: { expiresAt: "asc" },
      select: {
        qty: true,
        lotId: true,
        lot: { select: { code: true } },
        warehouse: { select: { id: true, name: true } },
      },
    }),
    prisma.warehouse.findMany({
      where: { companyId, archivedAt: null, kind: "SHELF" },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);
  return {
    sources: rows.map((r) => ({
      warehouseId: r.warehouse.id,
      name: r.warehouse.name,
      lotId: r.lotId,
      lotCode: r.lot?.code ?? null,
      qty: Number(r.qty),
    })),
    shelves,
  };
}

/**
 * Пульт товара (слайс JP): все живые места предприятия для одной позиции — с партиями,
 * их сроками и состоянием, — плюс груз в пути. Места без остатка тоже идут: на пустой
 * полке надо уметь «принять» и «пересчитать». Участок сотрудника сужает места тем же
 * правилом, что и запись (`pointScopeAllows`).
 */
export async function readProductPult(
  companyId: string,
  productId: string,
  pointScope: readonly string[],
): Promise<{ places: PultPlace[]; transit: PultTransit[] }> {
  const now = new Date();
  const [warehouses, balances, transit] = await Promise.all([
    prisma.warehouse.findMany({
      where: { companyId, archivedAt: null },
      select: { id: true, name: true, kind: true, online: true, pointId: true, point: { select: { name: true } } },
    }),
    // stock-all: пульт показывает и просроченное, и отозванное — своими состояниями.
    prisma.stockBalance.findMany({
      where: { productId, warehouse: { companyId, archivedAt: null } },
      select: {
        warehouseId: true,
        qty: true,
        lotId: true,
        recalledAt: true,
        lot: { select: { code: true, expiresAt: true } },
      },
    }),
    prisma.stockMovement.findMany({
      where: { companyId, productId, status: "IN_TRANSIT" },
      orderBy: { createdAt: "asc" },
      select: { id: true, qty: true, carrierName: true, expectedAt: true, toWarehouse: { select: { name: true } } },
    }),
  ]);
  const places = new Map<string, PultPlace>();
  for (const w of warehouses) {
    if (!pointScopeAllows(pointScope, w.pointId)) continue;
    places.set(w.id, {
      warehouseId: w.id,
      name: w.name,
      kind: w.kind as PultPlace["kind"],
      online: w.online,
      pointName: w.point?.name ?? null,
      lots: [],
    });
  }
  for (const b of balances) {
    const place = places.get(b.warehouseId);
    if (!place) continue;
    const qty = Number(b.qty);
    // Строку партии с нулём не показываем: она осталась от прошлого прихода и ничего
    // не говорит. Остаток без партии с нулём — тоже.
    if (qty === 0) continue;
    const expiresAt = b.lot?.expiresAt ?? null;
    place.lots.push({
      lotId: b.lotId,
      code: b.lot?.code ?? null,
      expiresAt,
      qty,
      state: lotState({ expiresAt, recallId: b.recalledAt ? "recalled" : null }, now),
    });
  }
  const list = sortPlaces([...places.values()]).map((p) => ({ ...p, lots: sortLots(p.lots) }));
  return {
    places: list,
    transit: transit.map((t) => ({
      movementId: t.id,
      qty: Number(t.qty),
      toName: t.toWarehouse?.name ?? null,
      carrierName: t.carrierName,
      expectedAt: t.expectedAt,
    })),
  };
}
