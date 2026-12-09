/**
 * Чтение для адресного отзыва партии (слайс EZ): свои партии производителю — чтобы он
 * **выбирал из списка**, а не вспоминал код по памяти, и свои отозванные партии продавцу —
 * чтобы он знал, что именно списать и вернуть.
 *
 * Выбор из списка не отменяет набора руками: партия могла уйти в розницу, а у
 * производителя строки склада нет вовсе — у нас он вправе не вести склад (решение спеки).
 */
import { prisma } from "@/lib/prisma";

export type OwnLotRow = { code: string; qty: number; expiresAt: Date | null };

/** Партии предприятия по паспорту и его вариантам, с остатком по всем его складам. */
export async function readOwnLots(companyId: string, productIds: readonly string[]): Promise<OwnLotRow[]> {
  if (productIds.length === 0) return [];
  const lots = await prisma.productLot.findMany({
    where: { companyId, productId: { in: [...productIds] } },
    orderBy: [{ expiresAt: "asc" }, { code: "asc" }],
    take: 300,
    select: { code: true, expiresAt: true, balances: { select: { qty: true } } },
  });
  return lots.map((l) => ({
    code: l.code,
    expiresAt: l.expiresAt,
    qty: l.balances.reduce((a, b) => a + Number(b.qty), 0),
  }));
}

/** Свои партии, помеченные этим отзывом: продавец видит, что списать (правило EY). */
export async function readRecalledLots(companyId: string, recallId: string): Promise<OwnLotRow[]> {
  const lots = await prisma.productLot.findMany({
    where: { companyId, recallId },
    orderBy: [{ code: "asc" }],
    take: 300,
    select: { code: true, expiresAt: true, balances: { select: { qty: true } } },
  });
  return lots.map((l) => ({
    code: l.code,
    expiresAt: l.expiresAt,
    qty: l.balances.reduce((a, b) => a + Number(b.qty), 0),
  }));
}
