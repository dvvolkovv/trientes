/**
 * Лицензия продавца на ограниченную группу (ТЗ WPP 12.4), слайс EH.
 *
 * У значения `ProductOffer.licenseHoldAt` **один автор** — этот модуль (правило BI): его
 * зовут запись предложения, правка признаков паспорта, правка бумаг предприятия,
 * применение массовой загрузки (иначе правило обходится файлом — дефект DV) и ночной
 * прогон пересчёта. Вторая копия расчёта разошлась бы с первой (болезнь AU).
 */
import { prisma } from "@/lib/prisma";
import { licenseHoldFor, type LicenseHoldReason } from "@/lib/products/restrictions";

export type LicenseHoldState = { hold: boolean; reason: LicenseHoldReason | null };

/** Есть ли у предприятия хотя бы одна **опубликованная** бумага рубрики «лицензия». */
export async function hasLicenseDoc(companyId: string): Promise<boolean> {
  const doc = await prisma.companyDocument.findFirst({
    // Бумага материала (`adId`) лицензией предприятия не является: она подкрепляет
    // объявление, а не право торговать.
    where: { companyId, adId: null, kind: "license", publishedAt: { not: null } },
    select: { id: true },
  });
  return doc !== null;
}

/** Состояние, которое должно быть у предложения сейчас. Ничего не пишет. */
export async function computeLicenseHold(productId: string, companyId: string): Promise<LicenseHoldState | null> {
  const product = await prisma.product.findFirst({
    where: { id: productId, deletedAt: null },
    select: { restrictions: true },
  });
  if (!product) return null;
  // Пока группы нет, бумаги не спрашиваем вовсе: лишний запрос на каждую запись цены.
  const license = await hasLicenseDoc(companyId).catch(() => false);
  return licenseHoldFor({ restrictions: product.restrictions, hasLicenseDoc: license });
}

/**
 * Привести запись в согласие с расчётом. Возвращает, изменилось ли состояние — весть
 * продавцу шлётся только на **смену** (правила BG и BP).
 */
export async function applyLicenseHold(
  productId: string,
  companyId: string,
): Promise<{ changed: boolean; state: LicenseHoldState | null }> {
  const state = await computeLicenseHold(productId, companyId);
  if (!state) return { changed: false, state: null };
  const current = await prisma.productOffer.findUnique({
    where: { companyId_productId: { companyId, productId } },
    select: { licenseHoldAt: true, licenseHoldReason: true },
  });
  if (!current) return { changed: false, state };
  const was = current.licenseHoldAt !== null;
  if (was === state.hold && (!state.hold || current.licenseHoldReason === state.reason)) {
    return { changed: false, state };
  }
  await prisma.productOffer.update({
    where: { companyId_productId: { companyId, productId } },
    data: {
      licenseHoldAt: state.hold ? (current.licenseHoldAt ?? new Date()) : null,
      licenseHoldReason: state.hold ? state.reason : null,
    },
  });
  return { changed: true, state };
}

/**
 * Все предложения паспорта — после правки признаков: отметка «алкоголь» меняет
 * доступность у двадцати продавцов разом, и оставить расчёт до ночи значило бы продавать
 * без лицензии там, где её только что потребовали.
 */
export async function applyProductLicenseHolds(productId: string): Promise<{ changed: number }> {
  const offers = await prisma.productOffer.findMany({ where: { productId }, select: { companyId: true } });
  let changed = 0;
  for (const o of offers) {
    const res = await applyLicenseHold(productId, o.companyId);
    if (res.changed) changed += 1;
  }
  return { changed };
}

/**
 * Все предложения предприятия — после правки его бумаг: загруженная лицензия должна
 * вернуть торговлю тем же нажатием, а снятая — остановить её, не дожидаясь ночи.
 */
export async function applyCompanyLicenseHolds(companyId: string): Promise<{ changed: number }> {
  const offers = await prisma.productOffer.findMany({ where: { companyId }, select: { productId: true } });
  let changed = 0;
  for (const o of offers) {
    const res = await applyLicenseHold(o.productId, companyId);
    if (res.changed) changed += 1;
  }
  return { changed };
}
