/**
 * Чтение для проверки партии по метке (слайс FA).
 *
 * Партия принадлежит паре «предприятие × товар» (EY), поэтому строк с одним кодом бывает
 * несколько — по одной у каждого продавца. Ищем **у этого паспорта**, а не у модели и её
 * вариантов: у варианта свой штрихкод и своя упаковка (решение спеки).
 *
 * **Архивная партия остаётся ответом**: архив означает «мы её больше не ведём», а банка
 * стоит у человека на полке — срок и отзыв её касаются по-прежнему.
 */
import { prisma } from "@/lib/prisma";
import type { LotCheckRow } from "@/lib/products/lot-check";

/**
 * Свои партии для печати этикеток. Архивные не печатаем: архив означает «мы её больше не
 * ведём», и клеить такую наклейку на новую банку незачем (ответом на сканирование она
 * при этом остаётся — см. `readLotsByCode`).
 */
export async function readLotsForLabels(
  companyId: string,
  productId: string,
): Promise<{ code: string; expiresAt: Date | null; recallId: string | null }[]> {
  return prisma.productLot.findMany({
    where: { companyId, productId, archivedAt: null },
    orderBy: [{ expiresAt: "asc" }, { code: "asc" }],
    take: 300,
    // Отозванная партия нужна тут не для печати, а чтобы наклейку **не** печатали: её
    // подпись «годен до» была бы обещанием там, где производитель велел вернуть товар.
    select: { code: true, expiresAt: true, recallId: true },
  });
}

export async function readLotsByCode(productId: string, code: string): Promise<LotCheckRow[]> {
  const rows = await prisma.productLot.findMany({
    // Сравнение без учёта регистра — тем же правилом, которым `ensureLot` узнаёт партию
    // при приёмке (EY) и которым сопоставляет отзыв (EZ): код напечатан на упаковке.
    where: { productId, code: { equals: code, mode: "insensitive" } },
    select: { expiresAt: true },
    take: 50,
  });
  return rows.map((r) => ({ expiresAt: r.expiresAt }));
}
