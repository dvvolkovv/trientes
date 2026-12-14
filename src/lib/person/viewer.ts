import { prisma } from "@/lib/prisma";
import type { PersonViewer } from "@/lib/person/profile";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import { can, parsePermissions, permissionsFor } from "@/lib/company-team/permissions";

/**
 * Кто смотрит профиль человека.
 *
 * Уровень «компании» в ТЗ значит «видят компании», и случаев у него два.
 *
 * 1. **Общее членство** (слайс GD): предприятие, где человек состоит. Ищем
 *    пересечение членств, а не наличие предприятия у смотрящего: иначе уровень
 *    раздавал бы сведения любому, кто завёл себе фирму.
 * 2. **Наниматель, которому человек сам открылся** (слайс GG, ТЗ § «Видимость
 *    для компаний»: «что видит компания до связи — только поля и CV, открытые
 *    публично или для уровня Компании»). Условия те же два, что у всей линии:
 *    человек включил переключатель «открыт для предложений», а смотрящий носит
 *    право `hiring` в залистованном и не снятом надзором предприятии. Выключил
 *    переключатель — наниматель видит ровно то же, что гость, **тем же
 *    запросом** (правило AS: права читаются из базы на каждом чтении).
 */
export async function personViewerFor(
  targetUserId: string,
  viewerUserId: string | null,
): Promise<PersonViewer> {
  if (!viewerUserId) return "guest";
  if (viewerUserId === targetUserId) return "self";
  const mine = await prisma.companyMember.findMany({
    where: { userId: viewerUserId },
    select: {
      companyId: true,
      role: true,
      teamRole: { select: { permissions: true } },
      company: { select: { status: true, deletedAt: true, suspendedAt: true } },
    },
  });
  if (mine.length === 0) return "guest";

  const shared = await prisma.companyMember.findFirst({
    where: { userId: targetUserId, companyId: { in: mine.map((m) => m.companyId) } },
    select: { id: true },
  });
  if (shared) return "company";

  // Наниматель. Право `hiring` — то же, которым кадровик зовёт людей в команду
  // (CH) и просит досье (DF); своего раздела прав не заводим (правило BE).
  const hiring = mine.some((m) => {
    const live =
      m.company.status === PUBLIC_COMPANY.status &&
      m.company.deletedAt === null &&
      m.company.suspendedAt === null;
    if (!live) return false;
    const perms = permissionsFor({
      role: m.role,
      rolePermissions: m.teamRole ? parsePermissions(m.teamRole.permissions) : null,
    });
    return can(perms, "hiring", "VIEW");
  });
  if (!hiring) return "guest";

  const open = await prisma.specialistProfile.findUnique({
    where: { userId: targetUserId },
    select: { enabled: true, openToOffers: true },
  });
  return open?.enabled && open.openToOffers ? "company" : "guest";
}
