/**
 * Применение адресного отзыва партии к продавцам — **единственная дверь** (слайс EZ, ТЗ
 * WPP 12.3). Правило «что гасить» чистое и живёт в `lifecycle.ts`; здесь оно применяется
 * к базе, и у снимка `StockBalance.recalledAt` один автор (правило EY о снимке срока).
 *
 * Зовут её три пути, и это важно: объявление отзыва, его отмена и **приёмка партии**
 * (`ensureLot`). Без третьего отзыв обходился бы новым приходом — ровно дефект того
 * класса, который живой прогон DV нашёл у предложения, заведённого после объявления.
 */
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { lotCodeRecalled, sellerRecallHold, type RecallScope } from "@/lib/products/lifecycle";

type Tx = Prisma.TransactionClient;

export type RecallApplySummary = {
  /** Предложений, погашенных целиком: продавец партий не ведёт либо отозваны все выпуски. */
  offersHeld: number;
  /** Партий, помеченных отозванными у всех предприятий, включая производителя. */
  lotsFlagged: number;
  /** Строк остатка, выведенных из наличия пометкой. */
  stockRows: number;
};

/**
 * Пометить отозванное. При `scope = ALL` партии не помечаются вовсе: hold предложения уже
 * гасит всё, и вторая пометка была бы вторым механизмом одного факта (правило BI).
 */
export async function applyRecall(
  tx: Tx,
  input: {
    recallId: string;
    scope: RecallScope;
    codes: readonly string[];
    /** Паспорт и — у модели — её варианты (приём `cascadeSupervision` DT). */
    productIds: readonly string[];
    now: Date;
  },
): Promise<RecallApplySummary> {
  const ids = [...input.productIds];
  const offers = await tx.productOffer.findMany({
    where: { productId: { in: ids } },
    select: { id: true, companyId: true, productId: true, lotTracking: true },
  });

  // stock-all: правило «есть ли у продавца остаток без партии» обязано видеть весь
  // остаток, включая просроченный и уже отозванный — иначе «не знаю, что на полке»
  // считалось бы по половине строк.
  const balances = await tx.stockBalance.findMany({
    where: { productId: { in: ids } },
    select: { productId: true, lotId: true, qty: true, warehouse: { select: { companyId: true } } },
  });

  let offersHeld = 0;
  const holdIds: string[] = [];
  for (const offer of offers) {
    const rows = balances
      .filter((b) => b.productId === offer.productId && b.warehouse.companyId === offer.companyId)
      .map((b) => ({ lotId: b.lotId, qty: Number(b.qty) }));
    if (sellerRecallHold(input.scope, offer, rows) === "offer") holdIds.push(offer.id);
  }
  if (holdIds.length > 0) {
    const res = await tx.productOffer.updateMany({
      where: { id: { in: holdIds } },
      data: { recallHoldAt: input.now },
    });
    offersHeld = res.count;
  }

  if (input.scope === "ALL" || input.codes.length === 0) {
    return { offersHeld, lotsFlagged: 0, stockRows: 0 };
  }

  const lots = await tx.productLot.findMany({
    where: { productId: { in: ids } },
    select: { id: true, code: true, recallId: true },
  });
  const hit = lots.filter((l) => !l.recallId && lotCodeRecalled(l.code, input.codes)).map((l) => l.id);
  if (hit.length === 0) return { offersHeld, lotsFlagged: 0, stockRows: 0 };

  await tx.productLot.updateMany({ where: { id: { in: hit } }, data: { recallId: input.recallId } });
  // stock-all: снимок ставится именно тем строкам, которые надо вывести из наличия, —
  // условие `availableStockWhere` здесь было бы отбором по тому, что мы меняем.
  const rows = await tx.stockBalance.updateMany({
    where: { lotId: { in: hit } },
    data: { recalledAt: input.now },
  });
  return { offersHeld, lotsFlagged: hit.length, stockRows: rows.count };
}

/** Снять пометки отозванного: тревога ложная или причина устранена. */
export async function clearRecall(
  tx: Tx,
  input: { recallId: string; productIds: readonly string[] },
): Promise<{ lotsCleared: number; stockRows: number }> {
  const lots = await tx.productLot.findMany({
    where: { recallId: input.recallId },
    select: { id: true },
  });
  const ids = lots.map((l) => l.id);
  await tx.productOffer.updateMany({
    where: { productId: { in: [...input.productIds] } },
    data: { recallHoldAt: null },
  });
  if (ids.length === 0) return { lotsCleared: 0, stockRows: 0 };
  // stock-all: снимаем снимок именно у этих строк — отбор по наличию вернул бы пустоту,
  // потому что отозванные строки из наличия как раз и выведены.
  const rows = await tx.stockBalance.updateMany({ where: { lotId: { in: ids } }, data: { recalledAt: null } });
  await tx.productLot.updateMany({ where: { id: { in: ids } }, data: { recallId: null } });
  return { lotsCleared: ids.length, stockRows: rows.count };
}

/**
 * Живой адресный отзыв этого паспорта. Варианту годится отзыв его модели: объявление
 * каскадит на варианты, а строка отзыва лежит у модели (приём DT).
 */
export async function findActiveBatchRecall(productId: string): Promise<
  { id: string; codes: string[] } | null
> {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { id: true, parentId: true },
  });
  if (!product) return null;
  const ids = product.parentId ? [product.id, product.parentId] : [product.id];
  const recall = await prisma.productRecall.findFirst({
    where: { productId: { in: ids }, liftedAt: null, scope: "BATCHES" },
    orderBy: { createdAt: "desc" },
    select: { id: true, batchCodes: true },
  });
  if (!recall) return null;
  return { id: recall.id, codes: recall.batchCodes };
}

/**
 * Приёмка партии с отозванным кодом: пометить сразу. Иначе продавец, принявший коробку
 * после объявления, торговал бы отозванным — отзыв обходился бы новым приходом.
 */
export async function flagLotIfRecalled(lot: { id: string; productId: string; code: string }): Promise<boolean> {
  const recall = await findActiveBatchRecall(lot.productId);
  if (!recall) return false;
  if (!lotCodeRecalled(lot.code, recall.codes)) return false;
  const now = new Date();
  await prisma.$transaction([
    prisma.productLot.update({ where: { id: lot.id }, data: { recallId: recall.id } }),
    // stock-all: см. выше — метим именно эти строки.
    prisma.stockBalance.updateMany({ where: { lotId: lot.id }, data: { recalledAt: now } }),
  ]);
  return true;
}
