/**
 * Повторные нарушения предприятия (ТЗ WPP 12.4: «повторные нарушения снижают рейтинг или
 * блокируют участника»), слайс EH.
 *
 * Рейтинга предприятия в данных нет ни одним полем (записано в EF), поэтому «снижать
 * рейтинг» нечему. Остаётся второе из ТЗ — блокировка, и её **принимает человек**:
 * предприятие это договор, его не разрывают часы (правило AR). Поэтому слайс даёт
 * модератору число, а не автоматику.
 *
 * Своей таблицы нарушений не заводим: факты уже лежат в `suspendedAt` снятых объектов
 * (приём AQ «состояние читается из журнала, а не из новых колонок»).
 */
import { prisma } from "@/lib/prisma";

/** Окно счёта: полгода — тот же срок, которым AS мерит пересмотр доступа. */
export const STRIKE_WINDOW_DAYS = 180;

/**
 * Порог, после которого экран говорит об этом громко. Решение всё равно человека, и
 * порог — не приговор, а повод посмотреть.
 */
export const STRIKE_THRESHOLD = 3;

export type StrikeCount = {
  products: number;
  points: number;
  total: number;
  /** Достигнут ли порог: правило одно, и его видно тесту. */
  overThreshold: boolean;
};

export function strikeTotal(products: number, points: number): StrikeCount {
  const total = products + points;
  return { products, points, total, overThreshold: total >= STRIKE_THRESHOLD };
}

/**
 * Снятые надзором объекты предприятия за окно. Паспорт считается и тому, кто его завёл, и
 * тому, кто им владеет: снятый паспорт — нарушение того, кто за него отвечал.
 */
export async function countCompanyStrikes(companyId: string, now = new Date()): Promise<StrikeCount> {
  const since = new Date(now.getTime() - STRIKE_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const [products, points] = await Promise.all([
    prisma.product.count({
      where: {
        deletedAt: null,
        suspendedAt: { gte: since },
        OR: [{ ownerCompanyId: companyId }, { createdByCompanyId: companyId }],
        // Вариант снимается вместе с моделью (DT) — это одно нарушение, а не тринадцать.
        parentId: null,
      },
    }),
    prisma.companyPoint.count({
      where: { companyId, suspendedAt: { gte: since } },
    }),
  ]);
  return strikeTotal(products, points);
}
