/**
 * Согласование вариантов с моделью (слайс DT). Текстовые поля варианты наследуют при
 * чтении (`inheritProduct`), а эти — переносятся записью, потому что по ним идут отборы
 * каталога и собирается имя: разъехавшаяся категория сломала бы шаблон осей, а имя
 * «Чай · 100 г» после переименования модели осталось бы от прежнего товара.
 */
import { prisma } from "@/lib/prisma";
import { parseVariantValues, variantName } from "@/lib/products/variants";

export async function syncVariantsToParent(parent: {
  id: string;
  name: string;
  kind: string;
  category: string;
  language: string;
  /** Рубрика — свойство вещи, а не её размера: у вариантов она та же (слайс DX). */
  rubricId?: string | null;
  rubricStyleIds?: string[];
}): Promise<number> {
  const variants = await prisma.product.findMany({
    where: { parentId: parent.id, deletedAt: null },
    select: { id: true, name: true, variantValues: true },
  });
  if (variants.length === 0) return 0;
  await prisma.product.updateMany({
    where: { parentId: parent.id, deletedAt: null },
    data: {
      kind: parent.kind as never,
      category: parent.category,
      language: parent.language,
      ...(parent.rubricId === undefined ? {} : { rubricId: parent.rubricId }),
      ...(parent.rubricStyleIds === undefined ? {} : { rubricStyleIds: parent.rubricStyleIds }),
    },
  });
  let renamed = 0;
  for (const v of variants) {
    const want = variantName(parent.name, parseVariantValues(v.variantValues));
    if (want === v.name) continue;
    await prisma.product.update({ where: { id: v.id }, data: { name: want } });
    renamed += 1;
  }
  return variants.length;
}

/**
 * Надзор снимает модель целиком: одно решение модератора, а не тринадцать. Из этого же
 * следует, что видимость варианта не надо проверять запросом через родителя — а
 * `VISIBLE_PRODUCT` спредится в `where`, где уже бывает свой `OR` (правило AR).
 */
export async function cascadeSupervision(
  parentId: string,
  data: { suspendedAt: Date | null; suspendReason: string | null; suspendedById: string | null },
): Promise<number> {
  const { count } = await prisma.product.updateMany({
    where: { parentId, deletedAt: null },
    data,
  });
  return count;
}
