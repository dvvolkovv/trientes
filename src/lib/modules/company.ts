/**
 * Модули конкретного предприятия (слайс GS). Одна дверь к набору: её зовут обе страницы
 * кабинета, экран настройки и бэкфилл — вторая сборка того же набора разошлась бы с первой
 * (урок BX о двух сборках витрины, болезнь AU).
 */
import {
  enabledModules,
  parseActivities,
  parseModuleOverrides,
  type BusinessActivity,
  type ModuleFacts,
  type ModuleKey,
} from "@/lib/modules/registry";

/** Поля компании, из которых считается набор. Ровно они и нужны в `select`. */
export type CompanyModuleRow = {
  activities: string[];
  moduleOverrides: unknown;
  kybStatus: string | null;
};

export type CompanyModuleView = {
  activities: BusinessActivity[];
  modules: ModuleKey[];
  facts: ModuleFacts;
  /** Виды деятельности не названы — модули не ограничиваем и говорим это словами. */
  unset: boolean;
};

export function companyModules(row: CompanyModuleRow): CompanyModuleView {
  const activities = parseActivities(row.activities);
  const overrides = parseModuleOverrides(row.moduleOverrides);
  return {
    activities,
    modules: enabledModules(activities, overrides),
    facts: { kybApproved: row.kybStatus === "APPROVED" },
    unset: activities.length === 0,
  };
}
