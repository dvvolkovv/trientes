"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { ensureRubricTccSafe } from "@/lib/classification/assign";
import { requireOwner } from "@/lib/authz/guard";
import { logAdminAction } from "@/lib/admin/audit";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import { readRubricTree } from "@/lib/rubrics/read";
import { findRubricById, maxStylesFor, MAX_PRODUCT_STYLES, validateRubricInput } from "@/lib/rubrics/tree";
import { PROPOSALS_OPEN_PER_COMPANY, validateProposal, type ProposalReason } from "@/lib/rubrics/proposals";
import { notifyInUserLocale } from "@/lib/notify-user-locale";
import { pickLocale } from "@/lib/locales";
import type { Prisma } from "@prisma/client";

type Fail<R extends string> = { ok: false; reason: R };

/**
 * Продавец предлагает ветку (слайс JS). Право — то же, что правит паспорт: предлагает тот,
 * кто заводит позицию, и только у залистованного живого предприятия — иначе дверь
 * открылась бы ботам из открытой регистрации (разбор AT).
 */
export async function proposeRubric(
  companyId: string,
  input: { parentId: string; name: string; note?: string; productId?: string | null; locale?: string },
): Promise<{ ok: true; merged: boolean; supporters: number } | Fail<ProposalReason | "unauth" | "forbidden">> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { ok: false, reason: "unauth" };
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "products")) return { ok: false, reason: "forbidden" };

  const tree = await readRubricTree();
  const parent = findRubricById(tree, input.parentId);
  const v = validateProposal({ name: input.name, note: input.note, parent });
  if (!v.ok) return v;

  const open = await prisma.rubricProposalSupport.count({ where: { companyId, proposal: { status: "PENDING" } } });

  // Позиция — только своя или та, к которой у предприятия есть предложение: чужой
  // паспорт переложить после одобрения мы не вправе.
  let productId: string | null = null;
  if (input.productId) {
    const p = await prisma.product.findFirst({
      where: {
        id: input.productId,
        OR: [{ createdByCompanyId: companyId }, { ownerCompanyId: companyId }],
      },
      select: { id: true },
    });
    productId = p?.id ?? null;
  }

  const existing = await prisma.rubricProposal.findFirst({
    where: { parentId: parent!.id, nameKey: v.key, status: "PENDING" },
    select: { id: true, supports: { where: { companyId }, select: { id: true } } },
  });
  if (!existing?.supports.length && open >= PROPOSALS_OPEN_PER_COMPANY) return { ok: false, reason: "too_many" };

  let proposalId: string;
  if (existing) {
    proposalId = existing.id;
    await prisma.rubricProposalSupport.upsert({
      where: { proposalId_companyId: { proposalId, companyId } },
      create: { proposalId, companyId, userId, productId, note: v.note },
      update: { ...(productId ? { productId } : {}), ...(v.note ? { note: v.note } : {}) },
    });
  } else {
    const row = await prisma.rubricProposal.create({
      data: {
        branch: parent!.branch,
        parentId: parent!.id,
        name: v.name,
        nameLang: pickLocale(input.locale),
        nameKey: v.key,
        supports: { create: { companyId, userId, productId, note: v.note } },
      },
      select: { id: true },
    });
    proposalId = row.id;
  }
  const supporters = await prisma.rubricProposalSupport.count({ where: { proposalId } });
  revalidatePath("/", "layout");
  return { ok: true, merged: Boolean(existing), supporters };
}

/**
 * Одобрение заводит ветку тем же разбором, что экран справочника (`validateRubricInput`),
 * и перекладывает позиции просивших. Правило «предложенная ветка встаёт в дерево сама»
 * не заводим: дерево правит владелец (решение DX).
 */
export async function approveRubricProposal(
  id: string,
  input: { slug: string; nameEn: string; nameLocal?: string },
): Promise<{ ok: true; moved: number } | Fail<string>> {
  const admin = await requireOwner();
  if (!admin.ok) return { ok: false, reason: admin.reason };
  const proposal = await prisma.rubricProposal.findUnique({
    where: { id },
    include: { supports: { select: { userId: true, companyId: true, productId: true } } },
  });
  if (!proposal) return { ok: false, reason: "not_found" };
  if (proposal.status !== "PENDING") return { ok: false, reason: "already_decided" };

  const tree = await readRubricTree();
  const parent = findRubricById(tree, proposal.parentId);
  const v = validateProposal({ name: proposal.name, note: null, parent });
  // Имя заняли руками, пока предложение ждало: вторую ветку с тем же словом не заводим.
  if (!v.ok) return { ok: false, reason: v.reason };

  const names: Record<string, string> = { en: input.nameEn?.trim() ?? "" };
  const local = (input.nameLocal ?? proposal.name).trim();
  if (local && proposal.nameLang !== "en") names[proposal.nameLang] = local;
  const parsed = validateRubricInput({
    slug: input.slug,
    level: v.level,
    branch: parent!.branch,
    parentId: parent!.id,
    names,
    categoryKey: v.level === "DIRECTION" ? (parent!.categoryKey ?? "other") : null,
    fieldKeys: [],
    customFields: [],
    // У направления занятий без вида записи нет (DX); владелец уточнит виды в справочнике.
    formats: ["onsite"],
  });
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  if (await prisma.rubric.findUnique({ where: { slug: parsed.data.slug }, select: { id: true } })) {
    return { ok: false, reason: "slug_taken" };
  }
  const last = await prisma.rubric.findFirst({
    where: { parentId: parent!.id },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });

  const rubric = await prisma.rubric.create({
    data: {
      slug: parsed.data.slug,
      level: parsed.data.level,
      branch: parsed.data.branch,
      parentId: parsed.data.parentId,
      names: parsed.data.names as unknown as Prisma.InputJsonValue,
      categoryKey: parsed.data.categoryKey,
      fieldKeys: parsed.data.fieldKeys,
      customFields: [] as unknown as Prisma.InputJsonValue,
      formats: parsed.data.formats,
      sortOrder: (last?.sortOrder ?? 0) + 10,
    },
    select: { id: true },
  });

  await ensureRubricTccSafe(rubric.id);
  const moved = await movePassports(proposal.supports, rubric.id, parsed.data.level, parent!.id, parsed.data.categoryKey, parent!.branch, admin.userId);

  await prisma.rubricProposal.update({
    where: { id },
    data: { status: "APPROVED", createdRubricId: rubric.id, decidedById: admin.userId, decidedAt: new Date() },
  });
  await logAdminAction({
    actorId: admin.userId,
    action: "APPROVE_RUBRIC_PROPOSAL",
    targetType: "RubricProposal",
    targetId: id,
    details: { slug: parsed.data.slug, name: names.en, supporters: proposal.supports.length, moved },
  });
  await notifySupporters(proposal.supports, "approved", { name: local || names.en, reason: "" });
  revalidatePath("/", "layout");
  return { ok: true, moved };
}

export async function rejectRubricProposal(id: string, reason: string): Promise<{ ok: true } | Fail<string>> {
  const admin = await requireOwner();
  if (!admin.ok) return { ok: false, reason: admin.reason };
  const text = typeof reason === "string" ? reason.trim() : "";
  // Причину читают продавцы, просившие ветку: «нет» без слов — это молчание (правило AP).
  if (text.length < 3) return { ok: false, reason: "reason_required" };
  const proposal = await prisma.rubricProposal.findUnique({
    where: { id },
    include: { supports: { select: { userId: true, companyId: true, productId: true } } },
  });
  if (!proposal) return { ok: false, reason: "not_found" };
  if (proposal.status !== "PENDING") return { ok: false, reason: "already_decided" };
  await prisma.rubricProposal.update({
    where: { id },
    data: { status: "REJECTED", decidedById: admin.userId, decidedAt: new Date(), decisionReason: text.slice(0, 500) },
  });
  await logAdminAction({
    actorId: admin.userId,
    action: "REJECT_RUBRIC_PROPOSAL",
    targetType: "RubricProposal",
    targetId: id,
    details: { name: proposal.name, reason: text },
  });
  await notifySupporters(proposal.supports, "rejected", { name: proposal.name, reason: text });
  revalidatePath("/", "layout");
  return { ok: true };
}

type Support = { userId: string | null; companyId: string; productId: string | null };

/**
 * Позиция переезжает, только если она всё ещё там, где её оставили: направление — пока
 * рубрики нет, вид — пока стоит родительское направление. Переложенную продавцом руками
 * не трогаем: его выбор старше нашего обещания.
 */
async function movePassports(
  supports: Support[],
  rubricId: string,
  level: string,
  parentId: string,
  categoryKey: string | null,
  branch: "GOODS" | "SERVICES",
  moderatorId: string,
): Promise<number> {
  let moved = 0;
  for (const s of supports) {
    if (!s.productId) continue;
    const p = await prisma.product.findUnique({
      where: { id: s.productId },
      select: { id: true, rubricId: true, rubricStyleIds: true, category: true, deletedAt: true },
    });
    if (!p || p.deletedAt) continue;
    if (level === "DIRECTION" && !p.rubricId) {
      await prisma.$transaction([
        prisma.product.update({
          where: { id: p.id },
          data: { rubricId, rubricStyleIds: [], ...(categoryKey ? { category: categoryKey } : {}) },
        }),
        prisma.productEdit.create({
          data: { productId: p.id, userId: moderatorId, field: "rubricId", after: rubricId },
        }),
      ]);
      moved++;
    } else if (level === "STYLE" && p.rubricId === parentId && !p.rubricStyleIds.includes(rubricId)) {
      const max = Math.min(maxStylesFor(branch), MAX_PRODUCT_STYLES);
      const next = max === 1 ? [rubricId] : [...p.rubricStyleIds, rubricId].slice(-max);
      await prisma.$transaction([
        prisma.product.update({ where: { id: p.id }, data: { rubricStyleIds: next } }),
        prisma.productEdit.create({
          data: { productId: p.id, userId: moderatorId, field: "rubricStyleIds", before: p.rubricStyleIds, after: next },
        }),
      ]);
      moved++;
    }
  }
  return moved;
}

async function notifySupporters(supports: Support[], outcome: "approved" | "rejected", vars: { name: string; reason: string }) {
  for (const s of supports) {
    if (!s.userId) continue;
    try {
      await notifyInUserLocale({
        userId: s.userId,
        source: "company",
        key: `notify.decision.rubricProposal.${outcome}`,
        vars,
        path: s.productId ? `/cabinet/companies/${s.companyId}/products/${s.productId}` : `/cabinet/companies/${s.companyId}/products`,
        companyId: s.companyId,
      });
    } catch (e) {
      console.error("rubric proposal notify failed", e);
    }
  }
}
