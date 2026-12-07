/**
 * Пересчёт доступности предложения по странам (ТЗ WPP 9.3, слайс EG).
 *
 * У значения `ProductOffer.exportHoldAt` **один автор** — этот модуль (правило BI): его
 * зовут запись предложения, правка экспортного блока, решение производителя по странам,
 * отзыв и возврат разрешения и ночной прогон пересчёта. Вторая копия расчёта разошлась бы
 * с первой в первый же день (болезнь списка локалей из уборки AU).
 */
import { prisma } from "@/lib/prisma";
import {
  effectiveSellCountries,
  exportHoldFor,
  parseCountryDecisions,
  type HoldReason,
} from "@/lib/export-control/rules";
import { readAccessProduct, readSellerAccess } from "@/lib/products/seller-access-read";
import { sellerAccessAllows } from "@/lib/products/seller-access";

export type HoldState = { hold: boolean; reason: HoldReason | null };

/** Состояние, которое должно быть у предложения сейчас. Ничего не пишет. */
export async function computeOfferHold(productId: string, companyId: string): Promise<HoldState | null> {
  const [offer, product, company] = await Promise.all([
    prisma.productOffer.findUnique({
      where: { companyId_productId: { companyId, productId } },
      select: { sellCountries: true },
    }),
    prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
      select: { exportBannedCountries: true, exportReviewCountries: true },
    }),
    prisma.company.findUnique({ where: { id: companyId }, select: { countryCode: true, country: true } }),
  ]);
  if (!offer || !product || !company) return null;

  const accessProduct = await readAccessProduct(productId);
  const view = accessProduct ? await readSellerAccess(accessProduct, companyId) : null;
  const request = await prisma.sellerAccessRequest.findUnique({
    where: { productId_companyId: { productId, companyId } },
    select: { countryDecisions: true },
  });

  return exportHoldFor({
    product,
    accessAllowed: view ? sellerAccessAllows(view.state) : true,
    decisions: parseCountryDecisions(request?.countryDecisions ?? null),
    countries: effectiveSellCountries(offer, company),
    sellerCountry: (company.countryCode ?? company.country ?? null) || null,
  });
}

/**
 * Привести запись в согласие с расчётом. Возвращает, изменилось ли состояние — весть
 * продавцу шлётся только на **смену**: письмо на каждый прогон было бы спамом, которым мы
 * портим домен (правила BG и BP).
 */
export async function applyOfferHold(productId: string, companyId: string): Promise<{ changed: boolean; state: HoldState | null }> {
  const state = await computeOfferHold(productId, companyId);
  if (!state) return { changed: false, state: null };
  const current = await prisma.productOffer.findUnique({
    where: { companyId_productId: { companyId, productId } },
    select: { exportHoldAt: true, exportHoldReason: true },
  });
  if (!current) return { changed: false, state };
  const was = current.exportHoldAt !== null;
  if (was === state.hold && (!state.hold || current.exportHoldReason === state.reason)) {
    return { changed: false, state };
  }
  await prisma.productOffer.update({
    where: { companyId_productId: { companyId, productId } },
    data: {
      exportHoldAt: state.hold ? (current.exportHoldAt ?? new Date()) : null,
      exportHoldReason: state.hold ? state.reason : null,
    },
  });
  return { changed: was !== state.hold, state };
}

/**
 * Все предложения паспорта — после правки экспортного блока: запрет страны производителем
 * меняет доступность у двадцати продавцов разом, и оставить расчёт до ночи значило бы
 * продавать там, где только что запретили.
 */
export async function applyProductHolds(productId: string): Promise<{ changed: number }> {
  const offers = await prisma.productOffer.findMany({ where: { productId }, select: { companyId: true } });
  let changed = 0;
  for (const o of offers) {
    const res = await applyOfferHold(productId, o.companyId);
    if (res.changed) changed += 1;
  }
  return { changed };
}
