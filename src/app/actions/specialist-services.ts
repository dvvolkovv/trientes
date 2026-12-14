"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import { parseAvailability } from "@/lib/specialists/availability";
import {
  isServiceStatus,
  MAX_SERVICES,
  parseServiceInput,
  publishBlocker,
  type PublishBlocker,
  type ServiceInput,
  type ServiceRefusal,
  type ServiceStatus,
} from "@/lib/specialists/services";
import type { Prisma } from "@prisma/client";

async function requireUserId(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

/**
 * Предприятия, от имени которых человек вправе работать: два согласия DD разом —
 * он принял приглашение, предприятие включило «может принимать заказы от имени
 * компании», и предприятие не снято надзором (`PUBLIC_COMPANY`). Второго правила
 * не заводим: оно уже есть у карточки.
 */
export async function allowedCompanyIds(userId: string): Promise<string[]> {
  const rows = await prisma.companyMember.findMany({
    where: { userId, canActForCompany: true, company: PUBLIC_COMPANY },
    select: { companyId: true },
  });
  return rows.map((r) => r.companyId);
}

export type ServiceActionResult =
  | { ok: true; id: string; status: ServiceStatus }
  | { ok: false; reason: "unauth" | "not_found" | ServiceRefusal | NonNullable<PublishBlocker> };

/**
 * Заведение и правка направления. Черновик пишется неполным: направление
 * заполняется по частям, и требовать полноты от того, чего снаружи ещё нет,
 * незачем — её требует публикация.
 *
 * Опубликованное направление, наоборот, правится **только в полноту**: иначе
 * мастер, снявший у себя зону, остался бы на карте булавкой без места (то же
 * решение, что у `enableBlocker` в DB).
 */
export async function saveSpecialistService(
  input: ServiceInput & { id?: unknown },
): Promise<ServiceActionResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };

  const id = typeof input.id === "string" && input.id !== "" ? input.id : null;
  const existing = id
    ? await prisma.specialistService.findFirst({ where: { id, userId }, select: { id: true, status: true } })
    : null;
  // Чужое направление читается как несуществующее (правило DH): знать, что у
  // соседа есть направление с таким номером, посторонний не должен.
  if (id && !existing) return { ok: false, reason: "not_found" };

  if (!existing) {
    const count = await prisma.specialistService.count({ where: { userId } });
    if (count >= MAX_SERVICES) return { ok: false, reason: "too_many" };
  }

  const parsed = parseServiceInput(input, await allowedCompanyIds(userId));
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const v = parsed.values;

  if (existing && existing.status === "ACTIVE") {
    const blocker = publishBlocker(v);
    if (blocker) return { ok: false, reason: blocker };
  }

  const data = {
    skill: v.skill,
    title: v.title,
    about: v.about,
    priceText: v.priceText,
    onsite: v.onsite,
    atPlace: v.atPlace,
    online: v.online,
    zoneLat: v.zoneLat,
    zoneLon: v.zoneLon,
    zoneLabel: v.zoneLabel,
    radiusKm: v.radiusKm,
    availability: v.availability as unknown as Prisma.InputJsonValue,
    availableNow: v.availableNow,
    asSelf: v.asSelf,
    companyIds: v.companyIds,
  };

  const row = existing
    ? await prisma.specialistService.update({ where: { id: existing.id }, data, select: { id: true, status: true } })
    : await prisma.specialistService.create({
        data: { userId, status: "HIDDEN", ...data },
        select: { id: true, status: true },
      });
  revalidatePath("/", "layout");
  return { ok: true, id: row.id, status: row.status };
}

/**
 * Статус направления. Публикация требует полноты и говорит, чего не хватает;
 * пауза и скрытие не требуют ничего и ничего не удаляют — слова, цена, зона и
 * график остаются человеку (решение DB о выключателе профиля).
 */
export async function setServiceStatus(id: unknown, status: unknown): Promise<ServiceActionResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  if (typeof id !== "string" || !isServiceStatus(status)) return { ok: false, reason: "not_found" };

  const row = await prisma.specialistService.findFirst({ where: { id, userId } });
  if (!row) return { ok: false, reason: "not_found" };

  if (status === "ACTIVE") {
    const blocker = publishBlocker({
      title: row.title,
      onsite: row.onsite,
      atPlace: row.atPlace,
      online: row.online,
      zoneLat: row.zoneLat,
      zoneLon: row.zoneLon,
      availability: parseAvailability(row.availability),
      asSelf: row.asSelf,
      companyIds: row.companyIds,
    });
    if (blocker) return { ok: false, reason: blocker };
  }

  await prisma.specialistService.update({ where: { id }, data: { status } });
  revalidatePath("/", "layout");
  return { ok: true, id, status };
}

/**
 * «Свободен / занят» по направлению — отдельное действие, а не поле формы: его
 * жмут одной рукой стоя на лестнице, и перезаполнять ради этого форму никто не
 * станет (решение DB, теперь у каждого направления своё).
 */
export async function setServiceAvailableNow(id: unknown, free: unknown): Promise<ServiceActionResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  if (typeof id !== "string") return { ok: false, reason: "not_found" };
  const row = await prisma.specialistService.findFirst({ where: { id, userId }, select: { id: true, status: true } });
  if (!row) return { ok: false, reason: "not_found" };
  await prisma.specialistService.update({
    where: { id },
    data: { availableNow: free === true || free === "true" },
  });
  revalidatePath("/", "layout");
  return { ok: true, id, status: row.status };
}

/**
 * Удаление направления. Заказов и отзывов у него пока нет — ось направления в
 * заказе заводит следующий слайс, — поэтому удалять нечего, кроме самой
 * карточки, и держать ошибочно заведённое направление вечным черновиком
 * незачем. Когда у заказов появится эта ось, дверь станет архивом (правила BC и
 * BV: по строке уже записаны чужие решения).
 */
export async function deleteSpecialistService(id: unknown): Promise<ServiceActionResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  if (typeof id !== "string") return { ok: false, reason: "not_found" };
  const row = await prisma.specialistService.findFirst({ where: { id, userId }, select: { id: true } });
  if (!row) return { ok: false, reason: "not_found" };
  await prisma.specialistService.delete({ where: { id } });
  revalidatePath("/", "layout");
  return { ok: true, id, status: "HIDDEN" };
}
