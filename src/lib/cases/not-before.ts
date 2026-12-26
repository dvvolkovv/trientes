/**
 * Раньше какого мига дело нельзя одобрить. Сейчас это одна смена кошелька (слайс IZ):
 * сутки владельцу заметить сигнал на прежних каналах и отменить просьбу. Читают и экран,
 * и действие — иначе кнопка горела бы там, где действие откажет (правила BI и BG).
 */
import type { CaseSubjectType } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export async function caseNotBefore(subjectType: CaseSubjectType, subjectId: string): Promise<Date | null> {
  if (subjectType !== "PAYOUT_CHANGE") return null;
  const row = await prisma.payoutChange.findUnique({ where: { id: subjectId }, select: { cooldownUntil: true } });
  return row?.cooldownUntil ?? null;
}
