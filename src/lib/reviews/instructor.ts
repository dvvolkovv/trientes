/**
 * Оценки преподавателя занятий (слайс FJ, решение C1) — одно чтение на три поверхности:
 * карточка специалиста, его собственный кабинет и разбивка в кабинете студии.
 *
 * Средняя считается по **человеку**, через все паспорта и предприятия: это оценка его
 * работы, а не позиции. Второй сборки не заводим — живой прогон BX уже показал её цену.
 */
import { prisma } from "@/lib/prisma";
import { summarizeInstructor } from "@/lib/reviews/rules";
import type { ReviewSummary } from "@/lib/reviews/rules";

/** Средние по многим людям разом: карточек в кадре карты и в каталоге десятки. */
export async function readInstructorRatings(
  userIds: readonly string[],
): Promise<Map<string, ReviewSummary>> {
  const ids = [...new Set(userIds)].filter(Boolean);
  const out = new Map<string, ReviewSummary>();
  if (ids.length === 0) return out;
  const rows = await prisma.productReview.findMany({
    where: { instructorUserId: { in: ids }, instructorStars: { not: null } },
    select: { instructorUserId: true, instructorStars: true, hiddenAt: true },
  });
  const byUser = new Map<string, { instructorStars: number | null; hiddenAt: Date | null }[]>();
  for (const row of rows) {
    if (!row.instructorUserId) continue;
    const list = byUser.get(row.instructorUserId) ?? [];
    list.push({ instructorStars: row.instructorStars, hiddenAt: row.hiddenAt });
    byUser.set(row.instructorUserId, list);
  }
  for (const id of ids) {
    const summary = summarizeInstructor(byUser.get(id) ?? []);
    // Человека без единой оценки в карту не кладём: «0,0 ★» объявляло бы измерение,
    // которого не было (правило BD), и карточка обязана сказать это словами.
    if (summary.count > 0) out.set(id, summary);
  }
  return out;
}

export type CompanyInstructorRating = {
  userId: string;
  /** Внутри кабинета человек назван так же, как наружу — `@именем-входа` (BT). */
  label: string;
  summary: ReviewSummary;
};

/**
 * Разбивка по преподавателям глазами студии: только её отзывы. Чужие оценки того же
 * человека, полученные в другой студии, сюда не идут — это не её работа.
 */
export async function readCompanyInstructorRatings(companyId: string): Promise<CompanyInstructorRating[]> {
  const rows = await prisma.productReview.findMany({
    where: { companyId, instructorStars: { not: null }, instructorUserId: { not: null } },
    select: {
      instructorUserId: true,
      instructorStars: true,
      hiddenAt: true,
      instructor: { select: { username: true, name: true } },
    },
  });
  const acc = new Map<
    string,
    { label: string; rows: { instructorStars: number | null; hiddenAt: Date | null }[] }
  >();
  for (const row of rows) {
    if (!row.instructorUserId) continue;
    const cur =
      acc.get(row.instructorUserId) ??
      {
        label: row.instructor?.username ? `@${row.instructor.username}` : row.instructor?.name?.trim() || "—",
        rows: [],
      };
    cur.rows.push({ instructorStars: row.instructorStars, hiddenAt: row.hiddenAt });
    acc.set(row.instructorUserId, cur);
  }
  const out: CompanyInstructorRating[] = [];
  for (const [userId, cur] of acc) {
    const summary = summarizeInstructor(cur.rows);
    if (summary.count > 0) out.push({ userId, label: cur.label, summary });
  }
  // Больше оценок — выше: строка с одним голосом ничего не говорит о работе.
  return out.sort((a, b) => b.summary.count - a.summary.count || (b.summary.average ?? 0) - (a.summary.average ?? 0));
}
