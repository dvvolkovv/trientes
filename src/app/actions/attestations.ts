"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logCompanyAction } from "@/lib/company-team/journal";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import { sellerAccessActor } from "@/lib/products/seller-access";
import { blockSnapshot } from "@/lib/products/approval";
import { isProductBlock } from "@/lib/products/blocks";
import { notifyPassportEvent } from "@/lib/products/notify";
import {
  DAILY_REQUESTS,
  MAX_LIVE_PER_PRODUCT,
  MAX_NOTE,
  attestationConflict,
  attestationHash,
  attestationState,
  isExpertCompany,
  parseIssue,
  reasonOk,
} from "@/lib/products/attestation";
import { readAttestationProduct, readProductAttestations, liveCount } from "@/lib/products/attestation-read";

/**
 * Подтверждения экспертов (ТЗ WPP 5 «Подтверждения», 6 «Эксперт / верификатор»), слайс FD.
 *
 * Просит **стюард** (право `products: EDIT`), подписывает **владелец
 * предприятия-эксперта**: подпись — заявление от имени проверенного лица, а не настройка
 * раздела, и ролями она не делится (как приём платежей CP, ключи API CL, политики ES).
 * Самостоятельного подтверждения чужого паспорта нет: у лаборатории нет способа доказать
 * нам испытание, и без просьбы хозяина мы публиковали бы чужие утверждения о чужом товаре.
 */

async function requireUser(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

/** Владелец предприятия-эксперта с живым признаком. */
async function expertGate(
  companyId: string,
  userId: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: {
      expertKind: true,
      kybStatus: true,
      status: true,
      suspendedAt: true,
      deletedAt: true,
      members: { where: { userId, role: "OWNER" }, select: { id: true } },
    },
  });
  if (!company) return { ok: false, reason: "not_found" };
  if (company.members.length === 0) return { ok: false, reason: "owner_only" };
  if (!isExpertCompany(company)) return { ok: false, reason: "not_expert" };
  return { ok: true };
}

export async function requestAttestation(input: {
  companyId: string;
  productId: string;
  block: string;
  expertCompanyId: string;
  note?: string;
}) {
  const userId = await requireUser();
  if (!userId) return { ok: false as const, reason: "unauth" };
  if (!isProductBlock(input.block)) return { ok: false as const, reason: "block_invalid" };

  const product = await readAttestationProduct(input.productId);
  if (!product) return { ok: false as const, reason: "not_found" };
  const gate = await editorCompany(input.companyId, userId);
  if (!canWrite(gate, "products")) return { ok: false as const, reason: "forbidden" };
  const steward = sellerAccessActor(product);
  if (steward !== input.companyId) return { ok: false as const, reason: "not_steward" };

  const expert = await prisma.company.findUnique({
    where: { id: input.expertCompanyId },
    select: { expertKind: true, kybStatus: true, status: true, suspendedAt: true, deletedAt: true },
  });
  if (!isExpertCompany(expert)) return { ok: false as const, reason: "not_expert" };

  const [hasOffer, member] = await Promise.all([
    prisma.productOffer.count({ where: { productId: product.id, companyId: input.expertCompanyId } }),
    prisma.productMember.count({
      where: { productId: product.id, companyId: input.expertCompanyId, revokedAt: null },
    }),
  ]);
  const conflict = attestationConflict({
    expertCompanyId: input.expertCompanyId,
    stewardCompanyId: steward,
    ownerCompanyId: product.ownerCompanyId,
    createdByCompanyId: product.createdByCompanyId,
    hasOffer: hasOffer > 0,
    isMember: member > 0,
  });
  if (conflict) return { ok: false as const, reason: conflict };

  const note = String(input.note ?? "").trim();
  if (note.length > MAX_NOTE) return { ok: false as const, reason: "note_too_long" };

  // Живое подтверждение повторной просьбой не переписывается: оно утверждение эксперта,
  // а не черновик. Отклонённое переписывается — просить снова вправе (прецеденты AY, EF).
  const existing = await prisma.productAttestation.findUnique({
    where: {
      productId_block_expertCompanyId: {
        productId: product.id,
        block: input.block,
        expertCompanyId: input.expertCompanyId,
      },
    },
    select: { id: true, status: true, snapshotHash: true, expiresAt: true, revokedAt: true },
  });
  if (existing) {
    const hash = attestationHash({
      productId: product.id,
      block: input.block,
      snapshot: blockSnapshot(product as Record<string, unknown>, input.block),
    });
    const state = attestationState(existing, hash, new Date());
    if (state === "live") return { ok: false as const, reason: "already_issued" };
    if (state === "requested") return { ok: false as const, reason: "already_requested" };
  }

  // Потолки считаются до работы (приём BC): просьба, отвергнутая после записи, оставила
  // бы строку, которой человек не просил.
  const since = new Date(Date.now() - 86_400_000);
  const [live, today] = await Promise.all([
    readProductAttestations(product.id).then(liveCount),
    prisma.productAttestation.count({
      where: { requestedByCompanyId: input.companyId, createdAt: { gte: since } },
    }),
  ]);
  if (live >= MAX_LIVE_PER_PRODUCT) return { ok: false as const, reason: "too_many" };
  if (today >= DAILY_REQUESTS) return { ok: false as const, reason: "daily_limit" };

  await prisma.productAttestation.upsert({
    where: {
      productId_block_expertCompanyId: {
        productId: product.id,
        block: input.block,
        expertCompanyId: input.expertCompanyId,
      },
    },
    create: {
      productId: product.id,
      block: input.block,
      expertCompanyId: input.expertCompanyId,
      requestedByCompanyId: input.companyId,
      requestedById: userId,
      note: note === "" ? null : note,
    },
    update: {
      requestedByCompanyId: input.companyId,
      requestedById: userId,
      note: note === "" ? null : note,
      status: "REQUESTED",
      scope: null,
      docNumber: null,
      docUrl: null,
      issuedAt: null,
      issuedById: null,
      expiresAt: null,
      // `DbNull`, а не `null`: Prisma различает «записать JSON null» и «обнулить колонку».
      snapshot: Prisma.DbNull,
      snapshotHash: null,
      declinedAt: null,
      declineReason: null,
      revokedAt: null,
      revokeReason: null,
      revokedById: null,
    },
  });

  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: userId,
    action: "ATTESTATION_REQUESTED",
    subject: product.slug,
    meta: { block: input.block, expertCompanyId: input.expertCompanyId },
  });
  await notifyPassportEvent({
    kind: "attestation_requested",
    companyId: input.expertCompanyId,
    productId: product.id,
    productName: product.name,
    number: product.slug,
    excludeUserId: userId,
    urlPath: `/cabinet/companies/${input.expertCompanyId}/attestations`,
  });

  revalidatePath(`/[locale]/product/${product.slug}`, "page");
  return { ok: true as const };
}

export async function cancelAttestationRequest(input: { companyId: string; attestationId: string }) {
  const userId = await requireUser();
  if (!userId) return { ok: false as const, reason: "unauth" };

  const row = await prisma.productAttestation.findUnique({
    where: { id: input.attestationId },
    select: { id: true, status: true, block: true, productId: true, requestedByCompanyId: true },
  });
  if (!row || row.requestedByCompanyId !== input.companyId) return { ok: false as const, reason: "not_found" };
  const gate = await editorCompany(input.companyId, userId);
  if (!canWrite(gate, "products")) return { ok: false as const, reason: "forbidden" };
  if (row.status !== "REQUESTED") return { ok: false as const, reason: "not_pending" };

  const product = await prisma.product.findUnique({
    where: { id: row.productId },
    select: { slug: true },
  });
  await prisma.productAttestation.delete({ where: { id: row.id } });
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: userId,
    action: "ATTESTATION_CANCELLED",
    subject: product?.slug ?? row.productId,
    meta: { block: row.block },
  });
  return { ok: true as const };
}

export async function issueAttestation(input: {
  companyId: string;
  attestationId: string;
  scope?: string;
  docNumber?: string;
  docUrl?: string;
  expiresAt?: string;
}) {
  const userId = await requireUser();
  if (!userId) return { ok: false as const, reason: "unauth" };
  const gate = await expertGate(input.companyId, userId);
  if (!gate.ok) return { ok: false as const, reason: gate.reason };

  const row = await prisma.productAttestation.findUnique({
    where: { id: input.attestationId },
    select: { id: true, status: true, block: true, productId: true, expertCompanyId: true },
  });
  if (!row || row.expertCompanyId !== input.companyId) return { ok: false as const, reason: "not_found" };
  if (row.status !== "REQUESTED") return { ok: false as const, reason: "not_pending" };
  if (!isProductBlock(row.block)) return { ok: false as const, reason: "block_invalid" };

  const parsed = parseIssue(input);
  if (!parsed.ok) return { ok: false as const, reason: parsed.reason };

  const product = await readAttestationProduct(row.productId);
  if (!product) return { ok: false as const, reason: "not_found" };

  // Снимок и его хэш: подтверждение относится к тому виду блока, который эксперт видел.
  const snapshot = blockSnapshot(product as Record<string, unknown>, row.block);
  const hash = attestationHash({ productId: product.id, block: row.block, snapshot });

  await prisma.productAttestation.update({
    where: { id: row.id },
    data: {
      status: "ISSUED",
      scope: parsed.value.scope,
      docNumber: parsed.value.docNumber,
      docUrl: parsed.value.docUrl,
      expiresAt: parsed.value.expiresAt,
      issuedAt: new Date(),
      issuedById: userId,
      snapshot: snapshot as never,
      snapshotHash: hash,
      declinedAt: null,
      declineReason: null,
    },
  });

  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: userId,
    action: "ATTESTATION_ISSUED",
    subject: product.slug,
    meta: { block: row.block, docNumber: parsed.value.docNumber, expiresAt: parsed.value.expiresAt },
  });
  await notifyPassportEvent({
    kind: "attestation_issued",
    companyId: sellerAccessActor(product),
    productId: product.id,
    productName: product.name,
    number: product.slug,
    excludeUserId: userId,
  });

  revalidatePath(`/[locale]/product/${product.slug}`, "page");
  return { ok: true as const };
}

export async function declineAttestation(input: {
  companyId: string;
  attestationId: string;
  reason: string;
}) {
  const userId = await requireUser();
  if (!userId) return { ok: false as const, reason: "unauth" };
  const gate = await expertGate(input.companyId, userId);
  if (!gate.ok) return { ok: false as const, reason: gate.reason };
  if (!reasonOk(input.reason)) return { ok: false as const, reason: "reason_required" };

  const row = await prisma.productAttestation.findUnique({
    where: { id: input.attestationId },
    select: { id: true, status: true, block: true, productId: true, expertCompanyId: true },
  });
  if (!row || row.expertCompanyId !== input.companyId) return { ok: false as const, reason: "not_found" };
  if (row.status !== "REQUESTED") return { ok: false as const, reason: "not_pending" };

  const product = await readAttestationProduct(row.productId);
  if (!product) return { ok: false as const, reason: "not_found" };

  await prisma.productAttestation.update({
    where: { id: row.id },
    data: { status: "DECLINED", declinedAt: new Date(), declineReason: input.reason.trim() },
  });
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: userId,
    action: "ATTESTATION_DECLINED",
    subject: product.slug,
    meta: { block: row.block, reason: input.reason.trim() },
  });
  await notifyPassportEvent({
    kind: "attestation_declined",
    companyId: sellerAccessActor(product),
    productId: product.id,
    productName: product.name,
    number: product.slug,
    excludeUserId: userId,
  });
  revalidatePath(`/[locale]/product/${product.slug}`, "page");
  return { ok: true as const };
}

/**
 * Отзыв своего подтверждения. Строка не удаляется: кому и когда доверяли — факт (правила
 * BC, BV, DF). Покупателю отозванное **не показывается**: это больше не утверждение
 * эксперта, и держать его на витрине нельзя.
 */
export async function revokeAttestation(input: {
  companyId: string;
  attestationId: string;
  reason: string;
}) {
  const userId = await requireUser();
  if (!userId) return { ok: false as const, reason: "unauth" };
  const gate = await expertGate(input.companyId, userId);
  if (!gate.ok) return { ok: false as const, reason: gate.reason };
  if (!reasonOk(input.reason)) return { ok: false as const, reason: "reason_required" };

  const row = await prisma.productAttestation.findUnique({
    where: { id: input.attestationId },
    select: { id: true, status: true, block: true, productId: true, expertCompanyId: true, revokedAt: true },
  });
  if (!row || row.expertCompanyId !== input.companyId) return { ok: false as const, reason: "not_found" };
  if (row.status !== "ISSUED" || row.revokedAt) return { ok: false as const, reason: "not_issued" };

  const product = await readAttestationProduct(row.productId);
  if (!product) return { ok: false as const, reason: "not_found" };

  await prisma.productAttestation.update({
    where: { id: row.id },
    data: { revokedAt: new Date(), revokeReason: input.reason.trim(), revokedById: userId },
  });
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: userId,
    action: "ATTESTATION_REVOKED",
    subject: product.slug,
    meta: { block: row.block, reason: input.reason.trim() },
  });
  await notifyPassportEvent({
    kind: "attestation_revoked",
    companyId: sellerAccessActor(product),
    productId: product.id,
    productName: product.name,
    number: product.slug,
    excludeUserId: userId,
  });

  revalidatePath(`/[locale]/product/${product.slug}`, "page");
  return { ok: true as const };
}
