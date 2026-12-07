"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { logCompanyAction } from "@/lib/company-team/journal";
import { editorCompany, canWrite } from "@/lib/products/editor-company";
import { BLOCK_LABEL_KEY, isProductBlock } from "@/lib/products/blocks";
import { stewardCompanyId } from "@/lib/products/notify";
import {
  MAX_APPROVERS,
  activeApprovers,
  appendDecision,
  canDecide,
  commentOk,
  nextStep,
  parsePatch,
  parseDecisions,
  parseStep,
  stepsFor,
} from "@/lib/products/approval";
import { accessExpiry } from "@/lib/products/members";
import { commitBlockVersion } from "@/lib/products/approval-commit";
import { notifyBlockApproval } from "@/lib/products/approval-notify";
import { revokeReasonOk } from "@/lib/products/members";

/**
 * Делегированная модерация блоков паспорта (ТЗ WPP 13.3), слайс EE.
 *
 * Две стороны с разными калитками: **владелец предприятия-стюарда** назначает и отзывает
 * согласующих (это выдача прав, а не работа с данными — дословно AS и BE), а названный
 * человек решает заявку. Решают только назначенные: владелец, которому надо решить сам,
 * назначает себя — одно нажатие, зато правило одно.
 */

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

async function viewerId(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

const PRODUCT_SELECT = {
  id: true,
  name: true,
  slug: true,
  ownerCompanyId: true,
  createdByCompanyId: true,
  publishedAt: true,
  deletedAt: true,
} as const;


/** Калитка владельца стюарда: назначать подписи вправе только он. */
async function stewardOwner(companyId: string, productId: string) {
  const userId = await viewerId();
  if (!userId) return { error: fail("unauth") as Fail };
  const [company, product] = await Promise.all([
    editorCompany(companyId, userId),
    prisma.product.findUnique({ where: { id: productId }, select: PRODUCT_SELECT }),
  ]);
  if (!product || product.deletedAt) return { error: fail("not_found") as Fail };
  if (!company || company.role !== "OWNER") return { error: fail("owner_only") as Fail };
  if (!canWrite(company, "products")) return { error: fail("forbidden") as Fail };
  if (stewardCompanyId(product) !== companyId) return { error: fail("not_steward") as Fail };
  return { userId, company, product };
}

function touch(slug: string, companyId: string, productId: string) {
  revalidatePath(`/[locale]/product/${slug}`, "page");
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/products/${productId}`, "page");
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/products/${productId}/approval`, "page");
}

/**
 * Назначить человека согласующим блок (или поправить его шаг, срок и разрешение решать
 * свои правки). Повторное назначение правит строку: второй строки на ту же пару не
 * бывает по `@@unique`.
 */
export async function setBlockApprover(
  companyId: string,
  productId: string,
  input: { identifier: string; block: string; step?: unknown; selfApprove?: boolean; accessDays?: unknown },
) {
  const gate = await stewardOwner(companyId, productId);
  if ("error" in gate) return gate.error;
  const { userId, product } = gate;

  if (!isProductBlock(input.block)) return fail("block_invalid");
  const step = parseStep(input.step ?? 1);
  if (step === null) return fail("step_invalid");
  const expiry = accessExpiry(new Date(), input.accessDays ?? null);
  if (!expiry.ok) return fail("days_invalid");

  const id = String(input.identifier ?? "").trim().toLowerCase();
  if (!id) return fail("identifier_required");
  const target = await prisma.user.findUnique({
    where: id.includes("@") ? { email: id } : { username: id },
    select: { id: true, username: true },
  });
  if (!target) return fail("user_not_found");

  // Согласующий — сотрудник предприятия-стюарда: подпись за паспорт ставит тот, кто за
  // него отвечает. Человек с улицы, которому доверили блок, подключается организацией
  // (решение ED), и внутри неё подписи распределяет её же администратор.
  const member = await prisma.companyMember.findUnique({
    where: { companyId_userId: { companyId, userId: target.id } },
    select: { userId: true },
  });
  if (!member) return fail("not_team_member");

  const count = await prisma.productBlockApprover.count({ where: { productId, revokedAt: null } });
  const existing = await prisma.productBlockApprover.findUnique({
    where: { productId_block_userId: { productId, block: input.block, userId: target.id } },
    select: { id: true },
  });
  if (!existing && count >= MAX_APPROVERS) return fail("too_many");

  await prisma.productBlockApprover.upsert({
    where: { productId_block_userId: { productId, block: input.block, userId: target.id } },
    create: {
      productId,
      userId: target.id,
      block: input.block,
      step,
      selfApprove: Boolean(input.selfApprove),
      expiresAt: expiry.at,
      assignedById: userId,
    },
    update: {
      step,
      selfApprove: Boolean(input.selfApprove),
      expiresAt: expiry.at,
      assignedById: userId,
      revokedAt: null,
      revokeReason: null,
    },
  });

  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "BLOCK_APPROVER_SET",
    subject: product.name,
    meta: { username: target.username, block: input.block, step },
  });
  touch(product.slug, companyId, productId);
  return { ok: true as const };
}

/** Отзыв подписи. Строку не удаляем: кому и когда доверяли — факт (решение ED). */
export async function revokeBlockApprover(
  companyId: string,
  productId: string,
  approverId: string,
  reason: string,
) {
  const gate = await stewardOwner(companyId, productId);
  if ("error" in gate) return gate.error;
  const { userId, product } = gate;
  if (!revokeReasonOk(reason)) return fail("reason_required");

  const row = await prisma.productBlockApprover.findUnique({
    where: { id: approverId },
    select: { id: true, productId: true, block: true, revokedAt: true, user: { select: { username: true } } },
  });
  if (!row || row.productId !== productId) return fail("not_found");
  if (row.revokedAt) return fail("already_revoked");

  await prisma.productBlockApprover.update({
    where: { id: approverId },
    data: { revokedAt: new Date(), revokeReason: reason.trim() },
  });
  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "BLOCK_APPROVER_REVOKED",
    subject: product.name,
    meta: { username: row.user.username, block: row.block, reason: reason.trim() },
  });
  touch(product.slug, companyId, productId);
  return { ok: true as const };
}

/**
 * Решение по заявке: одобрить (следующий шаг или закрепление версии) или вернуть с
 * комментарием. Правку заявки модератор не делает — он возвращает её автору: иначе автор
 * увидел бы одобренным не то, что отправлял (дословно разбор CC).
 */
export async function decideBlockChange(
  changeId: string,
  decision: "APPROVED" | "CHANGES_REQUESTED",
  comment?: string,
) {
  const userId = await viewerId();
  if (!userId) return fail("unauth");

  const change = await prisma.productBlockChange.findUnique({
    where: { id: changeId },
    select: {
      id: true,
      productId: true,
      companyId: true,
      userId: true,
      block: true,
      step: true,
      status: true,
      patch: true,
      decisions: true,
      aiVerdict: true,
      product: { select: PRODUCT_SELECT },
    },
  });
  if (!change || change.product.deletedAt) return fail("not_found");
  if (decision === "CHANGES_REQUESTED" && !commentOk(comment)) return fail("comment_required");

  const rows = await prisma.productBlockApprover.findMany({
    where: { productId: change.productId, revokedAt: null },
    select: { userId: true, block: true, step: true, selfApprove: true, expiresAt: true, revokedAt: true },
  });
  const live = activeApprovers(rows, new Date());
  const allowed = canDecide(live, change, userId);
  if (!allowed.ok) return fail(allowed.reason);

  const me = await prisma.user.findUnique({
    where: { id: userId },
    select: { username: true, name: true },
  });
  const entry = {
    step: change.step,
    userId,
    name: me?.name ?? (me?.username ? `@${me.username}` : ""),
    at: new Date().toISOString(),
    decision,
    comment: comment?.trim() ? comment.trim() : null,
  } as const;
  const decisions = appendDecision(change.decisions, entry);
  const blockKey = isProductBlock(change.block) ? change.block : null;
  if (!blockKey) return fail("block_invalid");

  if (decision === "CHANGES_REQUESTED") {
    await prisma.productBlockChange.update({
      where: { id: changeId },
      data: {
        status: "CHANGES_REQUESTED",
        decisions: decisions as never,
        comment: entry.comment,
        closedAt: new Date(),
        closedById: userId,
      },
    });
    await logCompanyAction({
      companyId: change.companyId,
      actorUserId: userId,
      action: "BLOCK_CHANGE_RETURNED",
      subject: change.product.name,
      meta: { block: change.block, comment: entry.comment },
    });
    await notifyBlockApproval({
      kind: "changes_requested",
      userIds: [change.userId],
      productId: change.productId,
      productName: change.product.name,
      blockLabelKey: BLOCK_LABEL_KEY[blockKey],
      companyId: change.companyId,
      comment: entry.comment,
      excludeUserId: userId,
    });
    touch(change.product.slug, change.companyId, change.productId);
    return { ok: true as const, status: "CHANGES_REQUESTED" as const };
  }

  const steps = stepsFor(live, change.block);
  const next = nextStep(steps, change.step);
  if (next !== null) {
    await prisma.productBlockChange.update({
      where: { id: changeId },
      data: { step: next, decisions: decisions as never, comment: entry.comment },
    });
    await logCompanyAction({
      companyId: change.companyId,
      actorUserId: userId,
      action: "BLOCK_CHANGE_APPROVED",
      subject: change.product.name,
      meta: { block: change.block, step: change.step, next },
    });
    await notifyBlockApproval({
      kind: "queued",
      userIds: live.filter((r) => r.block === change.block && r.step === next).map((r) => r.userId),
      productId: change.productId,
      productName: change.product.name,
      blockLabelKey: BLOCK_LABEL_KEY[blockKey],
      companyId: change.companyId,
      excludeUserId: userId,
    });
    touch(change.product.slug, change.companyId, change.productId);
    return { ok: true as const, status: "PENDING" as const, step: next };
  }

  // Последний шаг — закрепление версии (ТЗ 13.3, шаг 4).
  const patch = parsePatch(change.patch);
  if (patch.length === 0) return fail("patch_invalid");
  const version = await commitBlockVersion({
    productId: change.productId,
    block: blockKey,
    changes: patch,
    companyId: change.companyId,
    authorId: change.userId,
    approvals: parseDecisions(decisions),
    aiVerdict: change.aiVerdict,
    changeId: change.id,
  });
  await prisma.productBlockChange.update({
    where: { id: changeId },
    data: {
      status: "APPROVED",
      decisions: decisions as never,
      comment: entry.comment,
      closedAt: new Date(),
      closedById: userId,
      versionId: version.versionId,
    },
  });
  await logCompanyAction({
    companyId: change.companyId,
    actorUserId: userId,
    action: "BLOCK_VERSION_LOCKED",
    subject: change.product.name,
    meta: { block: change.block, version: version.version, hash: version.hash.slice(0, 12) },
  });
  await notifyBlockApproval({
    kind: "locked",
    userIds: [change.userId],
    productId: change.productId,
    productName: change.product.name,
    blockLabelKey: BLOCK_LABEL_KEY[blockKey],
    companyId: change.companyId,
    excludeUserId: userId,
  });
  touch(change.product.slug, change.companyId, change.productId);
  return { ok: true as const, status: "APPROVED" as const, version: version.version };
}

/** Автор отзывает свою заявку: передумал — правка просто не состоялась. */
export async function withdrawBlockChange(changeId: string) {
  const userId = await viewerId();
  if (!userId) return fail("unauth");
  const change = await prisma.productBlockChange.findUnique({
    where: { id: changeId },
    select: {
      id: true,
      userId: true,
      status: true,
      block: true,
      companyId: true,
      productId: true,
      product: { select: { name: true, slug: true } },
    },
  });
  if (!change) return fail("not_found");
  if (change.userId !== userId) return fail("not_author");
  if (change.status !== "PENDING") return fail("not_pending");
  await prisma.productBlockChange.update({
    where: { id: changeId },
    data: { status: "WITHDRAWN", closedAt: new Date(), closedById: userId },
  });
  await logCompanyAction({
    companyId: change.companyId,
    actorUserId: userId,
    action: "BLOCK_CHANGE_WITHDRAWN",
    subject: change.product.name,
    meta: { block: change.block },
  });
  touch(change.product.slug, change.companyId, change.productId);
  return { ok: true as const };
}
