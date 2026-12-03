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
};

type ProfileRow = {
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

function toCard(row: ProfileRow, now: Date): SpecialistCard {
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
    duty: dutyState({ ...row, availability }, now),
    availableNow: row.availableNow,
    enabled: row.enabled,
    since: row.user.createdAt,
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
    select: {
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
    },
  });
  if (!row || !row.user.username) return null;
  return toCard(row, now);
}

/** Свой профиль в кабинете — он читается и выключенным, и незаполненным. */
export async function readOwnProfile(userId: string, now = new Date()): Promise<SpecialistCard | null> {
  const row = await prisma.specialistProfile.findUnique({
    where: { userId },
    select: {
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
    },
  });
  if (!row) return null;
  return toCard(row, now);
}

/** Сколько специалистов разом отдаёт кадр карты: столько булавок человек и разберёт. */
export const MAP_SPECIALIST_LIMIT = 60;

/**
 * Специалисты в кадре. Центр зоны выезда, а не дом (решение слайса): булавка
 * говорит «отсюда выезжаю». Отбор по кадру делает база, «свободен сейчас» —
 * чистое правило в поясе самого специалиста.
 */
export async function readSpecialistsInBbox(bbox: Bbox, now = new Date()): Promise<SpecialistCard[]> {
  const rows = await prisma.specialistProfile.findMany({
    where: {
      enabled: true,
      availableNow: true,
      zoneLat: { gte: bbox.minLat, lte: bbox.maxLat },
      zoneLon: { gte: bbox.minLon, lte: bbox.maxLon },
      user: { username: { not: null } },
    },
    select: {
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
    },
    take: MAP_SPECIALIST_LIMIT,
    orderBy: { updatedAt: "desc" },
  });
  return rows
    .filter((row) =>
      visibleOnMap(
        {
          enabled: row.enabled,
          zoneLat: row.zoneLat,
          zoneLon: row.zoneLon,
          availableNow: row.availableNow,
          timezone: row.timezone,
          availability: parseAvailability(row.availability),
        },
        now,
      ),
    )
    .map((row) => toCard(row, now));
}
