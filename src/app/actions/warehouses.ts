"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { canWrite, editorCompany, type CompanyGate } from "@/lib/products/editor-company";
import { movementScopeAllows, pointScopeAllows } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { NegativeBalance, applyDeltas } from "@/lib/warehouse/apply";
import { writeMovement } from "@/lib/warehouse/movement-write";
import { ensureDefaultWarehouses } from "@/lib/warehouse/defaults-write";
import { stockKey } from "@/lib/warehouse/lots";
import { recountDelta } from "@/lib/warehouse/pult";
import { createWriteOff } from "@/lib/warehouse/write-off-write";
import {
  DAILY_MOVEMENTS,
  canArchiveWarehouse,
  cancelPlan,
  checkStock,
  isMoveKind,
  isWarehouseKind,
  movementPlan,
  receivePlan,
  validateMovement,
  validateWarehouse,
  type MoveKind,
} from "@/lib/warehouse/rules";

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

async function requireUser() {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

/**
 * Участок сотрудника: склады, которых он не видит, он и не трогает. Склад без точки
 * (оптовый, сторонний) принадлежит предприятию целиком и в участок не попадает.
 */
async function scopedWarehouses(
  gate: CompanyGate,
  warehouseIds: readonly string[],
): Promise<boolean> {
  if (gate.pointScope.length === 0) return true;
  const ids = warehouseIds.filter(Boolean);
  if (ids.length === 0) return true;
  const rows = await prisma.warehouse.findMany({
    where: { id: { in: [...ids] }, companyId: gate.id },
    select: { id: true, pointId: true },
  });
  if (rows.length !== new Set(ids).size) return false;
  return rows.every((row) => pointScopeAllows(gate.pointScope, row.pointId));
}

export type WarehouseFormInput = {
  kind: string;
  name: string;
  pointId: string | null;
  online: boolean;
  countryCode: string | null;
  address: string | null;
  note: string | null;
};

export async function createWarehouse(companyId: string, input: WarehouseFormInput) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const company = await editorCompany(companyId, userId);
  if (!canWrite(company, "warehouses")) return fail("forbidden");
  if (!isWarehouseKind(input.kind)) return fail("kind_invalid");
  // Сотрудник участка заводит склад только на своей точке.
  if (!pointScopeAllows(company!.pointScope, input.pointId)) return fail("point_forbidden");

  const [count, points] = await Promise.all([
    prisma.warehouse.count({ where: { companyId, archivedAt: null } }),
    prisma.companyPoint.findMany({
      where: { companyId, status: "APPROVED", deletedAt: null, suspendedAt: null },
      select: { id: true },
    }),
  ]);

  // «Онлайн» — свойство полки: у оптового и стороннего склада его быть не может.
  const online = input.kind === "SHELF" ? input.online : false;

  const v = validateWarehouse(
    {
      kind: input.kind,
      name: input.name,
      pointId: input.pointId,
      online,
      countryCode: input.countryCode,
      address: input.address,
    },
    { count, pointIds: points.map((p) => p.id) },
  );
  if (!v.ok) return fail(v.reason);

  const warehouse = await prisma.warehouse.create({
    data: {
      companyId,
      kind: input.kind,
      name: input.name.trim(),
      pointId: input.pointId,
      online,
      countryCode: input.countryCode?.trim() || null,
      address: input.address?.trim() || null,
      note: input.note?.trim() || null,
    },
    select: { id: true },
  });
  await logCompanyAction({ companyId, actorUserId: userId, action: "WAREHOUSE_CREATED", subject: input.name.trim(), meta: { kind: input.kind } });
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/warehouses`, "page");
  return { ok: true as const, id: warehouse.id };
}

export async function renameWarehouse(companyId: string, warehouseId: string, name: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "warehouses")) return fail("forbidden");
  if (!(await scopedWarehouses(gate!, [warehouseId]))) return fail("forbidden");
  if (!name.trim()) return fail("name_required");
  const updated = await prisma.warehouse.updateMany({
    where: { id: warehouseId, companyId },
    data: { name: name.trim() },
  });
  if (updated.count === 0) return fail("not_found");
  await logCompanyAction({ companyId, actorUserId: userId, action: "WAREHOUSE_RENAMED", subject: name.trim() });
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/warehouses`, "page");
  return { ok: true as const };
}

/**
 * Склад архивируется, а не удаляется: движения по нему записаны, и снос стёр бы историю.
 * С остатком — отказ: иначе товар исчезает молча вместе с местом, где он лежал.
 */
export async function archiveWarehouse(companyId: string, warehouseId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "warehouses")) return fail("forbidden");
  if (!(await scopedWarehouses(gate!, [warehouseId]))) return fail("forbidden");

  const warehouse = await prisma.warehouse.findFirst({
    where: { id: warehouseId, companyId },
    select: { id: true, name: true, archivedAt: true, balances: { select: { qty: true } } },
  });
  if (!warehouse) return fail("not_found");
  if (warehouse.archivedAt) return fail("already_archived");

  const total = warehouse.balances.reduce((sum, b) => sum + Number(b.qty), 0);
  const can = canArchiveWarehouse(total);
  if (!can.ok) return fail(can.reason);

  // В пути тоже нельзя оставлять: товар вернётся на архивный склад и повиснет.
  const transit = await prisma.stockMovement.count({
    where: { companyId, status: "IN_TRANSIT", OR: [{ fromWarehouseId: warehouseId }, { toWarehouseId: warehouseId }] },
  });
  if (transit > 0) return fail("transit_pending");

  await prisma.warehouse.update({ where: { id: warehouseId }, data: { archivedAt: new Date() } });
  await logCompanyAction({ companyId, actorUserId: userId, action: "WAREHOUSE_ARCHIVED", subject: warehouse.name });
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/warehouses`, "page");
  return { ok: true as const };
}

export async function restoreWarehouse(companyId: string, warehouseId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "warehouses")) return fail("forbidden");
  if (!(await scopedWarehouses(gate!, [warehouseId]))) return fail("forbidden");
  const updated = await prisma.warehouse.updateMany({
    where: { id: warehouseId, companyId, archivedAt: { not: null } },
    data: { archivedAt: null },
  });
  if (updated.count === 0) return fail("not_found");
  await logCompanyAction({ companyId, actorUserId: userId, action: "WAREHOUSE_RESTORED", subject: warehouseId });
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/warehouses`, "page");
  return { ok: true as const };
}

export type MovementFormInput = {
  kind: string;
  productId: string;
  fromWarehouseId: string | null;
  toWarehouseId: string | null;
  qty: string;
  carrierName: string | null;
  trackingCode: string | null;
  expectedAt: string | null;
  note: string | null;
  /** Партия: выбранная из имеющихся либо названная кодом (слайс EY). */
  lotId?: string | null;
  lotCode?: string | null;
  /** Срок годности новой партии, `YYYY-MM-DD`. */
  lotExpiresAt?: string | null;
  /** Закупочная цена за единицу и её валюта (слайс HI). Называет её только приход. */
  unitCost?: string | null;
  costCurrency?: string | null;
};

function parseQty(raw: string): number | null {
  const text = raw.trim().replace(",", ".");
  if (!/^-?\d+(\.\d{1,3})?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/**
 * Запись движения и остатков — одной транзакцией: движение без остатка оставило бы
 * склад врать, остаток без движения — необъяснимым. Само применение живёт в
 * `src/lib/warehouse/apply.ts`: ту же запись делает приёмка заказа поставщику (BI), и у
 * остатка должен быть один автор.
 */
export async function recordMovement(companyId: string, input: MovementFormInput) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "warehouses")) return fail("forbidden");

  const qty = parseQty(input.qty);
  if (qty === null) return fail("qty_invalid");
  const expectedAt = input.expectedAt ? new Date(input.expectedAt) : null;
  if (expectedAt && Number.isNaN(expectedAt.getTime())) return fail("date_invalid");
  // Срок годности — дата, и хранится концом дня по UTC (приём BF и BN): часового пояса у
  // партии нет, и «до 18:00» означало бы неизвестно чей вечер.
  const lotExpiresAt = input.lotExpiresAt ? new Date(`${input.lotExpiresAt}T23:59:59.999Z`) : null;
  if (lotExpiresAt && Number.isNaN(lotExpiresAt.getTime())) return fail("date_invalid");

  // Вся работа — в единственной двери записи (`writeMovement`, слайс EN): тем же кодом
  // пишет `POST /api/merchant/v1/stock`, и у остатка должен остаться один автор (BI).
  const r = await writeMovement({
    companyId,
    actor: { kind: "user", userId, name: gate?.displayName ?? null },
    pointScope: gate!.pointScope,
    movement: {
      kind: input.kind,
      productId: input.productId,
      fromWarehouseId: input.fromWarehouseId,
      toWarehouseId: input.toWarehouseId,
      qty,
      carrierName: input.carrierName,
      trackingCode: input.trackingCode,
      expectedAt,
      note: input.note,
      // Партия (слайс EY): выбранная или названная кодом — заводит её та же дверь.
      lotId: input.lotId ?? null,
      lotCode: input.lotCode ?? null,
      lotExpiresAt: lotExpiresAt,
      // Себестоимость партии (слайс HI): разбор и отказы — в единственной двери записи.
      unitCost: input.unitCost ?? null,
      costCurrency: input.costCurrency ?? null,
    },
  });
  if (!r.ok) return fail(r.reason);

  revalidatePath(`/[locale]/cabinet/companies/${companyId}/warehouses`, "page");
  revalidatePath(`/[locale]/product/${r.slug}`, "page");
  return { ok: true as const, id: r.id, status: r.status };
}

/** Приём доехавшего: только теперь товар ложится на полку получателя. */
export async function receiveMovement(companyId: string, movementId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "warehouses")) return fail("forbidden");

  const movement = await prisma.stockMovement.findFirst({
    where: { id: movementId, companyId },
    select: {
      id: true,
      status: true,
      qty: true,
      productId: true,
      fromWarehouseId: true,
      toWarehouseId: true,
      lotId: true,
    },
  });
  if (!movement) return fail("not_found");
  if (!(await scopedWarehouses(gate!, [movement.fromWarehouseId, movement.toWarehouseId].filter((x): x is string => Boolean(x))))) {
    return fail("forbidden");
  }

  const plan = receivePlan({
    status: movement.status,
    fromWarehouseId: movement.fromWarehouseId,
    toWarehouseId: movement.toWarehouseId,
    qty: Number(movement.qty),
    // Доехала **та же** партия, которую отправили: партия это свойство товара, а не места.
    lotId: movement.lotId,
  });
  if (!plan.ok) return fail(plan.reason);

  const applied = await prisma.$transaction(async (tx) => {
    // Условие по прежнему состоянию: два одновременных приёма не зачислят товар дважды.
    const claimed = await tx.stockMovement.updateMany({
      where: { id: movement.id, status: "IN_TRANSIT" },
      data: { status: "DONE", arrivedAt: new Date() },
    });
    if (claimed.count === 0) return false;
    await applyDeltas(tx, movement.productId, plan.deltas, "TRANSFER");
    return true;
  });
  if (!applied) return fail("not_in_transit");

  await logCompanyAction({ companyId, actorUserId: userId, action: "MOVEMENT_RECEIVED", subject: movementId });
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/warehouses`, "page");
  return { ok: true as const };
}

/** Отмена транзита — встречное движение: журнал неизменяем, запись получает пару. */
export async function cancelMovement(companyId: string, movementId: string, reason: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "warehouses")) return fail("forbidden");

  const movement = await prisma.stockMovement.findFirst({
    where: { id: movementId, companyId },
    select: {
      id: true,
      status: true,
      qty: true,
      productId: true,
      fromWarehouseId: true,
      toWarehouseId: true,
      kind: true,
      lotId: true,
    },
  });
  if (!movement) return fail("not_found");
  if (!(await scopedWarehouses(gate!, [movement.fromWarehouseId, movement.toWarehouseId].filter((x): x is string => Boolean(x))))) {
    return fail("forbidden");
  }
  const note = (reason ?? "").trim();
  if (note.length < 3) return fail("reason_required");

  const plan = cancelPlan({
    status: movement.status,
    fromWarehouseId: movement.fromWarehouseId,
    toWarehouseId: movement.toWarehouseId,
    qty: Number(movement.qty),
    // Вернулась та же партия: встречное движение — пара отменённому, а не новый товар.
    lotId: movement.lotId,
  });
  if (!plan.ok) return fail(plan.reason);

  const applied = await prisma.$transaction(async (tx) => {
    const claimed = await tx.stockMovement.updateMany({
      where: { id: movement.id, status: "IN_TRANSIT" },
      data: { status: "CANCELLED" },
    });
    if (claimed.count === 0) return false;
    await tx.stockMovement.create({
      data: {
        companyId,
        productId: movement.productId,
        kind: "RECEIPT",
        status: "DONE",
        toWarehouseId: movement.fromWarehouseId,
        qty: new Prisma.Decimal(Number(movement.qty)),
        lotId: movement.lotId,
        note,
        reverseOfId: movement.id,
        createdById: userId,
      },
    });
    await applyDeltas(tx, movement.productId, plan.deltas, "RECEIPT");
    return true;
  });
  if (!applied) return fail("not_cancellable");

  await logCompanyAction({ companyId, actorUserId: userId, action: "MOVEMENT_CANCELLED", subject: movementId, meta: { reason: note } });
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/warehouses`, "page");
  return { ok: true as const };
}

/**
 * «Завести склады сами» (слайс IP): основной склад и полка на каждую одобренную точку.
 * Заводится только недостающее, поэтому повторное нажатие безвредно. Право то же, что у
 * ручного заведения; сотрудник участка этой кнопкой не пользуется — она заводит склады на
 * все точки сразу, а его участок уже всех.
 */
export async function createDefaultWarehouses(companyId: string, locale: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "warehouses")) return fail("forbidden");
  if (gate!.pointScope.length > 0) return fail("point_forbidden");
  const r = await ensureDefaultWarehouses({ companyId, actorUserId: userId, locale });
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/warehouses`, "page");
  return { ok: true as const, created: r.created, overflow: r.overflow };
}

/**
 * Пересчёт с пульта товара (слайс JP): человек называет, сколько насчитал, а поправкой
 * проводится только разница. Записанное число читается здесь, на сервере, — иначе два
 * пересчёта подряд с одной открытой страницы провели бы разницу дважды. Пишет та же
 * дверь `writeMovement`, что форма поправки на странице склада (правило BI), и причина
 * обязательна там же.
 */
export async function recountStock(
  companyId: string,
  input: { productId: string; warehouseId: string; lotId: string | null; counted: string; reason: string },
) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "warehouses")) return fail("forbidden");

  // stock-all: пересчёт сверяет с записанным числом строки — годным или нет.
  const balance = await prisma.stockBalance.findFirst({
    where: {
      productId: input.productId,
      warehouseId: input.warehouseId,
      lotKey: stockKey(input.lotId),
      warehouse: { companyId },
    },
    select: { qty: true },
  });
  const d = recountDelta(Number(balance?.qty ?? 0), input.counted);
  if (!d.ok) return fail(d.reason === "same" ? "recount_same" : d.reason);

  // Недостача — акт списания, а не поправка (слайс JQ): товара нет, и это подтверждает
  // второй человек; до решения разница в продаже не числится. Излишек — поправка, как был.
  if (d.delta < 0) {
    if (input.reason.trim().length < 3) return fail("reason_required");
    const w = await createWriteOff({
      companyId,
      userId,
      gate: gate!,
      productId: input.productId,
      warehouseId: input.warehouseId,
      lotId: input.lotId,
      reason: "shortage",
      note: input.reason,
      qty: String(-d.delta),
      supplierId: null,
    });
    if (!w.ok) return fail(w.reason);
    revalidatePath(`/[locale]/cabinet/companies/${companyId}/warehouses`, "page");
    revalidatePath(`/[locale]/cabinet/companies/${companyId}/write-offs`, "page");
    revalidatePath(`/[locale]/product/${w.slug}`, "page");
    return { ok: true as const, delta: d.delta, writeOff: { id: w.id, number: w.number, pending: w.pending } };
  }

  const r = await writeMovement({
    companyId,
    actor: { kind: "user", userId, name: gate?.displayName ?? null },
    pointScope: gate!.pointScope,
    movement: {
      kind: "ADJUST",
      productId: input.productId,
      fromWarehouseId: null,
      toWarehouseId: input.warehouseId,
      qty: d.delta,
      carrierName: null,
      trackingCode: null,
      expectedAt: null,
      note: input.reason,
      lotId: input.lotId,
      lotCode: null,
      lotExpiresAt: null,
    },
  });
  if (!r.ok) return fail(r.reason);
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/warehouses`, "page");
  revalidatePath(`/[locale]/product/${r.slug}`, "page");
  return { ok: true as const, delta: d.delta };
}
