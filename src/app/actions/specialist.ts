"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import {
  enableBlocker,
  parseProfileInput,
  type ProfileInput,
  type EnableBlocker,
  type ProfileRefusal,
} from "@/lib/specialists/profile";
import { defaultAvailability, parseAvailability } from "@/lib/specialists/availability";
import type { Prisma } from "@prisma/client";

async function requireUserId(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

export type SpecialistActionResult =
  | { ok: true; enabled: boolean }
  | { ok: false; reason: "unauth" | ProfileRefusal | NonNullable<EnableBlocker> };

/**
 * Сохранение профиля. Форма пишется и выключенной: профиль заполняется по частям,
 * и требовать полноты от черновика незачем — полноту требует **включение**.
 */
export async function saveSpecialistProfile(input: ProfileInput): Promise<SpecialistActionResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };

  const parsed = parseProfileInput(input);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const v = parsed.values;

  const existing = await prisma.specialistProfile.findUnique({
    where: { userId },
    select: { enabled: true },
  });

  // Включённый профиль правится только в полноту: иначе мастер, снявший у себя
  // зону, остался бы на карте булавкой без места (правило `enableBlocker`).
  if (existing?.enabled) {
    const blocker = enableBlocker(v);
    if (blocker) return { ok: false, reason: blocker };
  }

  const data = {
    skills: v.skills,
    headline: v.headline,
    about: v.about,
    priceText: v.priceText,
    zoneLat: v.zoneLat,
    zoneLon: v.zoneLon,
    zoneLabel: v.zoneLabel,
    radiusKm: v.radiusKm,
    timezone: v.timezone,
    availability: v.availability as unknown as Prisma.InputJsonValue,
    availableNow: v.availableNow,
  };

  await prisma.specialistProfile.upsert({
    where: { userId },
    create: { userId, enabled: false, ...data },
    update: data,
  });
  revalidatePath("/", "layout");
  return { ok: true, enabled: existing?.enabled ?? false };
}

/**
 * Выключатель самого профиля. Включение требует полноты и говорит, чего не хватает;
 * выключение не требует ничего и ничего не удаляет — профессии, зона и график
 * остаются человеку (решение слайса).
 */
export async function setSpecialistEnabled(enabled: unknown): Promise<SpecialistActionResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const want = enabled === true || enabled === "true";

  const row = await prisma.specialistProfile.findUnique({ where: { userId } });
  if (!want) {
    if (row) await prisma.specialistProfile.update({ where: { userId }, data: { enabled: false } });
    revalidatePath("/", "layout");
    return { ok: true, enabled: false };
  }

  // Профиля нет вовсе — первое нажатие его заводит черновиком с умолчанием графика
  // и честно отказывает во включении: профессии и зоны у черновика ещё нет.
  if (!row) {
    await prisma.specialistProfile.create({
      data: {
        userId,
        enabled: false,
        skills: [],
        radiusKm: 5,
        availability: defaultAvailability() as unknown as Prisma.InputJsonValue,
      },
    });
    revalidatePath("/", "layout");
    return { ok: false, reason: "skills_required" };
  }

  const blocker = enableBlocker({
    skills: row.skills,
    zoneLat: row.zoneLat,
    zoneLon: row.zoneLon,
    timezone: row.timezone,
    availability: parseAvailability(row.availability),
  });
  if (blocker) return { ok: false, reason: blocker };

  await prisma.specialistProfile.update({ where: { userId }, data: { enabled: true } });
  revalidatePath("/", "layout");
  return { ok: true, enabled: true };
}

/**
 * «Свободен / занят» — отдельное действие, а не поле формы: его жмут одной рукой
 * стоя на лестнице, и перезаполнять ради этого форму никто не станет.
 */
export async function setSpecialistAvailableNow(free: unknown): Promise<SpecialistActionResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const value = free === true || free === "true";
  const row = await prisma.specialistProfile.findUnique({ where: { userId }, select: { enabled: true } });
  if (!row) return { ok: false, reason: "skills_required" };
  await prisma.specialistProfile.update({ where: { userId }, data: { availableNow: value } });
  revalidatePath("/", "layout");
  return { ok: true, enabled: row.enabled };
}
