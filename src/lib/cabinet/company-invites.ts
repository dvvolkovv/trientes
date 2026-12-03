/**
 * Ждущие приглашения в команду — для кабинета человека (слайс DD).
 *
 * Одно место на два вопроса: сколько их (число на плитке «Мои компании») и
 * какие именно (карточки в самом разделе). Вторая выборка под то же условие
 * разошлась бы с первой — болезнь, которую проект уже ловил на списке локалей.
 */

import { prisma } from "@/lib/prisma";
import { NOT_DELETED } from "@/lib/soft-delete";

const PENDING = {
  acceptedAt: null,
  declinedAt: null,
  revokedAt: null,
} as const;

export async function countPendingCompanyInvites(userId: string): Promise<number> {
  return prisma.companyMemberInvite.count({
    where: { userId, ...PENDING, expiresAt: { gt: new Date() }, company: NOT_DELETED },
  });
}

export async function readPendingCompanyInvites(userId: string) {
  return prisma.companyMemberInvite.findMany({
    where: { userId, ...PENDING, expiresAt: { gt: new Date() }, company: NOT_DELETED },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      role: true,
      company: { select: { id: true, displayName: true, logoUrl: true } },
    },
  });
}
