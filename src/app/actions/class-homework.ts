"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";

/**
 * Отметка «сделано» у домашнего задания (слайс HS).
 *
 * Ставит её **сам ученик** и может снять: это его слово о своей работе, и промах пальцем
 * не должен держаться вечно (прецеденты AX об оценке монеты и HQ о похвале, где нажатие
 * той же кнопки снимает).
 *
 * Вести преподавателю об отметке не шлём: восемь нажатий за вечер это восемь уведомлений
 * об одном занятии (правила BG, BP). Он видит счёт в рабочем листе, а сказать словами
 * ученик может ответом в нитке — **это** уведомление придёт.
 *
 * Чужая задача читается как несуществующая (правило DH): знать, что она есть, постороннему
 * незачем.
 */
export async function setHomeworkDone(
  taskIdRaw: unknown,
  doneRaw: unknown,
): Promise<{ ok: true; done: boolean } | { ok: false; reason: "unauth" | "not_found" }> {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return { ok: false, reason: "unauth" };
  const taskId = typeof taskIdRaw === "string" ? taskIdRaw.trim() : "";
  if (!taskId) return { ok: false, reason: "not_found" };

  const task = await prisma.classHomeworkTask.findUnique({
    where: { id: taskId },
    select: { id: true, studentUserId: true },
  });
  if (!task || task.studentUserId !== userId) return { ok: false, reason: "not_found" };

  const done = doneRaw === true;
  await prisma.classHomeworkTask.update({
    where: { id: task.id },
    data: { doneAt: done ? new Date() : null },
  });
  revalidatePath("/", "layout");
  return { ok: true, done };
}
