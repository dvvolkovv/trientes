/**
 * Чтение шаблонов политик (слайс ES). Одна выборка на предприятие: политик у живой
 * организации единицы, и запрос на каждую карточку был бы дефектом производительности
 * (прецедент AD).
 */
import { prisma } from "@/lib/prisma";
import type { PolicyRow } from "@/lib/policies/resolve";

const SELECT = {
  id: true,
  companyId: true,
  name: true,
  version: true,
  settings: true,
  isDefault: true,
  categories: true,
  archivedAt: true,
} as const;

export async function readPolicyRows(companyId: string): Promise<PolicyRow[]> {
  const rows = await prisma.policyTemplate.findMany({
    where: { companyId },
    select: SELECT,
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
  });
  return rows as PolicyRow[];
}

/** Сколько живых паспортов заведено по шаблону: число рядом со строкой, а не догадка. */
export async function countPolicyPassports(companyId: string): Promise<Record<string, number>> {
  const rows = await prisma.product.groupBy({
    by: ["policyId"],
    where: { createdByCompanyId: companyId, deletedAt: null, policyId: { not: null } },
    _count: { _all: true },
  });
  const out: Record<string, number> = {};
  for (const r of rows) if (r.policyId) out[r.policyId] = r._count._all;
  return out;
}
