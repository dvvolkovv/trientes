/**
 * Акт списания — запись (слайс JQ). Остаток меняет тот же `applyDeltas` (BI), что
 * движения склада, касса и приёмка поставщику: у числа один автор.
 *
 * Акт пишет движение `ISSUE` в миг составления — товар уходит из продаж сразу, это и
 * есть карантин. Утверждение остатка не трогает (товар уже не в продаже), отказ
 * возвращает его встречным приходом на то же место и в ту же партию. Обе строки
 * движения несут `writeOffId`, и журнал проводок решает по самому акту (`writeOffLedger`).
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { can, parsePermissions, permissionsFor, pointScopeAllows } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { NegativeBalance, applyDeltas, type AppliedDelta } from "@/lib/warehouse/apply";
import { emitStockEvents } from "@/lib/automation/stock-emit";
import { DAILY_MOVEMENTS } from "@/lib/warehouse/rules";
import { lotRequired, stockKey } from "@/lib/warehouse/lots";
import { notifyInUserLocale } from "@/lib/notify-user-locale";
import type { CompanyGate } from "@/lib/products/editor-company";
import { closedMonthAt } from "@/lib/accounting/period-guard";
import {
  NOTE_MIN,
  decisionAllowed,
  holdReasonFor,
  parseWriteOff,
  writeOffValue,
} from "@/lib/warehouse/write-off";

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

/** Члены предприятия, кроме `exceptUserId`, у кого есть право вести склады этой точки. */
export async function eligibleDeciders(companyId: string, pointId: string | null, exceptUserId: string | null) {
  const members = await prisma.companyMember.findMany({
    where: { companyId, ...(exceptUserId ? { userId: { not: exceptUserId } } : {}) },
    select: {
      userId: true,
      role: true,
      teamRole: { select: { permissions: true } },
      points: { select: { pointId: true } },
    },
  });
  return members
    .filter((m) => {
      const perms = permissionsFor({
        role: m.role,
        rolePermissions: m.teamRole ? parsePermissions(m.teamRole.permissions) : null,
      });
      if (!can(perms, "warehouses", "EDIT")) return false;
      return pointScopeAllows(
        m.points.map((p) => p.pointId),
        pointId,
      );
    })
    .map((m) => m.userId);
}

export async function createWriteOff(input: {
  companyId: string;
  userId: string;
  gate: CompanyGate;
  productId: string;
  warehouseId: string;
  lotId: string | null;
  reason: string;
  note: string;
  qty: string;
  supplierId: string | null;
  /** Имена уже записанных файлов фото (их пишет дверь `POST /api/write-off`). */
  photoNames?: string[];
}): Promise<{ ok: true; id: string; number: number; pending: boolean; slug: string } | Fail> {
  const { companyId, userId, gate } = input;
  const parsed = parseWriteOff({
    reason: input.reason,
    note: input.note,
    qtyRaw: input.qty,
    supplierId: input.supplierId,
  });
  if (!parsed.ok) return fail(parsed.reason);

  const [warehouse, product, offer, movesToday] = await Promise.all([
    prisma.warehouse.findFirst({
      where: { id: input.warehouseId, companyId, archivedAt: null },
      select: { id: true, pointId: true },
    }),
    prisma.product.findFirst({
      where: { id: input.productId, deletedAt: null },
      select: { id: true, slug: true, name: true },
    }),
    prisma.productOffer.findFirst({
      where: { companyId, productId: input.productId },
      select: { lotTracking: true },
    }),
    prisma.stockMovement.count({ where: { companyId, createdAt: { gte: new Date(Date.now() - 86_400_000) } } }),
  ]);
  if (!warehouse) return fail("warehouse_unknown");
  if (!pointScopeAllows(gate.pointScope, warehouse.pointId)) return fail("forbidden");
  if (!product) return fail("product_not_found");
  if (movesToday >= DAILY_MOVEMENTS) return fail("daily_limit");

  let lot: { id: string; unitCost: Prisma.Decimal | null; costCurrency: string | null } | null = null;
  if (input.lotId) {
    lot = await prisma.productLot.findFirst({
      where: { id: input.lotId, companyId, productId: product.id },
      select: { id: true, unitCost: true, costCurrency: true },
    });
    if (!lot) return fail("lot_unknown");
  } else if (lotRequired("ISSUE", offer?.lotTracking ?? false)) {
    return fail("lot_required");
  }

  if (parsed.reason === "return_supplier") {
    const supplier = await prisma.supplier.findFirst({
      where: { id: input.supplierId ?? "", companyId },
      select: { id: true },
    });
    if (!supplier) return fail("supplier_unknown");
  }

  // stock-all: списывают и просроченную, и отозванную партию — их как раз и списывают.
  const balance = await prisma.stockBalance.findUnique({
    where: {
      warehouseId_productId_lotKey: {
        warehouseId: warehouse.id,
        productId: product.id,
        lotKey: stockKey(lot?.id ?? null),
      },
    },
    select: { qty: true },
  });
  if (Number(balance?.qty ?? 0) < parsed.qty) return fail("insufficient_stock");

  const unitCost = lot?.unitCost === null || lot?.unitCost === undefined ? null : Number(lot.unitCost);
  const costCurrency = lot?.costCurrency ?? null;
  const hold = holdReasonFor({ reason: parsed.reason, qty: parsed.qty, unitCost, costCurrency });

  const applied: AppliedDelta[] = [];
  let created: { id: string; number: number };
  try {
    created = await prisma.$transaction(async (tx) => {
      const seq = await tx.company.update({
        where: { id: companyId },
        data: { writeOffSeq: { increment: 1 } },
        select: { writeOffSeq: true },
      });
      const doc = await tx.stockWriteOff.create({
        data: {
          companyId,
          number: seq.writeOffSeq,
          productId: product.id,
          warehouseId: warehouse.id,
          lotId: lot?.id ?? null,
          qty: new Prisma.Decimal(parsed.qty),
          reason: parsed.reason,
          reasonNote: parsed.note,
          supplierId: parsed.reason === "return_supplier" ? input.supplierId : null,
          unitCost: unitCost === null ? null : new Prisma.Decimal(unitCost),
          costCurrency,
          status: hold ? "PENDING" : "DONE",
          holdReason: hold,
          createdById: userId,
          photos: input.photoNames ?? [],
          ...(hold ? {} : { decidedAt: new Date() }),
        },
        select: { id: true, number: true },
      });
      await tx.stockMovement.create({
        data: {
          companyId,
          productId: product.id,
          kind: "ISSUE",
          status: "DONE",
          fromWarehouseId: warehouse.id,
          qty: new Prisma.Decimal(parsed.qty),
          note: parsed.note,
          lotId: lot?.id ?? null,
          writeOffId: doc.id,
          createdById: userId,
        },
      });
      applied.push(
        ...(await applyDeltas(
          tx,
          product.id,
          [{ warehouseId: warehouse.id, lotId: lot?.id ?? null, delta: -parsed.qty }],
          "ISSUE",
        )),
      );
      return doc;
    });
  } catch (err) {
    if (err instanceof NegativeBalance) return fail("insufficient_stock");
    throw err;
  }

  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "WRITE_OFF_CREATED",
    subject: product.slug,
    meta: {
      number: created.number,
      reason: parsed.reason,
      qty: parsed.qty,
      value: writeOffValue(parsed.qty, unitCost, costCurrency),
      currency: costCurrency,
      ...(hold ? { hold } : {}),
    },
  });
  await emitStockEvents({ companyId, actorUserId: userId, applied, movement: "ISSUE" });

  if (hold) {
    const deciders = await eligibleDeciders(companyId, warehouse.pointId, userId);
    for (const id of deciders) {
      await notifyInUserLocale({
        userId: id,
        source: "company",
        key: "notify.decision.writeOff.pending",
        vars: { number: created.number, name: product.name },
        path: `/cabinet/companies/${companyId}/write-offs/${created.id}`,
        companyId,
      }).catch((e) => console.error("write-off notify failed", e));
    }
  }

  return { ok: true, id: created.id, number: created.number, pending: Boolean(hold), slug: product.slug };
}

export async function decideWriteOff(input: {
  companyId: string;
  userId: string;
  gate: CompanyGate;
  writeOffId: string;
  approve: boolean;
  note: string;
}): Promise<{ ok: true } | Fail> {
  const { companyId, userId, gate } = input;
  const doc = await prisma.stockWriteOff.findFirst({
    where: { id: input.writeOffId, companyId },
    select: {
      id: true,
      number: true,
      status: true,
      createdById: true,
      createdAt: true,
      productId: true,
      warehouseId: true,
      lotId: true,
      qty: true,
      product: { select: { slug: true, name: true } },
      warehouse: { select: { pointId: true } },
    },
  });
  if (!doc) return fail("not_found");
  if (doc.status !== "PENDING") return fail("already_decided");
  const pointId = doc.warehouse?.pointId ?? null;
  if (!pointScopeAllows(gate.pointScope, pointId)) return fail("forbidden");

  const others = await eligibleDeciders(companyId, pointId, doc.createdById ?? userId);
  const allowed = decisionAllowed({
    deciderId: userId,
    authorId: doc.createdById,
    deciderCanEdit: can(gate.permissions, "warehouses", "EDIT"),
    deciderIsOwner: gate.role === "OWNER",
    otherEligible: others.filter((id) => id !== userId).length,
  });
  if (!allowed.ok) return fail(allowed.reason);
  // Решение меняет проводку месяца, в котором акт составлен (расход по нему стал потерей
  // или вернулся). Закрытый консультантом месяц так не меняется (слайс HO).
  if (await closedMonthAt(companyId, doc.createdAt)) return fail("period_closed");

  const note = input.note.trim();
  if (!input.approve && note.length < NOTE_MIN) return fail("decision_note_required");

  const applied: AppliedDelta[] = [];
  const won = await prisma.$transaction(async (tx) => {
    const r = await tx.stockWriteOff.updateMany({
      where: { id: doc.id, status: "PENDING" },
      data: {
        status: input.approve ? "DONE" : "REJECTED",
        decidedById: userId,
        decidedAt: new Date(),
        decisionNote: note || null,
        soleSignOff: allowed.sole,
      },
    });
    if (r.count === 0) return false;
    if (!input.approve && doc.warehouseId) {
      await tx.stockMovement.create({
        data: {
          companyId,
          productId: doc.productId,
          kind: "RECEIPT",
          status: "DONE",
          toWarehouseId: doc.warehouseId,
          qty: doc.qty,
          note,
          lotId: doc.lotId,
          writeOffId: doc.id,
          createdById: userId,
        },
      });
      applied.push(
        ...(await applyDeltas(
          tx,
          doc.productId,
          [{ warehouseId: doc.warehouseId, lotId: doc.lotId, delta: Number(doc.qty) }],
          "RECEIPT",
        )),
      );
    }
    return true;
  });
  if (!won) return fail("already_decided");

  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: input.approve ? "WRITE_OFF_APPROVED" : "WRITE_OFF_REJECTED",
    subject: doc.product.slug,
    meta: { number: doc.number, ...(allowed.sole ? { sole: true } : {}), ...(note ? { note } : {}) },
  });
  if (applied.length) await emitStockEvents({ companyId, actorUserId: userId, applied, movement: "RECEIPT" });
  if (doc.createdById && doc.createdById !== userId) {
    await notifyInUserLocale({
      userId: doc.createdById,
      source: "company",
      key: input.approve ? "notify.decision.writeOff.approved" : "notify.decision.writeOff.rejected",
      vars: { number: doc.number, name: doc.product.name, reason: note || "—" },
      path: `/cabinet/companies/${companyId}/write-offs/${doc.id}`,
      companyId,
    }).catch((e) => console.error("write-off notify failed", e));
  }
  return { ok: true };
}
