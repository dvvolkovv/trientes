/**
 * Применение политики к **новому** паспорту (слайс ES).
 *
 * Политика заполняет только те поля, которых нет ни в одной форме заведения: режим
 * доступа продавцов (EF) и экспортный блок (EG). Название, язык, категория, гарантия и
 * прочее приходят из формы, где человек их видит и правит, — и подставлять их ещё и здесь
 * значило бы завести второго автора одного значения (правило BI).
 *
 * Запись политики на паспорт (`policyId` / `policyPreset` / `policyVersion`) ставится
 * всегда: это ответ на вопрос «по какой политике это заведено», и он нужен даже у
 * шаблона, который ничего не заполнил.
 */
import type { ResolvedPolicy } from "@/lib/policies/resolve";

export type PolicyPassportPatch = {
  policyId: string | null;
  policyPreset: string | null;
  policyVersion: number | null;
  sellerAccess?: "OPEN" | "ON_REQUEST" | "AUTHORIZED";
  exportClass?: "NORMAL" | "DUAL_USE";
  exportCodes?: string;
  exportBannedCountries?: string[];
  exportReviewCountries?: string[];
  exportRequiresLicense?: boolean;
  exportRequiresKyc?: boolean;
  exportRequiresEndUse?: boolean;
  exportMinAge?: number;
};

export function policyPassportPatch(resolved: ResolvedPolicy): PolicyPassportPatch {
  const s = resolved.settings;
  return {
    policyId: resolved.templateId,
    policyPreset: resolved.preset,
    policyVersion: resolved.version,
    ...(s.sellerAccess === undefined ? {} : { sellerAccess: s.sellerAccess }),
    ...(s.exportClass === undefined ? {} : { exportClass: s.exportClass }),
    ...(s.exportCodes === undefined ? {} : { exportCodes: s.exportCodes }),
    ...(s.exportBannedCountries === undefined ? {} : { exportBannedCountries: s.exportBannedCountries }),
    ...(s.exportReviewCountries === undefined ? {} : { exportReviewCountries: s.exportReviewCountries }),
    ...(s.exportRequiresLicense === undefined ? {} : { exportRequiresLicense: s.exportRequiresLicense }),
    ...(s.exportRequiresKyc === undefined ? {} : { exportRequiresKyc: s.exportRequiresKyc }),
    ...(s.exportRequiresEndUse === undefined ? {} : { exportRequiresEndUse: s.exportRequiresEndUse }),
    ...(s.exportMinAge === undefined ? {} : { exportMinAge: s.exportMinAge }),
  };
}
