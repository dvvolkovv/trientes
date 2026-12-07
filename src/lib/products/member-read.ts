/**
 * Чтение участников паспорта и приглашений (слайс ED). Отделено от правил: правила
 * чистые (`members.ts`), здесь — Prisma.
 */
import { prisma } from "@/lib/prisma";
import { NOT_DELETED } from "@/lib/soft-delete";
import { can, parsePermissions, permissionsFor } from "@/lib/company-team/permissions";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import { activeMembership, invitePending, type AcceptCandidate } from "@/lib/products/members";

export type MemberView = {
  id: string;
  companyId: string;
  companyName: string;
  blocks: string[];
  expiresAt: Date | null;
  revokedAt: Date | null;
  revokeReason: string | null;
  /** Доступ действует прямо сейчас: не отозван и срок не вышел. */
  live: boolean;
  createdAt: Date;
};

export async function readProductMembers(productId: string): Promise<MemberView[]> {
  const rows = await prisma.productMember.findMany({
    where: { productId },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      companyId: true,
      blocks: true,
      expiresAt: true,
      revokedAt: true,
      revokeReason: true,
      createdAt: true,
      company: { select: { displayName: true } },
    },
  });
  const now = new Date();
  return rows.map((r) => ({
    id: r.id,
    companyId: r.companyId,
    companyName: r.company.displayName,
    blocks: r.blocks,
    expiresAt: r.expiresAt,
    revokedAt: r.revokedAt,
    revokeReason: r.revokeReason,
    live: activeMembership([r], r.companyId, now) !== null,
    createdAt: r.createdAt,
  }));
}

export type PendingInviteView = {
  id: string;
  blocks: string[];
  expiresAt: Date;
  createdAt: Date;
  username: string | null;
  invitedByName: string | null;
};

export async function readProductInvites(productId: string): Promise<PendingInviteView[]> {
  const rows = await prisma.productMemberInvite.findMany({
    where: { productId, acceptedAt: null, declinedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      blocks: true,
      expiresAt: true,
      createdAt: true,
      user: { select: { username: true } },
      invitedBy: { select: { username: true, name: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    blocks: r.blocks,
    expiresAt: r.expiresAt,
    createdAt: r.createdAt,
    username: r.user.username,
    invitedByName: r.invitedBy?.username ?? r.invitedBy?.name ?? null,
  }));
}

export type MyInviteView = {
  id: string;
  productId: string;
  productName: string;
  productSlug: string;
  published: boolean;
  blocks: string[];
  expiresAt: Date;
  stewardName: string | null;
  invitedByName: string | null;
  /** Чем он вправе войти: участником становится организация (ТЗ 6.1). */
  companies: AcceptCandidate[];
};

/**
 * Ждущие приглашения этого человека. Список предприятий считается здесь же: выбор делает
 * он, а не мы за него — это выбор того, чьё имя встанет в журнал паспорта.
 */
export async function readMyProductInvites(userId: string): Promise<MyInviteView[]> {
  const rows = await prisma.productMemberInvite.findMany({
    where: { userId, acceptedAt: null, declinedAt: null, revokedAt: null },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: {
      id: true,
      productId: true,
      blocks: true,
      expiresAt: true,
      acceptedAt: true,
      declinedAt: true,
      revokedAt: true,
      invitedBy: { select: { username: true, name: true } },
      product: {
        select: {
          name: true,
          slug: true,
          publishedAt: true,
          deletedAt: true,
          ownerCompany: { select: { displayName: true } },
          createdByCompany: { select: { displayName: true } },
        },
      },
    },
  });
  const now = new Date();
  const live = rows.filter((r) => invitePending(r, now) && !r.product.deletedAt);
  if (live.length === 0) return [];
  const candidates = await myCompanies(userId);
  return live.map((r) => ({
    id: r.id,
    productId: r.productId,
    productName: r.product.name,
    productSlug: r.product.slug,
    published: r.product.publishedAt !== null,
    blocks: r.blocks,
    expiresAt: r.expiresAt,
    stewardName: r.product.ownerCompany?.displayName ?? r.product.createdByCompany?.displayName ?? null,
    invitedByName: r.invitedBy?.username ?? r.invitedBy?.name ?? null,
    companies: candidates,
  }));
}

/**
 * Предприятия человека, которыми он вправе войти в паспорт: залистованное, не снятое
 * надзором и с правом на раздел «Товары». Негодные тоже отдаём — с пометкой: молчание
 * читалось бы как «у вас нет предприятий», а причина у отказа своя (правило BN).
 */
export async function myCompanies(userId: string): Promise<AcceptCandidate[]> {
  const rows = await prisma.companyMember.findMany({
    where: { userId, company: { ...NOT_DELETED } },
    select: {
      role: true,
      teamRole: { select: { permissions: true } },
      company: { select: { id: true, displayName: true, status: true, suspendedAt: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => {
    const permissions = permissionsFor({
      role: r.role,
      rolePermissions: r.teamRole ? parsePermissions(r.teamRole.permissions) : null,
    });
    const listed = r.company.status === "APPROVED" && !r.company.suspendedAt;
    return {
      id: r.company.id,
      displayName: r.company.displayName,
      eligible: listed && can(permissions, "products", "EDIT"),
    };
  });
}

/** Число ждущих приглашений — для значка на плитке кабинета. */
export async function countMyProductInvites(userId: string): Promise<number> {
  return prisma.productMemberInvite.count({
    where: {
      userId,
      acceptedAt: null,
      declinedAt: null,
      revokedAt: null,
      expiresAt: { gt: new Date() },
      product: { deletedAt: null },
    },
  });
}

/** Паспорта, к которым это предприятие подключено участником — для списка его товаров. */
export async function memberProductIds(companyId: string, take = 100): Promise<string[]> {
  const rows = await prisma.productMember.findMany({
    where: { companyId, revokedAt: null },
    orderBy: { createdAt: "desc" },
    take,
    select: { productId: true, blocks: true, expiresAt: true, companyId: true, revokedAt: true },
  });
  const now = new Date();
  return rows.filter((r) => activeMembership([r], companyId, now)).map((r) => r.productId);
}

/** Публичный список участников для карточки покупателя — ТЗ 6.1 «журнал виден на карточке». */
export async function readPublicMembers(productId: string): Promise<{ name: string; blocks: string[] }[]> {
  const rows = await prisma.productMember.findMany({
    where: { productId, revokedAt: null, company: PUBLIC_COMPANY },
    orderBy: { createdAt: "asc" },
    select: { blocks: true, expiresAt: true, companyId: true, company: { select: { displayName: true } } },
  });
  const now = new Date();
  return rows
    .filter((r) => activeMembership([{ ...r, revokedAt: null }], r.companyId, now))
    .map((r) => ({ name: r.company.displayName, blocks: r.blocks }));
}
