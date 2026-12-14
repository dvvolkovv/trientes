/**
 * Чтение направлений услуг (слайс GF): свои в кабинете, публичные в карточке
 * человека, булавки карты и строки каталога.
 *
 * Один автор карточки на все четыре поверхности — ТЗ требует этого дословно
 * («в навигаторе и в поиске выглядит одинаково (один источник данных)»), а
 * вторая сборка в проекте уже расходилась с первой (урок BX).
 */

import { prisma } from "@/lib/prisma";
import type { Bbox } from "@/lib/crypto-map";
import { busyOf, readBusyFlags, type BusyFlags } from "@/lib/specialists/busy";
import { parseAvailability, type Availability } from "@/lib/specialists/availability";
import { dutyState, type DutyState } from "@/lib/specialists/profile";
import { specialistDisplayName, type SpecialistCompanyMark } from "@/lib/specialists/read";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import {
  orderServices,
  pinKey,
  servicePublic,
  serviceVisibleOnMap,
  type ServiceStatus,
} from "@/lib/specialists/services";
import { isSpecialistSkill, type SpecialistSkill } from "@/lib/specialists/skills";

/** Поля направления. Один набор на все чтения. */
export const SERVICE_SELECT = {
  id: true,
  userId: true,
  skill: true,
  title: true,
  about: true,
  priceText: true,
  onsite: true,
  atPlace: true,
  online: true,
  zoneLat: true,
  zoneLon: true,
  zoneLabel: true,
  radiusKm: true,
  availability: true,
  availableNow: true,
  status: true,
  asSelf: true,
  companyIds: true,
  createdAt: true,
} as const;

/** Хозяин направления так, как его видит карточка. */
export type ServiceOwner = {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  /** Включён ли профиль специалиста целиком: он старше статуса направления. */
  profileEnabled: boolean;
  /** Пояс человека — он один на все его направления (решение слайса). */
  timezone: string | null;
  /** Предприятия с двумя согласиями DD: из них и выбираются режимы работы. */
  companies: SpecialistCompanyMark[];
};

export type ServiceCard = {
  id: string;
  owner: ServiceOwner;
  skill: SpecialistSkill;
  /** Слова человека. Пусто — карточка показывает название профессии. */
  title: string;
  about: string | null;
  priceText: string | null;
  onsite: boolean;
  atPlace: boolean;
  online: boolean;
  zoneLat: number | null;
  zoneLon: number | null;
  zoneLabel: string | null;
  radiusKm: number;
  availability: Availability;
  availableNow: boolean;
  status: ServiceStatus;
  duty: DutyState;
  asSelf: boolean;
  /** От чьего имени — уже сведённые с согласиями DD строки, а не голые ключи. */
  companies: SpecialistCompanyMark[];
  /** Видно ли направление на карте прямо сейчас. */
  onMap: boolean;
};

export type ServiceRow = {
  id: string;
  userId: string;
  skill: string;
  title: string;
  about: string | null;
  priceText: string | null;
  onsite: boolean;
  atPlace: boolean;
  online: boolean;
  zoneLat: number | null;
  zoneLon: number | null;
  zoneLabel: string | null;
  radiusKm: number;
  availability: unknown;
  availableNow: boolean;
  status: ServiceStatus;
  asSelf: boolean;
  companyIds: string[];
};

/**
 * Строка базы → карточка направления.
 *
 * Предприятия сводятся с теми, что уже прошли оба согласия DD: снятая отметка
 * убирает предприятие из карточки **тем же чтением**, без прогона и без второго
 * правила (приём `companyMarkVisible` в FK).
 */
export function buildServiceCard(
  row: ServiceRow,
  owner: ServiceOwner,
  now: Date,
  busy: BusyFlags = { internal: false, order: false },
): ServiceCard {
  const availability = parseAvailability(row.availability);
  const duty = dutyState(
    {
      availableNow: row.availableNow,
      timezone: owner.timezone,
      availability,
      busyInternal: busy.internal,
      busyOrder: busy.order,
    },
    now,
  );
  const companies = owner.companies.filter((c) => row.companyIds.includes(c.id));
  return {
    id: row.id,
    owner,
    skill: isSpecialistSkill(row.skill) ? row.skill : "other",
    title: row.title,
    about: row.about,
    priceText: row.priceText,
    onsite: row.onsite,
    atPlace: row.atPlace,
    online: row.online,
    zoneLat: row.zoneLat,
    zoneLon: row.zoneLon,
    zoneLabel: row.zoneLabel,
    radiusKm: row.radiusKm,
    availability,
    availableNow: row.availableNow,
    status: row.status,
    duty,
    asSelf: row.asSelf,
    companies,
    onMap: serviceVisibleOnMap({
      profileEnabled: owner.profileEnabled,
      status: row.status,
      onsite: row.onsite,
      zoneLat: row.zoneLat,
      zoneLon: row.zoneLon,
      duty,
    }),
  };
}

/** Поля человека, из которых собирается хозяин карточки. */
const OWNER_SELECT = {
  id: true,
  username: true,
  firstName: true,
  lastName: true,
  name: true,
  image: true,
  specialistProfile: { select: { enabled: true, timezone: true } },
  companyMemberships: {
    where: { canActForCompany: true, company: PUBLIC_COMPANY },
    select: { company: { select: { id: true, displayName: true, logoUrl: true } } },
  },
} as const;

type OwnerRow = {
  id: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  name: string | null;
  image: string | null;
  specialistProfile: { enabled: boolean; timezone: string | null } | null;
  companyMemberships: { company: { id: string; displayName: string; logoUrl: string | null } }[];
};

function buildOwner(u: OwnerRow): ServiceOwner {
  return {
    userId: u.id,
    username: u.username ?? "",
    displayName: specialistDisplayName(u),
    avatarUrl: u.image,
    profileEnabled: u.specialistProfile?.enabled ?? false,
    timezone: u.specialistProfile?.timezone ?? null,
    companies: u.companyMemberships.map((m) => ({
      id: m.company.id,
      name: m.company.displayName,
      logoUrl: m.company.logoUrl,
    })),
  };
}

/** Свои направления в кабинете — читаются все, включая черновики. */
export async function readOwnServices(userId: string, now = new Date()): Promise<ServiceCard[]> {
  const [rows, user, busy] = await Promise.all([
    prisma.specialistService.findMany({
      where: { userId },
      select: SERVICE_SELECT,
      orderBy: { createdAt: "asc" },
    }),
    prisma.user.findUnique({ where: { id: userId }, select: OWNER_SELECT }),
    readBusyFlags([userId]),
  ]);
  if (!user) return [];
  const owner = buildOwner(user);
  return orderServices(rows.map((r) => buildServiceCard(r, owner, now, busyOf(busy, userId))));
}

/** Одно своё направление — форма правки. Чужое не отдаётся вовсе (404, правило DH). */
export async function readOwnService(
  userId: string,
  id: string,
  now = new Date(),
): Promise<ServiceCard | null> {
  const row = await prisma.specialistService.findFirst({
    where: { id, userId },
    select: SERVICE_SELECT,
  });
  if (!row) return null;
  const [user, busy] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: OWNER_SELECT }),
    readBusyFlags([userId]),
  ]);
  if (!user) return null;
  return buildServiceCard(row, buildOwner(user), now, busyOf(busy, userId));
}

/**
 * Публичные направления человека: открытые и поставленные на паузу. Черновика
 * снаружи нет (правило DH), а пауза видна — «сейчас не беру» это сведение, а не
 * тишина (разбор BN).
 */
export async function readPublicServices(userId: string, now = new Date()): Promise<ServiceCard[]> {
  const [rows, user, busy] = await Promise.all([
    prisma.specialistService.findMany({
      where: { userId, status: { in: ["ACTIVE", "PAUSED"] } },
      select: SERVICE_SELECT,
      orderBy: { createdAt: "asc" },
    }),
    prisma.user.findUnique({ where: { id: userId }, select: OWNER_SELECT }),
    readBusyFlags([userId]),
  ]);
  if (!user) return [];
  const owner = buildOwner(user);
  if (!owner.profileEnabled) return [];
  return orderServices(
    rows
      .filter((r) => servicePublic(r.status))
      .map((r) => buildServiceCard(r, owner, now, busyOf(busy, userId))),
  );
}

/** Сколько направлений разом отдаёт кадр карты: столько булавок человек и разберёт. */
export const MAP_SERVICE_LIMIT = 80;

/** Булавка карты: место и направления, которые с него выезжают. */
export type ServicePin = {
  key: string;
  username: string;
  name: string;
  avatarUrl: string | null;
  lat: number;
  lon: number;
  /** Наибольший радиус среди направлений этой точки: круг один на булавку. */
  radiusKm: number;
  services: { id: string; skill: SpecialistSkill; title: string; priceText: string | null }[];
};

/**
 * Направления в кадре → булавки. Два направления с одинаковыми координатами у
 * одного человека схлопываются в одну метку: место одно, и рисовать его дважды
 * значило бы повторить сдвоенные булавки (CU, DN).
 */
export function pinsFromServices(rows: readonly ServiceCard[]): ServicePin[] {
  const out = new Map<string, ServicePin>();
  for (const s of rows) {
    if (!s.onMap || s.zoneLat === null || s.zoneLon === null || !s.owner.username) continue;
    const key = pinKey(s.owner.username, s.zoneLat, s.zoneLon);
    const entry = out.get(key);
    const item = { id: s.id, skill: s.skill, title: s.title, priceText: s.priceText };
    if (entry) {
      entry.services.push(item);
      entry.radiusKm = Math.max(entry.radiusKm, s.radiusKm);
      continue;
    }
    out.set(key, {
      key,
      username: s.owner.username,
      name: s.owner.displayName || s.owner.username,
      avatarUrl: s.owner.avatarUrl,
      lat: s.zoneLat,
      lon: s.zoneLon,
      radiusKm: s.radiusKm,
      services: [item],
    });
  }
  return [...out.values()];
}

/**
 * Направления в кадре карты. Отбор по кадру и статусу делает база, «свободен
 * сейчас» — чистое правило в поясе человека (приём `offerVisible` в BC).
 */
export async function readServicesInBbox(
  bbox: Bbox,
  now = new Date(),
  skill: SpecialistSkill | null = null,
): Promise<ServiceCard[]> {
  const rows = await prisma.specialistService.findMany({
    where: {
      status: "ACTIVE",
      onsite: true,
      availableNow: true,
      ...(skill ? { skill } : {}),
      zoneLat: { gte: bbox.minLat, lte: bbox.maxLat },
      zoneLon: { gte: bbox.minLon, lte: bbox.maxLon },
      user: { username: { not: null }, specialistProfile: { enabled: true } },
    },
    select: SERVICE_SELECT,
    take: MAP_SERVICE_LIMIT,
    orderBy: { updatedAt: "desc" },
  });
  if (rows.length === 0) return [];
  return hydrate(rows, now);
}

/** Сколько карточек на странице каталога. Больше человек всё равно не прочитает. */
export const SERVICE_DIRECTORY_LIMIT = 48;

export type ServiceDirectoryPage = {
  rows: ServiceCard[];
  total: number;
  truncated: boolean;
  /** Сколько направлений у каждой профессии — по ним и рисуются плитки отбора. */
  counts: Record<string, number>;
  totalAll: number;
};

/**
 * Каталог направлений (ТЗ: карточка в поиске и в навигаторе одна). Отбор — по
 * профессии направления, а не по набору человека: искали электрика, а не
 * «человека, который среди прочего электрик».
 */
export async function readServiceDirectory(
  skill: SpecialistSkill | null,
  now = new Date(),
): Promise<ServiceDirectoryPage> {
  const where = {
    status: "ACTIVE" as const,
    user: { username: { not: null }, specialistProfile: { enabled: true } },
  };
  const [rows, total, totalAll, grouped] = await Promise.all([
    prisma.specialistService.findMany({
      where: { ...where, ...(skill ? { skill } : {}) },
      select: SERVICE_SELECT,
      take: SERVICE_DIRECTORY_LIMIT,
      orderBy: { updatedAt: "desc" },
    }),
    prisma.specialistService.count({ where: { ...where, ...(skill ? { skill } : {}) } }),
    prisma.specialistService.count({ where }),
    prisma.specialistService.groupBy({ by: ["skill"], where, _count: { _all: true } }),
  ]);
  const counts: Record<string, number> = {};
  for (const g of grouped) {
    if (g._count._all > 0) counts[g.skill] = g._count._all;
  }
  return {
    rows: await hydrate(rows, now),
    total,
    truncated: total > rows.length,
    counts,
    totalAll,
  };
}

/** Общая досборка: хозяева и признаки занятости — одним запросом на выборку. */
async function hydrate(rows: readonly ServiceRow[], now: Date): Promise<ServiceCard[]> {
  const ids = [...new Set(rows.map((r) => r.userId))];
  const [users, busy] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids } }, select: OWNER_SELECT }),
    readBusyFlags(ids),
  ]);
  const owners = new Map(users.map((u) => [u.id, buildOwner(u)]));
  const cards: ServiceCard[] = [];
  for (const row of rows) {
    const owner = owners.get(row.userId);
    if (!owner || !owner.username) continue;
    cards.push(buildServiceCard(row, owner, now, busyOf(busy, row.userId)));
  }
  return orderServices(cards);
}
