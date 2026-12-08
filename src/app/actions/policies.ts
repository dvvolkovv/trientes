"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getViewerCompanyById } from "@/lib/business";
import { logCompanyAction } from "@/lib/company-team/journal";
import { MAX_POLICY_TEMPLATES, parsePolicy, readSettings } from "@/lib/policies/settings";

/**
 * Шаблоны политик паспорта (слайс ES, ТЗ WPP 19.2–19.3).
 *
 * Ведёт их **только владелец** — как команда, KYB, ключи API (CL) и приём платежей (CP).
 * Причина не в важности, а в том, что политика ставит пределы носителю `pricing: EDIT`:
 * дай править её тому же человеку — и он поднимет себе потолок сам (запрет `self_grant`,
 * слайс AS).
 */
async function ownerGate(companyId: string) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { userId: null, companyId: null as string | null };
  const { company, role } = await getViewerCompanyById(companyId);
  if (!company || role !== "OWNER") return { userId, companyId: null };
  return { userId, companyId: company.id };
}

function done(companyId: string) {
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/policies`, "page");
}

export async function savePolicyTemplate(input: {
  companyId: string;
  id?: string | null;
  name: unknown;
  settings: unknown;
  isDefault?: unknown;
  categories?: unknown;
}) {
  const gate = await ownerGate(input.companyId);
  if (!gate.userId) return { ok: false as const, reason: "unauth" as const };
  if (!gate.companyId) return { ok: false as const, reason: "forbidden" as const };

  const v = parsePolicy(input);
  if (!v.ok) return { ok: false as const, reason: v.reason };

  const rows = await prisma.policyTemplate.findMany({
    where: { companyId: gate.companyId },
    select: { id: true, name: true, categories: true, isDefault: true, settings: true, version: true, archivedAt: true },
  });
  const existing = input.id ? rows.find((r) => r.id === input.id) ?? null : null;
  if (input.id && !existing) return { ok: false as const, reason: "not_found" as const };

  // Одна категория не бывает умолчанием у двух шаблонов: иначе «какой из них» решал бы
  // порядок выборки, то есть никто (правило CJ «неоднозначность — отказ, а не первый»).
  const clash = rows.find(
    (r) => r.id !== existing?.id && r.archivedAt === null && r.categories.some((c) => v.value.categories.includes(c)),
  );
  if (clash) return { ok: false as const, reason: "category_taken" as const, name: clash.name };

  if (!existing) {
    const live = rows.filter((r) => r.archivedAt === null).length;
    if (live >= MAX_POLICY_TEMPLATES) return { ok: false as const, reason: "too_many" as const };
  }

  try {
    await prisma.$transaction(async (tx) => {
      // Умолчание предприятия одно: второе означало бы два ответа на один вопрос.
      if (v.value.isDefault) {
        await tx.policyTemplate.updateMany({
          where: { companyId: gate.companyId!, isDefault: true, ...(existing ? { id: { not: existing.id } } : {}) },
          data: { isDefault: false },
        });
      }
      if (existing) {
        const before = readSettings(existing.settings);
        const changed = JSON.stringify(before) !== JSON.stringify(v.value.settings);
        await tx.policyTemplate.update({
          where: { id: existing.id },
          data: {
            name: v.value.name,
            settings: v.value.settings as unknown as Prisma.InputJsonValue,
            isDefault: v.value.isDefault,
            categories: v.value.categories,
            // Правка настроек — новая версия (ТЗ 19.3). Переименование и назначение
            // категориям версию не поднимают: настройки те же, и шаблон обещает то же.
            ...(changed ? { version: { increment: 1 } } : {}),
          },
        });
        await logCompanyAction({
          companyId: gate.companyId!,
          actorUserId: gate.userId!,
          action: "POLICY_TEMPLATE_SAVED",
          subject: v.value.name,
          // Прежние настройки ложатся сюда: журнал неизменяем и уже есть, а своя
          // таблица версий потребовала бы держать её в согласии с ним руками (приём AQ).
          meta: {
            id: existing.id,
            version: changed ? existing.version + 1 : existing.version,
            settings: v.value.settings,
            ...(changed ? { previous: before } : {}),
            categories: v.value.categories,
            isDefault: v.value.isDefault,
          },
        });
      } else {
        const made = await tx.policyTemplate.create({
          data: {
            companyId: gate.companyId!,
            name: v.value.name,
            settings: v.value.settings as unknown as Prisma.InputJsonValue,
            isDefault: v.value.isDefault,
            categories: v.value.categories,
            createdById: gate.userId,
          },
          select: { id: true },
        });
        await logCompanyAction({
          companyId: gate.companyId!,
          actorUserId: gate.userId!,
          action: "POLICY_TEMPLATE_SAVED",
          subject: v.value.name,
          meta: { id: made.id, version: 1, settings: v.value.settings, categories: v.value.categories, isDefault: v.value.isDefault },
        });
      }
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return { ok: false as const, reason: "name_taken" as const };
    }
    throw e;
  }

  done(gate.companyId);
  return { ok: true as const };
}

/**
 * Архив вместо удаления (правила BC, BV): по шаблону заведены живые паспорта, и снос
 * стёр бы ответ «по какой политике это сделано». Архивный шаблон не предлагается и
 * умолчанием не служит, а вернуть его — одно действие.
 */
export async function archivePolicyTemplate(input: { companyId: string; id: string; restore?: boolean }) {
  const gate = await ownerGate(input.companyId);
  if (!gate.userId) return { ok: false as const, reason: "unauth" as const };
  if (!gate.companyId) return { ok: false as const, reason: "forbidden" as const };

  const row = await prisma.policyTemplate.findFirst({
    where: { id: input.id, companyId: gate.companyId },
    select: { id: true, name: true, archivedAt: true },
  });
  if (!row) return { ok: false as const, reason: "not_found" as const };

  const restore = input.restore === true;
  if (restore === (row.archivedAt === null)) return { ok: false as const, reason: "no_change" as const };

  await prisma.policyTemplate.update({
    where: { id: row.id },
    // Архивный шаблон умолчанием быть не может: он не предлагается, а значит и
    // подставлять его нечего.
    data: restore ? { archivedAt: null } : { archivedAt: new Date(), isDefault: false, categories: [] },
  });
  await logCompanyAction({
    companyId: gate.companyId,
    actorUserId: gate.userId,
    action: restore ? "POLICY_TEMPLATE_RESTORED" : "POLICY_TEMPLATE_ARCHIVED",
    subject: row.name,
    meta: { id: row.id },
  });
  done(gate.companyId);
  return { ok: true as const };
}
