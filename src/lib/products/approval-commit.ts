/**
 * Закрепление версии блока (ТЗ WPP 13.3, шаг 4), слайс EE.
 *
 * Патч применяется **той же** дверью, что обычная правка (`applyProductFields`), и только
 * потом пишется версия: у записи полей один автор (правило BI), а версия — неизменяемый
 * слепок о том, что было утверждено.
 *
 * Версии закрепляются у блоков, прошедших согласование. Блок без очереди версии не
 * получает: его история — это `ProductEdit` (BB), и вторая история рядом разошлась бы с
 * первой. Хэш связан с предыдущим (`prevHash`) — цепочка внутри базы; **в смарт-контракт
 * он не пишется** (решение DH: ни одной транзакции проект не отправлял).
 */
import { prisma } from "@/lib/prisma";
import { blockHash, blockSnapshot, type ChangeEntry, type DecisionEntry } from "@/lib/products/approval";
import { applyProductFields } from "@/lib/products/apply-fields";
import { emitPassportEvent } from "@/lib/automation/passport-emit";
import type { ProductBlock } from "@/lib/products/blocks";

export async function commitBlockVersion(input: {
  productId: string;
  block: ProductBlock;
  changes: readonly ChangeEntry[];
  companyId: string | null;
  authorId: string | null;
  approvals: readonly DecisionEntry[];
  aiVerdict: string | null;
  changeId: string | null;
}): Promise<{ versionId: string; version: number; hash: string }> {
  await applyProductFields(input.productId, input.companyId, input.authorId, [...input.changes], null);

  // Снимок берём **после** записи: версия закрепляет то, что стало действующим, а не то,
  // что прислала форма (поля блока могли быть правлены и прямо — другим блоком их не
  // задеть, но значение могло прийти нормализованным через проверку).
  const fresh = await prisma.product.findUnique({ where: { id: input.productId } });
  const snapshot = blockSnapshot((fresh ?? {}) as unknown as Record<string, unknown>, input.block);

  const prev = await prisma.productBlockVersion.findFirst({
    where: { productId: input.productId, block: input.block },
    orderBy: { version: "desc" },
    select: { version: true, hash: true },
  });
  const version = (prev?.version ?? 0) + 1;
  const hash = blockHash({
    productId: input.productId,
    block: input.block,
    version,
    prevHash: prev?.hash ?? null,
    snapshot,
  });
  const row = await prisma.productBlockVersion.create({
    data: {
      productId: input.productId,
      block: input.block,
      version,
      snapshot: snapshot as never,
      hash,
      prevHash: prev?.hash ?? null,
      authorId: input.authorId,
      companyId: input.companyId,
      aiVerdict: input.aiVerdict,
      approvals: input.approvals as never,
      changeId: input.changeId,
    },
    select: { id: true },
  });

  // «Новая версия» из ТЗ 16.3. Отдельное событие рядом с `PASSPORT_UPDATED`: поля
  // изменились и версия закреплена — два разных факта, и внешняя система, сверяющая
  // утверждённые версии, ждёт именно второй.
  await emitPassportEvent({
    productId: input.productId,
    kind: "PASSPORT_VERSION_LOCKED",
    subject: (fresh as { name?: string } | null)?.name ?? null,
    actorCompanyId: input.companyId,
    actorUserId: input.authorId,
    data: {
      productId: input.productId,
      productName: (fresh as { name?: string } | null)?.name ?? null,
      productSlug: (fresh as { slug?: string } | null)?.slug ?? null,
      block: input.block,
      version,
      hash,
    },
  });
  return { versionId: row.id, version, hash };
}
