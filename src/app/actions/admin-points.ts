"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireQueue } from "@/lib/authz/guard";
import { logAdminAction } from "@/lib/admin/audit";
import { notifyGeoForPoint } from "@/lib/geo-alerts-notify";
import { notifyUser } from "@/lib/notify";
import { LIVE_POINT, NOT_DELETED } from "@/lib/soft-delete";

async function ownerIdOfPoint(companyId: string): Promise<string | null> {
  const c = await prisma.company.findFirst({ where: { id: companyId, ...NOT_DELETED }, select: { ownerUserId: true } });
  return c?.ownerUserId ?? null;
}

export async function approvePoint(input: { pointId: string }) {
  const admin = await requireQueue("points", "APPROVE");
  if (!admin.ok) return { ok: false, reason: admin.reason };
  const point = await prisma.companyPoint.findFirst({ where: { id: input.pointId, ...LIVE_POINT } });
  if (!point) return { ok: false, reason: "not_found" };
  if (point.status !== "PENDING") return { ok: false, reason: "not_pending" };
  await prisma.companyPoint.update({
    where: { id: point.id },
    data: { status: "APPROVED", reviewedById: admin.userId, reviewedAt: new Date(), rejectReason: null },
  });
  await logAdminAction({
    actorId: admin.userId, action: "APPROVE_POINT", targetType: "CompanyPoint", targetId: point.id,
    details: { name: point.name, companyId: point.companyId },
  });
  void notifyGeoForPoint({
    id: point.id, name: point.name, countryCode: point.countryCode, companyId: point.companyId,
  }).catch(() => {});
  void (async () => {
    const ownerId = await ownerIdOfPoint(point.companyId);
    if (!ownerId) return;
    await notifyUser({ source: "compliance",
      userId: ownerId,
      text: `✅ Your point "${point.name}" was approved and is now visible on the navigator.\nhttps://trientes.org/en/companies/${point.companyId}`,
      subject: `Point approved: ${point.name}`,
      url: `https://trientes.org/en/companies/${point.companyId}`,
    });
  })().catch(() => {});
  revalidatePath("/", "layout");
  return { ok: true };
}

/** `silent` — закрытие спама пачкой: письмо боту на случайный gmail-алиас портит
 * репутацию домена, с которого мы пишем настоящим заявителям. */
export async function rejectPoint(input: { pointId: string; rejectReason: string; silent?: boolean }) {
  const admin = await requireQueue("points", "APPROVE");
  if (!admin.ok) return { ok: false, reason: admin.reason };
  const reason = input.rejectReason.trim();
  if (reason.length < 3) return { ok: false, reason: "reason_too_short" };
  const point = await prisma.companyPoint.findFirst({ where: { id: input.pointId, ...LIVE_POINT } });
  if (!point) return { ok: false, reason: "not_found" };
  if (point.status !== "PENDING") return { ok: false, reason: "not_pending" };
  await prisma.companyPoint.update({
    where: { id: point.id },
    data: { status: "REJECTED", reviewedById: admin.userId, reviewedAt: new Date(), rejectReason: reason },
  });
  await logAdminAction({
    actorId: admin.userId, action: "REJECT_POINT", targetType: "CompanyPoint", targetId: point.id,
    details: { reason },
  });
  void (async () => {
    if (input.silent) return;
    const ownerId = await ownerIdOfPoint(point.companyId);
    if (!ownerId) return;
    await notifyUser({ source: "compliance",
      userId: ownerId,
      text: `❌ Your point "${point.name}" was not approved.\nReason: ${reason}`,
      subject: `Point not approved: ${point.name}`,
      url: `https://trientes.org/en/business`,
    });
  })().catch(() => {});
  revalidatePath("/", "layout");
  return { ok: true };
}
