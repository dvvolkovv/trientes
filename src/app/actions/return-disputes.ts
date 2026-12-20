"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireQueue } from "@/lib/authz/guard";
import { logAdminAction } from "@/lib/admin/audit";
import { settleReturnDispute } from "@/lib/returns/settle";

/**
 * Решение по спору о возврате (слайс HN). Слова свои: «подтвердить возврат» и «оставить
 * отказ продавца» — «одобрить» тут читалось бы как «одобрить продажу» (прецедент AQ).
 *
 * Причина обязательна у обоих исходов: её читает и покупатель, и продавец, и это
 * единственное, что объясняет им решение платформы.
 */
type Result = { ok: true } | { ok: false; reason: string };

const MIN_REASON = 3;

export async function decideReturnDispute(requestId: string, confirmed: boolean, reason: string): Promise<Result> {
  const gate = await requireQueue("disputes", "APPROVE");
  if (!gate.ok) return { ok: false, reason: gate.reason };
  const text = (reason ?? "").trim();
  if (text.length < MIN_REASON) return { ok: false, reason: "reason_required" };

  const res = await settleReturnDispute({ requestId, confirmed, reason: text });
  if (!res.ok) return res;

  await logAdminAction({
    actorId: gate.userId,
    action: confirmed ? "APPROVE_RETURN_DISPUTE" : "REJECT_RETURN_DISPUTE",
    targetType: "ReturnRequest",
    targetId: requestId,
    details: { reason: text },
  });
  const row = await prisma.complianceCase.findUnique({
    where: { subjectType_subjectId: { subjectType: "RETURN_DISPUTE", subjectId: requestId } },
    select: { id: true },
  });
  if (row) revalidatePath(`/[locale]/admin/cases/${row.id}`, "page");
  return { ok: true };
}
