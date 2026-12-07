/**
 * Ночной пересчёт доступности по странам (ТЗ WPP 9.3: «изменения санкционных списков
 * автоматически пересчитывают доступность; производитель и продавец получают
 * уведомления»), слайс EG.
 *
 * Почему прогон нужен, хотя пересчёт зовётся и в действиях: меняется то, чего действие не
 * видит — страна самого предприятия (её правят в карточке), реестр стран под эмбарго
 * (он едет вместе с кодом), срок разрешения. Прогон суточный: страны и списки меняются
 * днями, а не минутами.
 *
 * Молчит, когда менять нечего (правило AA): строка в логе о нулевой работе приучает не
 * читать лог.
 */
import { prisma } from "@/lib/prisma";
import { applyOfferHold } from "@/lib/export-control/apply";
import { applyLicenseHold } from "@/lib/products/license-hold";
import { notifyPassportEvent } from "@/lib/products/notify";
import { stewardCompanyId } from "@/lib/products/notify";

/** Сторож, а не норма: предложений в проде десятки, но пачка в тысячу — не наш случай. */
const MAX_OFFERS = 1000;

export type ExportSweepStats = {
  checked: number;
  held: number;
  lifted: number;
  /** Лицензия на ограниченную группу (слайс EH) — свой счёт: это другая причина. */
  licenseHeld: number;
  licenseLifted: number;
};

export async function runExportControlSweep(): Promise<ExportSweepStats> {
  const offers = await prisma.productOffer.findMany({
    where: {
      // Паузу продавца и отзыв разрешения трогать незачем: они гасят предложение сами, и
      // пересчёт их не меняет.
      product: { deletedAt: null },
      company: { deletedAt: null },
    },
    orderBy: { updatedAt: "desc" },
    take: MAX_OFFERS,
    select: {
      productId: true,
      companyId: true,
      product: { select: { name: true, slug: true, ownerCompanyId: true, createdByCompanyId: true } },
    },
  });

  const stats: ExportSweepStats = { checked: 0, held: 0, lifted: 0, licenseHeld: 0, licenseLifted: 0 };
  for (const offer of offers) {
    stats.checked += 1;
    // Лицензия считается тем же проходом: прогон один, причины две, и путать их нельзя
    // (у каждой свои слова продавцу).
    const lic = await applyLicenseHold(offer.productId, offer.companyId);
    if (lic.changed && lic.state) {
      if (lic.state.hold) stats.licenseHeld += 1;
      else stats.licenseLifted += 1;
      await notifyPassportEvent({
        kind: lic.state.hold ? "license_hold" : "license_hold_lifted",
        companyId: offer.companyId,
        productId: offer.productId,
        productName: offer.product.name,
        number: offer.product.slug,
      });
    }

    const res = await applyOfferHold(offer.productId, offer.companyId);
    if (!res.changed || !res.state) continue;
    if (res.state.hold) stats.held += 1;
    else stats.lifted += 1;

    // Весть продавцу — только на смену состояния. Стюарду паспорта пишем тоже: ТЗ просит
    // уведомлять обоих, и это он запретил страну.
    const kind = res.state.hold ? ("export_hold" as const) : ("export_hold_lifted" as const);
    await notifyPassportEvent({
      kind,
      companyId: offer.companyId,
      productId: offer.productId,
      productName: offer.product.name,
      number: offer.product.slug,
    });
    const steward = stewardCompanyId(offer.product);
    if (steward && steward !== offer.companyId) {
      await notifyPassportEvent({
        kind,
        companyId: steward,
        productId: offer.productId,
        productName: offer.product.name,
        number: offer.product.slug,
      });
    }
  }
  if (stats.held === 0 && stats.lifted === 0 && stats.licenseHeld === 0 && stats.licenseLifted === 0) {
    return stats;
  }
  console.log(
    `export-control sweep: ${stats.checked} checked, ${stats.held} held, ${stats.lifted} lifted, ` +
      `${stats.licenseHeld} license-held, ${stats.licenseLifted} license-lifted`,
  );
  return stats;
}
