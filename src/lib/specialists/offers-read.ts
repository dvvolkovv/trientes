/**
 * Чтение предложений предприятий специалисту (слайс GG) и поиск нанимателя.
 *
 * Одна сборка строки на обе стороны: человек и предприятие видят один и тот же
 * разговор разными глазами, и вторая сборка разошлась бы с первой (урок BX).
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import {
  cvOpen,
  type CvScopeValue,
  type OfferKind,
  type OfferSide,
  type OfferStatus,
  type SearchFilter,
} from "@/lib/specialists/offers";
import { specialistDisplayName } from "@/lib/specialists/read";
import { isSpecialistSkill, type SpecialistSkill } from "@/lib/specialists/skills";
import {
  visibleProfile,
  withoutContacts,
  type PersonCard,
} from "@/lib/person/profile";

export type OfferMessageRow = {
  id: string;
  side: OfferSide;
  body: string;
  createdAt: Date;
  /** Имя автора видит только своя сторона: предприятие отвечает одним голосом. */
  authorName: string | null;
};

export type OfferRow = {
  id: string;
  kind: OfferKind;
  status: OfferStatus;
  message: string;
  blocked: boolean;
  reported: boolean;
  cv: CvScopeValue | null;
  createdAt: Date;
  decidedAt: Date | null;
  lastMessageAt: Date;
  unread: boolean;
  company: { id: string; name: string; logoUrl: string | null };
  person: { userId: string; username: string; displayName: string; avatarUrl: string | null };
  service: { id: string; title: string; skill: SpecialistSkill | null } | null;
};

const OFFER_SELECT = {
  id: true,
  kind: true,
  status: true,
  message: true,
  blocked: true,
  reportedAt: true,
  cvScope: true,
  cvSentAt: true,
  cvRevokedAt: true,
  createdAt: true,
  decidedAt: true,
  lastMessageAt: true,
  companyReadAt: true,
  personReadAt: true,
  company: { select: { id: true, displayName: true, logoUrl: true } },
  specialist: {
    select: { id: true, username: true, firstName: true, lastName: true, name: true, image: true },
  },
  service: { select: { id: true, title: true, skill: true } },
} as const;

type RawOffer = {
  id: string;
  kind: OfferKind;
  status: OfferStatus;
  message: string;
  blocked: boolean;
  reportedAt: Date | null;
  cvScope: CvScopeValue | null;
  cvSentAt: Date | null;
  cvRevokedAt: Date | null;
  createdAt: Date;
  decidedAt: Date | null;
  lastMessageAt: Date;
  companyReadAt: Date | null;
  personReadAt: Date | null;
  company: { id: string; displayName: string; logoUrl: string | null };
  specialist: {
    id: string;
    username: string | null;
    firstName: string | null;
    lastName: string | null;
    name: string | null;
    image: string | null;
  };
  service: { id: string; title: string; skill: string } | null;
};

function buildRow(raw: RawOffer, side: OfferSide): OfferRow {
  const readAt = side === "COMPANY" ? raw.companyReadAt : raw.personReadAt;
  return {
    id: raw.id,
    kind: raw.kind,
    status: raw.status,
    message: raw.message,
    blocked: raw.blocked,
    reported: raw.reportedAt !== null,
    cv: cvOpen(raw),
    createdAt: raw.createdAt,
    decidedAt: raw.decidedAt,
    lastMessageAt: raw.lastMessageAt,
    // Непрочитанное считается по стороне, а не по человеку: предприятие отвечает
    // одним голосом, и первый прочитавший гасит значок смене (решение AO/BQ).
    unread: !readAt || readAt.getTime() < raw.lastMessageAt.getTime(),
    company: { id: raw.company.id, name: raw.company.displayName, logoUrl: raw.company.logoUrl },
    person: {
      userId: raw.specialist.id,
      username: raw.specialist.username ?? "",
      displayName: specialistDisplayName(raw.specialist),
      avatarUrl: raw.specialist.image,
    },
    service: raw.service
      ? {
          id: raw.service.id,
          title: raw.service.title,
          skill: isSpecialistSkill(raw.service.skill) ? raw.service.skill : null,
        }
      : null,
  };
}

/** Предложения глазами человека. Снятое надзором предприятие не показываем. */
export async function readPersonOffers(userId: string): Promise<OfferRow[]> {
  const rows = await prisma.companyOffer.findMany({
    where: { specialistUserId: userId, company: PUBLIC_COMPANY },
    select: OFFER_SELECT,
    orderBy: { lastMessageAt: "desc" },
    take: 100,
  });
  return rows.map((r) => buildRow(r as RawOffer, "PERSON"));
}

export async function countPersonUnread(userId: string): Promise<number> {
  const rows = await readPersonOffers(userId);
  return rows.filter((r) => r.unread && r.status !== "DECLINED").length;
}

export type OfferView = {
  row: OfferRow;
  messages: OfferMessageRow[];
  /** Резюме, открытое предприятию: только у стороны предприятия и только живое. */
  cvCard: PersonCard | null;
};

async function loadMessages(offerId: string, side: OfferSide): Promise<OfferMessageRow[]> {
  const rows = await prisma.companyOfferMessage.findMany({
    where: { offerId },
    orderBy: { createdAt: "asc" },
    take: 400,
    select: {
      id: true,
      side: true,
      body: true,
      createdAt: true,
      author: { select: { firstName: true, lastName: true, name: true, username: true } },
    },
  });
  return rows.map((m) => ({
    id: m.id,
    side: m.side as OfferSide,
    body: m.body,
    createdAt: m.createdAt,
    // Имя сотрудника видит только его же сторона — человеку предприятие отвечает
    // одним голосом (правило BQ).
    authorName:
      m.side === side && m.author
        ? specialistDisplayName({
            firstName: m.author.firstName,
            lastName: m.author.lastName,
            name: m.author.name,
            username: m.author.username,
          })
        : null,
  }));
}

/** Резюме так, как его видит предприятие: уровень «компании» плюс выбор человека. */
async function loadCv(userId: string, scope: CvScopeValue | null): Promise<PersonCard | null> {
  if (!scope) return null;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      username: true,
      firstName: true,
      lastName: true,
      name: true,
      image: true,
      email: true,
      phone: true,
      personProfile: true,
    },
  });
  if (!user) return null;
  const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ") || user.name || null;
  const card = visibleProfile(user.personProfile, { ...user, name: fullName }, "company");
  return scope === "NO_CONTACTS" ? withoutContacts(card) : card;
}

export async function readPersonOffer(userId: string, id: string): Promise<OfferView | null> {
  const raw = await prisma.companyOffer.findFirst({
    where: { id, specialistUserId: userId, company: PUBLIC_COMPANY },
    select: OFFER_SELECT,
  });
  if (!raw) return null;
  const row = buildRow(raw as RawOffer, "PERSON");
  return { row, messages: await loadMessages(id, "PERSON"), cvCard: null };
}

/** Предложения предприятия. Чужих и снятых надзором тут нет по построению. */
export async function readCompanyOffers(companyId: string): Promise<OfferRow[]> {
  const rows = await prisma.companyOffer.findMany({
    where: { companyId },
    select: OFFER_SELECT,
    orderBy: { lastMessageAt: "desc" },
    take: 100,
  });
  return rows.map((r) => buildRow(r as RawOffer, "COMPANY"));
}

export async function readCompanyOffer(companyId: string, id: string): Promise<OfferView | null> {
  const raw = await prisma.companyOffer.findFirst({
    where: { id, companyId },
    select: OFFER_SELECT,
  });
  if (!raw) return null;
  const row = buildRow(raw as RawOffer, "COMPANY");
  return {
    row,
    messages: await loadMessages(id, "COMPANY"),
    cvCard: await loadCv(row.person.userId, row.cv),
  };
}

/** Сколько предложений предприятие отправило за сутки — счёт до работы (BC). */
export async function countOffersToday(companyId: string, now = new Date()): Promise<number> {
  const since = new Date(now.getTime() - 86_400_000);
  return prisma.companyOffer.count({ where: { companyId, createdAt: { gte: since } } });
}

export type OpenToOffersView = {
  openToOffers: boolean;
  kinds: string[];
  serviceIds: string[];
  countries: string[];
  cities: string[];
};

export async function readOpenToOffers(userId: string): Promise<OpenToOffersView> {
  const row = await prisma.specialistProfile.findUnique({
    where: { userId },
    select: {
      openToOffers: true,
      offerKinds: true,
      offerServiceIds: true,
      offerCountries: true,
      offerCities: true,
    },
  });
  return {
    openToOffers: row?.openToOffers ?? false,
    kinds: row?.offerKinds ?? [],
    serviceIds: row?.offerServiceIds ?? [],
    countries: row?.offerCountries ?? [],
    cities: row?.offerCities ?? [],
  };
}

export type SearchHit = {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  headline: string | null;
  city: string | null;
  countryCode: string | null;
  kinds: string[];
  /** Направления, которые человек открыл предложениям (пусто в наборе — все). */
  services: { id: string; title: string; skill: SpecialistSkill | null; status: string }[];
  /** Уже писали? Тогда карточка ведёт в разговор, а не в форму приглашения. */
  offerId: string | null;
  offerStatus: OfferStatus | null;
  blocked: boolean;
};

export const SEARCH_LIMIT = 40;

/**
 * Поиск специалистов для предприятия (ТЗ § «Поиск специалистов для компаний»).
 *
 * В выдачу попадают **только** открывшиеся: `enabled && openToOffers`. Отбор по
 * профессии и формату идёт по направлениям (GF), по стране и городу — по тому,
 * что человек сам назвал интересным; пустой список у него значит «все», поэтому
 * условие отбора — «названо это или не названо ничего».
 *
 * Рейтинга в отборе нет намеренно: у человека он бывает пустым (оценок не было
 * — правило BD), и «рейтинг от 4★» выбросил бы из выдачи всех новых мастеров.
 */
export async function searchSpecialists(
  companyId: string,
  filter: SearchFilter,
): Promise<{ rows: SearchHit[]; truncated: boolean }> {
  // Условие собирается явно, а не вычисляемым ключом: `{ [filter.format]: true }`
  // даёт тип «любая строка», и выборка теряет форму результата целиком (поймано
  // проверкой типов).
  const serviceWhere: Prisma.SpecialistServiceWhereInput = {
    status: { in: ["ACTIVE", "PAUSED"] },
    ...(filter.skill ? { skill: filter.skill } : {}),
    ...(filter.format === "onsite" ? { onsite: true } : {}),
    ...(filter.format === "atPlace" ? { atPlace: true } : {}),
    ...(filter.format === "online" ? { online: true } : {}),
  };

  const users = await prisma.user.findMany({
    where: {
      username: { not: null },
      specialistProfile: {
        enabled: true,
        openToOffers: true,
        ...(filter.country ? { OR: [{ offerCountries: { isEmpty: true } }, { offerCountries: { has: filter.country } }] } : {}),
      },
      // Профиль без единого подходящего направления в выдаче бесполезен:
      // предприятию нечего заказать, а человеку нечего предложить.
      specialistServices: { some: serviceWhere },
    },
    select: {
      id: true,
      username: true,
      firstName: true,
      lastName: true,
      name: true,
      image: true,
      personProfile: { select: { city: true, countryCode: true, visibility: true } },
      specialistProfile: {
        select: { headline: true, offerKinds: true, offerServiceIds: true, offerCities: true },
      },
      specialistServices: {
        where: serviceWhere,
        select: { id: true, title: true, skill: true, status: true },
        orderBy: { createdAt: "asc" },
      },
    },
    take: SEARCH_LIMIT + 1,
    orderBy: { createdAt: "desc" },
  });

  const city = filter.city?.toLowerCase() ?? null;
  const picked = users.filter((u) => {
    if (!city) return true;
    const names = u.specialistProfile?.offerCities ?? [];
    return names.length === 0 || names.some((c) => c.toLowerCase().includes(city));
  });

  const ids = picked.map((u) => u.id);
  const offers = ids.length
    ? await prisma.companyOffer.findMany({
        where: { companyId, specialistUserId: { in: ids } },
        select: { id: true, specialistUserId: true, status: true, blocked: true },
      })
    : [];
  const byUser = new Map(offers.map((o) => [o.specialistUserId, o]));

  const rows: SearchHit[] = picked.slice(0, SEARCH_LIMIT).map((u) => {
    const chosen = u.specialistProfile?.offerServiceIds ?? [];
    const services = u.specialistServices
      .filter((s) => chosen.length === 0 || chosen.includes(s.id))
      .map((s) => ({
        id: s.id,
        title: s.title,
        skill: isSpecialistSkill(s.skill) ? s.skill : null,
        status: s.status as string,
      }));
    const offer = byUser.get(u.id) ?? null;
    // Город человека на карточке выдачи — только если он открыт уровню
    // «компании» (правило GD): поиск не обходит видимость полей.
    const card = visibleProfile(u.personProfile, { username: u.username }, "company");
    return {
      userId: u.id,
      username: u.username ?? "",
      displayName: specialistDisplayName(u),
      avatarUrl: u.image,
      headline: u.specialistProfile?.headline ?? null,
      city: card.city,
      countryCode: card.countryCode,
      kinds: u.specialistProfile?.offerKinds ?? [],
      services,
      offerId: offer?.id ?? null,
      offerStatus: (offer?.status as OfferStatus | undefined) ?? null,
      blocked: offer?.blocked ?? false,
    };
  });

  // Человек, у которого ни одно направление не попало в его же набор, в выдаче
  // бесполезен: предприятию нечего заказать (правило BI).
  const withServices = rows.filter((r) => r.services.length > 0);
  return { rows: withServices, truncated: picked.length > SEARCH_LIMIT };
}
