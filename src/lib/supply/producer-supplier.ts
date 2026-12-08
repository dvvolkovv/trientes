/**
 * Строка поставщика-производителя (слайс EW). Находим живую, иначе заводим: заставлять
 * товароведа набирать идентификатор чужого предприятия руками значило бы, что паспорт
 * каналом не является.
 *
 * Живёт в `lib`, а не в действии: её зовут и нажатие человека, и ночной прогон
 * автозаказа, — а у заведения строки один автор (правило BI).
 */
import { prisma } from "@/lib/prisma";
import { logCompanyAction } from "@/lib/company-team/journal";

export async function ensureProducerSupplier(input: {
  buyerCompanyId: string;
  producerCompanyId: string;
  producerName: string;
  /** Автор нажатия; у прогона автора нет вовсе, и там `null` (приём CO). */
  actorUserId: string | null;
}): Promise<{ id: string; name: string } | null> {
  const existing = await prisma.supplier.findFirst({
    where: { companyId: input.buyerCompanyId, supplierCompanyId: input.producerCompanyId, archivedAt: null },
    select: { id: true, name: true },
  });
  if (existing) return existing;
  try {
    const created = await prisma.supplier.create({
      data: {
        companyId: input.buyerCompanyId,
        supplierCompanyId: input.producerCompanyId,
        name: (input.producerName || input.producerCompanyId).slice(0, 200),
      },
      select: { id: true, name: true },
    });
    await logCompanyAction({
      companyId: input.buyerCompanyId,
      actorUserId: input.actorUserId,
      action: "SUPPLIER_SAVED",
      subject: created.name,
      // «Из паспорта» и «прогоном» — разные вещи, и журнал должен различать их через год:
      // пустой автор означает «участника удалили» (связь `SET NULL`), а `by: "system"` —
      // что автора не было вовсе (приём CO).
      meta: { fromPassport: true, ...(input.actorUserId ? {} : { by: "system" }) },
    });
    return created;
  } catch (error) {
    console.error("producer_supplier_failed", input.buyerCompanyId, input.producerCompanyId, error);
    return null;
  }
}
