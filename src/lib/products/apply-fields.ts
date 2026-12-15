/**
 * Запись полей паспорта и строк истории — **единственная дверь** (правило BI «у числа
 * один автор»). Жила приватной внутри `src/app/actions/products.ts`; вынесена в слайсе
 * EE, потому что теми же строками пишет закрепление согласованной версии блока: вторая
 * копия записи разошлась бы с первой в первый же день.
 */
import { prisma } from "@/lib/prisma";
import { emitPassportEvent } from "@/lib/automation/passport-emit";
import { TRACKED_FIELDS, type TrackedField } from "@/lib/products/validate";
import { markAiPhotos } from "@/lib/products/image-mark";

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

  /**
   * Метка «ИИ» у кадров (слайс GL, решение владельца 6): флаг ставит **сервер по
   * журналу заданий**, а не клиент. Здесь, потому что это единственная дверь записи
   * полей (правило BI): форма, мастер, слепок согласования EE и массовая загрузка DU
   * получают его сами, а снять его нечем — поле перезаписывается целиком.
   */
  if ("photos" in data) data.photos = await markAiPhotos(data.photos);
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

  // Оповещение причастным (слайс EO, ТЗ 16.3 «изменение паспорта»). Здесь, а не в
  // действии: это единственная дверь записи полей, значит и у события «паспорт изменился»
  // один автор (правило BI). Зовётся после коммита — откатившаяся правка факта не
  // оставляет; сбой веера работу не роняет.
  const fields = [...new Set(changes.map((c) => String(c.field)))].filter((f) =>
    (TRACKED_FIELDS as readonly string[]).includes(f),
  );
  if (fields.length > 0) {
    const product = await prisma.product.findUnique({
      where: { id: productId },
      select: { name: true, slug: true },
    });
    await emitPassportEvent({
      productId,
      kind: "PASSPORT_UPDATED",
      subject: product?.name ?? null,
      actorCompanyId: companyId,
      actorUserId: userId,
      // Список полей, а не значения: веером конкурентам уехало бы то, чего они на
      // карточке не видят. Новое состояние получатель прочтёт открытым API (EM).
      data: {
        productId,
        productName: product?.name ?? null,
        productSlug: product?.slug ?? null,
        fields,
      },
    });
  }
}
