"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireOwnAccount } from "@/lib/account/gate";
import { parsePersonProfile } from "@/lib/person/profile";

/**
 * Сохранение личного профиля и уровней видимости его полей.
 *
 * Калитка та же, что у прочих действий над своей учётной записью
 * (`requireOwnAccount`): второй фактор, если он заведён, спрашивается и здесь —
 * экран без серверной проверки защитой не является (дыра BA).
 */
export async function savePersonProfile(input: unknown): Promise<{ ok: true } | { ok: false; reason: string }> {
  const gate = await requireOwnAccount();
  if (!gate.ok) return { ok: false, reason: gate.reason };

  const parsed = parsePersonProfile(input);
  if (!parsed.ok) return parsed;
  const v = parsed.value;

  await prisma.personProfile.upsert({
    where: { userId: gate.userId },
    create: {
      userId: gate.userId,
      bio: v.bio,
      city: v.city,
      countryCode: v.countryCode,
      languages: v.languages,
      socials: v.socials,
      experience: v.experience,
      education: v.education,
      skills: v.skills,
      certificates: v.certificates,
      portfolioUrl: v.portfolioUrl,
      visibility: v.visibility,
    },
    update: {
      bio: v.bio,
      city: v.city,
      countryCode: v.countryCode,
      languages: v.languages,
      socials: v.socials,
      experience: v.experience,
      education: v.education,
      skills: v.skills,
      certificates: v.certificates,
      portfolioUrl: v.portfolioUrl,
      visibility: v.visibility,
    },
  });

  revalidatePath("/cabinet/profile");
  return { ok: true };
}

/**
 * Частичная правка профиля — для мастера карточки (слайс IL), где шаг знает
 * одно-два поля, а не весь профиль.
 *
 * Правило одно: прежняя строка + правка проходят **тот же** `parsePersonProfile`,
 * что и полная форма, и пишутся той же дверью. Своих проверок у правки нет —
 * иначе город, принятый мастером, мог бы оказаться негодным для формы профиля
 * (правило BI). Уровни видимости сливаются по ключам: шаг «Как вас видят»
 * называет два поля, а не стирает остальные одиннадцать.
 */
export async function savePersonProfilePatch(patch: {
  city?: string;
  countryCode?: string;
  visibility?: Record<string, string>;
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  const gate = await requireOwnAccount();
  if (!gate.ok) return { ok: false, reason: gate.reason };
  const row = await prisma.personProfile.findUnique({ where: { userId: gate.userId } });
  const prevVisibility =
    row?.visibility && typeof row.visibility === "object" && !Array.isArray(row.visibility)
      ? (row.visibility as Record<string, unknown>)
      : {};
  return savePersonProfile({
    bio: row?.bio ?? "",
    city: patch.city !== undefined ? patch.city : (row?.city ?? ""),
    countryCode: patch.countryCode !== undefined ? patch.countryCode : (row?.countryCode ?? ""),
    languages: row?.languages ?? [],
    socials: row?.socials ?? [],
    experience: row?.experience ?? [],
    education: row?.education ?? [],
    skills: row?.skills ?? [],
    certificates: row?.certificates ?? [],
    portfolioUrl: row?.portfolioUrl ?? "",
    visibility: { ...prevVisibility, ...(patch.visibility ?? {}) },
  });
}
