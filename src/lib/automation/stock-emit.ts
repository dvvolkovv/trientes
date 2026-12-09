/**
 * События остатка: «изменился» (слайс EO, ТЗ 16.3 «изменение цены или остатка»),
 * «кончается» и «кончился» (слайс CO). Зовётся **после коммита** движения — откатившийся
 * расход факта не оставляет.
 *
 * Числа «до» и «после» приходят от `applyDeltas` (он единственный автор остатка), порог
 * — из правила автозаказа BI. Второго места для порога не заводим: правила нет — порог
 * ноль, и тогда работает только «кончился».
 */
import { prisma } from "@/lib/prisma";
import { emitCompanyEvent } from "@/lib/automation/emit";
import { crossedThresholds, type StockChange } from "@/lib/automation/stock-events";
import type { AppliedDelta } from "@/lib/warehouse/apply";

/**
 * Событий «остаток изменился» на одно движение. Сторож, а не норма: в чеке до 50 строк
 * (CK), и обход должен быть конечным. Обрезанное называется числом в логе (правило BK).
 */
export const MAX_STOCK_EVENTS = 50;

export async function emitStockEvents(input: {
  companyId: string;
  actorUserId: string | null;
  applied: readonly AppliedDelta[];
  /** Вид движения — его знает вызывающий: `AppliedDelta` несёт только числа. */
  movement?: string | null;
}): Promise<void> {
  try {
    const spent = input.applied.filter((a) => a.delta < 0);
    const touched = input.applied.filter((a) => a.delta !== 0);
    if (touched.length === 0) return;

    const warehouseIds = [...new Set(touched.map((a) => a.warehouseId))];
    const productIds = [...new Set(touched.map((a) => a.productId))];
    const [rules, warehouses, products] = await Promise.all([
      prisma.reorderRule.findMany({
        where: { companyId: input.companyId, warehouseId: { in: warehouseIds }, productId: { in: productIds } },
        select: { warehouseId: true, productId: true, minQty: true },
      }),
      prisma.warehouse.findMany({
        where: { id: { in: warehouseIds } },
        select: { id: true, name: true, pointId: true, point: { select: { name: true } } },
      }),
      prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true, slug: true } }),
    ]);

    const minQty = new Map(rules.map((r) => [`${r.warehouseId}:${r.productId}`, Number(r.minQty)]));
    const byWarehouse = new Map(warehouses.map((w) => [w.id, w]));
    const byProduct = new Map(products.map((p) => [p.id, p]));

    // «Изменение остатка» — одно событие на одну пару «склад × товар»: перемещение меняет
    // остаток двух складов, значит два события, и это честнее одного «переместили».
    const shown = touched.slice(0, MAX_STOCK_EVENTS);
    if (shown.length < touched.length) {
      console.warn("stock_events_trimmed", input.companyId, touched.length - shown.length);
    }
    for (const change of shown) {
      const warehouse = byWarehouse.get(change.warehouseId);
      const product = byProduct.get(change.productId);
      await emitCompanyEvent({
        companyId: input.companyId,
        kind: "STOCK_CHANGED",
        subject: product?.name ?? null,
        actorUserId: input.actorUserId,
        data: {
          productId: change.productId,
          productName: product?.name ?? null,
          productSlug: product?.slug ?? null,
          warehouseId: change.warehouseId,
          warehouseName: warehouse?.name ?? null,
          pointId: warehouse?.pointId ?? null,
          pointName: warehouse?.point?.name ?? null,
          movement: input.movement ?? null,
          delta: change.delta,
          // Остаток склада по товару, а не остаток партии (слайс EY): правило «кончилось
          // на полке» про полку, и сумма живых партий — её число.
          onHand: change.warehouseAfter,
          lotId: change.lotId,
        },
      });
    }

    if (spent.length === 0) return;

    const changes: StockChange[] = spent.map((a) => ({
      warehouseId: a.warehouseId,
      productId: a.productId,
      // Порог считается по складу: с партиями (слайс EY) расход из одной партии не
      // означает, что на полке кончилось — там могут лежать другие.
      before: a.warehouseAfter - a.delta,
      after: a.warehouseAfter,
      minQty: minQty.get(`${a.warehouseId}:${a.productId}`) ?? 0,
    }));

    for (const crossing of crossedThresholds(changes)) {
      const warehouse = byWarehouse.get(crossing.warehouseId);
      const product = byProduct.get(crossing.productId);
      await emitCompanyEvent({
        companyId: input.companyId,
        kind: crossing.kind,
        subject: product?.name ?? null,
        actorUserId: input.actorUserId,
        data: {
          productId: crossing.productId,
          productName: product?.name ?? null,
          productSlug: product?.slug ?? null,
          warehouseId: crossing.warehouseId,
          warehouseName: warehouse?.name ?? null,
          pointId: warehouse?.pointId ?? null,
          pointName: warehouse?.point?.name ?? null,
          onHand: crossing.onHand,
          minQty: crossing.minQty,
        },
      });
    }
  } catch (error) {
    // Сбой автоматизации работу не роняет: движение остатка дороже события о нём.
    console.error("automation_stock_emit_failed", input.companyId, error);
  }
}
