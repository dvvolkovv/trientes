/**
 * Опознание паспорта для записи через API (слайс EN).
 *
 * Лестница та же, что в публичном чтении (EM): адрес, наш номер, штрихкод — внешняя
 * система знает товар тем ключом, который у неё есть. Разница одна и важная: писать можно
 * и в **свой черновик** — цену продавец ставит заранее (ТЗ 9.1), а публичное чтение
 * черновика не видит вовсе. Поэтому своя выборка, а не `resolvePublicSlug`: сделать её
 * параметром значило бы завести у правила видимости второй смысл.
 *
 * Снятый надзором, удалённый и слитый паспорт здесь **не отбрасываются**: их отвергает
 * сама запись своим кодом (`product_not_found` в `writeOffer`), и дублировать это условие
 * — значит заводить второго автора одного правила.
 */
import { prisma } from "@/lib/prisma";
import { parseGtin } from "@/lib/products/gtin";

export async function resolveWriteProduct(
  ref: string,
  companyId: string,
): Promise<{ id: string; slug: string } | null> {
  const value = ref.trim();
  if (!value) return null;
  const gtin = parseGtin(value);
  const rows = await prisma.product.findMany({
    where: {
      deletedAt: null,
      OR: [{ slug: value }, { id: value }, ...(gtin ? [{ gtin }] : [])],
    },
    select: { id: true, slug: true, publishedAt: true, ownerCompanyId: true, createdByCompanyId: true },
    take: 5,
  });
  if (rows.length === 0) return null;
  // Опубликованный сильнее черновика: по одному ключу двух паспортов не бывает, но
  // чужой черновик с тем же адресом искать нечего — его этот продавец не видит.
  const visible = rows.find((r) => r.publishedAt) ?? null;
  if (visible) return { id: visible.id, slug: visible.slug };
  const own = rows.find((r) => (r.ownerCompanyId ?? r.createdByCompanyId) === companyId);
  return own ? { id: own.id, slug: own.slug } : null;
}
