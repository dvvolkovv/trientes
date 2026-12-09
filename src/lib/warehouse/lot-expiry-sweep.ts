/**
 * Партии к сроку: суточный прогон (слайс EY).
 *
 * Зачем он вообще. Просроченная партия исчезает из наличия сама — проверкой при чтении, а
 * не записью (правило AS об истёкшем праве), и это верно: прогон может не состояться, а
 * торговать просрочкой нельзя ни одного дня. Но исчезнуть **молча** она не должна: товар
 * лежит на полке, его надо списать или уценить, и продавец узнаёт об этом событием
 * `STOCK_LOT_EXPIRING` — на него он вправе повесить правило (CO).
 *
 * Событие одно на партию и склад, и **один раз** на партию: «истекает через 14 дней»
 * каждое утро две недели подряд — это спам, от которого правила перестают читать
 * (решения BG, BP, DZ). Штамп — журнал самих событий: своей колонки под один счётчик не
 * заводим (решение BZ), а `CompanyEvent` неизменяем и уже есть (приём AQ).
 */
import { prisma } from "@/lib/prisma";
import { emitCompanyEvent } from "@/lib/automation/emit";
import { EXPIRY_SOON_DAYS } from "@/lib/warehouse/lots";

export type LotExpirySweepStats = { checked: number; emitted: number; skipped: number };

/** Партий за прогон. Сторож, а не норма: обрезанное называется числом в логе (BK). */
const MAX_LOTS = 500;

export async function runLotExpirySweep(now: Date = new Date()): Promise<LotExpirySweepStats> {
  const horizon = new Date(now.getTime() + EXPIRY_SOON_DAYS * 86_400_000);
  // Берём и уже просроченные: о них тоже надо сказать один раз — именно их исчезновение
  // из наличия и требует объяснения.
  // stock-all: прогон затем и нужен, чтобы сказать о просроченном.
  const rows = await prisma.stockBalance.findMany({
    where: { qty: { gt: 0 }, lotId: { not: null }, expiresAt: { lte: horizon } },
    orderBy: { expiresAt: "asc" },
    take: MAX_LOTS + 1,
    select: {
      qty: true,
      warehouseId: true,
      productId: true,
      warehouse: { select: { companyId: true, name: true, pointId: true, point: { select: { name: true } } } },
      product: { select: { name: true, slug: true } },
      lot: { select: { id: true, code: true, expiresAt: true } },
    },
  });
  if (rows.length > MAX_LOTS) {
    console.warn("lot_expiry_trimmed", rows.length - MAX_LOTS);
  }

  const stats: LotExpirySweepStats = { checked: 0, emitted: 0, skipped: 0 };
  for (const row of rows.slice(0, MAX_LOTS)) {
    if (!row.lot) continue;
    stats.checked += 1;
    // Уже сказали об этой партии на этом складе — молчим (один повод один раз).
    const said = await prisma.companyEvent.findFirst({
      where: {
        companyId: row.warehouse.companyId,
        kind: "STOCK_LOT_EXPIRING",
        data: { path: ["lotId"], equals: row.lot.id },
      },
      select: { id: true },
    });
    if (said) {
      stats.skipped += 1;
      continue;
    }
    const expiresAt = row.lot.expiresAt;
    const daysLeft = expiresAt ? Math.ceil((expiresAt.getTime() - now.getTime()) / 86_400_000) : 0;
    await emitCompanyEvent({
      companyId: row.warehouse.companyId,
      kind: "STOCK_LOT_EXPIRING",
      subject: row.product.name,
      // Автора нет: срок наступил сам, а не по чьему-то действию (приём CO).
      actorUserId: null,
      data: {
        productId: row.productId,
        productName: row.product.name,
        productSlug: row.product.slug,
        warehouseId: row.warehouseId,
        warehouseName: row.warehouse.name,
        pointId: row.warehouse.pointId,
        pointName: row.warehouse.point?.name ?? null,
        lotId: row.lot.id,
        lotCode: row.lot.code,
        lotExpiresAt: expiresAt?.toISOString() ?? null,
        daysLeft,
        onHand: Number(row.qty),
      },
    });
    stats.emitted += 1;
  }
  return stats;
}
