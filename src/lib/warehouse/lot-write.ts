/**
 * Партии: заведение, правка срока и архив — **единственная дверь** (правило BI «у числа
 * один автор»). Слайс EY.
 *
 * Здесь же живёт то, из-за чего дверь обязана быть одна: снимок срока в строках остатка
 * (`StockBalance.expiresAt`). Поправил продавец срок партии — пересчитать снимки должна
 * та же функция, что правит партию, иначе просрочка считалась бы по двум разным числам в
 * двух разных местах.
 */
import { prisma } from "@/lib/prisma";
import { expirySnapshot, validateLot, type LotReason } from "@/lib/warehouse/lots";
import { parseUnitCost, type CostReason } from "@/lib/warehouse/cost";
import { flagLotIfRecalled } from "@/lib/products/recall-apply";

export type LotWriteOk = { ok: true; id: string; code: string; created: boolean };
export type LotWriteFail = { ok: false; reason: LotReason | CostReason | "product_unknown" };

/**
 * Найти партию по коду или завести. Приход у полки набирают стоя с коробкой в руках, и
 * «сперва заведите партию на другом экране» означало бы, что партии никто не ведёт.
 * Код сравнивается **без учёта регистра** (приём `docRubricKey` в BV): «L-2026-11» и
 * «l-2026-11» — одна партия, иначе опечатка делит остаток надвое.
 */
export async function ensureLot(input: {
  companyId: string;
  productId: string;
  code: string;
  expiresAt?: Date | null;
  producedAt?: Date | null;
  note?: string | null;
  /**
   * Себестоимость единицы и её валюта (слайс HI). Называет её **приход**: он принимает
   * коробку по накладной. Названная цена перезаписывает себестоимость партии — это цена
   * последнего привоза этого кода, и так сказано в подсказке формы; средневзвешенной мы
   * не считаем (решение 5 спеки).
   */
  unitCost?: string | number | null;
  costCurrency?: string | null;
  userId?: string | null;
}): Promise<LotWriteOk | LotWriteFail> {
  const product = await prisma.product.findFirst({
    where: { id: input.productId, deletedAt: null },
    select: { id: true },
  });
  if (!product) return { ok: false, reason: "product_unknown" };

  const existing = await prisma.productLot.findMany({
    where: { companyId: input.companyId, productId: input.productId },
    select: { id: true, code: true, archivedAt: true },
  });
  const cost = parseUnitCost({ unitCost: input.unitCost, costCurrency: input.costCurrency });
  if (!cost.ok) return { ok: false, reason: cost.reason };

  const typed = input.code.trim().replace(/\s+/g, " ");
  const found = existing.find((l) => l.code.toLowerCase() === typed.toLowerCase());
  if (found) {
    // Архивная партия, названная снова, возвращается в работу: «такой партии больше нет»
    // при коробке с этим кодом в руках было бы неправдой.
    if (found.archivedAt || cost.value) {
      await prisma.productLot.update({
        where: { id: found.id },
        data: {
          ...(found.archivedAt ? { archivedAt: null } : {}),
          ...(cost.value ? { unitCost: cost.value.unitCost, costCurrency: cost.value.costCurrency } : {}),
        },
      });
    }
    return { ok: true, id: found.id, code: found.code, created: false };
  }

  const v = validateLot(
    {
      code: typed,
      expiresAt: input.expiresAt ?? null,
      producedAt: input.producedAt ?? null,
      note: input.note ?? null,
    },
    { codes: [], liveCount: existing.filter((l) => !l.archivedAt).length },
  );
  if (!v.ok) return { ok: false, reason: v.reason };

  const created = await prisma.productLot.create({
    data: {
      companyId: input.companyId,
      productId: input.productId,
      code: v.value.code,
      expiresAt: v.value.expiresAt,
      producedAt: v.value.producedAt,
      note: v.value.note,
      unitCost: cost.value?.unitCost ?? null,
      costCurrency: cost.value?.costCurrency ?? null,
      createdById: input.userId ?? null,
    },
    select: { id: true, code: true },
  });
  // Приёмка партии с отозванным кодом: пометить сразу (слайс EZ). Иначе продавец,
  // принявший коробку после объявления, торговал бы отозванным — отзыв обходился бы
  // новым приходом (дефект того класса, который живой прогон DV нашёл у новой цены).
  await flagLotIfRecalled({ id: created.id, productId: input.productId, code: created.code });
  return { ok: true, id: created.id, code: created.code, created: true };
}

/**
 * Правка партии. Срок меняется вместе со снимками в остатках — одной транзакцией: у
 * снимка один автор, и строка остатка, оставшаяся с прежним сроком, тихо продавала бы
 * просрочку (или прятала живой товар).
 */
export async function updateLot(input: {
  companyId: string;
  lotId: string;
  expiresAt: Date | null;
  producedAt: Date | null;
  note: string | null;
  /** Правка себестоимости в кабинете: пусто — снять (решение BD «пустое поле снимает»). */
  unitCost?: string | number | null;
  costCurrency?: string | null;
}): Promise<{ ok: true } | LotWriteFail> {
  const lot = await prisma.productLot.findFirst({
    where: { id: input.lotId, companyId: input.companyId },
    select: { id: true, code: true, productId: true },
  });
  if (!lot) return { ok: false, reason: "product_unknown" };

  const siblings = await prisma.productLot.findMany({
    where: { companyId: input.companyId, productId: lot.productId, id: { not: lot.id } },
    select: { code: true, archivedAt: true },
  });
  const v = validateLot(
    { code: lot.code, expiresAt: input.expiresAt, producedAt: input.producedAt, note: input.note },
    { codes: siblings.map((l) => l.code), liveCount: 0 },
  );
  if (!v.ok) return { ok: false, reason: v.reason };

  const cost = parseUnitCost({ unitCost: input.unitCost, costCurrency: input.costCurrency });
  if (!cost.ok) return { ok: false, reason: cost.reason };

  await prisma.$transaction(async (tx) => {
    await tx.productLot.update({
      where: { id: lot.id },
      data: {
        expiresAt: v.value.expiresAt,
        producedAt: v.value.producedAt,
        note: v.value.note,
        unitCost: cost.value?.unitCost ?? null,
        costCurrency: cost.value?.costCurrency ?? null,
      },
    });
    // stock-all: снимок срока ставится **этим** строкам, и отбор по наличию здесь был бы
    // отбором по тому, что мы меняем (просроченная строка как раз и выпала бы из него).
    await tx.stockBalance.updateMany({
      where: { lotId: lot.id },
      data: { expiresAt: expirySnapshot(v.value.expiresAt) },
    });
  });
  return { ok: true };
}

/**
 * Архив партии. Партия не удаляется: по ней записаны движения и строки чеков, и снос
 * стёр бы ответ «что именно купил этот покупатель» (правила BC о складах и BV о бумагах).
 * С ненулевым остатком архивировать нельзя — товар исчез бы молча.
 */
export async function archiveLot(input: {
  companyId: string;
  lotId: string;
  archive: boolean;
}): Promise<{ ok: true } | { ok: false; reason: "lot_unknown" | "lot_not_empty" }> {
  const lot = await prisma.productLot.findFirst({
    where: { id: input.lotId, companyId: input.companyId },
    select: { id: true, balances: { select: { qty: true } } },
  });
  if (!lot) return { ok: false, reason: "lot_unknown" };
  if (input.archive && lot.balances.some((b) => Number(b.qty) !== 0)) {
    return { ok: false, reason: "lot_not_empty" };
  }
  await prisma.productLot.update({
    where: { id: lot.id },
    data: { archivedAt: input.archive ? new Date() : null },
  });
  return { ok: true };
}
