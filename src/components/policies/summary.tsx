"use client";

import { useTranslations } from "next-intl";
import type { PolicySettings } from "@/lib/policies/settings";

/**
 * Что заполняет политика — словами (слайс ES). Один рассказ на три места: шаг мастера,
 * список шаблонов и форму шаблона. Вторая сборка того же перечня разошлась бы с первой
 * (урок BX о двух сборках одной витрины).
 *
 * Названия режимов берутся из тех же областей перевода, которыми они подписаны в своих
 * разделах (`cabinetProducts.access.mode`, `offers.mode`): у слова один автор.
 */
export function PolicySummary({ settings, empty }: { settings: PolicySettings; empty?: string }) {
  const t = useTranslations("cabinetPolicies.field");
  const ta = useTranslations("cabinetProducts.access.mode");
  const to = useTranslations("offers.mode");
  const tst = useTranslations("offers.stock");
  const lines: string[] = [];

  if (settings.sellerAccess) lines.push(t("sellerAccess", { value: ta(`${settings.sellerAccess}.label`) }));
  if (settings.priceMode) lines.push(t("priceMode", { value: to(`${settings.priceMode}.name`) }));
  if (settings.currency) lines.push(t("currency", { value: settings.currency }));
  // Видимость остатка (слайс EX): уровень словами, порог числом.
  if (settings.stockVisibility) lines.push(t("stockVisibility", { value: tst(`${settings.stockVisibility}.name`) }));
  if (settings.stockLowQty !== undefined) lines.push(t("stockLow", { value: settings.stockLowQty }));
  if (settings.negotiateReplyHours !== undefined) {
    lines.push(t("replyHours", { value: settings.negotiateReplyHours }));
  }
  if (settings.cashbackPercent !== undefined) lines.push(t("cashback", { value: settings.cashbackPercent }));
  if (settings.cashbackAllowed === false) lines.push(t("cashbackForbidden"));
  if (settings.cashbackMin !== undefined || settings.cashbackMax !== undefined) {
    lines.push(
      t("cashbackRange", {
        min: settings.cashbackMin ?? 0,
        max: settings.cashbackMax ?? 100,
      }),
    );
  }
  if (settings.returnDays !== undefined) lines.push(t("returnDays", { value: settings.returnDays }));
  if (settings.returnPolicy) lines.push(t("returnPolicy"));
  if (settings.warrantyMonths !== undefined) lines.push(t("warrantyMonths", { value: settings.warrantyMonths }));
  if (settings.warrantyTerms) lines.push(t("warrantyTerms"));
  if (settings.cancelCutoffHours !== undefined) {
    lines.push(t("cancelCutoff", { value: settings.cancelCutoffHours }));
  }
  if (settings.language) lines.push(t("language", { value: settings.language }));
  if (settings.exportClass === "DUAL_USE") lines.push(t("exportDualUse"));
  if (settings.exportCodes) lines.push(t("exportCodes", { value: settings.exportCodes }));
  if (settings.exportBannedCountries?.length) {
    lines.push(t("exportBanned", { value: settings.exportBannedCountries.join(", ") }));
  }
  if (settings.exportReviewCountries?.length) {
    lines.push(t("exportReview", { value: settings.exportReviewCountries.join(", ") }));
  }
  if (settings.exportRequiresLicense) lines.push(t("exportLicense"));
  if (settings.exportRequiresKyc) lines.push(t("exportKyc"));
  if (settings.exportRequiresEndUse) lines.push(t("exportEndUse"));
  if (settings.exportMinAge !== undefined) lines.push(t("minAge", { value: settings.exportMinAge }));

  if (lines.length === 0) {
    return empty ? <p className="text-[12px] text-muted">{empty}</p> : null;
  }
  return (
    <ul className="space-y-1 text-[12px] text-muted">
      {lines.map((line) => (
        <li key={line}>· {line}</li>
      ))}
    </ul>
  );
}
