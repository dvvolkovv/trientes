"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { ensureRubricTccSafe } from "@/lib/classification/assign";
import { suggestClassCodes } from "@/lib/classification/suggest";
import { requireOwner } from "@/lib/authz/guard";
import { logAdminAction } from "@/lib/admin/audit";
import { parentLevelOf, validateRubricInput, type RubricInput } from "@/lib/rubrics/tree";
import type { Prisma } from "@prisma/client";

/**
 * Справочник рубрик ведёт **владелец** (ТЗ: «справочник ведёт администратор Trientes»).
 * Не очередь дел и не раздел прав: правка меняет форму заведения паспорта у всех
 * продавцов сразу — это управление системой, как каталог монет и выдача прав (разбор AS).
 */

function data(d: ReturnType<typeof validateRubricInput> & { ok: true }): Prisma.RubricUncheckedCreateInput {
  return {
    slug: d.data.slug,
    level: d.data.level,
    branch: d.data.branch,
    parentId: d.data.parentId,
    names: d.data.names as unknown as Prisma.InputJsonValue,
    naceCode: d.data.naceCode,
    gpcCode: d.data.gpcCode,
    unspscCode: d.data.unspscCode,
    categoryKey: d.data.categoryKey,
    fieldKeys: d.data.fieldKeys,
    customFields: d.data.customFields as unknown as Prisma.InputJsonValue,
    formats: d.data.formats,
  };
}

export async function createRubric(input: RubricInput) {
  const admin = await requireOwner();
  if (!admin.ok) return { ok: false as const, reason: admin.reason };
  // Ветку раздела выбирает владелец, у детей её задаёт родитель (слайс JR): направление
  // занятий внутри товарного раздела дало бы паспорту путь, по которому его не найти.
  const parentId = typeof input.parentId === "string" && input.parentId.trim() ? input.parentId.trim() : null;
  const parent = parentId
    ? await prisma.rubric.findUnique({ where: { id: parentId }, select: { level: true, archivedAt: true, branch: true } })
    : null;
  const parsed = validateRubricInput({ ...input, branch: parent ? parent.branch : input.branch });
  if (!parsed.ok) return { ok: false as const, reason: parsed.reason };

  // Родитель обязан быть **нужного уровня**: «стиль внутри раздела» дало бы путь
  // «Спорт › Хатха», который ни о чём не говорит.
  const needParent = parentLevelOf(parsed.data.level);
  if (needParent) {
    if (!parent) return { ok: false as const, reason: "parent_not_found" };
    if (parent.level !== needParent) return { ok: false as const, reason: "parent_level" };
    if (parent.archivedAt) return { ok: false as const, reason: "parent_archived" };
  }

  const taken = await prisma.rubric.findUnique({ where: { slug: parsed.data.slug }, select: { id: true } });
  if (taken) return { ok: false as const, reason: "slug_taken" };

  const last = await prisma.rubric.findFirst({
    where: { parentId: parsed.data.parentId },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });

  const row = await prisma.rubric.create({
    data: { ...data(parsed), sortOrder: (last?.sortOrder ?? 0) + 10 },
    select: { id: true },
  });
  await ensureRubricTccSafe(row.id);
  await logAdminAction({
    actorId: admin.userId,
    action: "CREATE_RUBRIC",
    targetType: "Rubric",
    targetId: row.id,
    details: { slug: parsed.data.slug, level: parsed.data.level, name: parsed.data.names.en },
  });
  revalidatePath("/", "layout");
  return { ok: true as const, id: row.id };
}

export async function updateRubric(id: string, input: RubricInput) {
  const admin = await requireOwner();
  if (!admin.ok) return { ok: false as const, reason: admin.reason };
  const existing = await prisma.rubric.findUnique({ where: { id }, select: { level: true, parentId: true, branch: true } });
  if (!existing) return { ok: false as const, reason: "not_found" };

  // Уровень, родитель и ветка правкой не меняются: перенос направления в другой раздел —
  // это смена пути у живых паспортов, и просить его надо отдельным действием.
  const parsed = validateRubricInput({ ...input, level: existing.level, parentId: existing.parentId, branch: existing.branch });
  if (!parsed.ok) return { ok: false as const, reason: parsed.reason };

  const taken = await prisma.rubric.findUnique({ where: { slug: parsed.data.slug }, select: { id: true } });
  if (taken && taken.id !== id) return { ok: false as const, reason: "slug_taken" };

  await prisma.rubric.update({ where: { id }, data: data(parsed) });
  await logAdminAction({
    actorId: admin.userId,
    action: "UPDATE_RUBRIC",
    targetType: "Rubric",
    targetId: id,
    details: { slug: parsed.data.slug, name: parsed.data.names.en },
  });
  revalidatePath("/", "layout");
  return { ok: true as const };
}

/**
 * Архив, а не удаление: по архивному направлению остаются живые паспорта, и снос стёр бы
 * путь рубрики в их карточках (правило BC о складах, BV о документах).
 */
export async function archiveRubric(id: string) {
  const admin = await requireOwner();
  if (!admin.ok) return { ok: false as const, reason: admin.reason };
  const row = await prisma.rubric.findUnique({ where: { id }, select: { archivedAt: true, slug: true } });
  if (!row) return { ok: false as const, reason: "not_found" };
  if (row.archivedAt) return { ok: false as const, reason: "already_archived" };
  await prisma.rubric.update({ where: { id }, data: { archivedAt: new Date() } });
  await logAdminAction({
    actorId: admin.userId,
    action: "ARCHIVE_RUBRIC",
    targetType: "Rubric",
    targetId: id,
    details: { slug: row.slug },
  });
  revalidatePath("/", "layout");
  return { ok: true as const };
}

export async function restoreRubric(id: string) {
  const admin = await requireOwner();
  if (!admin.ok) return { ok: false as const, reason: admin.reason };
  const row = await prisma.rubric.findUnique({
    where: { id },
    select: { archivedAt: true, slug: true, parentId: true },
  });
  if (!row) return { ok: false as const, reason: "not_found" };
  if (!row.archivedAt) return { ok: false as const, reason: "not_archived" };
  // Вернуть ветку под архивным родителем нельзя: она не появилась бы в дереве вовсе
  // (`buildRubricTree` висячих не принимает), то есть возврат читался бы как сбой.
  if (row.parentId) {
    const parent = await prisma.rubric.findUnique({ where: { id: row.parentId }, select: { archivedAt: true } });
    if (parent?.archivedAt) return { ok: false as const, reason: "parent_archived" };
  }
  await prisma.rubric.update({ where: { id }, data: { archivedAt: null } });
  await logAdminAction({
    actorId: admin.userId,
    action: "RESTORE_RUBRIC",
    targetType: "Rubric",
    targetId: id,
    details: { slug: row.slug },
  });
  revalidatePath("/", "layout");
  return { ok: true as const };
}

/**
 * Порядок — словами «Выше» / «Ниже» (правило CE: голая стрелка ничего не говорит).
 * Меняем местами с соседом того же родителя, а не пишем «номер места»: второй номер
 * разошёлся бы с первым при первой же вставке между ними.
 */
export async function moveRubric(id: string, dir: "up" | "down") {
  const admin = await requireOwner();
  if (!admin.ok) return { ok: false as const, reason: admin.reason };
  const row = await prisma.rubric.findUnique({ where: { id }, select: { parentId: true, sortOrder: true } });
  if (!row) return { ok: false as const, reason: "not_found" };
  const neighbour = await prisma.rubric.findFirst({
    where: {
      parentId: row.parentId,
      id: { not: id },
      sortOrder: dir === "up" ? { lte: row.sortOrder } : { gte: row.sortOrder },
    },
    orderBy: { sortOrder: dir === "up" ? "desc" : "asc" },
    select: { id: true, sortOrder: true },
  });
  if (!neighbour) return { ok: false as const, reason: "no_neighbour" };
  await prisma.$transaction([
    prisma.rubric.update({ where: { id }, data: { sortOrder: neighbour.sortOrder } }),
    prisma.rubric.update({ where: { id: neighbour.id }, data: { sortOrder: row.sortOrder } }),
  ]);
  revalidatePath("/", "layout");
  return { ok: true as const };
}

/**
 * Кандидаты GS1 GPC и UNSPSC для ветки (слайс JW). Только владелец справочника — тот же,
 * кто вправе код вписать. Ничего не пишет: кандидат подставляется в форму, а сохраняет
 * его обычное «Сохранить» той же проверкой и тем же аудитом.
 */
export async function suggestRubricCodes(path: string, branch: string) {
  const admin = await requireOwner();
  if (!admin.ok) return { ok: false as const, reason: admin.reason };
  return suggestClassCodes({ path: typeof path === "string" ? path : "", branch: branch === "GOODS" ? "GOODS" : "SERVICES" });
}
