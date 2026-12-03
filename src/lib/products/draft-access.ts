/**
 * Кто видит черновик паспорта (слайс DH, ТЗ WPP 9.1: «пока карточка в черновике, она
 * видна только команде предприятия»).
 *
 * Снаружи черновика нет нигде — это делает `VISIBLE_PRODUCT` одним условием. Но своя
 * команда должна видеть страницу покупателя до публикации: иначе продавец подписывает
 * согласие, не посмотрев, что именно уходит в облако. Прецедент — предпросмотр
 * непубликованного материала модератором в CC.
 *
 * Видит **любой член** предприятия, включая наблюдателя: это чтение, а не правка.
 */
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";

export async function canSeeDraft(product: {
  createdByCompanyId: string | null;
  ownerCompanyId: string | null;
}): Promise<boolean> {
  const companyIds = [product.createdByCompanyId, product.ownerCompanyId].filter(
    (id): id is string => Boolean(id),
  );
  if (companyIds.length === 0) return false;
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return false;
  const member = await prisma.companyMember.findFirst({
    where: { userId, companyId: { in: companyIds } },
    select: { id: true },
  });
  return Boolean(member);
}
