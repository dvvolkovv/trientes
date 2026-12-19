/**
 * Запись движения склада — **единственная дверь** (правило BI «у остатка один автор»).
 *
 * Жила внутри `src/app/actions/warehouses.ts`; вынесена в слайсе EN, потому что то же
 * пишет `POST /api/merchant/v1/stock`. Применение к остаткам живёт ещё глубже —
 * `src/lib/warehouse/apply.ts` (BI): его зовут и приёмка заказа поставщику, и касса.
 *
 * Право здесь **не проверяется**: у человека его спрашивает `canWrite(gate, "warehouses")`,
 * у ключа — право `stock:write`. Участок по точкам приходит параметром: у сотрудника
 * свой, у ключа пустой (`actorPointScope`) — ключ принадлежит предприятию целиком.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { movementScopeAllows } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { NegativeBalance, applyDeltas, type AppliedDelta } from "@/lib/warehouse/apply";
import { emitStockEvents } from "@/lib/automation/stock-emit";
import {
  DAILY_MOVEMENTS,
  balanceKey,
  checkStock,
  isMoveKind,
  movementPlan,
  validateMovement,
  type MoveKind,
} from "@/lib/warehouse/rules";
import { lotRequired } from "@/lib/warehouse/lots";
import { parseUnitCost } from "@/lib/warehouse/cost";
import { ensureLot } from "@/lib/warehouse/lot-write";
import { actorMeta, actorUserId, type WriteActor } from "@/lib/write-actor";

export type MovementWriteInput = {
  kind: string;
  productId: string;
  fromWarehouseId: string | null;
  toWarehouseId: string | null;
  /** Уже разобранное число: формы и API приводят строку к числу своими правилами. */
  qty: number;
  carrierName: string | null;
  trackingCode: string | null;
  expectedAt: Date | null;
  note: string | null;
  /**
   * Ключ учётной системы (слайс EN). Повтор запроса с тем же ключом **не записывает
   * второе движение**: сеть оборвалась после записи, внешняя система повторила — и на
   * полке вдвое больше товара, чем приехало. Пусто — запись как раньше: требовать ключ
   * значило бы запереть простого клиента, который шлёт один запрос руками.
   */
  externalId?: string | null;
  /**
   * Партия (слайс EY). Либо выбранная (`lotId`), либо названная кодом (`lotCode`) — у
   * прихода второе удобнее: коробку с партией набирают стоя у полки, и «сперва заведите
   * партию на другом экране» означало бы, что партии никто не ведёт. Код ищется без
   * учёта регистра и заводится, если такого ещё нет.
   */
  lotId?: string | null;
  lotCode?: string | null;
  lotExpiresAt?: Date | null;
  /**
   * Себестоимость единицы и её валюта (слайс HI). Называет её **только приход**: расход
   * списывает то, что уже лежит, и своя цена у него означала бы второго автора числа
   * (правило BI). Себестоимость принадлежит партии — приход без партии её не несёт.
   */
  unitCost?: string | number | null;
  costCurrency?: string | null;
};

export type MovementWriteFail = { ok: false; reason: string };
export type MovementWriteOk = {
  ok: true;
  id: string;
  status: string;
  slug: string;
  /** Получившиеся остатки: число приходит от единственного автора остатка (BI). */
  applied: AppliedDelta[];
  /** Повтор по ключу идемпотентности: движение то же, второго прихода нет. */
  duplicate: boolean;
};

const fail = (reason: string): MovementWriteFail => ({ ok: false, reason });

export async function writeMovement(input: {
  companyId: string;
  actor: WriteActor;
  /** Пусто — все склады предприятия (ключ API, владелец без участка). */
  pointScope: readonly string[];
  movement: MovementWriteInput;
}): Promise<MovementWriteOk | MovementWriteFail> {
  const { companyId, actor } = input;
  const m = input.movement;
  if (!isMoveKind(m.kind)) return fail("kind_invalid");

  const v = validateMovement({
    kind: m.kind,
    fromWarehouseId: m.fromWarehouseId,
    toWarehouseId: m.toWarehouseId,
    qty: m.qty,
    note: m.note,
    carrierName: m.carrierName,
  });
  if (!v.ok) return fail(v.reason);

  // Повтор по ключу идемпотентности ищется **до** работы и отвечает прежним движением:
  // «уже записано» — это не отказ, а тот же исход (прецедент условного `updateMany` в AO).
  const external = m.externalId?.trim() || null;
  if (external) {
    const prior = await prisma.stockMovement.findFirst({
      where: { companyId, externalId: external },
      select: { id: true, status: true, productId: true, product: { select: { slug: true } } },
    });
    if (prior) {
      return {
        ok: true as const,
        id: prior.id,
        status: prior.status,
        slug: prior.product.slug,
        applied: [],
        duplicate: true,
      };
    }
  }

  // Склады — только свои и не архивные: архивный склад новых движений не принимает.
  const ids = [m.fromWarehouseId, m.toWarehouseId].filter((x): x is string => Boolean(x));
  const [warehouses, product, movesToday] = await Promise.all([
    prisma.warehouse.findMany({
      where: { id: { in: ids }, companyId, archivedAt: null },
      select: { id: true, pointId: true },
    }),
    prisma.product.findFirst({ where: { id: m.productId, deletedAt: null }, select: { id: true, slug: true } }),
    prisma.stockMovement.count({ where: { companyId, createdAt: { gte: new Date(Date.now() - 86_400_000) } } }),
  ]);
  if (warehouses.length !== new Set(ids).size) return fail("warehouse_unknown");
  // Оба конца — в участке: иначе сотрудник вывозил бы товар на склад, которого не видит.
  const pointOf = (id: string | null) => (id ? (warehouses.find((w) => w.id === id)?.pointId ?? null) : undefined);
  if (
    !movementScopeAllows(input.pointScope, {
      ...(m.fromWarehouseId ? { fromPointId: pointOf(m.fromWarehouseId) } : {}),
      ...(m.toWarehouseId ? { toPointId: pointOf(m.toWarehouseId) } : {}),
    })
  ) {
    return fail("forbidden");
  }
  if (!product) return fail("product_not_found");
  // Потолок — тот же счётчик, что у человека: ключ не обходит ограничитель, который
  // человек обойти не может (дословно правило CO о потолках задач).
  if (movesToday >= DAILY_MOVEMENTS) return fail("daily_limit");

  // Партия: выбранная годится только своя и только этого товара, названная кодом
  // заводится единственной дверью (`ensureLot`). Учёт включён у предложения — партия
  // обязательна, и это проверяется до записи, чтобы отказать словами.
  let lotId: string | null = null;
  const offer = await prisma.productOffer.findFirst({
    where: { companyId, productId: product.id },
    select: { lotTracking: true },
  });
  const typedCode = m.lotCode?.trim() || null;
  if (m.lotId) {
    const own = await prisma.productLot.findFirst({
      where: { id: m.lotId, companyId, productId: product.id },
      select: { id: true },
    });
    if (!own) return fail("lot_unknown");
    lotId = own.id;
  } else if (typedCode) {
    const made = await ensureLot({
      companyId,
      productId: product.id,
      code: typedCode,
      expiresAt: m.lotExpiresAt ?? null,
      // Себестоимость называет приход, и она же поправит её у уже заведённой партии: у
      // числа один автор, и второй его копии в этом файле быть не должно.
      ...(m.kind === "RECEIPT" ? { unitCost: m.unitCost, costCurrency: m.costCurrency } : {}),
      userId: actorUserId(actor),
    });
    if (!made.ok) return fail(made.reason);
    lotId = made.id;
  }
  if (!lotId && lotRequired(m.kind as MoveKind, offer?.lotTracking ?? false)) return fail("lot_required");

  // Себестоимость: разбор до записи, чтобы отказать словами. Названа при расходе — отказ
  // своим кодом: «такого поля нет» было бы неправдой, а молчаливый пропуск читался бы как
  // «записали» (правило BK).
  const cost = parseUnitCost({ unitCost: m.unitCost, costCurrency: m.costCurrency });
  if (!cost.ok) return fail(cost.reason);
  if (cost.value && m.kind !== "RECEIPT") return fail("cost_only_receipt");
  if (cost.value && !lotId) return fail("cost_needs_lot");
  // Партию по коду заводит `ensureLot` уже с себестоимостью; у выбранной партии её
  // перезаписывает приход — у числа один автор, и это та же дверь.
  if (cost.value && lotId && m.lotId) {
    await prisma.productLot.update({
      where: { id: lotId },
      data: { unitCost: cost.value.unitCost, costCurrency: cost.value.costCurrency },
    });
  }

  const plan = movementPlan({
    kind: m.kind,
    fromWarehouseId: m.fromWarehouseId,
    toWarehouseId: m.toWarehouseId,
    qty: m.qty,
    note: m.note,
    carrierName: m.carrierName,
    lotId,
  });

  // Ранняя проверка остатка — чтобы отказать словами, не записав ничего. Решающей она
  // быть не может: под двумя одновременными расходами «до» пропускает оба, и настоящим
  // охранником остаётся проверка получившегося числа внутри транзакции.
  // stock-all: движение работает и с просроченной партией — её как раз и списывают
  // расходом или поправкой.
  const current = await prisma.stockBalance.findMany({
    where: { productId: product.id, warehouseId: { in: plan.deltas.map((d) => d.warehouseId) } },
    select: { warehouseId: true, lotId: true, qty: true },
  });
  // Ключ — склад и партия: у товара с партиями «на полке десять» не значит «десять в
  // этой партии».
  const have = Object.fromEntries(current.map((b) => [balanceKey(b.warehouseId, b.lotId), Number(b.qty)]));
  const enough = checkStock(plan.deltas, have, m.kind as MoveKind);
  if (!enough.ok) return fail(enough.reason);

  const applied: AppliedDelta[] = [];
  try {
    const movement = await prisma.$transaction(async (tx) => {
      const created = await tx.stockMovement.create({
        data: {
          companyId,
          productId: product.id,
          kind: m.kind as MoveKind,
          status: plan.status,
          fromWarehouseId: m.fromWarehouseId,
          toWarehouseId: m.toWarehouseId,
          qty: new Prisma.Decimal(m.qty),
          carrierName: m.carrierName?.trim() || null,
          trackingCode: m.trackingCode?.trim() || null,
          shippedAt: plan.status === "IN_TRANSIT" ? new Date() : null,
          expectedAt: m.expectedAt,
          arrivedAt: plan.status === "DONE" && m.kind === "TRANSFER" ? new Date() : null,
          note: m.note?.trim() || null,
          lotId,
          createdById: actorUserId(actor),
          externalId: external,
        },
        select: { id: true },
      });
      applied.push(...(await applyDeltas(tx, product.id, plan.deltas, m.kind as MoveKind)));
      return created;
    });
    await logCompanyAction({
      companyId,
      actorUserId: actorUserId(actor),
      action: "MOVEMENT_RECORDED",
      subject: product.slug,
      meta: { kind: m.kind, qty: m.qty, status: plan.status, ...(lotId ? { lot: typedCode ?? lotId } : {}), ...actorMeta(actor) },
    });
    // Изменение остатка (EO) и пересечение порога (CO) — после коммита: откатившийся
    // расход факта не оставляет.
    await emitStockEvents({ companyId, actorUserId: actorUserId(actor), applied, movement: m.kind });
    return {
      ok: true as const,
      id: movement.id,
      status: plan.status,
      slug: product.slug,
      applied,
      duplicate: false,
    };
  } catch (err) {
    if (err instanceof NegativeBalance) return fail("insufficient_stock");
    // Гонка двух одновременных запросов с одним ключом идемпотентности: второй упирается
    // в уникальность и честно отвечает «уже записано», а не заводит второй приход.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002" && external) {
      const prior = await prisma.stockMovement.findFirst({
        where: { companyId, externalId: external },
        select: { id: true, status: true },
      });
      if (prior) {
        return {
          ok: true as const,
          id: prior.id,
          status: prior.status,
          slug: product.slug,
          applied: [],
          duplicate: true,
        };
      }
    }
    throw err;
  }
}
