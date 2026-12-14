"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { logCompanyAction } from "@/lib/company-team/journal";
import { editorCompany } from "@/lib/products/editor-company";
import { can } from "@/lib/company-team/permissions";
import { parseBlocks } from "@/lib/products/blocks";
import {
  MAX_MEMBERS,
  MAX_PENDING_INVITES,
  accessDaysOf,
  accessExpiry,
  blocksLabel,
  canInviteMembers,
  inviteExpiry,
  invitePending,
  revokeReasonOk,
} from "@/lib/products/members";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";

/**
 * Участники паспорта (ТЗ WPP 6 и 6.1), слайс ED.
 *
 * Две стороны в одном файле, но с разными калитками: стюард паспорта зовёт и отзывает,
 * приглашённый человек принимает и уходит. Приглашает **только стюард** (хозяин паспорта,
 * а у черновика — завёдшее предприятие): у опубликованного бесхозного паспорта приглашать
 * некому — там и так правит любое залистованное предприятие, а подключать участника к
 * ничьей карточке мира значило бы брать её себе.
 */

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

async function viewerId(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

const PRODUCT_GATE_SELECT = {
  id: true,
  name: true,
  slug: true,
  ownerCompanyId: true,
  createdByCompanyId: true,
  publishedAt: true,
  deletedAt: true,
} as const;

type ProductRow = {
  id: string;
  name: string;
  slug: string;
  ownerCompanyId: string | null;
  createdByCompanyId: string | null;
  publishedAt: Date | null;
  deletedAt: Date | null;
};

type StewardGate =
  | { ok: false; error: Fail }
  | { ok: true; userId: string; company: { id: string; displayName: string }; product: ProductRow };

/** Стюард этого паспорта глазами действия: предприятие нажавшего и его право звать. */
async function stewardGate(companyId: string, productId: string): Promise<StewardGate> {
  const userId = await viewerId();
  if (!userId) return { ok: false, error: fail("unauth") };
  const [company, product] = await Promise.all([
    editorCompany(companyId, userId),
    prisma.product.findFirst({ where: { id: productId, deletedAt: null }, select: PRODUCT_GATE_SELECT }),
  ]);
  if (!product) return { ok: false, error: fail("not_found") };
  if (!company || company.status !== "APPROVED" || company.suspendedAt || company.deletedAt) {
    return { ok: false, error: fail("forbidden") };
  }
  // Звать участников вправе тот, кто за паспорт отвечает, а не любой, кто его правит:
  // иначе приглашённый расширял бы круг сам (прецедент `self_grant` в AS).
  if (!canInviteMembers(product, company.id)) return { ok: false, error: fail("not_steward") };
  return { ok: true, userId, company, product };
}

export async function inviteProductMember(input: {
  companyId: string;
  productId: string;
  identifier: string;
  blocks: unknown;
  accessDays?: unknown;
}) {
  const gate = await stewardGate(input.companyId, input.productId);
  if (!gate.ok) return gate.error;
  const { userId, company, product } = gate;

  const blocks = parseBlocks(input.blocks);
  // Доступ без единого блока — это отказ другими словами (правило DF).
  if (blocks.length === 0) return fail("blocks_required");
  const expiry = accessExpiry(new Date(), input.accessDays ?? null);
  if (!expiry.ok) return fail("days_invalid");

  const target = await findUser(input.identifier);
  if (!target) return fail("user_not_found");
  if (target.id === userId) return fail("self_invite");

  const [members, pending] = await Promise.all([
    prisma.productMember.count({ where: { productId: product.id, revokedAt: null } }),
    prisma.productMemberInvite.findMany({
      where: { productId: product.id, acceptedAt: null, declinedAt: null, revokedAt: null },
      select: { id: true, userId: true, acceptedAt: true, declinedAt: true, revokedAt: true, expiresAt: true },
    }),
  ]);
  if (members >= MAX_MEMBERS) return fail("too_many_members");
  const now = new Date();
  const live = pending.filter((p) => invitePending(p, now));
  if (live.length >= MAX_PENDING_INVITES) return fail("too_many_invites");
  // Новое приглашение гасит прежнее неотвеченное той же паре (прецедент DD): два ждущих
  // значили бы, что человек принимает не то, что ему предлагали последним.
  const sameTarget = live.filter((p) => p.userId === target.id).map((p) => p.id);
  if (sameTarget.length > 0) {
    await prisma.productMemberInvite.updateMany({ where: { id: { in: sameTarget } }, data: { revokedAt: now } });
  }

  const invite = await prisma.productMemberInvite.create({
    data: {
      productId: product.id,
      userId: target.id,
      blocks,
      expiresAt: inviteExpiry(now),
      // Срок доступа хранится в приглашении, а считается от принятия (решение DJ): до
      // этой колонки форма обещала «доступ на 90 дней», а участие заводилось бессрочным —
      // поймано живым прогоном ED.
      accessDays: accessDaysOf(input.accessDays ?? null),
      invitedById: userId,
    },
    select: { id: true },
  });

  await logCompanyAction({
    companyId: company.id,
    actorUserId: userId,
    action: "PRODUCT_MEMBER_INVITED",
    subject: product.name,
    meta: { username: target.username, blocks },
  });
  void notifyInvited(target.id, {
    product: product.name,
    steward: company.displayName,
    blocks: blocksLabel(blocks),
  }).catch(() => {});
  revalidatePath("/", "layout");
  return { ok: true as const, inviteId: invite.id, accessDays: accessDaysOf(input.accessDays ?? null) };
}

export async function revokeProductInvite(input: { companyId: string; productId: string; inviteId: string }) {
  const gate = await stewardGate(input.companyId, input.productId);
  if (!gate.ok) return gate.error;
  const done = await prisma.productMemberInvite.updateMany({
    where: { id: input.inviteId, productId: input.productId, acceptedAt: null, declinedAt: null, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (done.count === 0) return fail("not_pending");
  revalidatePath("/", "layout");
  return { ok: true as const };
}

export async function setMemberBlocks(input: {
  companyId: string;
  productId: string;
  memberId: string;
  blocks: unknown;
  accessDays?: unknown;
}) {
  const gate = await stewardGate(input.companyId, input.productId);
  if (!gate.ok) return gate.error;
  const { userId, company, product } = gate;

  const blocks = parseBlocks(input.blocks);
  if (blocks.length === 0) return fail("blocks_required");
  const expiry = accessExpiry(new Date(), input.accessDays ?? null);
  if (!expiry.ok) return fail("days_invalid");

  const member = await prisma.productMember.findFirst({
    where: { id: input.memberId, productId: product.id },
    select: { id: true, blocks: true, companyId: true, company: { select: { displayName: true } } },
  });
  if (!member) return fail("not_found");

  await prisma.productMember.update({
    where: { id: member.id },
    // Правка блоков живого участника снимает прежний отзыв: вернуть доступ — одно
    // действие, а не повторная выдача (приём AS).
    data: { blocks, expiresAt: expiry.at, revokedAt: null, revokeReason: null },
  });
  await writeJournal(product.id, company.id, userId, "member_blocks", member.blocks, blocks, member.company.displayName);
  await logCompanyAction({
    companyId: company.id,
    actorUserId: userId,
    action: "PRODUCT_MEMBER_BLOCKS",
    subject: product.name,
    meta: { company: member.company.displayName, blocks },
  });
  revalidatePath("/", "layout");
  return { ok: true as const };
}

export async function revokeProductMember(input: {
  companyId: string;
  productId: string;
  memberId: string;
  reason: string;
}) {
  const gate = await stewardGate(input.companyId, input.productId);
  if (!gate.ok) return gate.error;
  const { userId, company, product } = gate;
  if (!revokeReasonOk(input.reason)) return fail("reason_required");

  const member = await prisma.productMember.findFirst({
    where: { id: input.memberId, productId: product.id, revokedAt: null },
    select: { id: true, blocks: true, companyId: true, company: { select: { displayName: true } } },
  });
  if (!member) return fail("not_found");

  // Строка остаётся: кому и когда доверяли — факт, и отзыв его не отменяет (приёмы AS, DF).
  await prisma.productMember.update({
    where: { id: member.id },
    data: { revokedAt: new Date(), revokeReason: input.reason.trim() },
  });
  await writeJournal(product.id, company.id, userId, "member_removed", member.blocks, null, member.company.displayName);
  await logCompanyAction({
    companyId: company.id,
    actorUserId: userId,
    action: "PRODUCT_MEMBER_REVOKED",
    subject: product.name,
    meta: { company: member.company.displayName, reason: input.reason.trim() },
  });
  void notifyRevoked(member.companyId, userId, { product: product.name, reason: input.reason.trim() }).catch(() => {});
  revalidatePath("/", "layout");
  return { ok: true as const };
}

/** Сторона приглашённого: принять, назвав своё предприятие. */
export async function acceptProductInvite(input: { inviteId: string; companyId: string }) {
  const userId = await viewerId();
  if (!userId) return fail("unauth");
  const invite = await prisma.productMemberInvite.findUnique({
    where: { id: input.inviteId },
    select: {
      id: true,
      productId: true,
      userId: true,
      blocks: true,
      accessDays: true,
      acceptedAt: true,
      declinedAt: true,
      revokedAt: true,
      expiresAt: true,
      product: { select: PRODUCT_GATE_SELECT },
    },
  });
  // Чужое приглашение читается как несуществующее (дословно решение DD).
  if (!invite || invite.userId !== userId) return fail("not_found");
  if (!invitePending(invite, new Date())) return fail("not_pending");
  if (invite.product.deletedAt) return fail("not_found");

  const company = await editorCompany(input.companyId, userId);
  if (!company) return fail("not_member");
  if (company.status !== "APPROVED" || company.suspendedAt || company.deletedAt) return fail("company_not_listed");
  if (!can(company.permissions, "products", "EDIT")) return fail("no_products_right");

  // Гонку двух нажатий снимает условный `updateMany` (приём фазы 10).
  const claimed = await prisma.productMemberInvite.updateMany({
    where: { id: invite.id, acceptedAt: null, declinedAt: null, revokedAt: null },
    data: { acceptedAt: new Date(), acceptedByCompanyId: company.id },
  });
  if (claimed.count === 0) return fail("not_pending");

  // Срок считается от принятия: доступ начинается сейчас, а не в день приглашения.
  const access = accessExpiry(new Date(), invite.accessDays);
  await prisma.productMember.upsert({
    where: { productId_companyId: { productId: invite.productId, companyId: company.id } },
    create: {
      productId: invite.productId,
      companyId: company.id,
      blocks: invite.blocks,
      expiresAt: access.ok ? access.at : null,
      invitedById: userId,
    },
    // Уже участник — блоки не сужаем молча: их задаёт стюард своей формой.
    update: { revokedAt: null, revokeReason: null },
  });

  await writeJournal(invite.productId, company.id, userId, "member_added", null, invite.blocks, company.displayName);
  await logCompanyAction({
    companyId: company.id,
    actorUserId: userId,
    action: "PRODUCT_MEMBER_JOINED",
    subject: invite.product.name,
    meta: { blocks: invite.blocks },
  });
  void notifySteward(invite.product, userId, { company: company.displayName, joined: true }).catch(() => {});
  revalidatePath("/", "layout");
  return { ok: true as const, productId: invite.productId, companyId: company.id };
}

export async function declineProductInvite(input: { inviteId: string }) {
  const userId = await viewerId();
  if (!userId) return fail("unauth");
  const invite = await prisma.productMemberInvite.findUnique({
    where: { id: input.inviteId },
    select: {
      id: true,
      userId: true,
      acceptedAt: true,
      declinedAt: true,
      revokedAt: true,
      expiresAt: true,
      product: { select: PRODUCT_GATE_SELECT },
    },
  });
  if (!invite || invite.userId !== userId) return fail("not_found");
  if (!invitePending(invite, new Date())) return fail("not_pending");
  const done = await prisma.productMemberInvite.updateMany({
    where: { id: invite.id, acceptedAt: null, declinedAt: null, revokedAt: null },
    data: { declinedAt: new Date() },
  });
  if (done.count === 0) return fail("not_pending");
  void notifySteward(invite.product, userId, { company: null, joined: false }).catch(() => {});
  revalidatePath("/", "layout");
  return { ok: true as const };
}

/** Уйти самому — право участника (приём «покинуть команду» в DD). */
export async function leaveProductMembership(input: { companyId: string; productId: string }) {
  const userId = await viewerId();
  if (!userId) return fail("unauth");
  const company = await editorCompany(input.companyId, userId);
  if (!company) return fail("forbidden");
  const member = await prisma.productMember.findFirst({
    where: { productId: input.productId, companyId: company.id, revokedAt: null },
    select: { id: true, blocks: true },
  });
  if (!member) return fail("not_found");
  const product = await prisma.product.findUnique({
    where: { id: input.productId },
    select: PRODUCT_GATE_SELECT,
  });
  await prisma.productMember.update({
    where: { id: member.id },
    data: { revokedAt: new Date(), revokeReason: "left" },
  });
  if (product) {
    await writeJournal(product.id, company.id, userId, "member_removed", member.blocks, null, company.displayName);
    await logCompanyAction({
      companyId: company.id,
      actorUserId: userId,
      action: "PRODUCT_MEMBER_LEFT",
      subject: product.name,
    });
    void notifySteward(product, userId, { company: company.displayName, joined: false }).catch(() => {});
  }
  revalidatePath("/", "layout");
  return { ok: true as const };
}

async function findUser(identifier: unknown) {
  const id = String(identifier ?? "").trim().toLowerCase();
  if (!id) return null;
  const where = id.includes("@") ? { email: id } : { username: id };
  return prisma.user.findUnique({ where, select: { id: true, username: true, preferredLocale: true } });
}

/**
 * Журнал — в `ProductEdit`: он неизменяем, уже есть и уже показывается историей на
 * карточке (ТЗ 6.1 «журнал действий: кто, что и когда»). Своей таблицы не заводим.
 */
async function writeJournal(
  productId: string,
  companyId: string,
  userId: string,
  field: "member_added" | "member_blocks" | "member_removed",
  before: string[] | null,
  after: string[] | null,
  companyName: string,
) {
  await prisma.productEdit.create({
    data: {
      productId,
      companyId,
      userId,
      field,
      before: (before ? { company: companyName, blocks: before } : null) as never,
      after: (after ? { company: companyName, blocks: after } : null) as never,
    },
  });
}

async function notifyInvited(userId: string, vars: { product: string; steward: string; blocks: string }) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { preferredLocale: true } });
  const locale = pickLocale(user?.preferredLocale);
  const subject = await rawMessage(locale, "notify.productMember.invited.subject", { product: vars.product });
  const text = await rawMessage(locale, "notify.productMember.invited.text", {
    product: vars.product,
    steward: vars.steward,
    blocks: vars.blocks,
  });
  await notifyUser({ source: "market", userId, subject, text: `🤝 ${text}`, url: `/${locale}/cabinet/product-invites` });
}

async function notifyRevoked(companyId: string, actorUserId: string, vars: { product: string; reason: string }) {
  const members = await prisma.companyMember.findMany({
    where: { companyId, userId: { not: actorUserId } },
    select: { userId: true, user: { select: { preferredLocale: true } } },
    take: 20,
  });
  for (const m of members) {
    const locale = pickLocale(m.user.preferredLocale);
    const subject = await rawMessage(locale, "notify.productMember.revoked.subject", { product: vars.product });
    const text = await rawMessage(locale, "notify.productMember.revoked.text", {
      product: vars.product,
      reason: vars.reason,
    });
    await notifyUser({ source: "market", userId: m.userId, subject, text });
  }
}

/** Стюарду — о решении приглашённого. Автору своего действия не пишем (правило BF). */
async function notifySteward(
  product: { id: string; name: string; ownerCompanyId: string | null; createdByCompanyId: string | null },
  actorUserId: string,
  vars: { company: string | null; joined: boolean },
) {
  const stewardId = product.ownerCompanyId ?? product.createdByCompanyId;
  if (!stewardId) return;
  const members = await prisma.companyMember.findMany({
    where: { companyId: stewardId, userId: { not: actorUserId } },
    select: { userId: true, user: { select: { preferredLocale: true } } },
    take: 20,
  });
  const key = vars.joined ? "joined" : "left";
  for (const m of members) {
    const locale = pickLocale(m.user.preferredLocale);
    const subject = await rawMessage(locale, `notify.productMember.${key}.subject`, { product: product.name });
    const text = await rawMessage(locale, `notify.productMember.${key}.text`, {
      product: product.name,
      company: vars.company ?? "",
    });
    await notifyUser({ source: "market", userId: m.userId, subject, text });
  }
}
