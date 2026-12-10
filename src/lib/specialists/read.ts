/**
 * Чтение профилей специалистов (слайс DB): свой профиль, публичная карточка,
 * специалисты в кадре карты.
 *
 * Одно место на все три поверхности. Правило видимости при этом живёт чистой
 * функцией (`visibleOnMap`), а условия запроса — её ускорение: сузить выборку
 * базой можно только по тому, что в базе лежит, а «свободен сейчас» считается
 * в поясе специалиста (приём `offerVisible` в BC).
 */

import { prisma } from "@/lib/prisma";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import { busyOf, readBusyFlags, type BusyFlags } from "@/lib/specialists/busy";
import { readSpecialistRatings, type SpecialistRating } from "@/lib/orders/stats";
import { readInstructorRatings } from "@/lib/reviews/instructor";
import type { ReviewSummary } from "@/lib/reviews/rules";
import type { Bbox } from "@/lib/crypto-map";
import { parseAvailability, type Availability } from "@/lib/specialists/availability";
import { dutyState, visibleOnMap, type DutyState } from "@/lib/specialists/profile";
import { normalizeSkills, type SpecialistSkill } from "@/lib/specialists/skills";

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
  skills: true,
  headline: true,
  about: true,
  priceText: true,
  zoneLat: true,
  zoneLon: true,
  zoneLabel: true,
  radiusKm: true,
  timezone: true,
  availability: true,
  availableNow: true,
  user: { select: PROFILE_USER_SELECT },
} as const;

export type SpecialistCard = {
  userId: string;
  username: string;
  /** Имя для глаза: имя с фамилией, иначе имя записи, иначе имя входа. */
  displayName: string;
  avatarUrl: string | null;
  skills: SpecialistSkill[];
  headline: string | null;
  about: string | null;
  priceText: string | null;
  zoneLat: number | null;
  zoneLon: number | null;
  zoneLabel: string | null;
  radiusKm: number;
  timezone: string | null;
  availability: Availability;
  duty: DutyState;
  /** Ручной выключатель как он есть: форме в кабинете нужен он, а не выводимое состояние. */
  availableNow: boolean;
  enabled: boolean;
  /** С какого месяца человек на платформе: в карточке это единственное «сколько лет». */
  since: Date;
  /** «Работает от имени компании X» — ноль, одна или несколько. */
  companies: SpecialistCompanyMark[];
  /**
   * Рейтинг и число выполненных заказов (слайс DE). `null` — оценок ещё нет, и
   * карточка говорит это словами: «0,0 ★» объявляло бы измерение, которого не
   * было (прецедент `levelFor(null)` в BD).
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
  skills: string[];
  headline: string | null;
  about: string | null;
  priceText: string | null;
  zoneLat: number | null;
  zoneLon: number | null;
  zoneLabel: string | null;
  radiusKm: number;
  timezone: string | null;
  availability: unknown;
  availableNow: boolean;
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
  now: Date,
  busy: BusyFlags = { internal: false, order: false },
  rating: SpecialistRating | null = null,
  classRating: ReviewSummary | null = null,
): SpecialistCard {
  const availability = parseAvailability(row.availability);
  return {
    userId: row.user.id,
    username: row.user.username ?? "",
    displayName: specialistDisplayName(row.user),
    avatarUrl: row.user.image,
    skills: normalizeSkills(row.skills),
    headline: row.headline,
    about: row.about,
    priceText: row.priceText,
    zoneLat: row.zoneLat,
    zoneLon: row.zoneLon,
    zoneLabel: row.zoneLabel,
    radiusKm: row.radiusKm,
    timezone: row.timezone,
    availability,
    duty: dutyState({ ...row, availability, busyInternal: busy.internal, busyOrder: busy.order }, now),
    availableNow: row.availableNow,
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
export async function readSpecialistCard(username: string, now = new Date()): Promise<SpecialistCard | null> {
  const key = username.trim().toLowerCase();
  if (!key) return null;
  const row = await prisma.specialistProfile.findFirst({
    where: { enabled: true, user: { username: key } },
    select: SPECIALIST_CARD_SELECT,
  });
  if (!row || !row.user.username) return null;
  const [busy, ratings, classRatings] = await Promise.all([
    readBusyFlags([row.user.id]),
    readSpecialistRatings([row.user.id]),
    readInstructorRatings([row.user.id]),
  ]);
  return buildSpecialistCard(
    row,
    now,
    busyOf(busy, row.user.id),
    ratings.get(row.user.id) ?? null,
    classRatings.get(row.user.id) ?? null,
  );
}

/** Свой профиль в кабинете — он читается и выключенным, и незаполненным. */
export async function readOwnProfile(userId: string, now = new Date()): Promise<SpecialistCard | null> {
  const row = await prisma.specialistProfile.findUnique({
    where: { userId },
    select: SPECIALIST_CARD_SELECT,
  });
  if (!row) return null;
  const [busy, ratings, classRatings] = await Promise.all([
    readBusyFlags([userId]),
    readSpecialistRatings([userId]),
    readInstructorRatings([userId]),
  ]);
  return buildSpecialistCard(
    row,
    now,
    busyOf(busy, userId),
    ratings.get(userId) ?? null,
    classRatings.get(userId) ?? null,
  );
}

/** Сколько специалистов разом отдаёт кадр карты: столько булавок человек и разберёт. */
export const MAP_SPECIALIST_LIMIT = 60;

/**
 * Специалисты в кадре. Центр зоны выезда, а не дом (решение слайса): булавка
 * говорит «отсюда выезжаю». Отбор по кадру делает база, «свободен сейчас» —
 * чистое правило в поясе самого специалиста.
 */
export async function readSpecialistsInBbox(
  bbox: Bbox,
  now = new Date(),
  skill: SpecialistSkill | null = null,
): Promise<SpecialistCard[]> {
  const rows = await prisma.specialistProfile.findMany({
    where: {
      enabled: true,
      availableNow: true,
      // Отбор по профессии (слайс DC): каталог ведёт на карту тем же отбором,
      // и фид обязан понимать его сам — иначе «показать сантехников на карте»
      // отдавало бы всех, а строка над картой обещала бы отбор, которого нет.
      ...(skill ? { skills: { has: skill } } : {}),
      zoneLat: { gte: bbox.minLat, lte: bbox.maxLat },
      zoneLon: { gte: bbox.minLon, lte: bbox.maxLon },
      user: { username: { not: null } },
    },
    select: SPECIALIST_CARD_SELECT,
    take: MAP_SPECIALIST_LIMIT,
    orderBy: { updatedAt: "desc" },
  });
  const ids = rows.map((r) => r.user.id);
  const [busy, ratings, classRatings] = await Promise.all([
    readBusyFlags(ids),
    readSpecialistRatings(ids),
    readInstructorRatings(ids),
  ]);
  return rows
    .filter((row) => {
      const flags = busyOf(busy, row.user.id);
      return visibleOnMap(
        {
          enabled: row.enabled,
          zoneLat: row.zoneLat,
          zoneLon: row.zoneLon,
          availableNow: row.availableNow,
          timezone: row.timezone,
          availability: parseAvailability(row.availability),
          busyInternal: flags.internal,
          busyOrder: flags.order,
        },
        now,
      );
    })
    .map((row) =>
      buildSpecialistCard(
        row,
        now,
        busyOf(busy, row.user.id),
        ratings.get(row.user.id) ?? null,
        classRatings.get(row.user.id) ?? null,
      ),
    );
}
