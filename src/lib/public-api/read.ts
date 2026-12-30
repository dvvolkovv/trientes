/**
 * Чтение для открытого API паспорта (ТЗ 16, слайс EM).
 *
 * Своих запросов к паспорту здесь нет **нарочно**: детали читает `readProductBySlug`,
 * предложения — `readProductOffers`, среднюю оценку — `readReviewSummaries`, то есть те
 * же функции, что рисуют страницу покупателя. Второй набор правил видимости разошёлся бы
 * с первым (урок BX), и внешняя система увидела бы то, чего покупателю не показывают.
 *
 * Здесь остаётся одно — **опознание паспорта**: по адресу (`slug`), по нашему номеру
 * (`id`) и по штрихкоду. Все три лестницей, потому что внешняя система знает товар тем
 * ключом, который у неё есть.
 */
import { parseTrientesNo, productTcc } from "@/lib/classification/tcc";
import { readTccMap } from "@/lib/classification/where";
import { prisma } from "@/lib/prisma";
import { VISIBLE_PRODUCT, readProductBySlug } from "@/lib/products/read";
import { readProductOffers } from "@/lib/products/offers-read";
import { publicAttestations, readProductAttestations } from "@/lib/products/attestation-read";
import { readReviewSummaries } from "@/lib/reviews/read";
import { readProductClassification } from "@/lib/rubrics/read";
import { parseGtin } from "@/lib/products/gtin";
import { publicProductView, type ProductSource, type PublicProduct } from "@/lib/public-api/product-view";

/**
 * Адрес паспорта по любому из трёх ключей. Снятый надзором, удалённый, слитый и
 * черновик — **не найдены**: правило одно (`VISIBLE_PRODUCT`), и оно же гасит их на
 * странице, в каталоге и в карте сайта.
 */
export async function resolvePublicSlug(ref: string): Promise<string | null> {
  const value = ref.trim();
  if (!value) return null;
  const gtin = parseGtin(value);
  // Номер позиции Trientes (слайс JV) — тоже ключ: внешняя система знает товар им.
  const no = parseTrientesNo(value);
  const byNo = no && no !== "bad_check" && no.kind === "P" ? no.n : null;
  const row = await prisma.product.findFirst({
    where: {
      ...VISIBLE_PRODUCT,
      OR: [{ slug: value }, { id: value }, ...(gtin ? [{ gtin }] : []), ...(byNo ? [{ trientesNo: byNo }] : [])],
    },
    select: { slug: true },
  });
  return row?.slug ?? null;
}

export async function readPublicProduct(input: {
  ref: string;
  origin: string;
  locale: string;
  country?: string | null;
}): Promise<PublicProduct | null> {
  const slug = await resolvePublicSlug(input.ref);
  if (!slug) return null;
  const detail = await readProductBySlug(slug);
  // Вторая проверка не лишняя: `readProductBySlug` нарочно отдаёт снятый и слитый
  // паспорт, чтобы страница показала пометку и 308 — наружу они не идут.
  if (!detail || !detail.publishedAt || detail.suspendedAt || detail.mergedIntoId) return null;

  const [offers, ratings, attestations, classification] = await Promise.all([
    readProductOffers(detail.id, { country: input.country ?? null }),
    readReviewSummaries([detail.id]),
    // Подтверждения экспертов (слайс FD): состояние считает то же правило, что на
    // странице, — второй набор правил разошёлся бы с первым (урок BX).
    readProductAttestations(detail.id).then(publicAttestations),
    readProductClassification(detail.rubricId ?? null, detail.rubricStyleIds ?? []),
  ]);
  const tccMap = await readTccMap();
  const rating = ratings.get(detail.id) ?? null;

  return publicProductView({
    product: detail as unknown as ProductSource,
    offers: offers.offers,
    rating: rating && rating.count > 0 && rating.average !== null
      ? { average: rating.average, count: rating.count }
      : null,
    origin: input.origin,
    locale: input.locale,
    attestations,
    classification,
    tcc: productTcc(detail.rubricId ?? null, detail.rubricStyleIds ?? [], detail.category, tccMap),
  });
}
