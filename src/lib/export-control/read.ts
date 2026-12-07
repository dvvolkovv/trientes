/**
 * Чтение экспортного контроля для экранов (слайс EG, ТЗ WPP 9.3).
 *
 * Правила живут в `rules.ts`, пересчёт — в `apply.ts`; здесь только выборки.
 */
import { prisma } from "@/lib/prisma";
import {
  effectiveSellCountries,
  countryStates,
  parseCountryDecisions,
  type CountryState,
  type ExportClass,
} from "@/lib/export-control/rules";
import { readAccessProduct, readSellerAccess } from "@/lib/products/seller-access-read";
import { sellerAccessAllows } from "@/lib/products/seller-access";

export type ExportControlBlock = {
  exportClass: ExportClass;
  exportCodes: string | null;
  bannedCountries: string[];
  reviewCountries: string[];
  minAge: number | null;
  requiresLicense: boolean;
  requiresKyc: boolean;
  requiresEndUse: boolean;
  note: string | null;
};

export const EXPORT_BLOCK_SELECT = {
  exportClass: true,
  exportCodes: true,
  exportBannedCountries: true,
  exportReviewCountries: true,
  exportMinAge: true,
  exportRequiresLicense: true,
  exportRequiresKyc: true,
  exportRequiresEndUse: true,
  exportNote: true,
} as const;

export function toExportBlock(row: {
  exportClass: ExportClass;
  exportCodes: string | null;
  exportBannedCountries: string[];
  exportReviewCountries: string[];
  exportMinAge: number | null;
  exportRequiresLicense: boolean;
  exportRequiresKyc: boolean;
  exportRequiresEndUse: boolean;
  exportNote: string | null;
}): ExportControlBlock {
  return {
    exportClass: row.exportClass,
    exportCodes: row.exportCodes,
    bannedCountries: row.exportBannedCountries,
    reviewCountries: row.exportReviewCountries,
    minAge: row.exportMinAge,
    requiresLicense: row.exportRequiresLicense,
    requiresKyc: row.exportRequiresKyc,
    requiresEndUse: row.exportRequiresEndUse,
    note: row.exportNote,
  };
}

export async function readExportBlock(productId: string): Promise<ExportControlBlock | null> {
  const row = await prisma.product.findFirst({ where: { id: productId, deletedAt: null }, select: EXPORT_BLOCK_SELECT });
  return row ? toExportBlock(row) : null;
}

export type OfferScopeView = {
  countries: string[];
  channels: string[];
  /** Пусто в базе — страны выведены из страны предприятия, и это сказано на экране. */
  inherited: boolean;
  states: CountryState[];
  hold: boolean;
  holdReason: string | null;
};

/**
 * Что видит продавец про свои страны: какая разрешена, какая запрещена производителем,
 * какая ждёт его согласования. Погасшее предложение обязано объяснять себя словами —
 * тот же дефект, что кнопка рассылки без объяснения в BG.
 */
export async function readOfferScope(productId: string, companyId: string): Promise<OfferScopeView | null> {
  const [offer, product, company, request] = await Promise.all([
    prisma.productOffer.findUnique({
      where: { companyId_productId: { companyId, productId } },
      select: { sellCountries: true, sellChannels: true, exportHoldAt: true, exportHoldReason: true },
    }),
    prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
      select: { exportBannedCountries: true, exportReviewCountries: true },
    }),
    prisma.company.findUnique({ where: { id: companyId }, select: { countryCode: true, country: true } }),
    prisma.sellerAccessRequest.findUnique({
      where: { productId_companyId: { productId, companyId } },
      select: { countryDecisions: true },
    }),
  ]);
  if (!offer || !product || !company) return null;

  const accessProduct = await readAccessProduct(productId);
  const view = accessProduct ? await readSellerAccess(accessProduct, companyId) : null;
  const countries = effectiveSellCountries(offer, company);

  return {
    countries,
    channels: offer.sellChannels,
    inherited: offer.sellCountries.length === 0,
    states: countryStates({
      product,
      accessAllowed: view ? sellerAccessAllows(view.state) : true,
      decisions: parseCountryDecisions(request?.countryDecisions ?? null),
      countries,
    }),
    hold: offer.exportHoldAt !== null,
    holdReason: offer.exportHoldReason,
  };
}
