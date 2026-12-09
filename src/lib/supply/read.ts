/**
 * Чтение поставок. Спека
 * `docs/superpowers/specs/2026-11-19-supplier-portal-autoorder-design.md`.
 *
 * Два разных списка заказов и это не симметрия ради симметрии: покупатель видит свои
 * заказы целиком, включая черновики, а поставщик — только то, что ему **отправили**.
 * Черновик это ещё не обещание, и показывать его адресату нельзя.
 */
import { prisma } from "@/lib/prisma";
import { parseDocs, type SupplyDoc } from "@/lib/supply/docs";
import { isOrderOpen, type OrderSide, type OrderStatus } from "@/lib/supply/rules";
import { can as canTeam, parsePermissions, permissionsFor } from "@/lib/company-team/permissions";
import type { DraftReason, SuggestReason } from "@/lib/supply/reorder";
import { availableStockWhere } from "@/lib/warehouse/lots";

/** Имя человека наружу: `@имя-входа` (решение BT), иначе имя, иначе обрезок ключа. */
function personLabel(user: { username: string | null; name: string | null } | null): string | null {
  if (!user) return null;
  return user.username ? `@${user.username}` : (user.name ?? null);
}

/**
 * Причины из JSONB. Мусор читается как «причин нет», а не роняет страницу: журнал
 * неизменяем, и строка старого вида обязана остаться читаемой.
 */
function parseReasons<T>(raw: unknown): T[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((r) => r && typeof r === "object" && typeof (r as { code?: unknown }).code === "string") as T[];
}

export type SupplierRow = {
  id: string;
  name: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  note: string | null;
  archivedAt: Date | null;
  /** Поставщик на платформе — у него есть портал; иначе заказ остаётся нашим документом. */
  portalCompanyId: string | null;
  portalCompanyName: string | null;
  openOrders: number;
};

export async function readSuppliers(companyId: string): Promise<SupplierRow[]> {
  const rows = await prisma.supplier.findMany({
    where: { companyId },
    orderBy: [{ archivedAt: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      contactName: true,
      email: true,
      phone: true,
      note: true,
      archivedAt: true,
      supplierCompanyId: true,
      supplierCompany: { select: { displayName: true } },
      orders: { select: { status: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    contactName: r.contactName,
    email: r.email,
    phone: r.phone,
    note: r.note,
    archivedAt: r.archivedAt,
    portalCompanyId: r.supplierCompanyId,
    portalCompanyName: r.supplierCompany?.displayName ?? null,
    openOrders: r.orders.filter((o) => isOrderOpen(o.status as OrderStatus)).length,
  }));
}

export type OrderRow = {
  id: string;
  status: OrderStatus;
  supplierName: string;
  buyerName: string;
  warehouseName: string | null;
  lineCount: number;
  expectedAt: Date | null;
  confirmedEta: Date | null;
  autoDrafted: boolean;
  createdAt: Date;
  /** Кому адресован черновик и ждёт ли он утверждения (слайс EV). */
  assigneeId: string | null;
  assigneeLabel: string | null;
  awaitingApproval: boolean;
};

const ORDER_LIST_SELECT = {
  id: true,
  status: true,
  expectedAt: true,
  confirmedEta: true,
  autoDrafted: true,
  createdAt: true,
  assigneeId: true,
  assignee: { select: { username: true, name: true } },
  approvalRequestedAt: true,
  supplier: { select: { name: true } },
  company: { select: { displayName: true } },
  warehouse: { select: { name: true } },
  _count: { select: { lines: true } },
} as const;

type ListShape = {
  id: string;
  status: string;
  expectedAt: Date | null;
  confirmedEta: Date | null;
  autoDrafted: boolean;
  createdAt: Date;
  assigneeId: string | null;
  assignee: { username: string | null; name: string | null } | null;
  approvalRequestedAt: Date | null;
  supplier: { name: string };
  company: { displayName: string };
  warehouse: { name: string } | null;
  _count: { lines: number };
};

function toRow(r: ListShape): OrderRow {
  return {
    id: r.id,
    status: r.status as OrderStatus,
    supplierName: r.supplier.name,
    buyerName: r.company.displayName,
    warehouseName: r.warehouse?.name ?? null,
    lineCount: r._count.lines,
    expectedAt: r.expectedAt,
    confirmedEta: r.confirmedEta,
    autoDrafted: r.autoDrafted,
    createdAt: r.createdAt,
    assigneeId: r.assigneeId,
    assigneeLabel: personLabel(r.assignee),
    // Просьба об утверждении живёт только у черновика: штамп остаётся и после
    // утверждения (им отвечаем «кто просил»), и без проверки статуса отправленный и
    // отменённый заказ показывали бы «ждёт утверждения» — поймано живым прогоном.
    awaitingApproval: r.approvalRequestedAt !== null && (r.status as OrderStatus) === "DRAFT",
  };
}

/**
 * Числа товароведа по строкам заказа (ТЗ 15.5 п. 1: «остатки, продажи за период,
 * прогноз»). Все три — наши же: остаток из `StockBalance`, продажи из чеков CK, а
 * прогноз это деление, а не предсказание.
 */
export type LineFacts = { onHand: number; sold30: number; daysLeft: number | null };

export async function readOrderLineFacts(
  warehouseId: string | null,
  productIds: readonly string[],
  now: Date = new Date(),
): Promise<Map<string, LineFacts>> {
  const out = new Map<string, LineFacts>();
  if (!warehouseId || productIds.length === 0) return out;
  const from = new Date(now.getTime() - 30 * 86_400_000);
  const [balances, lines] = await Promise.all([
    prisma.stockBalance.findMany({
      // Числа товароведа — доступный остаток: просрочка продаже не служит (слайс EY).
      where: { warehouseId, productId: { in: [...productIds] }, ...availableStockWhere() },
      select: { productId: true, qty: true },
    }),
    prisma.saleLine.findMany({
      where: {
        productId: { in: [...productIds] },
        sale: { warehouseId, status: "COMPLETED", createdAt: { gte: from } },
      },
      select: { productId: true, qty: true },
    }),
  ]);
  const sold = new Map<string, number>();
  for (const l of lines) {
    if (!l.productId) continue;
    sold.set(l.productId, (sold.get(l.productId) ?? 0) + Number(l.qty));
  }
  // Партий у товара может быть несколько (слайс EY): остаток — их сумма.
  const onHand = new Map<string, number>();
  for (const b of balances) onHand.set(b.productId, (onHand.get(b.productId) ?? 0) + Number(b.qty));
  for (const id of productIds) {
    const have = onHand.get(id) ?? 0;
    const sold30 = sold.get(id) ?? 0;
    out.set(id, {
      onHand: have,
      sold30,
      // Прогноза без продаж не бывает: делить на ноль нечем, и «хватит навсегда» —
      // утверждение, которого мы не делаем (правило BD).
      daysLeft: sold30 > 0 ? Math.floor(have / (sold30 / 30)) : null,
    });
  }
  return out;
}

/** Заказы покупателя. Участок сужает по складу: склада вне участка человек не видит. */
export async function readOrders(
  companyId: string,
  opts: { scope?: readonly string[]; take?: number } = {},
): Promise<OrderRow[]> {
  const scope = opts.scope ?? [];
  const rows = await prisma.supplyOrder.findMany({
    where: {
      companyId,
      // Склад без точки принадлежит предприятию целиком и в участок не попадает — то же
      // правило, что у складов BC. Заказ без склада видят все: адресата сужать нечем.
      ...(scope.length > 0 ? { OR: [{ warehouseId: null }, { warehouse: { pointId: { in: [...scope] } } }] } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: opts.take ?? 100,
    select: ORDER_LIST_SELECT,
  });
  return rows.map(toRow);
}

/**
 * «Заказы нам» — портал поставщика. Черновиков тут нет по построению: черновик живёт у
 * покупателя и адресату не виден.
 */
export async function readIncomingOrders(companyId: string, take = 100): Promise<OrderRow[]> {
  const rows = await prisma.supplyOrder.findMany({
    where: { supplier: { supplierCompanyId: companyId }, status: { not: "DRAFT" } },
    orderBy: { createdAt: "desc" },
    take,
    select: ORDER_LIST_SELECT,
  });
  return rows.map(toRow);
}

export type OrderLineView = {
  id: string;
  productId: string;
  productName: string;
  productSlug: string;
  qty: number;
  receivedQty: number;
  price: number | null;
  unit: string;
  /** Цена подставлена по прайсу производителя (слайс EQ), а не набрана руками. */
  fromPriceList: boolean;
  note: string | null;
  /** Из чего сложилось количество и поправка с причиной (слайс EV). */
  reasons: DraftReason[];
  suggestedQty: number | null;
  suggestReasons: SuggestReason[];
  /** Что по строке даёт поставщик (слайс EW): ноль значит «этой позиции не будет». */
  supplierQty: number | null;
  supplierNote: string | null;
};

export type OrderApproval = {
  requestedAt: Date | null;
  requestedByLabel: string | null;
  approvedAt: Date | null;
  approvedByLabel: string | null;
  declinedAt: Date | null;
  declineReason: string | null;
};

export type OrderView = {
  id: string;
  status: OrderStatus;
  currency: string;
  buyerCompanyId: string;
  buyerName: string;
  supplierId: string;
  supplierName: string;
  /** Предприятие-поставщик, если поставщик на платформе: только у него есть портал. */
  supplierCompanyId: string | null;
  warehouseId: string | null;
  warehouseName: string | null;
  warehousePointId: string | null;
  expectedAt: Date | null;
  confirmedEta: Date | null;
  note: string | null;
  declineReason: string | null;
  cancelReason: string | null;
  autoDrafted: boolean;
  /** Ответственный товаровед и состояние утверждения (слайс EV). */
  assigneeId: string | null;
  assigneeLabel: string | null;
  approval: OrderApproval;
  docs: SupplyDoc[];
  sentAt: Date | null;
  confirmedAt: Date | null;
  shippedAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  /** Поставщик предложил изменения по позициям и сроку (слайс EW). */
  changesProposedAt: Date | null;
  lines: OrderLineView[];
  messages: OrderMessageView[];
};

/** Реплика переписки по заказу (слайс EW). Автор снят — строка остаётся (правило BE). */
export type OrderMessageView = {
  id: string;
  side: OrderSide;
  authorLabel: string | null;
  body: string;
  createdAt: Date;
  readByBuyerAt: Date | null;
  readBySupplierAt: Date | null;
};

/** Заказ целиком. Сторону вызывающий решает сам: документ один, кнопки у сторон разные. */
export async function readOrder(orderId: string): Promise<OrderView | null> {
  const row = await prisma.supplyOrder.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      status: true,
      currency: true,
      companyId: true,
      company: { select: { displayName: true } },
      supplierId: true,
      supplier: { select: { name: true, supplierCompanyId: true } },
      warehouseId: true,
      warehouse: { select: { name: true, pointId: true } },
      expectedAt: true,
      confirmedEta: true,
      note: true,
      declineReason: true,
      cancelReason: true,
      autoDrafted: true,
      assigneeId: true,
      assignee: { select: { username: true, name: true } },
      approvalRequestedAt: true,
      approvalRequestedBy: { select: { username: true, name: true } },
      approvedAt: true,
      approvedBy: { select: { username: true, name: true } },
      approvalDeclinedAt: true,
      approvalDeclineReason: true,
      docs: true,
      sentAt: true,
      confirmedAt: true,
      shippedAt: true,
      closedAt: true,
      createdAt: true,
      changesProposedAt: true,
      messages: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          side: true,
          body: true,
          createdAt: true,
          readByBuyerAt: true,
          readBySupplierAt: true,
          author: { select: { username: true, name: true } },
        },
      },
      lines: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          productId: true,
          qty: true,
          receivedQty: true,
          price: true,
          unit: true,
          note: true,
          // Цена подставлена по оптовому прайсу производителя (слайс EQ): товаровед должен
          // видеть не только число, но и откуда оно (пункт 4 ТЗ WPP 18).
          wholesalePriceId: true,
          autoReason: true,
          suggestedQty: true,
          suggestReason: true,
          supplierQty: true,
          supplierNote: true,
          product: { select: { name: true, slug: true } },
        },
      },
    },
  });
  if (!row) return null;
  return {
    id: row.id,
    status: row.status as OrderStatus,
    currency: row.currency,
    buyerCompanyId: row.companyId,
    buyerName: row.company.displayName,
    supplierId: row.supplierId,
    supplierName: row.supplier.name,
    supplierCompanyId: row.supplier.supplierCompanyId,
    warehouseId: row.warehouseId,
    warehouseName: row.warehouse?.name ?? null,
    warehousePointId: row.warehouse?.pointId ?? null,
    expectedAt: row.expectedAt,
    confirmedEta: row.confirmedEta,
    note: row.note,
    declineReason: row.declineReason,
    cancelReason: row.cancelReason,
    autoDrafted: row.autoDrafted,
    assigneeId: row.assigneeId,
    assigneeLabel: personLabel(row.assignee),
    approval: {
      requestedAt: row.approvalRequestedAt,
      requestedByLabel: personLabel(row.approvalRequestedBy),
      approvedAt: row.approvedAt,
      approvedByLabel: personLabel(row.approvedBy),
      declinedAt: row.approvalDeclinedAt,
      declineReason: row.approvalDeclineReason,
    },
    docs: parseDocs(row.docs),
    sentAt: row.sentAt,
    confirmedAt: row.confirmedAt,
    shippedAt: row.shippedAt,
    closedAt: row.closedAt,
    createdAt: row.createdAt,
    changesProposedAt: row.changesProposedAt,
    messages: row.messages.map((m) => ({
      id: m.id,
      side: m.side as OrderSide,
      authorLabel: personLabel(m.author),
      body: m.body,
      createdAt: m.createdAt,
      readByBuyerAt: m.readByBuyerAt,
      readBySupplierAt: m.readBySupplierAt,
    })),
    lines: row.lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      productName: l.product.name,
      productSlug: l.product.slug,
      qty: Number(l.qty),
      receivedQty: Number(l.receivedQty),
      price: l.price === null ? null : Number(l.price),
      unit: l.unit,
      fromPriceList: l.wholesalePriceId !== null,
      note: l.note,
      reasons: parseReasons<DraftReason>(l.autoReason),
      suggestedQty: l.suggestedQty === null ? null : Number(l.suggestedQty),
      suggestReasons: parseReasons<SuggestReason>(l.suggestReason),
      supplierQty: l.supplierQty === null ? null : Number(l.supplierQty),
      supplierNote: l.supplierNote,
    })),
  };
}

export type ReorderRuleRow = {
  id: string;
  warehouseId: string;
  warehouseName: string;
  productId: string;
  productName: string;
  supplierId: string | null;
  supplierName: string | null;
  /** Адресат — производитель паспорта, и называет его сам паспорт (слайс EW). */
  toProducer: boolean;
  minQty: number;
  targetQty: number;
  onHand: number;
  /** Срок поставки и кратность упаковки (слайс EV): «когда» и «по сколько». */
  leadTimeDays: number | null;
  packSize: number | null;
};

/** Правила автозаказа с текущим остатком рядом: порог без остатка не читается. */
export async function readReorderRules(
  companyId: string,
  scope: readonly string[] = [],
): Promise<ReorderRuleRow[]> {
  const rows = await prisma.reorderRule.findMany({
    where: {
      companyId,
      ...(scope.length > 0 ? { warehouse: { pointId: { in: [...scope] } } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: {
      id: true,
      warehouseId: true,
      productId: true,
      supplierId: true,
      toProducer: true,
      minQty: true,
      targetQty: true,
      leadTimeDays: true,
      packSize: true,
      warehouse: { select: { name: true } },
      product: { select: { name: true } },
      supplier: { select: { name: true } },
    },
  });
  if (rows.length === 0) return [];
  const balances = await prisma.stockBalance.findMany({
    where: {
      warehouseId: { in: rows.map((r) => r.warehouseId) },
      productId: { in: rows.map((r) => r.productId) },
      ...availableStockWhere(),
    },
    select: { warehouseId: true, productId: true, qty: true },
  });
  // Строк по товару столько, сколько партий (слайс EY): остаток склада — их сумма.
  const have = new Map<string, number>();
  for (const b of balances) {
    const key = `${b.warehouseId}:${b.productId}`;
    have.set(key, (have.get(key) ?? 0) + Number(b.qty));
  }
  return rows.map((r) => ({
    id: r.id,
    warehouseId: r.warehouseId,
    warehouseName: r.warehouse.name,
    productId: r.productId,
    productName: r.product.name,
    supplierId: r.supplierId,
    // Адресат «производитель паспорта» (слайс EW): имени поставщика у такого правила нет
    // до прогона — его называет сам паспорт.
    supplierName: r.supplier?.name ?? null,
    toProducer: r.toProducer,
    minQty: Number(r.minQty),
    targetQty: Number(r.targetQty),
    onHand: have.get(`${r.warehouseId}:${r.productId}`) ?? 0,
    leadTimeDays: r.leadTimeDays,
    packSize: r.packSize === null ? null : Number(r.packSize),
  }));
}

/**
 * Ответственные товароведы предприятия (ТЗ WPP 15.5, слайс EV). Имя оси показывается
 * словами, а ключ — названием товара или склада: строка «PRODUCT cmx…» не читается.
 */
export type ResponsibleRow = {
  id: string;
  scope: "PRODUCT" | "CATEGORY" | "WAREHOUSE";
  scopeKey: string;
  scopeLabel: string;
  userId: string;
  userLabel: string;
};

export async function readSupplyResponsible(companyId: string): Promise<ResponsibleRow[]> {
  const rows = await prisma.supplyResponsible.findMany({
    where: { companyId },
    orderBy: [{ scope: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      scope: true,
      scopeKey: true,
      userId: true,
      user: { select: { username: true, name: true } },
    },
  });
  if (rows.length === 0) return [];
  const productIds = rows.filter((r) => r.scope === "PRODUCT").map((r) => r.scopeKey);
  const warehouseIds = rows.filter((r) => r.scope === "WAREHOUSE").map((r) => r.scopeKey);
  const [products, warehouses] = await Promise.all([
    productIds.length > 0
      ? prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true } })
      : Promise.resolve([]),
    warehouseIds.length > 0
      ? prisma.warehouse.findMany({ where: { id: { in: warehouseIds } }, select: { id: true, name: true } })
      : Promise.resolve([]),
  ]);
  const productName = new Map(products.map((p) => [p.id, p.name]));
  const warehouseName = new Map(warehouses.map((w) => [w.id, w.name]));
  return rows.map((r) => ({
    id: r.id,
    scope: r.scope,
    scopeKey: r.scopeKey,
    // Исчезнувший товар или склад показываем ключом: строка остаётся читаемой, а правило
    // всё равно больше ни на что не сработает (приём журнала «незнакомый код как есть»).
    scopeLabel:
      r.scope === "PRODUCT"
        ? (productName.get(r.scopeKey) ?? r.scopeKey)
        : r.scope === "WAREHOUSE"
          ? (warehouseName.get(r.scopeKey) ?? r.scopeKey)
          : r.scopeKey,
    userId: r.userId,
    userLabel: r.user?.username ? `@${r.user.username}` : (r.user?.name ?? r.userId.slice(0, 6)),
  }));
}

/** Члены команды с доступом к разделу — только их можно назвать ответственными. */
export async function readSupplyTargets(companyId: string) {
  const members = await prisma.companyMember.findMany({
    where: { companyId },
    select: {
      userId: true,
      role: true,
      teamRole: { select: { permissions: true } },
      user: { select: { username: true, name: true } },
    },
  });
  return members
    .filter((m) =>
      canTeam(
        permissionsFor({
          role: m.role,
          rolePermissions: m.teamRole ? parsePermissions(m.teamRole.permissions) : null,
        }),
        "supply",
        "VIEW",
      ),
    )
    .map((m) => ({
      userId: m.userId,
      label: m.user?.username ? `@${m.user.username}` : (m.user?.name ?? m.userId.slice(0, 6)),
    }));
}

/** Предприятия, которых можно назвать поставщиком-порталом: залистованные и живые. */
export async function readPortalCandidates(ownCompanyId: string, take = 50) {
  return prisma.company.findMany({
    where: {
      id: { not: ownCompanyId },
      status: "APPROVED",
      suspendedAt: null,
      deletedAt: null,
    },
    orderBy: { displayName: "asc" },
    take,
    select: { id: true, displayName: true },
  });
}
