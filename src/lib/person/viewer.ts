import { prisma } from "@/lib/prisma";
import type { PersonViewer } from "@/lib/person/profile";

/**
 * Кто смотрит профиль человека.
 *
 * «Компания» — не «любое предприятие», а **общее**: уровень «компании» в ТЗ
 * означает «видят компании, где человек состоит». Поэтому ищем пересечение
 * членств, а не наличие предприятия у смотрящего: иначе уровень раздавал бы
 * сведения любому, кто завёл себе фирму.
 */
export async function personViewerFor(
  targetUserId: string,
  viewerUserId: string | null,
): Promise<PersonViewer> {
  if (!viewerUserId) return "guest";
  if (viewerUserId === targetUserId) return "self";
  const mine = await prisma.companyMember.findMany({
    where: { userId: viewerUserId },
    select: { companyId: true },
  });
  if (mine.length === 0) return "guest";
  const shared = await prisma.companyMember.findFirst({
    where: { userId: targetUserId, companyId: { in: mine.map((m) => m.companyId) } },
    select: { id: true },
  });
  return shared ? "company" : "guest";
}
