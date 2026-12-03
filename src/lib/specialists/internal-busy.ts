/**
 * Кто из специалистов сейчас занят задачей своего предприятия (слайс DD).
 *
 * ТЗ: «при назначении на внутреннюю задачу компании сотрудник автоматически
 * скрывается». Считаем по **взятой** задаче (`IN_PROGRESS`): назначенное на
 * следующую неделю поручение сегодня ничего не занимает, и снимать человека с
 * карты из-за него значило бы прятать свободного мастера.
 *
 * Отдельным запросом, а не связью в выборке карточек: задачи есть у горстки
 * людей, а карточек в кадре десятки — вложенная выборка тянула бы пустые
 * списки каждому (тот же разбор, которым AD увёл снимки монет в `LATERAL`).
 */

import { prisma } from "@/lib/prisma";

export async function readInternallyBusy(userIds: readonly string[]): Promise<Set<string>> {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (ids.length === 0) return new Set();
  const rows = await prisma.companyTask.findMany({
    where: {
      status: "IN_PROGRESS",
      OR: [{ takenById: { in: ids } }, { assigneeId: { in: ids } }],
    },
    select: { takenById: true, assigneeId: true },
  });
  const busy = new Set<string>();
  for (const row of rows) {
    // Взявший важнее назначенного: задачу «кто возьмёт» (BF) берут без
    // назначения, а назначенную чужому мог взять другой человек.
    if (row.takenById && ids.includes(row.takenById)) busy.add(row.takenById);
    else if (row.assigneeId && ids.includes(row.assigneeId)) busy.add(row.assigneeId);
  }
  return busy;
}
