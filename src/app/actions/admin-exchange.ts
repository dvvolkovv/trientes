"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireQueue } from "@/lib/authz/guard";
import { logAdminAction } from "@/lib/admin/audit";
import { notifyUser } from "@/lib/notify";
import { logoForDomain } from "@/lib/logo";

export async function approveExchange(input: { exchangeId: string }) {
  const admin = await requireQueue("exchanges", "APPROVE");
  if (!admin.ok) return { ok: false, reason: admin.reason };
  const exchange = await prisma.registeredExchange.findUnique({ where: { id: input.exchangeId } });
  if (!exchange) return { ok: false, reason: "not_found" };
  if (exchange.status !== "PENDING") return { ok: false, reason: "not_pending" };
  const derivedLogo = exchange.logoUrl ? null : logoForDomain(exchange.website);
  await prisma.registeredExchange.update({
    where: { id: exchange.id },
    data: {
      status: "APPROVED",
      rejectionReason: null,
      ...(derivedLogo ? { logoUrl: derivedLogo } : {}),
    },
  });
  await logAdminAction({
    actorId: admin.userId,
    action: "APPROVE_EXCHANGE",
    targetType: "RegisteredExchange",
    targetId: exchange.id,
    details: { displayName: exchange.displayName },
  });
  void notifyUser({ source: "compliance",
    userId: exchange.ownerUserId,
    text: `✅ Your exchange "${exchange.displayName}" was approved on Trientes.\nhttps://trientes.org/en/exchanges`,
    subject: `Exchange approved: ${exchange.displayName}`,
    url: `https://trientes.org/en/exchanges`,
  }).catch(() => {});
  revalidatePath("/", "layout");
  return { ok: true };
}

/** `silent` — закрытие спама пачкой: письмо боту на случайный gmail-алиас портит
 * репутацию домена, с которого мы пишем настоящим заявителям. */
export async function rejectExchange(input: { exchangeId: string; rejectionReason: string; silent?: boolean }) {
  const admin = await requireQueue("exchanges", "APPROVE");
  if (!admin.ok) return { ok: false, reason: admin.reason };
  const reason = input.rejectionReason.trim();
  if (reason.length < 3) return { ok: false, reason: "reason_too_short" };
  const exchange = await prisma.registeredExchange.findUnique({ where: { id: input.exchangeId } });
  if (!exchange) return { ok: false, reason: "not_found" };
  if (exchange.status !== "PENDING") return { ok: false, reason: "not_pending" };
  await prisma.registeredExchange.update({
    where: { id: exchange.id },
    data: { status: "REJECTED", rejectionReason: reason },
  });
  await logAdminAction({
    actorId: admin.userId,
    action: "REJECT_EXCHANGE",
    targetType: "RegisteredExchange",
    targetId: exchange.id,
    details: { reason },
  });
  if (!input.silent) {
    void notifyUser({ source: "compliance",
      userId: exchange.ownerUserId,
      text: `❌ Your exchange "${exchange.displayName}" was not approved.\nReason: ${reason}`,
      subject: `Exchange not approved: ${exchange.displayName}`,
      url: `https://trientes.org/en/cabinet/exchanges`,
    }).catch(() => {});
  }
  revalidatePath("/", "layout");
  return { ok: true };
}
