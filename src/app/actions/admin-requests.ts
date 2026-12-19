"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireQueue } from "@/lib/authz/guard";
import { approveRequestCore } from "@/lib/admin/approve-request";
import { logAdminAction } from "@/lib/admin/audit";
import { notifyInUserLocale } from "@/lib/notify-user-locale";

export async function approveRequest(input: { requestId: string; coingeckoIdOverride?: string }) {
  const admin = await requireQueue("coinRequests", "APPROVE");
  if (!admin.ok) return { ok: false, reason: admin.reason };
  const res = await approveRequestCore(prisma as never, {
    requestId: input.requestId,
    reviewerId: admin.userId,
    coingeckoIdOverride: input.coingeckoIdOverride,
  });
  if (res.ok) {
    await logAdminAction({
      actorId: admin.userId,
      action: "APPROVE_REQUEST",
      targetType: "CoinRequest",
      targetId: input.requestId,
      details: { coinId: res.coinId },
    });
    // Notify requestor (best-effort, never blocks the action). Goes to
    // whichever channel(s) the user opted into (Telegram and/or email).
    try {
      const r = await prisma.coinRequest.findUnique({
        where: { id: input.requestId },
        select: { userId: true, symbol: true, name: true },
      });
      if (r) {
        void notifyInUserLocale({ source: "compliance",
          userId: r.userId,
          key: "notify.decision.coinRequest.approved",
          vars: { name: r.name, symbol: r.symbol },
        });
      }
    } catch (err) {
      console.error("[admin-requests] approve notify failed:", err);
    }
    revalidatePath("/", "layout");
  }
  return res;
}

/** `silent` — закрытие спама пачкой: письмо боту на случайный gmail-алиас портит
 * репутацию домена, с которого мы пишем настоящим заявителям. */
export async function rejectRequest(input: { requestId: string; rejectReason: string; silent?: boolean }) {
  const admin = await requireQueue("coinRequests", "APPROVE");
  if (!admin.ok) return { ok: false, reason: admin.reason };
  const reason = input.rejectReason.trim();
  if (reason.length < 3) return { ok: false, reason: "reason_too_short" };

  const req = await prisma.coinRequest.findUnique({ where: { id: input.requestId } });
  if (!req) return { ok: false, reason: "not_found" };
  if (req.status !== "PENDING") return { ok: false, reason: "not_pending" };

  await prisma.coinRequest.update({
    where: { id: req.id },
    data: {
      status: "REJECTED",
      reviewedById: admin.userId,
      reviewedAt: new Date(),
      rejectReason: reason,
    },
  });
  await logAdminAction({
    actorId: admin.userId,
    action: "REJECT_REQUEST",
    targetType: "CoinRequest",
    targetId: req.id,
    details: { reason },
  });
  // Notify requestor (best-effort, never blocks the action). Goes to
  // whichever channel(s) the user opted into (Telegram and/or email).
  try {
    if (!input.silent) void notifyInUserLocale({ source: "compliance",
      userId: req.userId,
      key: "notify.decision.coinRequest.rejected",
      vars: { name: req.name, symbol: req.symbol, reason },
    });
  } catch (err) {
    console.error("[admin-requests] reject notify failed:", err);
  }
  revalidatePath("/", "layout");
  return { ok: true };
}
