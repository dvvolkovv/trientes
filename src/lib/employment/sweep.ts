/**
 * Прогон воркера: в последний рабочий день доступ закрывается сам (слайс HK, ТЗ: «в
 * последний день доступы закрываются сами»).
 *
 * Почему прогон, а не проверка при чтении (отход от правила AS об истёкшем праве): доступ
 * — это строка `CompanyMember`, её читают десятки выборок, и условие «договор истёк» в
 * каждой означало бы правило, которое легко забыть (урок BX).
 */
import { prisma } from "@/lib/prisma";
import { endContract } from "./write";

export type EmploymentSweepStats = { checked: number; ended: number; failed: number };

const MAX_PER_RUN = 200;

export async function runEmploymentSweep(now: Date = new Date()): Promise<EmploymentSweepStats> {
  const stats: EmploymentSweepStats = { checked: 0, ended: 0, failed: 0 };
  const due = await prisma.employmentContract.findMany({
    where: { state: "ACTIVE", lastDay: { not: null, lte: now } },
    orderBy: { lastDay: "asc" },
    take: MAX_PER_RUN,
    select: { id: true },
  });
  for (const row of due) {
    stats.checked += 1;
    try {
      if (await endContract(row.id)) stats.ended += 1;
    } catch (e) {
      stats.failed += 1;
      console.error("employment sweep failed", row.id, e);
    }
  }
  return stats;
}
