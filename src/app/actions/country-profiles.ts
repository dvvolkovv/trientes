"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireOwner } from "@/lib/authz/guard";
import { logAdminAction } from "@/lib/admin/audit";
import { rulesChanged, validateCountryProfile, type CountryProfileInput } from "@/lib/country/profile";

/**
 * Страновой профиль ведёт **владелец** (ТЗ WPP 17: «справочник правил по каждой стране,
 * который ведёт платформа»). Не очередь дел и не раздел прав: правка меняет требования к
 * продавцам во всех паспортах сразу — управление системой, как справочник рубрик DX и
 * каталог монет (разбор AS).
 */
export async function saveCountryProfile(input: CountryProfileInput) {
  const admin = await requireOwner();
  if (!admin.ok) return { ok: false as const, reason: admin.reason };
  const parsed = validateCountryProfile(input);
  if (!parsed.ok) return { ok: false as const, reason: parsed.reason };
  const d = parsed.data;

  const before = await prisma.countryProfile.findUnique({
    where: { country: d.country },
    select: {
      active: true,
      requiredMarks: true,
      requiredLanguages: true,
      requiresHsCode: true,
      requiresOrigin: true,
      minReturnDays: true,
      minWarrantyMonths: true,
    },
  });

  // Правка **требований** ставит штамп, по которому ночной прогон разнесёт задачи.
  // Правка заметки, единиц и штампа проверки задач никому не заводит: задача, присланная
  // из-за правки пояснения, приучила бы закрывать их не читая (правило AA).
  const changed = rulesChanged(
    before
      ? {
          ...d,
          active: before.active,
          requiredMarks: before.requiredMarks,
          requiredLanguages: before.requiredLanguages,
          requiresHsCode: before.requiresHsCode,
          requiresOrigin: before.requiresOrigin,
          minReturnDays: before.minReturnDays,
          minWarrantyMonths: before.minWarrantyMonths,
        }
      : null,
    d,
  );

  const data = {
    active: d.active,
    requiredMarks: d.requiredMarks,
    requiredLanguages: d.requiredLanguages,
    requiresHsCode: d.requiresHsCode,
    requiresOrigin: d.requiresOrigin,
    minReturnDays: d.minReturnDays,
    minWarrantyMonths: d.minWarrantyMonths,
    unitSystem: d.unitSystem,
    cryptoRestricted: d.cryptoRestricted,
    note: d.note,
    reviewedOn: d.reviewedOn,
    reviewedNote: d.reviewedNote,
    updatedById: admin.userId,
    ...(changed ? { rulesChangedAt: new Date() } : {}),
  };

  const row = await prisma.countryProfile.upsert({
    where: { country: d.country },
    create: { country: d.country, ...data },
    update: data,
    select: { id: true },
  });

  await logAdminAction({
    actorId: admin.userId,
    action: "SET_COUNTRY_PROFILE",
    targetType: "CountryProfile",
    targetId: row.id,
    details: {
      country: d.country,
      active: d.active,
      marks: d.requiredMarks,
      languages: d.requiredLanguages,
      rulesChanged: changed,
    },
  });
  revalidatePath("/", "layout");
  return { ok: true as const, id: row.id, rulesChanged: changed };
}
