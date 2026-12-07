/**
 * Запись полей паспорта и строк истории — **единственная дверь** (правило BI «у числа
 * один автор»). Жила приватной внутри `src/app/actions/products.ts`; вынесена в слайсе
 * EE, потому что теми же строками пишет закрепление согласованной версии блока: вторая
 * копия записи разошлась бы с первой в первый же день.
 */
import { prisma } from "@/lib/prisma";
import { TRACKED_FIELDS, type TrackedField } from "@/lib/products/validate";

export async function applyProductFields(
  productId: string,
  companyId: string | null,
  userId: string | null,
  changes: { field: TrackedField | string; before?: unknown; after: unknown }[],
  revertOfId: string | null,
) {
  const data: Record<string, unknown> = {};
  for (const c of changes) {
    if (!(TRACKED_FIELDS as readonly string[]).includes(c.field)) continue;
    // Список стилей — колонка-массив: `null` Postgres в неё не примет, а «стилей нет»
    // это пустой список (откат правки рубрики через историю приходит с `null`).
    if (c.field === "rubricStyleIds") data[c.field] = Array.isArray(c.after) ? c.after : [];
    else data[c.field] = c.after ?? null;
  }
  await prisma.$transaction([
    prisma.product.update({ where: { id: productId }, data }),
    prisma.productEdit.createMany({
      data: changes.map((c) => ({
        productId,
        companyId,
        userId,
        field: String(c.field),
        before: (c.before ?? null) as never,
        after: (c.after ?? null) as never,
        revertOfId,
      })),
    }),
  ]);
}
