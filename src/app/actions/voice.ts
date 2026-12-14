"use server";

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";

/**
 * Настройка «всегда править надиктованное через ИИ» (слайс GJ).
 *
 * Живёт у самого ввода, а не в общей форме настроек: там ею пользуются (так и в
 * согласованном прототипе). Страницу не перерисовываем — значение держит сам
 * переключатель, а сервер только запоминает выбор.
 *
 * Читает её **сам компонент** при открытии панели, а не страница пропсом: у чатов
 * цепочки в полдюжины компонентов, и тащить настройку через них ради одной галочки
 * незачем (приём `AskSeller` в FY). Запрос идёт на редкое нажатие, а не на отрисовку.
 */
export async function getVoiceAlwaysPolish() {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return { ok: false as const, reason: "unauth" as const };
  const row = await prisma.user.findUnique({ where: { id: userId }, select: { voiceAlwaysPolish: true } });
  return { ok: true as const, always: row?.voiceAlwaysPolish ?? false };
}

export async function setVoiceAlwaysPolish(on: boolean) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return { ok: false as const, reason: "unauth" as const };
  await prisma.user.update({ where: { id: userId }, data: { voiceAlwaysPolish: on } });
  return { ok: true as const };
}
