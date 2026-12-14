/**
 * Предложения предприятий специалисту — чистые правила (слайс GG, ТЗ
 * универсального профиля § «Видимость для компаний и приглашения»).
 *
 * Чистый модуль: его читают серверные действия, оба кабинета, поиск нанимателя и
 * тест. Второй копии правил не заводим — в проекте это уже однажды расходилось
 * (список локалей, уборка AU).
 */

import { hasLink } from "@/lib/promos/rules";
import { isSpecialistSkill, type SpecialistSkill } from "@/lib/specialists/skills";

/** Управляющие знаки: текст уходит на экран другой стороны. */
const CONTROL_PROSE = /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/;

/**
 * Тип занятости, который человек объявляет интересным (ТЗ: «разовые заказы,
 * частичная, полная»). Реестр в коде, как профессии DB и виды заведения BN:
 * подпись каждому — строка перевода, и ключ вне набора не проходит разбор.
 */
export const EMPLOYMENT_KINDS = ["gig", "part", "full"] as const;
export type EmploymentKind = (typeof EMPLOYMENT_KINDS)[number];

export function isEmploymentKind(raw: unknown): raw is EmploymentKind {
  return typeof raw === "string" && (EMPLOYMENT_KINDS as readonly string[]).includes(raw);
}

/** Вид предложения — три, дословно по ТЗ. */
export const OFFER_KINDS = ["JOB", "GIG", "PARTNERSHIP"] as const;
export type OfferKind = (typeof OFFER_KINDS)[number];

export function isOfferKind(raw: unknown): raw is OfferKind {
  return typeof raw === "string" && (OFFER_KINDS as readonly string[]).includes(raw);
}

export type OfferStatus = "SENT" | "ACCEPTED" | "DECLINED";
export type OfferSide = "COMPANY" | "PERSON";
export type CvScopeValue = "FULL" | "NO_CONTACTS";

export function isCvScope(raw: unknown): raw is CvScopeValue {
  return raw === "FULL" || raw === "NO_CONTACTS";
}

/** Сообщение — то же окно, что у переписки с магазином (BQ): это публичная речь. */
export const OFFER_MESSAGE_MAX = 2000;
/** Города и страны: это предпочтения, а не анкета переезда. */
export const OFFER_AREAS_MAX = 12;
export const OFFER_CITY_MAX = 60;
/** Предложений в сутки на предприятие. Счёт до работы (приём BC). */
export const OFFERS_PER_DAY = 20;
/** Реплик на одну ветку: разговор о работе, а не лента. */
export const OFFER_MESSAGES_MAX = 200;
/** Причина жалобы и причина отказа — тот же порог, что у всех причин проекта. */
export const OFFER_REASON_MIN = 3;
export const OFFER_REASON_MAX = 400;

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

export type OpenToOffersInput = {
  openToOffers?: unknown;
  kinds?: unknown;
  serviceIds?: unknown;
  countries?: unknown;
  cities?: unknown;
};

export type OpenToOffersValues = {
  openToOffers: boolean;
  kinds: EmploymentKind[];
  serviceIds: string[];
  countries: string[];
  cities: string[];
};

export type OffersRefusal =
  | "city_invalid"
  | "country_invalid"
  | "too_many_areas"
  | "kind_required";

export type OpenToOffersParse =
  | { ok: true; values: OpenToOffersValues }
  | { ok: false; reason: OffersRefusal };

/**
 * Разбор переключателя. Пустой список направлений, стран и городов законен и
 * читается как «все»: требовать перечисления значило бы, что заведший первое
 * направление молча выпал из поиска. А вот **тип занятости** при включённом
 * переключателе обязателен: «я открыт, но не скажу к чему» ничего не сообщает
 * нанимателю, то есть это пустое обещание (правило BE).
 */
export function parseOpenToOffers(
  input: OpenToOffersInput,
  known: { serviceIds: string[]; isCountry: (code: string) => boolean },
): OpenToOffersParse {
  const openToOffers = input.openToOffers === true || input.openToOffers === "true";

  const kinds = EMPLOYMENT_KINDS.filter((k) =>
    (Array.isArray(input.kinds) ? input.kinds : []).includes(k),
  );
  if (openToOffers && kinds.length === 0) return { ok: false, reason: "kind_required" };

  // Чужой идентификатор направления — не отказ, а «не моё»: список приходит
  // галочками, и строка могла исчезнуть между открытием формы и сохранением.
  const serviceIds = (Array.isArray(input.serviceIds) ? input.serviceIds : [])
    .filter((id): id is string => typeof id === "string" && known.serviceIds.includes(id))
    .slice(0, 64);

  const rawCountries = (Array.isArray(input.countries) ? input.countries : []).map(str);
  const countries: string[] = [];
  for (const code of rawCountries) {
    if (!code) continue;
    const up = code.toUpperCase();
    if (!known.isCountry(up)) return { ok: false, reason: "country_invalid" };
    if (!countries.includes(up)) countries.push(up);
  }

  const cities: string[] = [];
  for (const raw of (Array.isArray(input.cities) ? input.cities : []).map(str)) {
    if (!raw) continue;
    if (raw.length > OFFER_CITY_MAX || CONTROL_PROSE.test(raw) || hasLink(raw)) {
      return { ok: false, reason: "city_invalid" };
    }
    if (!cities.some((c) => c.toLowerCase() === raw.toLowerCase())) cities.push(raw);
  }

  if (countries.length > OFFER_AREAS_MAX || cities.length > OFFER_AREAS_MAX) {
    return { ok: false, reason: "too_many_areas" };
  }

  return { ok: true, values: { openToOffers, kinds, serviceIds, countries, cities } };
}

export type OfferTextRefusal = "empty" | "too_long" | "has_link" | "bad_chars";

/**
 * Текст приглашения и реплики. **Ссылок нет вовсе** (правило BG): это холодное
 * обращение к человеку, которого предприятие не знает, а весть о нём шлём мы со
 * своего домена. Адрес предприятия стоит на его витрине, и переход один — туда.
 * Одно правило на приглашение и на реплики: два разных читались бы как
 * случайность.
 */
export function parseOfferText(raw: unknown): { ok: true; text: string } | { ok: false; reason: OfferTextRefusal } {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return { ok: false, reason: "empty" };
  if (text.length > OFFER_MESSAGE_MAX) return { ok: false, reason: "too_long" };
  if (CONTROL_PROSE.test(text)) return { ok: false, reason: "bad_chars" };
  if (hasLink(text)) return { ok: false, reason: "has_link" };
  return { ok: true, text };
}

/** Причина (отказ человека, жалоба): своими словами, не отпиской. */
export function parseOfferReason(raw: unknown): { ok: true; text: string } | { ok: false; reason: "reason_required" } {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (text.length < OFFER_REASON_MIN || text.length > OFFER_REASON_MAX || CONTROL_PROSE.test(text)) {
    return { ok: false, reason: "reason_required" };
  }
  return { ok: true, text };
}

/** Состояние пары «предприятие × человек» глазами правил. */
export type OfferState = {
  status: OfferStatus;
  blocked: boolean;
};

export type SendBlocker =
  | "not_open"
  | "blocked_by_person"
  | "already_open"
  | "daily_limit"
  | null;

/**
 * Можно ли написать предложение. Порядок проверок — порядок их силы: сперва
 * согласие человека (он мог выключить переключатель), потом его запрет этому
 * предприятию, потом уже наши потолки. Иначе отказ называл бы лимит там, где
 * дверь закрыта насовсем.
 */
export function sendBlocker(args: {
  personOpen: boolean;
  existing: OfferState | null;
  sentToday: number;
}): SendBlocker {
  if (!args.personOpen) return "not_open";
  if (args.existing?.blocked) return "blocked_by_person";
  // Ждущее и принятое предложение — это «разговор уже идёт»: второе означало бы
  // два рабочих чата с одним предприятием, и принятое переписать значило бы
  // стереть сам чат. Переписывается только отклонённое: повторная заявка после
  // отказа разрешена (прецеденты AY и EF).
  if (args.existing && args.existing.status !== "DECLINED") return "already_open";
  if (args.sentToday >= OFFERS_PER_DAY) return "daily_limit";
  return null;
}

/** Решает человек, и только пока предложение ждёт ответа. */
export function canDecide(state: OfferState): boolean {
  return state.status === "SENT";
}

/**
 * Писать в ветку вправе обе стороны, пока дверь не закрыта человеком.
 * Отклонённое предложение разговором не является: отказ — это его конец, и
 * дописывать в него нельзя ни той, ни другой стороне (правило BQ о закрытой
 * нитке). Принятое, наоборот, и есть рабочий чат.
 */
export function canReply(state: OfferState): boolean {
  if (state.blocked) return false;
  return state.status === "SENT" || state.status === "ACCEPTED";
}

/**
 * Открыто ли CV предприятию прямо сейчас. Отзыв действует тем же запросом:
 * право читается из базы на каждом чтении (правило AS об истёкшем праве).
 */
export function cvOpen(row: {
  cvScope: CvScopeValue | null;
  cvSentAt: Date | null;
  cvRevokedAt: Date | null;
}): CvScopeValue | null {
  if (!row.cvScope || !row.cvSentAt) return null;
  if (row.cvRevokedAt) return null;
  return row.cvScope;
}

/** Отбор поиска нанимателя. Выдуманный ключ — «без отбора» (правило DC). */
export type SearchFilter = {
  skill: SpecialistSkill | null;
  country: string | null;
  city: string | null;
  format: "onsite" | "atPlace" | "online" | null;
};

export function parseSearchFilter(raw: {
  skill?: string;
  country?: string;
  city?: string;
  format?: string;
}): SearchFilter {
  const country = str(raw.country).toUpperCase();
  const city = str(raw.city);
  return {
    skill: isSpecialistSkill(raw.skill) ? raw.skill : null,
    country: /^[A-Z]{2}$/.test(country) ? country : null,
    city: city && city.length <= OFFER_CITY_MAX ? city : null,
    format:
      raw.format === "onsite" || raw.format === "atPlace" || raw.format === "online"
        ? raw.format
        : null,
  };
}
