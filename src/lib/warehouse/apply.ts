/**
 * Применение движения к остаткам. Жило внутри `src/app/actions/warehouses.ts`; вынесено
 * в слайсе BI, потому что ту же запись делает приёмка заказа поставщику: у остатка
 * **один автор**, и вторая копия правила разошлась бы с первой (прецедент — `editorCompany`
 * в BC).
 *
 * Проверка «хватает ли» делается по **получившемуся** числу внутри транзакции: проверка
 * «до» под двумя одновременными расходами пропускает оба, а `UPDATE … increment`
 * блокирует строку. Ушло в минус — вся транзакция откатывается.
 *
 * Возвращает получившиеся числа (слайс CO): по ним считается пересечение порога остатка,
 * и второго запроса в базу для этого не нужно — «до» это `after - delta`. Автор остатка
 * один, значит и число «после» должно приходить от него.
 *
 * Слайс EY добавил партию. Два следствия, и оба здесь: ключ строки — склад × товар ×
 * партия (`lotKey`, см. `stockKey`), а снимок срока партии (`expiresAt`) ставит эта
 * функция и только она — иначе у снимка появился бы второй автор и просрочка считалась
 * бы по разным числам в разных местах. `after` при этом остаётся остатком **партии**, а
 * `warehouseAfter` — доступным остатком склада по товару: пороги заказа и события
 * считаются по складу, а не по партии.
 */
import { Prisma } from "@prisma/client";
import type { Delta, MoveKind } from "@/lib/warehouse/rules";
import { availableStockWhere, expirySnapshot, stockKey } from "@/lib/warehouse/lots";

/** Остаток в минус ушёл уже после записи — значит гонка: откатываем всю транзакцию. */
export class NegativeBalance extends Error {}

export type AppliedDelta = {
  warehouseId: string;
  productId: string;
  lotId: string | null;
  delta: number;
  /** Остаток этой партии после движения. */
  after: number;
  /** Доступный остаток склада по товару: сумма живых партий (просрочка не считается). */
  warehouseAfter: number;
};

export async function applyDeltas(
  tx: Prisma.TransactionClient,
  productId: string,
  deltas: readonly Delta[],
  kind: MoveKind,
): Promise<AppliedDelta[]> {
  const applied: AppliedDelta[] = [];
  // Срок партии читается один раз на транзакцию: у снимка один автор, и брать его из
  // входных данных нельзя — вызывающий прислал бы своё значение.
  const expiry = new Map<string, Date | null>();
  for (const d of deltas) {
    if (!d.lotId || expiry.has(d.lotId)) continue;
    const lot = await tx.productLot.findUnique({ where: { id: d.lotId }, select: { expiresAt: true } });
    expiry.set(d.lotId, lot?.expiresAt ?? null);
  }
  const now = new Date();
  for (const d of deltas) {
    const lotId = d.lotId ?? null;
    const expiresAt = expirySnapshot(lotId ? expiry.get(lotId) : null);
    const row = await tx.stockBalance.upsert({
      where: {
        warehouseId_productId_lotKey: {
          warehouseId: d.warehouseId,
          productId,
          lotKey: stockKey(lotId),
        },
      },
      create: {
        warehouseId: d.warehouseId,
        productId,
        lotId,
        lotKey: stockKey(lotId),
        expiresAt,
        qty: new Prisma.Decimal(d.delta),
      },
      update: { qty: { increment: new Prisma.Decimal(d.delta) }, expiresAt },
      select: { qty: true },
    });
    if (kind !== "ADJUST" && Number(row.qty) < 0) throw new NegativeBalance();
    const total = await tx.stockBalance.aggregate({
      where: { warehouseId: d.warehouseId, productId, ...availableStockWhere(now) },
      _sum: { qty: true },
    });
    applied.push({
      warehouseId: d.warehouseId,
      productId,
      lotId,
      delta: d.delta,
      after: Number(row.qty),
      warehouseAfter: Number(total._sum.qty ?? 0),
    });
  }
  return applied;
}
