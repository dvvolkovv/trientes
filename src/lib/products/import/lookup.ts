/**
 * Карты поиска для сопоставления пакета (слайс DU): номер, штрихкод, артикул и похожие
 * имена — одним запросом на файл, а не запросом на строку.
 *
 * Выборка здесь, правило — в `match.ts`: лестница должна быть видна тесту, а база только
 * ускоряет её.
 */
import { prisma } from "@/lib/prisma";
import { VISIBLE_PRODUCT } from "@/lib/products/read";
import { nameTokens, pickSimilar, type SimilarCandidate } from "@/lib/products/similar";
import type { MatchLookup, FoundProduct } from "@/lib/products/import/match";
import type { ReadRow } from "@/lib/products/import/rows";

/**
 * Сколько имён берём в один запрос совета о дублях. Это **совет**, а не защита (защита —
 * уникальный штрихкод и ключи `slug`/`sku`), поэтому у очень большого файла совет может
 * и не найтись, и это сказано здесь прямо, а не выдано за проверку всех дублей.
 */
const SIMILAR_TOKENS = 60;
const SIMILAR_CANDIDATES = 500;

type Row = { lineNo: number; row: ReadRow };

export async function buildLookup(companyId: string, rows: readonly Row[]): Promise<MatchLookup> {
  const slugs = [...new Set(rows.map((r) => r.row.keys.slug).filter((v): v is string => Boolean(v)))];
  const gtins = [...new Set(rows.map((r) => r.row.keys.gtin).filter((v): v is string => Boolean(v)))];
  const skus = [...new Set(rows.map((r) => r.row.keys.sku).filter((v): v is string => Boolean(v)))];
  const nos = [...new Set(rows.map((r) => r.row.keys.trientesNo).filter((v): v is number => typeof v === "number"))];

  // Имена ищем только у строк без ключа: у остальных ответ уже есть, и совет о дублях им
  // не нужен.
  const nameless = rows.filter((r) => !r.row.keys.slug && !r.row.keys.trientesNo && !r.row.keys.gtin && !r.row.keys.sku);
  const tokens = [
    ...new Set(nameless.flatMap((r) => nameTokens(String(r.row.product.name ?? "")))),
  ]
    .sort((a, b) => b.length - a.length)
    .slice(0, SIMILAR_TOKENS);

  const [found, offers, candidates] = await Promise.all([
    slugs.length || gtins.length || nos.length
      ? prisma.product.findMany({
          where: {
            deletedAt: null,
            OR: [
              ...(slugs.length ? [{ slug: { in: slugs } }] : []),
              ...(gtins.length ? [{ gtin: { in: gtins } }] : []),
              ...(nos.length ? [{ trientesNo: { in: nos } }] : []),
            ],
          },
          select: {
            id: true,
            slug: true,
            trientesNo: true,
            gtin: true,
            name: true,
            publishedAt: true,
            suspendedAt: true,
            mergedIntoId: true,
            ownerCompanyId: true,
            createdByCompanyId: true,
          },
        })
      : Promise.resolve([]),
    skus.length
      ? prisma.productOffer.findMany({
          where: { companyId, sku: { in: skus } },
          select: { sku: true, product: { select: { id: true, slug: true, name: true, deletedAt: true } } },
        })
      : Promise.resolve([]),
    tokens.length
      ? prisma.product.findMany({
          where: {
            parentId: null,
            OR: [
              // Чужие опубликованные паспорта — то, к чему продавец может подключиться.
              { ...VISIBLE_PRODUCT },
              // И свои черновики: иначе повторная загрузка того же файла без артикулов
              // завела бы второй комплект паспортов.
              { deletedAt: null, publishedAt: null, suspendedAt: null, mergedIntoId: null, createdByCompanyId: companyId },
            ],
            AND: [{ OR: tokens.map((token) => ({ name: { contains: token, mode: "insensitive" as const } })) }],
          },
          orderBy: { updatedAt: "desc" },
          take: SIMILAR_CANDIDATES,
          select: { id: true, slug: true, name: true, brand: true, kind: true },
        })
      : Promise.resolve([]),
  ]);

  const bySlug = new Map<string, FoundProduct>();
  const byGtin = new Map<string, FoundProduct>();
  const byNo = new Map<number, FoundProduct>();
  for (const p of found) {
    const steward = p.ownerCompanyId ?? p.createdByCompanyId;
    const entry: FoundProduct = {
      id: p.id,
      slug: p.slug,
      name: p.name,
      // Снятый надзором и слитый паспорт предложения не принимают (правило BC), а
      // штрихкод держат — поэтому это свой отказ, а не «не найден».
      ...(p.suspendedAt || p.mergedIntoId ? { blocked: true as const } : {}),
      ...(!p.publishedAt && steward !== companyId ? { foreignDraft: true as const } : {}),
    };
    bySlug.set(p.slug, entry);
    byNo.set(p.trientesNo, entry);
    if (p.gtin) byGtin.set(p.gtin, entry);
  }

  const bySku = new Map<string, FoundProduct>();
  for (const o of offers) {
    if (!o.sku || o.product.deletedAt) continue;
    bySku.set(o.sku, { id: o.product.id, slug: o.product.slug, name: o.product.name });
  }

  const pool: SimilarCandidate[] = candidates;
  return {
    bySlug,
    byNo,
    byGtin,
    bySku,
    similar: (row) =>
      pickSimilar(pool, {
        name: String(row.product.name ?? ""),
        brand: typeof row.product.brand === "string" ? row.product.brand : null,
      }),
  };
}
