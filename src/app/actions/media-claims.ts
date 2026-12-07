"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireQueue } from "@/lib/authz/guard";
import { logAdminAction } from "@/lib/admin/audit";
import { appendCaseEvent } from "@/lib/cases/journal";
import { rejectMediaClaim, upholdMediaClaim } from "@/lib/media/claims";

/**
 * Решение по жалобе правообладателя (слайс EK).
 *
 * «Одобрено» значит «жалоба подтверждена»: материал остаётся скрытым. «Отклонено» —
 * жалоба не подтвердилась, ссылки и файл возвращаются на место. Подписи кнопок на
 * экране свои (`admin.case.decision.mediaClaim.*`), иначе «одобрить» читалось бы как
 * «одобрить материал».
 */

type Result = { ok: true } | { ok: false; reason: string };

const MIN_REASON = 3;

async function caseIdOf(claimId: string): Promise<string | null> {
  const row = await prisma.complianceCase.findUnique({
    where: { subjectType_subjectId: { subjectType: "MEDIA_CLAIM", subjectId: claimId } },
    select: { id: true },
  });
  return row?.id ?? null;
}

export async function approveMediaClaim(claimId: string, reason: string): Promise<Result> {
  const gate = await requireQueue("mediaClaims", "APPROVE");
  if (!gate.ok) return { ok: false, reason: gate.reason };
  const text = (reason ?? "").trim();
  if (text.length < MIN_REASON) return { ok: false, reason: "reason_required" };

  const res = await upholdMediaClaim(claimId, text);
  if (!res.ok) return res;

  await prisma.mediaClaim.update({ where: { id: claimId }, data: { decidedById: gate.userId } });
  await logAdminAction({
    actorId: gate.userId,
    action: "APPROVE_MEDIA_CLAIM",
    targetType: "MediaClaim",
    targetId: claimId,
    details: { reason: text },
  });
  const caseId = await caseIdOf(claimId);
  if (caseId) revalidatePath(`/[locale]/admin/cases/${caseId}`, "page");
  return { ok: true };
}

export async function rejectMediaClaimCase(claimId: string, reason: string): Promise<Result> {
  const gate = await requireQueue("mediaClaims", "APPROVE");
  if (!gate.ok) return { ok: false, reason: gate.reason };
  const text = (reason ?? "").trim();
  if (text.length < MIN_REASON) return { ok: false, reason: "reason_required" };

  const claim = await prisma.mediaClaim.findUnique({ where: { id: claimId }, select: { path: true } });
  const res = await rejectMediaClaim(claimId, text);
  if (!res.ok) return res;

  await prisma.mediaClaim.update({ where: { id: claimId }, data: { decidedById: gate.userId } });
  await logAdminAction({
    actorId: gate.userId,
    action: "REJECT_MEDIA_CLAIM",
    targetType: "MediaClaim",
    targetId: claimId,
    details: { reason: text },
  });
  const caseId = await caseIdOf(claimId);
  if (caseId) {
    await appendCaseEvent({
      caseId,
      actorId: gate.userId,
      kind: "MEDIA_RESTORED",
      payload: { path: claim?.path ?? "" },
    });
    revalidatePath(`/[locale]/admin/cases/${caseId}`, "page");
  }
  return { ok: true };
}
