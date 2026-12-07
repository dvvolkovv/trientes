/**
 * Согласование вариантов с моделью (слайс DT). Текстовые поля варианты наследуют при
 * чтении (`inheritProduct`), а эти — переносятся записью, потому что по ним идут отборы
 * каталога и собирается имя: разъехавшаяся категория сломала бы шаблон осей, а имя
 * «Чай · 100 г» после переименования модели осталось бы от прежнего товара.
 */
import { prisma } from "@/lib/prisma";
import { formatOf, kindForFormat } from "@/lib/products/formats";
import { variantValueWords } from "@/lib/products/format-words";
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
  /** Группы ограничений — тоже свойство вещи, а не размера (слайс EH). */
  restrictions?: string[];
}): Promise<number> {
  const variants = await prisma.product.findMany({
    where: { parentId: parent.id, deletedAt: null },
    select: { id: true, name: true, kind: true, variantValues: true },
  });
  if (variants.length === 0) return 0;
  // Тип позиции у вида **свой**: он следует из вида (очно и онлайн — занятие, видеокурс —
  // цифровой товар, слайс DY). До DY тип переносился от модели, и «очно» с «видеокурсом»
  // в одном паспорте были несовместимы по построению.
  await prisma.product.updateMany({
    where: { parentId: parent.id, deletedAt: null },
    data: {
      category: parent.category,
      language: parent.language,
      ...(parent.rubricId === undefined ? {} : { rubricId: parent.rubricId }),
      ...(parent.rubricStyleIds === undefined ? {} : { rubricStyleIds: parent.rubricStyleIds }),
      ...(parent.restrictions === undefined ? {} : { restrictions: parent.restrictions }),
    },
  });
  const words = await variantValueWords(parent.language);
  for (const v of variants) {
    const values = parseVariantValues(v.variantValues);
    const format = formatOf(values);
    const kind = format ? kindForFormat(format) : parent.kind;
    const name = variantName(parent.name, values, words);
    if (kind === v.kind && name === v.name) continue;
    await prisma.product.update({ where: { id: v.id }, data: { kind: kind as never, name } });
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
