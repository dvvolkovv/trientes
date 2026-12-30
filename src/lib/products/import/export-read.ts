/**
 * Чтение номенклатуры предприятия для выгрузки (слайс DU, ТЗ 12.2; открытый API — EM,
 * ТЗ 16.1 «импорт и экспорт номенклатуры»).
 *
 * Выборка одна на две двери — кабинетный CSV и `GET /api/merchant/v1/catalogue`: иначе у
 * «что считается нашей номенклатурой» появился бы второй автор, и файл с экрана разошёлся
 * бы с ответом учётной системе (правило BI, урок BX).
 */
import { productTcc } from "@/lib/classification/tcc";
import { readTccMap } from "@/lib/classification/where";
import { prisma } from "@/lib/prisma";
import { cleanAttributes } from "@/lib/products/rules";
import type { ExportSource } from "@/lib/products/import/export";
import { MAX_IMPORT_ROWS } from "@/lib/products/import/rows";

export type CatalogueRow = ExportSource & {
  id: string;
  /** Опубликован ли паспорт в облако. Черновик в своей выгрузке остаётся: он наш. */
  published: boolean;
};

export async function readCompanyCatalogue(companyId: string, take = MAX_IMPORT_ROWS): Promise<CatalogueRow[]> {
  // То, что импорт умеет записать: позиции, которые предприятие продаёт, и паспорта,
  // которые оно завело или которыми владеет.
  const products = await prisma.product.findMany({
    where: {
      deletedAt: null,
      OR: [
        { offers: { some: { companyId } } },
        { createdByCompanyId: companyId },
        { ownerCompanyId: companyId },
      ],
    },
    orderBy: [{ name: "asc" }],
    take,
    select: {
      id: true,
      slug: true,
      trientesNo: true,
      rubricId: true,
      rubricStyleIds: true,
      gtin: true,
      name: true,
      kind: true,
      brand: true,
      manufacturerName: true,
      category: true,
      language: true,
      description: true,
      usage: true,
      ingredients: true,
      attributes: true,
      publishedAt: true,
      offers: {
        where: { companyId },
        select: {
          sku: true,
          price: true,
          currency: true,
          unit: true,
          cashbackPercent: true,
          taxPercent: true,
          saleRules: true,
          onlineUrl: true,
          // Видимость остатка (слайс EX): формат один в обе стороны.
          stockVisibility: true,
          stockLowQty: true,
        },
      },
    },
  });

  const tccMap = products.length ? await readTccMap() : new Map();
  return products.map((p) => {
    const offer = p.offers[0];
    return {
      id: p.id,
      slug: p.slug,
      trientesNo: p.trientesNo,
      tcc: productTcc(p.rubricId, p.rubricStyleIds, p.category, tccMap),
      gtin: p.gtin,
      name: p.name,
      kind: p.kind,
      brand: p.brand,
      manufacturerName: p.manufacturerName,
      category: p.category,
      language: p.language,
      description: p.description,
      usage: p.usage,
      ingredients: p.ingredients,
      attributes: cleanAttributes(p.attributes),
      published: p.publishedAt !== null,
      offer: offer
        ? {
            sku: offer.sku,
            price: offer.price.toFixed(2),
            currency: offer.currency,
            unit: offer.unit,
            cashbackPercent: offer.cashbackPercent === null ? null : offer.cashbackPercent.toString(),
            taxPercent: offer.taxPercent === null ? null : offer.taxPercent.toString(),
            saleRules: offer.saleRules,
            onlineUrl: offer.onlineUrl,
            stockVisibility: offer.stockVisibility,
            stockLowQty: offer.stockLowQty === null ? null : offer.stockLowQty.toString(),
          }
        : null,
    };
  });
}
