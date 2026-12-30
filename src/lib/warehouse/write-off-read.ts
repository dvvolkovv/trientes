/**
 * Акты списания — чтение (слайс JQ). Участок сужает список так же, как склады: акт по
 * складу вне участка сотруднику не виден.
 */
import { writeOffPhotoUrl } from "@/lib/warehouse/write-off-files";
import { prisma } from "@/lib/prisma";
import { writeOffValue, type HoldReason, type WriteOffReason } from "@/lib/warehouse/write-off";

export type WriteOffRow = {
  id: string;
  number: number;
  status: "PENDING" | "DONE" | "REJECTED";
  reason: WriteOffReason;
  reasonNote: string | null;
  holdReason: HoldReason | null;
  qty: number;
  unit: string | null;
  value: number | null;
  currency: string | null;
  unitCost: number | null;
  productId: string;
  productName: string;
  productSlug: string;
  warehouseId: string | null;
  warehouseName: string | null;
  pointId: string | null;
  lotCode: string | null;
  lotExpiresAt: Date | null;
  supplierName: string | null;
  authorId: string | null;
  authorName: string | null;
  deciderName: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  soleSignOff: boolean;
  /** Адреса фото акта (починка JY) — отдаёт маршрут с проверкой права, не nginx. */
  photoUrls: string[];
  createdAt: Date;
};

const SELECT = {
  id: true,
  number: true,
  status: true,
  reason: true,
  reasonNote: true,
  holdReason: true,
  qty: true,
  unitCost: true,
  costCurrency: true,
  productId: true,
  product: { select: { name: true, slug: true } },
  warehouseId: true,
  warehouse: { select: { name: true, pointId: true } },
  lot: { select: { code: true, expiresAt: true } },
  supplier: { select: { name: true } },
  createdById: true,
  createdBy: { select: { username: true, name: true } },
  decidedBy: { select: { username: true, name: true } },
  decidedAt: true,
  decisionNote: true,
  soleSignOff: true,
  photos: true,
  createdAt: true,
  companyId: true,
} as const;

type Raw = {
  id: string;
  number: number;
  status: "PENDING" | "DONE" | "REJECTED";
  reason: string;
  reasonNote: string | null;
  holdReason: string | null;
  qty: unknown;
  unitCost: unknown;
  costCurrency: string | null;
  productId: string;
  product: { name: string; slug: string };
  warehouseId: string | null;
  warehouse: { name: string; pointId: string | null } | null;
  lot: { code: string; expiresAt: Date | null } | null;
  supplier: { name: string } | null;
  createdById: string | null;
  createdBy: { username: string | null; name: string | null } | null;
  decidedBy: { username: string | null; name: string | null } | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  soleSignOff: boolean;
  photos: string[] | null;
  createdAt: Date;
};

const person = (u: { username: string | null; name: string | null } | null) =>
  u ? (u.username ? `@${u.username}` : (u.name ?? null)) : null;

function map(r: Raw, units: Map<string, string>): WriteOffRow {
  const qty = Number(r.qty);
  const unitCost = r.unitCost === null || r.unitCost === undefined ? null : Number(r.unitCost);
  return {
    id: r.id,
    number: r.number,
    status: r.status,
    reason: r.reason as WriteOffReason,
    reasonNote: r.reasonNote,
    holdReason: (r.holdReason as HoldReason | null) ?? null,
    qty,
    unit: units.get(r.productId) ?? null,
    value: writeOffValue(qty, unitCost, r.costCurrency),
    currency: r.costCurrency,
    unitCost,
    productId: r.productId,
    productName: r.product.name,
    productSlug: r.product.slug,
    warehouseId: r.warehouseId,
    warehouseName: r.warehouse?.name ?? null,
    pointId: r.warehouse?.pointId ?? null,
    lotCode: r.lot?.code ?? null,
    lotExpiresAt: r.lot?.expiresAt ?? null,
    supplierName: r.supplier?.name ?? null,
    authorId: r.createdById,
    authorName: person(r.createdBy),
    deciderName: person(r.decidedBy),
    decidedAt: r.decidedAt,
    decisionNote: r.decisionNote,
    soleSignOff: r.soleSignOff,
    photoUrls: (r.photos ?? []).map((name) => writeOffPhotoUrl(r.id, name)),
    createdAt: r.createdAt,
  };
}

async function unitsFor(companyId: string, productIds: string[]) {
  if (productIds.length === 0) return new Map<string, string>();
  const offers = await prisma.productOffer.findMany({
    where: { companyId, productId: { in: [...new Set(productIds)] } },
    select: { productId: true, unit: true },
  });
  return new Map(offers.map((o) => [o.productId, o.unit]));
}

function scopeWhere(scope: readonly string[]) {
  return scope.length > 0
    ? { OR: [{ warehouseId: null }, { warehouse: { pointId: { in: [...scope] } } }] }
    : {};
}

export async function readWriteOffs(
  companyId: string,
  opts: { scope: readonly string[]; status?: "PENDING"; productId?: string; take?: number },
): Promise<WriteOffRow[]> {
  const rows = await prisma.stockWriteOff.findMany({
    where: {
      companyId,
      ...(opts.status ? { status: opts.status } : {}),
      ...(opts.productId ? { productId: opts.productId } : {}),
      ...scopeWhere(opts.scope),
    },
    orderBy: [{ createdAt: "desc" }],
    take: opts.take ?? 100,
    select: SELECT,
  });
  const units = await unitsFor(companyId, rows.map((r) => r.productId));
  return rows.map((r) => map(r as unknown as Raw, units));
}

export async function readWriteOff(
  companyId: string,
  id: string,
  scope: readonly string[],
): Promise<WriteOffRow | null> {
  const r = await prisma.stockWriteOff.findFirst({
    where: { id, companyId, ...scopeWhere(scope) },
    select: SELECT,
  });
  if (!r) return null;
  const units = await unitsFor(companyId, [r.productId]);
  return map(r as unknown as Raw, units);
}

export async function countPendingWriteOffs(companyId: string, scope: readonly string[]): Promise<number> {
  return prisma.stockWriteOff.count({ where: { companyId, status: "PENDING", ...scopeWhere(scope) } });
}
