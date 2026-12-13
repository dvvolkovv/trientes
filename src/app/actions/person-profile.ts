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
