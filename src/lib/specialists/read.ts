/**
 * Чтение профиля специалиста (слайс DB, перестроен в GF): свой профиль и
 * публичная карточка человека.
 *
 * С слайса GF профиль — это человек: слова о себе, пояс, отметки компаний и
 * общий рейтинг. Всё, что относится к работе (профессия, цена, зона, график,
 * «свободен сейчас»), читается направлениями — `service-read.ts`, и карту с
 * каталогом ведут они.
 */

import { prisma } from "@/lib/prisma";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import { readSpecialistRatings, type SpecialistRating } from "@/lib/orders/stats";
import { readInstructorRatings } from "@/lib/reviews/instructor";
import type { ReviewSummary } from "@/lib/reviews/rules";


const PROFILE_USER_SELECT = {
  id: true,
  username: true,
  firstName: true,
  lastName: true,
  name: true,
  image: true,
  createdAt: true,
  /**
   * Отметка компании (слайс DD, ТЗ § «Закрытое досье и уровни доверия»,
   * уровень 3). Два согласия разом: человек принял приглашение — значит строка
   * членства существует, предприятие включило `canActForCompany`. Снятое
   * надзором или удалённое предприятие отметки не даёт (`PUBLIC_COMPANY`).
   */
  companyMemberships: {
    where: { canActForCompany: true, company: PUBLIC_COMPANY },
    select: {
      company: { select: { id: true, displayName: true, logoUrl: true } },
    },
  },
} as const;

/** Предприятие, от имени которого человек работает. */
export type SpecialistCompanyMark = { id: string; name: string; logoUrl: string | null };

/** Поля, из которых собирается карточка. Один набор на все четыре чтения. */
export const SPECIALIST_CARD_SELECT = {
  enabled: true,
  headline: true,
  about: true,
  timezone: true,
  user: { select: PROFILE_USER_SELECT },
} as const;

export type SpecialistCard = {
  userId: string;
  username: string;
  /** Имя для глаза: имя с фамилией, иначе имя записи, иначе имя входа. */
  displayName: string;
  avatarUrl: string | null;
  headline: string | null;
  about: string | null;
  /** Пояс человека: по нему считается «свободен сейчас» у каждого направления. */
  timezone: string | null;
  enabled: boolean;
  /** С какого месяца человек на платформе: в карточке это единственное «сколько лет». */
  since: Date;
  /** «Работает от имени компании X» — ноль, одна или несколько. */
  companies: SpecialistCompanyMark[];
  /**
   * Рейтинг и число выполненных заказов (слайс DE). `null` — оценок ещё нет, и
   * карточка говорит это словами: «0,0 ★» объявляло бы измерение, которого не
   * было (прецедент `levelFor(null)` в BD).
   *
   * Рейтинг общий по человеку, а не по направлению: заказ (DE) оси направления
   * не знает, и приписать закрытым заказам направление задним числом значило бы
   * придумать факт. Ось заводится вместе с вызовом с карточки направления —
   * следующий слайс; ТЗ просит общий рейтинг рядом с ником дословно.
   */
  rating: SpecialistRating | null;
  /**
   * Оценки за занятия (слайс FJ): средняя по пятизвёздной шкале и число голосов.
   * `null` — оценок нет вовсе, и карточка не показывает секции (правило BD/AA). С
   * рейтингом заказов (0…100 по подписанному акту, DE) **не складывается**: одно число
   * двух шкал не бывает.
   */
  classRating: ReviewSummary | null;
};

export type SpecialistProfileRow = {
  enabled: boolean;
  headline: string | null;
  about: string | null;
  timezone: string | null;
  user: {
    id: string;
    username: string | null;
    firstName: string | null;
    lastName: string | null;
    name: string | null;
    image: string | null;
    createdAt: Date;
    companyMemberships?: { company: { id: string; displayName: string; logoUrl: string | null } }[];
  };
};

export function specialistDisplayName(u: {
  firstName: string | null;
  lastName: string | null;
  name: string | null;
  username: string | null;
}): string {
  const full = [u.firstName, u.lastName].filter(Boolean).join(" ").trim();
  return full || (u.name ?? "").trim() || u.username || "";
}

/**
 * Строка базы → карточка. Один автор на все поверхности: свой профиль,
 * публичная карточка, фид карты и каталог (слайс DC) читают её отсюда — вторая
 * копия сборки разошлась бы с первой (болезнь списка локалей, уборка AU).
 */
export function buildSpecialistCard(
  row: SpecialistProfileRow,
  rating: SpecialistRating | null = null,
  classRating: ReviewSummary | null = null,
): SpecialistCard {
  return {
    userId: row.user.id,
    username: row.user.username ?? "",
    displayName: specialistDisplayName(row.user),
    avatarUrl: row.user.image,
    headline: row.headline,
    about: row.about,
    timezone: row.timezone,
    enabled: row.enabled,
    since: row.user.createdAt,
    companies: (row.user.companyMemberships ?? []).map((m) => ({
      id: m.company.id,
      name: m.company.displayName,
      logoUrl: m.company.logoUrl,
    })),
    rating,
    classRating,
  };
}

/**
 * Публичная карточка по имени входа. Выключенный профиль не отдаётся вовсе —
 * страница ответит 404: человек убрал себя из публичного, и показывать его
 * «просто без булавки» значило бы не послушать выключатель.
 */
export async function readSpecialistCard(username: string): Promise<SpecialistCard | null> {
  const key = username.trim().toLowerCase();
  if (!key) return null;
  const row = await prisma.specialistProfile.findFirst({
    where: { enabled: true, user: { username: key } },
    select: SPECIALIST_CARD_SELECT,
  });
  if (!row || !row.user.username) return null;
  const [ratings, classRatings] = await Promise.all([
    readSpecialistRatings([row.user.id]),
    readInstructorRatings([row.user.id]),
  ]);
  return buildSpecialistCard(
    row,
    ratings.get(row.user.id) ?? null,
    classRatings.get(row.user.id) ?? null,
  );
}

/** Свой профиль в кабинете — он читается и выключенным, и незаполненным. */
export async function readOwnProfile(userId: string): Promise<SpecialistCard | null> {
  const row = await prisma.specialistProfile.findUnique({
    where: { userId },
    select: SPECIALIST_CARD_SELECT,
  });
  if (!row) return null;
  const [ratings, classRatings] = await Promise.all([
    readSpecialistRatings([userId]),
    readInstructorRatings([userId]),
  ]);
  return buildSpecialistCard(row, ratings.get(userId) ?? null, classRatings.get(userId) ?? null);
}
