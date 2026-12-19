"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { notifyInUserLocale } from "@/lib/notify-user-locale";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import { NOT_DELETED } from "@/lib/soft-delete";
import { logCompanyAction } from "@/lib/company-team/journal";
import { resetPayLinkOnOwnerLoss } from "@/lib/pay-link/store";
import { memberInviteState } from "@/lib/specialists/company-link";
import { grantMembership } from "@/lib/company-team/membership";
import { liveContractState } from "@/lib/employment/read";
import { canLeaveByButton } from "@/lib/employment/rules";

/**
 * Сторона человека в привязке к предприятию (слайс DD): принять приглашение,
 * отказаться, уйти из команды.
 *
 * Своя дверь, а не ветка в `company-members.ts`: там каждое действие начинается
 * с «ты владелец этого предприятия?», а здесь ровно наоборот — человек
 * распоряжается своей привязкой и о правах предприятия ничего не знает.
 */

async function viewerId(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

export async function acceptCompanyInvite(input: { inviteId: string }) {
  const userId = await viewerId();
  if (!userId) return { ok: false as const, reason: "unauth" as const };
  const invite = await prisma.companyMemberInvite.findUnique({
    where: { id: input.inviteId },
    select: {
      id: true,
      companyId: true,
      userId: true,
      role: true,
      invitedById: true,
      acceptedAt: true,
      declinedAt: true,
      revokedAt: true,
      expiresAt: true,
      company: { select: { displayName: true, deletedAt: true } },
    },
  });
  // Чужое приглашение читается как несуществующее: знать, кого ещё звало это
  // предприятие, посторонний не должен.
  if (!invite || invite.userId !== userId) return { ok: false as const, reason: "not_found" as const };
  if (memberInviteState(invite) !== "pending") return { ok: false as const, reason: "not_pending" as const };
  if (invite.company.deletedAt) return { ok: false as const, reason: "not_found" as const };

  // Гонку двух нажатий снимает условный `updateMany` (приём ссылок-приглашений
  // фазы 10): членство получает только первое.
  const claimed = await prisma.companyMemberInvite.updateMany({
    where: { id: invite.id, acceptedAt: null, declinedAt: null, revokedAt: null },
    data: { acceptedAt: new Date() },
  });
  if (claimed.count === 0) return { ok: false as const, reason: "not_pending" as const };

  // Членство заводит единственный автор (`grantMembership`): вторая дверь — подписанный
  // трудовой договор (HK), и две реализации разошлись бы (правило BI).
  await grantMembership({
    companyId: invite.companyId,
    userId,
    role: invite.role,
    invitedById: invite.invitedById ?? null,
  });

  await logCompanyAction({
    companyId: invite.companyId,
    actorUserId: userId,
    action: "MEMBER_INVITE_ACCEPTED",
    subject: invite.company.displayName,
    meta: { role: invite.role },
  });
  void notifyOwners(invite.companyId, userId, true).catch(() => {});
  revalidatePath("/", "layout");
  return { ok: true as const };
}

export async function declineCompanyInvite(input: { inviteId: string }) {
  const userId = await viewerId();
  if (!userId) return { ok: false as const, reason: "unauth" as const };
  const invite = await prisma.companyMemberInvite.findUnique({
    where: { id: input.inviteId },
    select: { id: true, companyId: true, userId: true, company: { select: { displayName: true } } },
  });
  if (!invite || invite.userId !== userId) return { ok: false as const, reason: "not_found" as const };
  const res = await prisma.companyMemberInvite.updateMany({
    where: { id: invite.id, acceptedAt: null, declinedAt: null, revokedAt: null },
    data: { declinedAt: new Date() },
  });
  if (res.count === 0) return { ok: false as const, reason: "not_pending" as const };
  await logCompanyAction({
    companyId: invite.companyId,
    actorUserId: userId,
    action: "MEMBER_INVITE_DECLINED",
    subject: invite.company.displayName,
  });
  void notifyOwners(invite.companyId, userId, false).catch(() => {});
  revalidatePath("/", "layout");
  return { ok: true as const };
}

/**
 * Уход из команды по своей воле (ТЗ: «привязка снимается админом или самим
 * человеком»). Профиль, рейтинг и история работ остаются у человека — здесь
 * исчезает только связь с предприятием и отметка в карточке.
 */
export async function leaveCompany(input: { companyId: string }) {
  const userId = await viewerId();
  if (!userId) return { ok: false as const, reason: "unauth" as const };
  const member = await prisma.companyMember.findUnique({
    where: { companyId_userId: { companyId: input.companyId, userId } },
    select: { role: true },
  });
  if (!member) return { ok: false as const, reason: "not_member" as const };
  // Договор это обязательство со сроком предупреждения, и уход одним нажатием его обходил
  // бы: вместо кнопки — заявление об увольнении, и дверь к нему построена слайсом HK
  // (тупик хуже обманки, правило BI).
  const live = await liveContractState(input.companyId, userId);
  if (!canLeaveByButton(live)) return { ok: false as const, reason: "contract_live" as const };
  // Последнего владельца не выпускаем: предприятие осталось бы без того, кто
  // управляет командой и отвечает перед модерацией (правило фазы 10).
  if (member.role === "OWNER") {
    const owners = await prisma.companyMember.count({
      where: { companyId: input.companyId, role: "OWNER" },
    });
    if (owners <= 1) return { ok: false as const, reason: "last_owner" as const };
  }
  await prisma.companyMember.delete({
    where: { companyId_userId: { companyId: input.companyId, userId } },
  });
  // Ушедший мог держать ссылку приёма платежей — она сбрасывается тем же
  // правилом, что при понижении владельца (слайс CP).
  await resetPayLinkOnOwnerLoss({
    companyId: input.companyId,
    leavingUserId: userId,
    actor: { userId, ip: null, userAgent: null },
  });
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: userId,
    action: "MEMBER_LEFT",
    subject: userId,
  });
  revalidatePath("/", "layout");
  return { ok: true as const };
}

/** Весть владельцам: человек ответил на приглашение. */
async function notifyOwners(companyId: string, actorUserId: string, accepted: boolean) {
  const [company, owners, actor] = await Promise.all([
    prisma.company.findFirst({
      where: { id: companyId, ...NOT_DELETED },
      select: { displayName: true },
    }),
    prisma.companyMember.findMany({
      where: { companyId, role: "OWNER" },
      select: { userId: true },
    }),
    prisma.user.findUnique({ where: { id: actorUserId }, select: { username: true } }),
  ]);
  const key = accepted ? "notify.teamInvite.accepted" : "notify.teamInvite.declined";
  for (const o of owners) {
    if (o.userId === actorUserId) continue;
    void (async () => {
      // Имя того, кто ответил, подставляем ником: наружу человек виден
      // `@именем входа` (решение BT). Нет ника — слово «кто-то» на языке
      // получателя, а не английское «A user».
      const locale = pickLocale(
        (await prisma.user.findUnique({ where: { id: o.userId }, select: { preferredLocale: true } }))?.preferredLocale,
      );
      await notifyInUserLocale({
        source: "company",
        userId: o.userId,
        key,
        vars: {
          who: actor?.username ? `@${actor.username}` : await rawMessage(locale, "notify.teamInvite.someone"),
          company: company?.displayName ?? "",
        },
        companyId,
      });
    })().catch(() => {});
  }
}
