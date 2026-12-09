"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { requireOwner } from "@/lib/authz/guard";
import { logAdminAction } from "@/lib/admin/audit";
import { parseExpertGrant, reasonOk } from "@/lib/products/attestation";

/**
 * Признак эксперта у предприятия (ТЗ WPP 6 «Эксперт / верификатор: подключение —
 * верифицированный профиль организации»), слайс FD.
 *
 * Выдаёт **владелец платформы**: род организации — лаборатория, сертификационный орган,
 * ассоциация — утверждение, которое подтверждаем мы, а KYB означает лишь «лицо
 * проверено». Это выдача права, видимого каждому покупателю, то есть то же, что выдача
 * прав сотруднику (разбор AS), а не работа по заявке. Своей очереди и дела под заявку не
 * заводим: живой заявки не было ни одной (правило AT).
 */
export async function grantCompanyExpert(input: {
  companyId: string;
  kind: string;
  scope?: string;
  note?: string;
}) {
  const gate = await requireOwner();
  if (!gate.ok) return { ok: false as const, reason: "forbidden" };
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { ok: false as const, reason: "unauth" };

  const parsed = parseExpertGrant(input);
  if (!parsed.ok) return { ok: false as const, reason: parsed.reason };

  const company = await prisma.company.findUnique({
    where: { id: input.companyId },
    select: { id: true, kybStatus: true, status: true, deletedAt: true, expertSince: true },
  });
  if (!company || company.deletedAt) return { ok: false as const, reason: "not_found" };
  // Признак без пройденного KYB — подпись неизвестно кого: ТЗ требует верифицированный
  // профиль организации, и у нас это именно KYB.
  if (company.kybStatus !== "APPROVED") return { ok: false as const, reason: "kyb_required" };
  if (company.status !== "APPROVED") return { ok: false as const, reason: "listing_required" };

  await prisma.company.update({
    where: { id: company.id },
    data: {
      expertKind: parsed.value.kind,
      expertScope: parsed.value.scope,
      expertNote: parsed.value.note,
      // Дата выдачи ставится один раз: повторная правка рода и области не переписывает
      // «экспертом с», иначе признак каждый раз выглядел бы новым.
      expertSince: company.expertSince ?? new Date(),
      expertGrantedById: userId,
    },
  });

  await logAdminAction({
    actorId: userId,
    action: "GRANT_COMPANY_EXPERT",
    targetType: "Company",
    targetId: company.id,
    details: { kind: parsed.value.kind, scope: parsed.value.scope },
  });
  revalidatePath(`/[locale]/admin/companies/${company.id}`, "page");
  return { ok: true as const };
}

/**
 * Отзыв признака. Подтверждения, уже поставленные этим предприятием, гаснут **сами** —
 * `isExpertCompany` читается при каждом чтении, а не прогоном (приём AS). Строки
 * подтверждений остаются: кому и когда доверяли — факт (правила BC, BV, DF).
 */
export async function revokeCompanyExpert(input: { companyId: string; reason: string }) {
  const gate = await requireOwner();
  if (!gate.ok) return { ok: false as const, reason: "forbidden" };
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { ok: false as const, reason: "unauth" };
  if (!reasonOk(input.reason)) return { ok: false as const, reason: "reason_required" };

  const company = await prisma.company.findUnique({
    where: { id: input.companyId },
    select: { id: true, expertKind: true },
  });
  if (!company) return { ok: false as const, reason: "not_found" };
  if (!company.expertKind) return { ok: false as const, reason: "not_expert" };

  await prisma.company.update({
    where: { id: company.id },
    data: { expertKind: null, expertScope: null, expertNote: null, expertSince: null, expertGrantedById: null },
  });
  await logAdminAction({
    actorId: userId,
    action: "REVOKE_COMPANY_EXPERT",
    targetType: "Company",
    targetId: company.id,
    details: { reason: input.reason.trim() },
  });
  revalidatePath(`/[locale]/admin/companies/${company.id}`, "page");
  return { ok: true as const };
}
