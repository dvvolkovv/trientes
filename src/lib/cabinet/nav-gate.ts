/**
 * Сборка калитки кабинета предприятия (слайс GS). До него её собирали руками **в двух
 * местах** — на карточке и на странице группы, — и новое правило (модули) пришлось бы
 * дописывать в оба: ровно тот дефект, который живой прогон BX нашёл у двух сборок витрины.
 */
import { isExpertCompany, type ExpertCompany } from "@/lib/products/attestation";
import { selfWorkSections } from "@/lib/cabinet/self-work";
import { companyModules, type CompanyModuleRow, type CompanyModuleView } from "@/lib/modules/company";
import type { NavGate } from "@/lib/cabinet/company-nav";
import type { TeamPermissions } from "@/lib/company-team/permissions";

export type NavCompany = ExpertCompany & CompanyModuleRow & { id: string };

/**
 * Калитка и набор модулей одним заходом. `view` нужен экранам, которые показывают, почему
 * плитки нет или почему она погасла.
 */
export async function companyNavGate(args: {
  company: NavCompany;
  permissions: TeamPermissions;
  isOwner: boolean;
  userId: string | null;
}): Promise<{ gate: NavGate; modules: CompanyModuleView }> {
  const modules = companyModules(args.company);
  const gate: NavGate = {
    permissions: args.permissions,
    isOwner: args.isOwner,
    isExpert: isExpertCompany(args.company),
    selfWork: args.userId ? await selfWorkSections(args.company.id, args.userId) : [],
    modules: modules.modules,
    moduleFacts: modules.facts,
  };
  return { gate, modules };
}
