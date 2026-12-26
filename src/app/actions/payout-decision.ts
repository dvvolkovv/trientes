"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { requireQueue } from "@/lib/authz/guard";
import { logAdminAction } from "@/lib/admin/audit";
import { clientIp } from "@/lib/client-ip";
import { decidePayoutChange } from "@/lib/pay-link/payout-change";

/**
 * Решение по смене кошелька (слайс IZ). Зовётся только из `applyDecision` — второй двери
 * к тому же состоянию нет (правило BW). Одобрение ещё раз спрашивает службу оплаты: за
 * сутки ссылка могла погаснуть или сменить магазин.
 */
export async function decidePayout(
  changeId: string,
  approve: boolean,
  reason: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const gate = await requireQueue("payouts", "APPROVE");
  if (!gate.ok) return { ok: false, reason: gate.reason };
  const text = (reason ?? "").trim();
  if (!approve && text.length < 3) return { ok: false, reason: "reason_required" };

  const h = await headers();
  const done = await decidePayoutChange({
    changeId,
    approve,
    reason: text,
    actor: {
      userId: gate.userId,
      ip: clientIp(new Request("https://trientes.org", { headers: h })),
      userAgent: h.get("user-agent"),
    },
  });
  if (!done.ok) return done;
  await logAdminAction({
    actorId: gate.userId,
    action: approve ? "APPROVE_PAYOUT_CHANGE" : "REJECT_PAYOUT_CHANGE",
    targetType: "PayoutChange",
    targetId: changeId,
    details: text ? { reason: text } : undefined,
  });
  const row = await prisma.complianceCase.findUnique({
    where: { subjectType_subjectId: { subjectType: "PAYOUT_CHANGE", subjectId: changeId } },
    select: { id: true },
  });
  if (row) revalidatePath(`/[locale]/admin/cases/${row.id}`, "page");
  return { ok: true };
}
