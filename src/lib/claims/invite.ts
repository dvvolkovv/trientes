/**
 * Приглашение из приветственного письма (слайс CI).
 *
 * Письмо приходит с адреса, у которого нет учётной записи, поэтому передавать
 * права сразу некому: адрес почты — не человек у нас. Права получает тот, кто
 * пришёл по одноразовой ссылке, отправленной на доказанный адрес доказанного
 * домена; это та же механика, которой предприятие зовёт сотрудника
 * (`CompanyInvite`) и владелец зовёт проверяющего (`StaffInvite`).
 */

import { createHash, randomBytes } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { ClaimSubjectKind } from "@/lib/claims/domain-subject";

/** Две недели: столько же живут прочие приглашения проекта. */
export const INVITE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
/** Больше приглашений на одну заявку не выдаём: это число целей, не попыток. */
export const MAX_INVITES_PER_CLAIM = 20;

export type InviteError =
  | "invalid"
  | "expired"
  | "accepted"
  | "revoked"
  | "already_owned"
  | "subject_gone"
  /** Паспорт товара достаётся предприятию, а человек его не назвал. */
  | "company_required"
  /** Названное предприятие не его, снято надзором или не прошло очередь. */
  | "company_forbidden";

type Db = PrismaClient | Prisma.TransactionClient;

/** Ссылка приглашения: угадать нельзя, в базе её нет — только отпечаток. */
export function inviteToken(): string {
  return randomBytes(24).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function inviteUrl(origin: string, token: string, locale: string): string {
  const base = origin.replace(/\/+$/, "");
  return `${base}/${locale}/project-invite/${token}`;
}

/**
 * Принять приглашение: объект достаётся вошедшему.
 *
 * Гонку двух переходов снимает условный `updateMany` по `acceptedAt: null` —
 * владение получает только первый, как у приглашения в команду.
 */
export async function acceptInvite(
  db: Db,
  token: string,
  userId: string,
  /**
   * Предприятие, которым человек принимает паспорт товара (слайс FC).
   * Куратором карточки монеты становится человек, а владельцем карточки мира —
   * лицо, прошедшее KYB: за её содержание отвечает оно (разбор CC).
   */
  companyId: string | null = null,
  now: Date = new Date(),
): Promise<
  | {
      ok: true;
      subjectKind: ClaimSubjectKind;
      subjectId: string;
      claimId: string;
      companyId: string | null;
      subjectName: string;
    }
  | { ok: false; reason: InviteError }
> {
  const invite = await db.domainClaimInvite.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      claimId: true,
      subjectKind: true,
      subjectId: true,
      expiresAt: true,
      acceptedAt: true,
      revokedAt: true,
    },
  });
  if (invite === null) return { ok: false, reason: "invalid" };
  if (invite.revokedAt !== null) return { ok: false, reason: "revoked" };
  if (invite.acceptedAt !== null) return { ok: false, reason: "accepted" };
  if (invite.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: "expired" };

  // Объект мог обрести владельца между письмом и переходом: передавать его
  // этой дверью нельзя (та же причина, по которой занятая цель не выбирается).
  let subjectName = "";
  let takerCompanyId: string | null = null;
  if (invite.subjectKind === "COIN_CARD") {
    const card = await db.coinCard.findUnique({
      where: { id: invite.subjectId },
      select: { name: true, symbol: true, stewardUserId: true, companyId: true },
    });
    if (card === null) return { ok: false, reason: "subject_gone" };
    if (card.stewardUserId !== null || card.companyId !== null) {
      return { ok: false, reason: "already_owned" };
    }
    subjectName = `${card.name} (${card.symbol})`;
  } else if (invite.subjectKind === "PRODUCT") {
    const product = await db.product.findFirst({
      where: { id: invite.subjectId, deletedAt: null },
      select: { name: true, ownerCompanyId: true, suspendedAt: true, mergedIntoId: true },
    });
    if (product === null || product.suspendedAt !== null || product.mergedIntoId !== null) {
      return { ok: false, reason: "subject_gone" };
    }
    if (product.ownerCompanyId !== null) return { ok: false, reason: "already_owned" };
    if (companyId === null || companyId === "") return { ok: false, reason: "company_required" };
    // Человек назвал предприятие сам, значит проверяем и членство, и листинг:
    // паспорт нельзя отдать предприятию, которого нет на витрине (то же правило,
    // что у одобрения заявки производителя).
    const member = await db.companyMember.findFirst({
      where: {
        userId,
        companyId,
        role: { in: ["OWNER", "EDITOR"] },
        company: { status: "APPROVED", deletedAt: null, suspendedAt: null },
      },
      select: { companyId: true },
    });
    if (member === null) return { ok: false, reason: "company_forbidden" };
    subjectName = product.name;
    takerCompanyId = companyId;
  } else {
    const row = await db.fintechCompany.findUnique({
      where: { id: invite.subjectId },
      select: { displayName: true, ownerUserId: true },
    });
    if (row === null) return { ok: false, reason: "subject_gone" };
    if (row.ownerUserId !== null) return { ok: false, reason: "already_owned" };
    subjectName = row.displayName;
  }

  const taken = await db.domainClaimInvite.updateMany({
    where: { id: invite.id, acceptedAt: null, revokedAt: null },
    data: { acceptedAt: now, acceptedById: userId, acceptedCompanyId: takerCompanyId },
  });
  if (taken.count === 0) return { ok: false, reason: "accepted" };

  if (invite.subjectKind === "PRODUCT") {
    await db.product.update({
      where: { id: invite.subjectId },
      // Хозяином карточки мира становится предприятие — то же поле, что ставит
      // одобренная заявка производителя: у владения один автор.
      data: { ownerCompanyId: takerCompanyId },
    });
  } else if (invite.subjectKind === "COIN_CARD") {
    await db.coinCard.update({
      where: { id: invite.subjectId },
      // Куратором становится тот, кто доказал домен письмом и пришёл по ссылке.
      // Уровень доверия поднимает не эта дверь: `trust` говорит о сверке
      // контракта и сети, а не о том, кто правит карточку.
      data: { stewardUserId: userId },
    });
  } else {
    await db.fintechCompany.update({
      where: { id: invite.subjectId },
      data: { ownerUserId: userId },
    });
  }

  return {
    ok: true,
    subjectKind: invite.subjectKind as ClaimSubjectKind,
    subjectId: invite.subjectId,
    claimId: invite.claimId,
    companyId: takerCompanyId,
    subjectName,
  };
}
