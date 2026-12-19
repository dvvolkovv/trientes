/**
 * Завод членства в команде — **единственный автор** (слайс HK; правило BI, прецеденты
 * `applyDeltas` BI, `applyFields` EE, `offer-write` EN).
 *
 * Дверей, через которые человек попадает в команду, две: принятое приглашение (DD) и
 * подписанный трудовой договор (HK). Вторая реализация расходится с первой в первый же
 * день — поэтому обе зовут эту функцию.
 */
import type { CompanyRole, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export type GrantMembershipInput = {
  companyId: string;
  userId: string;
  role: CompanyRole;
  /** Своя роль предприятия (BE). Названа — базовая роль ставится `VIEWER`-ом снизу, как
   *  в `setMemberRole`: снос роли должен **понижать**, а не повышать. */
  roleId?: string | null;
  invitedById?: string | null;
  tx?: Prisma.TransactionClient;
};

export async function grantMembership(input: GrantMembershipInput): Promise<void> {
  const db = input.tx ?? prisma;
  await db.companyMember.upsert({
    where: { companyId_userId: { companyId: input.companyId, userId: input.userId } },
    create: {
      companyId: input.companyId,
      userId: input.userId,
      role: input.role,
      roleId: input.roleId ?? null,
      invitedById: input.invitedById ?? null,
    },
    // Уже член (успел принять вторую ссылку или работал раньше) — права не понижаем
    // молча: они у него уже есть, и приглашение их не отбирает (решение DD).
    update: {},
  });
}
