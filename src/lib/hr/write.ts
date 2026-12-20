/**
 * Запись отметок рабочего времени (слайс HL). Правила — в `timesheet.ts`, чтение — в
 * `read.ts`. Права проверяет вызывающий: у отметки один автор — серверное действие
 * `src/app/actions/work-entries.ts`.
 */

import { prisma } from "@/lib/prisma";
import { logCompanyAction } from "@/lib/company-team/journal";
import type { WorkEntryInput } from "./timesheet";

export type WorkWriteResult = { ok: true } | { ok: false; reason: string };

/**
 * Поставить или поправить отметку за день. Одна строка на пару «человек × день»
 * (@@unique), поэтому повторное сохранение правит её, а не плодит вторую: два числа часов
 * за один день — спор двух чисел об одном (правило CV).
 */
export async function setWorkEntry(input: {
  companyId: string;
  userId: string;
  authorId: string;
  value: WorkEntryInput;
}): Promise<WorkWriteResult> {
  const { companyId, userId, authorId, value } = input;

  // Отметка ставится только тому, у кого есть договор с этим предприятием: табель
  // считается по договору, и час, записанный постороннему, не попал бы ни в одну строку.
  const contract = await prisma.employmentContract.findFirst({
    where: { companyId, userId, state: { in: ["ACTIVE", "ENDED"] } },
    select: { id: true },
  });
  if (!contract) return { ok: false, reason: "no_contract" };

  await prisma.workEntry.upsert({
    where: { companyId_userId_day: { companyId, userId, day: value.day } },
    create: { companyId, userId, day: value.day, minutes: value.minutes, note: value.note, authorId },
    update: { minutes: value.minutes, note: value.note, authorId },
  });

  await logCompanyAction({
    companyId,
    actorUserId: authorId,
    action: "WORK_ENTRY_SET",
    subject: value.day,
    meta: { minutes: value.minutes, person: userId },
  });

  return { ok: true };
}

/** Убрать отметку. Ноль минут отметкой не является (правило BD) — для этого своя дверь. */
export async function clearWorkEntry(input: {
  companyId: string;
  userId: string;
  authorId: string;
  day: string;
}): Promise<WorkWriteResult> {
  const { companyId, userId, authorId, day } = input;
  const deleted = await prisma.workEntry.deleteMany({ where: { companyId, userId, day } });
  if (deleted.count === 0) return { ok: false, reason: "not_found" };

  await logCompanyAction({
    companyId,
    actorUserId: authorId,
    action: "WORK_ENTRY_CLEARED",
    subject: day,
    meta: { person: userId },
  });

  return { ok: true };
}
