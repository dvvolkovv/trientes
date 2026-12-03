/**
 * Правила профиля специалиста (слайс DB): разбор ввода и видимость.
 *
 * Чистый модуль: его читают серверное действие, публичная страница, фид карты и
 * тест. Второй копии правил не заводим — в проекте это уже однажды расходилось
 * (список локалей, уборка AU).
 */

import { hasLink } from "@/lib/promos/rules";
import { isKnownTimezone, canonicalTimezone } from "@/lib/timezones";
import {
  availabilityEmpty,
  onDutyNow,
  parseAvailability,
  type Availability,
} from "@/lib/specialists/availability";
import { normalizeSkills, type SpecialistSkill } from "@/lib/specialists/skills";

/** Управляющие знаки: текст уходит на публичную страницу. */
const CONTROL = /[\u0000-\u001f\u007f]/;
/** Те же знаки, но перевод строки разрешён — у рассказа о себе есть абзацы. */
const CONTROL_PROSE = /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/;

export const HEADLINE_MAX = 90;
export const ABOUT_MAX = 1200;
export const PRICE_MAX = 120;
export const ZONE_LABEL_MAX = 120;
export const RADIUS_MIN = 1;
export const RADIUS_MAX = 25;

export type ProfileInput = {
  skills?: unknown;
  headline?: unknown;
  about?: unknown;
  priceText?: unknown;
  zoneLat?: unknown;
  zoneLon?: unknown;
  zoneLabel?: unknown;
  radiusKm?: unknown;
  timezone?: unknown;
  availability?: unknown;
  availableNow?: unknown;
};

export type ProfileValues = {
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
  availableNow: boolean;
};

export type ProfileRefusal =
  | "headline_too_long"
  | "about_too_long"
  | "price_too_long"
  | "zone_label_too_long"
  | "text_has_link"
  | "bad_chars"
  | "zone_invalid"
  | "radius_invalid"
  | "timezone_unknown";

export type ProfileParse =
  | { ok: true; values: ProfileValues }
  | { ok: false; reason: ProfileRefusal };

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

/**
 * Разбор формы. Пустые поля — это пустые поля, а не ноль: профиль заполняется по
 * частям, и отказывать за незаполненный прайс незачем. Включение, наоборот,
 * требует полноты — см. `enableBlocker`.
 */
export function parseProfileInput(input: ProfileInput): ProfileParse {
  const skills = normalizeSkills(input.skills);

  const headline = text(input.headline, HEADLINE_MAX);
  if (!headline.ok) {
    return { ok: false, reason: headline.reason === "too_long" ? "headline_too_long" : "bad_chars" };
  }
  const about = text(input.about, ABOUT_MAX, true);
  if (!about.ok) {
    return { ok: false, reason: about.reason === "too_long" ? "about_too_long" : "bad_chars" };
  }
  const price = text(input.priceText, PRICE_MAX);
  if (!price.ok) {
    return { ok: false, reason: price.reason === "too_long" ? "price_too_long" : "bad_chars" };
  }
  const label = text(input.zoneLabel, ZONE_LABEL_MAX);
  if (!label.ok) {
    return { ok: false, reason: label.reason === "too_long" ? "zone_label_too_long" : "bad_chars" };
  }

  // Ссылок в тексте профиля нет вовсе (правило BG и BY): страница публичная, а
  // регистрация открытая, и свободная ссылка в ней — ферма ссылок, а не карточка
  // мастера. Рассказ о себе от этого не беднеет: связь идёт перепиской.
  for (const value of [headline.value, about.value, price.value, label.value]) {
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

  let timezone: string | null = null;
  if (typeof input.timezone === "string" && input.timezone.trim() !== "") {
    const tz = canonicalTimezone(input.timezone.trim());
    if (!tz || !isKnownTimezone(tz)) return { ok: false, reason: "timezone_unknown" };
    timezone = tz;
  }

  return {
    ok: true,
    values: {
      skills,
      headline: headline.value,
      about: about.value,
      priceText: price.value,
      zoneLat: bothGiven ? lat : null,
      zoneLon: bothGiven ? lon : null,
      zoneLabel: label.value,
      radiusKm,
      timezone,
      availability: parseAvailability(input.availability),
      availableNow: input.availableNow !== false && input.availableNow !== "false",
    },
  };
}

export type EnableBlocker =
  | "skills_required"
  | "zone_required"
  | "timezone_required"
  | "hours_empty"
  | null;

/**
 * Почему профиль нельзя включить. Включённый профиль — обещание соседям «я тут
 * работаю», и обещание без профессии, без зоны и без графика — обещание ни о чём.
 * Отказ говорит, чего не хватает, а не гасит кнопку молча (правило BG).
 */
export function enableBlocker(v: {
  skills: readonly string[];
  zoneLat: number | null;
  zoneLon: number | null;
  timezone: string | null;
  availability: Availability;
}): EnableBlocker {
  if (v.skills.length === 0) return "skills_required";
  if (v.zoneLat === null || v.zoneLon === null) return "zone_required";
  if (!v.timezone) return "timezone_required";
  if (availabilityEmpty(v.availability)) return "hours_empty";
  return null;
}

export type DutyState = "free" | "busy" | "off_schedule" | "unknown";

/**
 * Состояние специалиста сейчас. Четыре, а не два: «занят» (сам снял выключатель)
 * и «вне графика» — разные вещи для заказчика, а без пояса мы не знаем ни того,
 * ни другого и говорим это прямо.
 */
export function dutyState(
  p: {
    availableNow: boolean;
    timezone: string | null;
    availability: Availability;
    /**
     * Взял задачу своего предприятия (слайс DD, ТЗ: «при назначении на
     * внутреннюю задачу компании сотрудник автоматически скрывается»). Наружу
     * причина не называется — заказчик видит обычное «Занят», внутренние дела
     * предприятия его не касаются.
     */
    busyInternal?: boolean;
    /**
     * Взял заказ услуги (слайс DE): активный заказ — та же работа, что внутренняя
     * задача. Поле своё, а не переиспользованное `busyInternal`: две причины
     * занятости не одно и то же, даже если наружу обе выглядят как «Занят».
     */
    busyOrder?: boolean;
  },
  now: Date,
): DutyState {
  if (p.busyInternal || p.busyOrder) return "busy";
  if (!p.availableNow) return "busy";
  const onDuty = onDutyNow(p.availability, p.timezone, now);
  if (onDuty === null) return "unknown";
  return onDuty ? "free" : "off_schedule";
}

/**
 * Видно ли специалиста на карте. Три условия разом (ТЗ: «видимость зависит от
 * статуса и графика»): профиль включён, зона задана и он сейчас свободен.
 * Карточка при этом открыта по ссылке и у занятого — иначе ссылка, которую сосед
 * сохранил, умирала бы на каждый его рабочий день.
 */
export function visibleOnMap(
  p: {
    enabled: boolean;
    zoneLat: number | null;
    zoneLon: number | null;
    availableNow: boolean;
    timezone: string | null;
    availability: Availability;
    busyInternal?: boolean;
    busyOrder?: boolean;
  },
  now: Date,
): boolean {
  if (!p.enabled) return false;
  if (p.zoneLat === null || p.zoneLon === null) return false;
  return dutyState(p, now) === "free";
}
