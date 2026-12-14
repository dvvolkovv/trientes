/**
 * Правила направления услуг (слайс GF, ТЗ § «Направления»).
 *
 * Чистый модуль: его читают серверные действия, кабинет, публичная карточка,
 * фид карты, каталог и тест. Второй копии правил не заводим — в проекте это уже
 * однажды расходилось (список локалей, уборка AU).
 */

import { hasLink } from "@/lib/promos/rules";
import {
  availabilityEmpty,
  parseAvailability,
  type Availability,
} from "@/lib/specialists/availability";
import { isSpecialistSkill, type SpecialistSkill } from "@/lib/specialists/skills";
import { RADIUS_MAX, RADIUS_MIN, ZONE_LABEL_MAX, type DutyState } from "@/lib/specialists/profile";

/** Управляющие знаки: текст уходит на публичную страницу. */
const CONTROL = /[\u0000-\u001f\u007f]/;
/** Те же знаки, но перевод строки разрешён — у рассказа есть абзацы. */
const CONTROL_PROSE = /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/;

export const TITLE_MAX = 80;
export const SERVICE_ABOUT_MAX = 1200;
export const SERVICE_PRICE_MAX = 120;
/** Подпись места — то же правило, что у объявления частного лица: одна строка. */
export const SERVICE_ZONE_LABEL_MAX = ZONE_LABEL_MAX;

/**
 * Сколько направлений разом. ТЗ говорит «сколько угодно», но потолок — сторож, а
 * не норма: двенадцать карточек человек ещё прочитает, а сотня означает либо
 * ошибку ввода, либо «починю всё», то есть ничего.
 */
export const MAX_SERVICES = 12;

export type ServiceStatus = "ACTIVE" | "PAUSED" | "HIDDEN";

export const SERVICE_STATUSES: readonly ServiceStatus[] = ["ACTIVE", "PAUSED", "HIDDEN"];

export function isServiceStatus(raw: unknown): raw is ServiceStatus {
  return typeof raw === "string" && (SERVICE_STATUSES as readonly string[]).includes(raw);
}

/** Статус, при котором карточка видна снаружи вовсе. */
export function servicePublic(status: ServiceStatus): boolean {
  return status === "ACTIVE" || status === "PAUSED";
}

/** Статус, при котором направление можно заказать и видно на карте. */
export function serviceOpen(status: ServiceStatus): boolean {
  return status === "ACTIVE";
}

export type ServiceInput = {
  skill?: unknown;
  title?: unknown;
  about?: unknown;
  priceText?: unknown;
  onsite?: unknown;
  atPlace?: unknown;
  online?: unknown;
  zoneLat?: unknown;
  zoneLon?: unknown;
  zoneLabel?: unknown;
  radiusKm?: unknown;
  availability?: unknown;
  availableNow?: unknown;
  asSelf?: unknown;
  companyIds?: unknown;
};

export type ServiceValues = {
  skill: SpecialistSkill;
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
  asSelf: boolean;
  companyIds: string[];
};

export type ServiceRefusal =
  | "skill_invalid"
  | "title_required"
  | "title_too_long"
  | "about_too_long"
  | "price_too_long"
  | "zone_label_too_long"
  | "text_has_link"
  | "bad_chars"
  | "zone_invalid"
  | "radius_invalid"
  | "format_required"
  | "acting_required"
  | "company_not_allowed"
  | "too_many";

export type ServiceParse =
  | { ok: true; values: ServiceValues }
  | { ok: false; reason: ServiceRefusal };

type TextResult = { ok: true; value: string | null } | { ok: false; reason: "bad_chars" | "too_long" };

function text(raw: unknown, max: number, prose = false): TextResult {
  if (typeof raw !== "string") return { ok: true, value: null };
  const value = prose ? raw.trim() : raw.trim().replace(/\s+/g, " ");
  if (value === "") return { ok: true, value: null };
  if ((prose ? CONTROL_PROSE : CONTROL).test(value)) return { ok: false, reason: "bad_chars" };
  if (value.length > max) return { ok: false, reason: "too_long" };
  return { ok: true, value };
}

function coord(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number.parseFloat(String(raw).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

function flag(raw: unknown): boolean {
  return raw === true || raw === "true" || raw === "on";
}

/**
 * Разбор формы направления.
 *
 * Пустые поля — пустые поля, а не отказ: направление заполняется по частям, и
 * требовать полноты от черновика незачем — её требует **публикация**
 * (`publishBlocker`). Разбор отвергает только то, что неправдой быть не может:
 * выдуманную профессию, ссылку в тексте, половину координаты, чужое предприятие.
 *
 * `allowedCompanies` — предприятия, у которых стоит отметка «может принимать
 * заказы от имени компании» (два согласия DD). Чужое отвергается **вслух**, а не
 * выбрасывается молча: иначе человек сохранил бы режим, которого у него нет, и
 * не узнал об этом (правило BK).
 */
export function parseServiceInput(
  input: ServiceInput,
  allowedCompanies: readonly string[],
): ServiceParse {
  if (!isSpecialistSkill(input.skill)) return { ok: false, reason: "skill_invalid" };

  const title = text(input.title, TITLE_MAX);
  if (!title.ok) return { ok: false, reason: title.reason === "too_long" ? "title_too_long" : "bad_chars" };
  const about = text(input.about, SERVICE_ABOUT_MAX, true);
  if (!about.ok) return { ok: false, reason: about.reason === "too_long" ? "about_too_long" : "bad_chars" };
  const price = text(input.priceText, SERVICE_PRICE_MAX);
  if (!price.ok) return { ok: false, reason: price.reason === "too_long" ? "price_too_long" : "bad_chars" };
  const label = text(input.zoneLabel, SERVICE_ZONE_LABEL_MAX);
  if (!label.ok) {
    return { ok: false, reason: label.reason === "too_long" ? "zone_label_too_long" : "bad_chars" };
  }

  // Ссылок в тексте нет вовсе (правило BG, дословно решение DB): страница
  // публичная, регистрация открытая, и свободная ссылка — ферма ссылок.
  for (const value of [title.value, about.value, price.value, label.value]) {
    if (value && hasLink(value)) return { ok: false, reason: "text_has_link" };
  }

  const lat = coord(input.zoneLat);
  const lon = coord(input.zoneLon);
  const bothGiven = lat !== null && lon !== null;
  if (bothGiven) {
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return { ok: false, reason: "zone_invalid" };
    // (0,0) — незаполненная форма, а не Атлантика (правило точки предприятия).
    if (Math.abs(lat) < 1e-7 && Math.abs(lon) < 1e-7) return { ok: false, reason: "zone_invalid" };
  } else if (lat !== null || lon !== null) {
    // Одна половина координаты местом не является.
    return { ok: false, reason: "zone_invalid" };
  }

  const radiusRaw = coord(input.radiusKm);
  const radiusKm = radiusRaw === null ? 5 : Math.round(radiusRaw);
  if (radiusKm < RADIUS_MIN || radiusKm > RADIUS_MAX) return { ok: false, reason: "radius_invalid" };

  const given = Array.isArray(input.companyIds) ? input.companyIds : [];
  const companyIds: string[] = [];
  for (const raw of given) {
    if (typeof raw !== "string" || raw === "") continue;
    if (!allowedCompanies.includes(raw)) return { ok: false, reason: "company_not_allowed" };
    if (!companyIds.includes(raw)) companyIds.push(raw);
  }

  return {
    ok: true,
    values: {
      skill: input.skill,
      title: title.value ?? "",
      about: about.value,
      priceText: price.value,
      onsite: flag(input.onsite),
      atPlace: flag(input.atPlace),
      online: flag(input.online),
      zoneLat: bothGiven ? lat : null,
      zoneLon: bothGiven ? lon : null,
      zoneLabel: label.value,
      radiusKm,
      availability: parseAvailability(input.availability),
      availableNow: input.availableNow !== false && input.availableNow !== "false",
      asSelf: input.asSelf !== false && input.asSelf !== "false",
      companyIds,
    },
  };
}

export type PublishBlocker =
  | "title_required"
  | "format_required"
  | "zone_required"
  | "hours_empty"
  | "acting_required"
  | null;

/**
 * Почему направление нельзя опубликовать. Опубликованное направление — обещание
 * «я это делаю», и обещание без названия, без формата, без графика или без
 * исполнителя — обещание ни о чём. Отказ говорит, чего не хватает, а не гасит
 * кнопку молча (правило BG).
 *
 * Зона требуется **только там, где есть место**: у онлайн-занятия его нет вовсе,
 * и просить координату у того, кто ведёт урок по видеосвязи, значило бы просить
 * выдумку.
 */
export function publishBlocker(v: {
  title: string;
  onsite: boolean;
  atPlace: boolean;
  online: boolean;
  zoneLat: number | null;
  zoneLon: number | null;
  availability: Availability;
  asSelf: boolean;
  companyIds: readonly string[];
}): PublishBlocker {
  if (v.title.trim() === "") return "title_required";
  if (!v.onsite && !v.atPlace && !v.online) return "format_required";
  if ((v.onsite || v.atPlace) && (v.zoneLat === null || v.zoneLon === null)) return "zone_required";
  if (availabilityEmpty(v.availability)) return "hours_empty";
  if (!v.asSelf && v.companyIds.length === 0) return "acting_required";
  return null;
}

/**
 * Видно ли направление на карте. Условий четыре, и каждое чьё-то решение:
 * профиль включён (человек целиком), статус `ACTIVE` (он же, по этому
 * направлению), место задано (иначе булавке негде стоять) и он сейчас свободен.
 *
 * Онлайн без выезда на карту не идёт: соседу, который смотрит на кадр своего
 * района, показывать там нечего.
 */
export function serviceVisibleOnMap(s: {
  profileEnabled: boolean;
  status: ServiceStatus;
  onsite: boolean;
  zoneLat: number | null;
  zoneLon: number | null;
  duty: DutyState;
}): boolean {
  if (!s.profileEnabled) return false;
  if (!serviceOpen(s.status)) return false;
  if (!s.onsite) return false;
  if (s.zoneLat === null || s.zoneLon === null) return false;
  return s.duty === "free";
}

/**
 * Ключ булавки: человек и его место. Два направления с одинаковыми координатами
 * у одного человека — одна точка выезда, и рисовать их двумя метками значило бы
 * повторить сдвоенные булавки, которые проект уже убирал дважды (CU, DN).
 *
 * Координаты огрубляются до пяти знаков (≈1 м): «то же место» у человека — это
 * та же метка, а не совпадение до микрометра.
 */
export function pinKey(username: string, lat: number, lon: number): string {
  return `${username}@${lat.toFixed(5)},${lon.toFixed(5)}`;
}

/**
 * Порядок направлений: сперва свободные сейчас, потом остальные открытые, потом
 * пауза, потом черновики. Внутри группы — порядок, в каком пришли из базы
 * (она отдаёт по времени заведения), иначе одна и та же выборка показывалась бы
 * каждый раз по-своему (приём `orderDirectory` в DC).
 */
export function orderServices<T extends { status: ServiceStatus; duty: DutyState }>(
  rows: readonly T[],
): T[] {
  const rank = (r: T) => {
    if (r.status === "HIDDEN") return 3;
    if (r.status === "PAUSED") return 2;
    return r.duty === "free" ? 0 : 1;
  };
  return rows
    .map((row, i) => ({ row, i }))
    .sort((a, b) => rank(a.row) - rank(b.row) || a.i - b.i)
    .map((x) => x.row);
}
