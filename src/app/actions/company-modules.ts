"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { editorCompany } from "@/lib/products/editor-company";
import { logCompanyAction } from "@/lib/company-team/journal";
import { NOT_DELETED } from "@/lib/soft-delete";
import {
  isBusinessActivity,
  isModuleKey,
  moduleDef,
  parseActivities,
  parseModuleOverrides,
  type BusinessActivity,
  type ModuleKey,
} from "@/lib/modules/registry";
import { isLaunchMode, modeOverrides } from "@/lib/modules/mode";
import { ensureDefaultWarehouses } from "@/lib/warehouse/defaults-write";
import type { Prisma } from "@prisma/client";

/**
 * Виды деятельности и включённые модули (слайс GS, ТЗ «Модули: включаются по выбору»).
 *
 * Правит **только владелец**: набор решает, что видит в кабинете вся команда, то есть это
 * выдача доступа, а не работа с данными (мотив AS, правило BE — как команда, KYB и приём
 * платежей). Поэтому калитка своя, а не `card: EDIT`, которым правится карточка.
 */
async function ownerGate(companyId: string) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { userId: null as string | null, ok: false as const };
  const gate = await editorCompany(companyId, userId);
  if (!gate || gate.role !== "OWNER") return { userId, ok: false as const };
  return { userId, ok: true as const };
}

export async function setCompanyActivities(companyId: string, values: string[]) {
  const gate = await ownerGate(companyId);
  if (!gate.ok) return { ok: false as const, reason: gate.userId ? ("forbidden" as const) : ("unauth" as const) };

  // Незнакомый ключ — отказ вслух, а не молчаливый пропуск: вид деятельности решает, что
  // команда видит в кабинете, и выброшенный молча читался бы как «сохранили всё» (BK).
  for (const v of values) {
    if (!isBusinessActivity(v)) return { ok: false as const, reason: "activity_invalid" as const };
  }
  const activities = parseActivities(values);

  const company = await prisma.company.findFirst({
    where: { id: companyId, ...NOT_DELETED },
    select: { id: true, displayName: true, activities: true },
  });
  if (!company) return { ok: false as const, reason: "not_found" as const };

  await prisma.company.update({ where: { id: company.id }, data: { activities } });
  // Склады создаются сами (слайс IP, ТЗ «Путь продавца», шаг 1): в момент, когда
  // предприятие **впервые** назвало торговлю. Повторное сохранение того же выбора их не
  // трогает, а склад, удалённый в архив, не воскрешается — заводим только недостающее.
  const goodsActivities = moduleDef("goods").activities ?? [];
  const before = parseActivities(company.activities);
  const startsGoods =
    activities.some((a) => goodsActivities.includes(a)) && !before.some((a) => goodsActivities.includes(a));
  if (startsGoods) {
    const me = await prisma.user.findUnique({ where: { id: gate.userId }, select: { preferredLocale: true } });
    try {
      await ensureDefaultWarehouses({ companyId, actorUserId: gate.userId, locale: me?.preferredLocale ?? "en" });
    } catch (e) {
      // Склады — удобство, а не условие: сбой не должен ронять выбор вида деятельности.
      console.error("[company-modules] default warehouses", companyId, e);
    }
  }
  await logCompanyAction({
    companyId,
    actorUserId: gate.userId,
    action: "COMPANY_ACTIVITIES_SET",
    subject: company.displayName,
    meta: { activities },
  });
  revalidatePath("/", "layout");
  return { ok: true as const, activities };
}

/**
 * Поимённое «вкл» или «выкл» модуля. `null` снимает переопределение и возвращает модуль к
 * автоматическому набору — это третье состояние, и без него владелец не смог бы вернуть
 * «как решают виды деятельности» (правило BW о двух дверях к одному состоянию).
 */
export async function setCompanyModule(companyId: string, key: string, value: boolean | null) {
  const gate = await ownerGate(companyId);
  if (!gate.ok) return { ok: false as const, reason: gate.userId ? ("forbidden" as const) : ("unauth" as const) };
  if (!isModuleKey(key)) return { ok: false as const, reason: "module_invalid" as const };
  // Ядро не выключается: без него у кабинета не остаётся ни карточки, ни команды.
  if (key === "core") return { ok: false as const, reason: "core_locked" as const };
  if (moduleDef(key).by === "always") return { ok: false as const, reason: "core_locked" as const };

  const company = await prisma.company.findFirst({
    where: { id: companyId, ...NOT_DELETED },
    select: { id: true, displayName: true, moduleOverrides: true },
  });
  if (!company) return { ok: false as const, reason: "not_found" as const };

  const next = parseModuleOverrides(company.moduleOverrides);
  if (value === null) delete next[key as ModuleKey];
  else next[key as ModuleKey] = value;

  await prisma.company.update({
    where: { id: company.id },
    data: { moduleOverrides: next as unknown as Prisma.InputJsonValue },
  });
  await logCompanyAction({
    companyId,
    actorUserId: gate.userId,
    action: "COMPANY_MODULE_SET",
    subject: company.displayName,
    meta: { module: key, value },
  });
  revalidatePath("/", "layout");
  return { ok: true as const };
}

/**
 * Режим работы предприятия (слайс GT, ТЗ шаг 2 мастера). Своей колонки у режима нет: он
 * выражается переопределениями денежных модулей (`src/lib/modules/mode.ts`), и у факта
 * один автор (правило BI).
 *
 * «Реклама» выключает все четыре поимённо, «продажи» **снимают** переопределения — третье
 * состояние у `setCompanyModule` уже есть, и двух путей к одному состоянию не заводим (BW).
 */
export async function setCompanyMode(companyId: string, mode: string) {
  const gate = await ownerGate(companyId);
  if (!gate.ok) return { ok: false as const, reason: gate.userId ? ("forbidden" as const) : ("unauth" as const) };
  if (!isLaunchMode(mode)) return { ok: false as const, reason: "mode_invalid" as const };

  const company = await prisma.company.findFirst({
    where: { id: companyId, ...NOT_DELETED },
    select: { id: true, displayName: true, moduleOverrides: true },
  });
  if (!company) return { ok: false as const, reason: "not_found" as const };

  const next = modeOverrides(mode, parseModuleOverrides(company.moduleOverrides));
  await prisma.company.update({
    where: { id: company.id },
    data: { moduleOverrides: next as unknown as Prisma.InputJsonValue },
  });
  await logCompanyAction({
    companyId,
    actorUserId: gate.userId,
    action: "COMPANY_MODE_SET",
    subject: company.displayName,
    meta: { mode },
  });
  revalidatePath("/", "layout");
  return { ok: true as const, mode };
}

export type { BusinessActivity, ModuleKey };
