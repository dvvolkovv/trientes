"use server";

import { revalidatePath } from "next/cache";
import type { CompanyRole } from "@prisma/client";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { NOT_DELETED } from "@/lib/soft-delete";
import { logCompanyAction } from "@/lib/company-team/journal";
import { resetPayLinkOnOwnerLoss } from "@/lib/pay-link/store";
import { rawMessage } from "@/lib/messages-raw";
import {
  MAX_PENDING_MEMBER_INVITES,
  memberInviteExpiry,
} from "@/lib/specialists/company-link";

const ROLES: CompanyRole[] = ["OWNER", "EDITOR", "VIEWER"];

async function requireUserId(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

async function requireOwner(companyId: string, userId: string): Promise<boolean> {
  const m = await prisma.companyMember.findUnique({
    where: { companyId_userId: { companyId, userId } },
    select: { role: true },
  });
  return m?.role === "OWNER";
}

// Resolve "username or email" to a User. Username takes precedence (registered
// users prefer their handle); falls back to email if the string contains an @.
async function findUserByIdentifier(identifier: string) {
  const id = identifier.trim();
  if (!id) return null;
  if (id.includes("@")) {
    return prisma.user.findUnique({ where: { email: id.toLowerCase() }, select: { id: true, username: true, email: true } });
  }
  return prisma.user.findUnique({ where: { username: id.toLowerCase() }, select: { id: true, username: true, email: true } });
}

export async function inviteMember(input: { companyId: string; identifier: string; role: CompanyRole }) {
  const userId = await requireUserId();
  if (!userId) return { ok: false as const, reason: "unauth" as const };
  if (!ROLES.includes(input.role)) return { ok: false as const, reason: "invalid" as const };
  if (!(await requireOwner(input.companyId, userId))) return { ok: false as const, reason: "forbidden" as const };
  const target = await findUserByIdentifier(input.identifier);
  if (!target) return { ok: false as const, reason: "user_not_found" as const };
  if (target.id === userId) return { ok: false as const, reason: "self" as const };

  const company = await prisma.company.findFirst({
    where: { id: input.companyId, ...NOT_DELETED },
    select: { displayName: true },
  });

  // Уже в команде — это правка прав, а не новая привязка: роль меняется сразу,
  // как и было с фазы 10. Спрашивать согласия на понижение или повышение
  // незачем — человек уже согласился работать с этим предприятием.
  const existing = await prisma.companyMember.findUnique({
    where: { companyId_userId: { companyId: input.companyId, userId: target.id } },
    select: { id: true, role: true },
  });
  if (existing) {
    await prisma.companyMember.update({
      where: { companyId_userId: { companyId: input.companyId, userId: target.id } },
      // Названа базовая роль — своя роль предприятия снимается, как в
      // `updateMemberRole`: два источника прав у одного человека расходятся.
      data: { role: input.role, roleId: null },
    });
    // Понижение владельца сбрасывает ссылку приёма платежей (слайс CP) — тем
    // же правилом, что в `updateMemberRole`. До слайса эта дверь его обходила:
    // деньги покупателей продолжали бы идти на кошелёк бывшего владельца.
    if (existing.role === "OWNER" && input.role !== "OWNER") {
      await resetPayLinkOnOwnerLoss({
        companyId: input.companyId,
        leavingUserId: target.id,
        actor: { userId, ip: null, userAgent: null },
      });
    }
    await logCompanyAction({
      companyId: input.companyId,
      actorUserId: userId,
      action: "MEMBER_ROLE_SET",
      subject: target.username ?? target.email ?? input.identifier,
      meta: { role: input.role },
    });
    revalidatePath("/", "layout");
    return { ok: true as const, state: "role_updated" as const };
  }

  // Нового человека зовём, а не записываем (слайс DD, ТЗ: «без подтверждения
  // привязка не создаётся»). Потолок ждущих — тот же, что у ссылок: иначе
  // предприятие рассылало бы приглашения всему каталогу имён.
  const pending = await prisma.companyMemberInvite.count({
    where: {
      companyId: input.companyId,
      acceptedAt: null,
      declinedAt: null,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
  });
  if (pending >= MAX_PENDING_MEMBER_INVITES) {
    return { ok: false as const, reason: "too_many_invites" as const };
  }

  // Новое приглашение гасит прежнее неотвеченное той же паре: два ждущих
  // приглашения означали бы, что человек принимает роль, которую уже
  // переназначили (прецедент — просьба о сбросе пароля гасит прежние ссылки).
  await prisma.companyMemberInvite.updateMany({
    where: {
      companyId: input.companyId,
      userId: target.id,
      acceptedAt: null,
      declinedAt: null,
      revokedAt: null,
    },
    data: { revokedAt: new Date() },
  });
  await prisma.companyMemberInvite.create({
    data: {
      companyId: input.companyId,
      userId: target.id,
      role: input.role,
      invitedById: userId,
      expiresAt: memberInviteExpiry(),
    },
  });

  await notifyInvited(target.id, company?.displayName ?? "Trientes");

  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: userId,
    action: "MEMBER_INVITED",
    subject: target.username ?? target.email ?? input.identifier,
    meta: { role: input.role },
  });
  revalidatePath("/", "layout");
  return { ok: true as const, state: "invited" as const };
}

/**
 * Весть о приглашении — на языке кабинета приглашённого (прецедент письма
 * сброса пароля): текст прочитает он, а не тот, кто его позвал. Сбой отправки
 * приглашение не роняет — строка уже в базе, и человек увидит её в кабинете.
 */
async function notifyInvited(userId: string, companyName: string) {
  try {
    const row = await prisma.user.findUnique({
      where: { id: userId },
      select: { preferredLocale: true },
    });
    const locale = row?.preferredLocale ?? null;
    const text = await rawMessage(locale, "notify.companyInvite.text", { company: companyName });
    const subject = await rawMessage(locale, "notify.companyInvite.subject", { company: companyName });
    void notifyUser({ source: "company", userId, text: `🤝 ${text}`, subject }).catch(() => {});
  } catch (e) {
    console.error("member invite notify failed", e);
  }
}

/** Отзыв ждущего приглашения владельцем: человек ещё не ответил, связи нет. */
export async function revokeMemberInvite(input: { companyId: string; inviteId: string }) {
  const actorId = await requireUserId();
  if (!actorId) return { ok: false as const, reason: "unauth" as const };
  if (!(await requireOwner(input.companyId, actorId))) return { ok: false as const, reason: "forbidden" as const };
  const res = await prisma.companyMemberInvite.updateMany({
    where: {
      id: input.inviteId,
      companyId: input.companyId,
      acceptedAt: null,
      declinedAt: null,
      revokedAt: null,
    },
    data: { revokedAt: new Date() },
  });
  if (res.count === 0) return { ok: false as const, reason: "not_pending" as const };
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: actorId,
    action: "MEMBER_INVITE_REVOKED",
    subject: input.inviteId,
  });
  revalidatePath("/", "layout");
  return { ok: true as const };
}

/**
 * «Может принимать заказы от имени компании» (ТЗ § «Сотрудники компании на
 * навигаторе»). Включает владелец — «только админ или лицо с правом принятия
 * решений»: это не настройка раздела, а разрешение говорить от имени
 * предприятия чужому человеку на его же публичной странице.
 */
export async function setMemberActsForCompany(input: {
  companyId: string;
  userId: string;
  value: boolean;
}) {
  const actorId = await requireUserId();
  if (!actorId) return { ok: false as const, reason: "unauth" as const };
  if (!(await requireOwner(input.companyId, actorId))) return { ok: false as const, reason: "forbidden" as const };
  const member = await prisma.companyMember.findUnique({
    where: { companyId_userId: { companyId: input.companyId, userId: input.userId } },
    select: { id: true },
  });
  if (!member) return { ok: false as const, reason: "not_member" as const };
  // Право давать нечего тому, у кого нет профиля специалиста: отметка
  // появляется в его карточке, а карточки нет (правило BI — обманка хуже отказа).
  if (input.value) {
    const profile = await prisma.specialistProfile.findUnique({
      where: { userId: input.userId },
      select: { enabled: true },
    });
    if (!profile?.enabled) return { ok: false as const, reason: "no_specialist_profile" as const };
  }
  await prisma.companyMember.update({
    where: { companyId_userId: { companyId: input.companyId, userId: input.userId } },
    data: { canActForCompany: input.value },
  });
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: actorId,
    action: input.value ? "MEMBER_ACTS_FOR_COMPANY_ON" : "MEMBER_ACTS_FOR_COMPANY_OFF",
    subject: input.userId,
  });
  revalidatePath("/", "layout");
  return { ok: true as const };
}

export async function updateMemberRole(input: { companyId: string; userId: string; role: CompanyRole }) {
  const actorId = await requireUserId();
  if (!actorId) return { ok: false as const, reason: "unauth" as const };
  if (!ROLES.includes(input.role)) return { ok: false as const, reason: "invalid" as const };
  if (!(await requireOwner(input.companyId, actorId))) return { ok: false as const, reason: "forbidden" as const };

  // Don't allow the only OWNER to step themselves down — the company needs at
  // least one OWNER for member admin and moderation handoff.
  if (input.userId === actorId && input.role !== "OWNER") {
    const owners = await prisma.companyMember.count({
      where: { companyId: input.companyId, role: "OWNER" },
    });
    if (owners <= 1) return { ok: false as const, reason: "last_owner" as const };
  }

  await prisma.companyMember.update({
    where: { companyId_userId: { companyId: input.companyId, userId: input.userId } },
    // Базовая роль названа прямо — значит своя роль предприятия снимается: два
    // источника прав у одного человека расходятся.
    data: { role: input.role, roleId: null },
  });
  // Поставивший ссылку оплаты перестал быть владельцем — приём платежей сбрасывается
  // (слайс CP): деньги покупателей не должны идти на кошелёк человека, которому
  // предприятие больше не принадлежит. Сообщение уходит обоим.
  if (input.role !== "OWNER") {
    await resetPayLinkOnOwnerLoss({
      companyId: input.companyId,
      leavingUserId: input.userId,
      actor: { userId: actorId, ip: null, userAgent: null },
    });
  }
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: actorId,
    action: "MEMBER_ROLE_SET",
    subject: input.userId,
    meta: { role: input.role },
  });
  revalidatePath("/", "layout");
  return { ok: true as const };
}

export async function removeMember(input: { companyId: string; userId: string }) {
  const actorId = await requireUserId();
  if (!actorId) return { ok: false as const, reason: "unauth" as const };
  if (!(await requireOwner(input.companyId, actorId))) return { ok: false as const, reason: "forbidden" as const };
  if (input.userId === actorId) {
    const owners = await prisma.companyMember.count({
      where: { companyId: input.companyId, role: "OWNER" },
    });
    if (owners <= 1) return { ok: false as const, reason: "last_owner" as const };
  }
  await prisma.companyMember.delete({
    where: { companyId_userId: { companyId: input.companyId, userId: input.userId } },
  });
  await resetPayLinkOnOwnerLoss({
    companyId: input.companyId,
    leavingUserId: input.userId,
    actor: { userId: actorId, ip: null, userAgent: null },
  });
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: actorId,
    action: "MEMBER_REMOVED",
    subject: input.userId,
  });
  revalidatePath("/", "layout");
  return { ok: true as const };
}
