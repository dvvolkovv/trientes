/**
 * Каталог специалистов (слайс DC) — дверь «найти мастера».
 *
 * Слайс DB завёл профиль и карточку, но найти человека можно было только
 * наткнувшись на его булавку в навигаторе: ни плитки в кабинете, ни списка по
 * профессии не было (так и записано в разборе DB — «поиска по профессии
 * отдельной страницей нет»). Жалоба владельца 3 декабря это и назвала: «нет
 * иконки, через которую можно нанимать специалистов».
 *
 * Два решения, которые стоит помнить.
 *
 * **Географии в списке нет, и это не упущение.** Зона выезда — место, а не
 * строка: `zoneLabel` человек пишет сам («центр — Староместская площадь»), и
 * отбирать по нему городом значило бы угадывать. Поэтому «где» живёт на карте,
 * а список отбирает по профессии и ведёт на ту же карту с тем же отбором.
 *
 * **Порядок — сперва свободные сейчас, дальше по свежести профиля.** Рейтинга у
 * нас нет (он ставится после подписанного акта, которых пока ноль), и порядок
 * «по оценке» был бы выдумкой; порядок назван на экране словами, иначе человек
 * читал бы его как «лучшие сверху».
 */

import { prisma } from "@/lib/prisma";
import { busyOf, readBusyFlags } from "@/lib/specialists/busy";
import { readSpecialistRatings } from "@/lib/orders/stats";
import { readInstructorRatings } from "@/lib/reviews/instructor";
import type { DutyState } from "@/lib/specialists/profile";
import {
  buildSpecialistCard,
  SPECIALIST_CARD_SELECT,
  type SpecialistCard,
} from "@/lib/specialists/read";
import { isSpecialistSkill, normalizeSkills, type SpecialistSkill } from "@/lib/specialists/skills";

/** Сколько карточек на странице. Больше человек всё равно не прочитает. */
export const DIRECTORY_LIMIT = 48;

/** Отбор из адреса. Выдуманный ключ — это «без отбора», а не пустой список. */
export function parseSkillFilter(raw: unknown): SpecialistSkill | null {
  return isSpecialistSkill(raw) ? raw : null;
}

/**
 * Свободные сейчас — первыми, остальные в том порядке, в каком пришли из базы
 * (она отдаёт по свежести профиля). Сортировка устойчивая: внутри группы
 * порядок базы сохраняется, иначе одна и та же выборка показывалась бы каждый
 * раз в своём порядке.
 *
 * «Занят» и «вне графика» в одну группу не сводятся на экране (у них разные
 * слова, решение DB), но для порядка это одно и то же: сейчас не работает.
 */
export function orderDirectory<T extends { duty: DutyState }>(rows: readonly T[]): T[] {
  const free = rows.filter((r) => r.duty === "free");
  const rest = rows.filter((r) => r.duty !== "free");
  return [...free, ...rest];
}

/** Сколько специалистов у каждой профессии. Ноль в словарь не пишем. */
export function skillCounts(rows: readonly { skills: readonly SpecialistSkill[] }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    for (const skill of new Set(row.skills)) {
      out[skill] = (out[skill] ?? 0) + 1;
    }
  }
  return out;
}

export type DirectoryPage = {
  rows: SpecialistCard[];
  /** Сколько всего отвечает отбору: усечение называется вслух (правило BK). */
  total: number;
  truncated: boolean;
  /** Профессии, у которых есть хоть один специалист — по ним и рисуются плитки. */
  counts: Record<string, number>;
  /** Сколько включённых профилей всего, без отбора: подпись плитки «Все». */
  totalAll: number;
};

/**
 * Страница каталога. Включённый профиль всегда с зоной и графиком
 * (`enableBlocker` этого требует), поэтому своих условий на полноту тут нет —
 * дополнительное «и чтобы зона была» лишь повторяло бы правило включения.
 *
 * Карточка видна и у занятого (решение DB: сохранённая ссылка не должна
 * умирать на рабочий день), поэтому список не сужается до свободных — состояние
 * стоит строкой у каждого.
 */
export async function readDirectory(
  opts: { skill?: SpecialistSkill | null; now?: Date } = {},
): Promise<DirectoryPage> {
  const now = opts.now ?? new Date();
  const skill = opts.skill ?? null;
  const base = { enabled: true, user: { username: { not: null } } } as const;
  const where = skill ? { ...base, skills: { has: skill } } : base;

  const [rows, total, all] = await Promise.all([
    prisma.specialistProfile.findMany({
      where,
      select: SPECIALIST_CARD_SELECT,
      orderBy: { updatedAt: "desc" },
      take: DIRECTORY_LIMIT,
    }),
    prisma.specialistProfile.count({ where }),
    // Числа для плиток профессий: тянем только наборы ключей. Своего счётчика
    // по профессиям в базе нет и не нужен — профилей на платформе считанные
    // десятки, а запрос с `unnest` ради одной строки на экране не стоит того.
    prisma.specialistProfile.findMany({ where: base, select: { skills: true } }),
  ]);

  // Занятость внутренней задачей (слайс DD) — одним запросом на страницу, а не
  // на карточку: иначе сорок восемь строк дают сорок восемь запросов.
  const ids = rows.map((r) => r.user.id);
  const [busy, ratings, classRatings] = await Promise.all([
    readBusyFlags(ids),
    readSpecialistRatings(ids),
    readInstructorRatings(ids),
  ]);
  const cards: SpecialistCard[] = rows.map((row) =>
    buildSpecialistCard(
      row,
      now,
      busyOf(busy, row.user.id),
      ratings.get(row.user.id) ?? null,
      classRatings.get(row.user.id) ?? null,
    ),
  );

  return {
    rows: orderDirectory(cards),
    total,
    truncated: total > rows.length,
    counts: skillCounts(all.map((r) => ({ skills: normalizeSkills(r.skills) }))),
    totalAll: all.length,
  };
}
