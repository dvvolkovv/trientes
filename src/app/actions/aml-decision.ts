"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireQueue } from "@/lib/authz/guard";
import { logAdminAction } from "@/lib/admin/audit";

/**
 * Решение по сигналу AML (слайс IV). Зовётся только из `applyDecision` — второй двери к
 * тому же состоянию нет (правило BW). «Риск подтверждён» **ничего не блокирует сам**:
 * снять предприятие — отдельное решение человека на экране надзора (AR), и дело ведёт
 * туда ссылкой. Причина обязательна у обоих исходов: через год «риска нет» без слов не
 * значит ничего.
 */
export async function decideAmlSignal(
  signalId: string,
  confirmed: boolean,
  reason: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const gate = await requireQueue("aml", "APPROVE");
  if (!gate.ok) return { ok: false, reason: gate.reason };
  const text = (reason ?? "").trim();
  if (text.length < 3) return { ok: false, reason: "reason_required" };

  const claimed = await prisma.amlSignal.updateMany({
    where: { id: signalId, outcome: null },
    data: { outcome: confirmed ? "CONFIRMED" : "DISMISSED", decidedAt: new Date() },
  });
  if (claimed.count === 0) {
    const exists = await prisma.amlSignal.count({ where: { id: signalId } });
    return { ok: false, reason: exists ? "not_pending" : "not_found" };
  }
  await logAdminAction({
    actorId: gate.userId,
    action: confirmed ? "CONFIRM_AML_SIGNAL" : "DISMISS_AML_SIGNAL",
    targetType: "AmlSignal",
    targetId: signalId,
    details: { reason: text },
  });
  const row = await prisma.complianceCase.findUnique({
    where: { subjectType_subjectId: { subjectType: "AML_SIGNAL", subjectId: signalId } },
    select: { id: true },
  });
  if (row) revalidatePath(`/[locale]/admin/cases/${row.id}`, "page");
  return { ok: true };
}
