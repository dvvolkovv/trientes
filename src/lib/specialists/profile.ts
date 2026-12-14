/**
 * Правила профиля специалиста (слайс DB, перестроен в GF): разбор ввода и
 * состояние «свободен сейчас».
 *
 * С слайса GF профиль отвечает за человека целиком — слова о себе, часовой пояс
 * и выключатель, — а профессия, цена, зона, радиус и график принадлежат
 * направлению (`services.ts`). Прежние колонки профиля остались следом переезда
 * и больше не читаются: граница закреплена тестом по исходникам.
 *
 * Чистый модуль: его читают серверное действие, публичная страница, фид карты и
 * тест. Второй копии правил не заводим — в проекте это уже однажды расходилось
 * (список локалей, уборка AU).
 */

import { hasLink } from "@/lib/promos/rules";
import { isKnownTimezone, canonicalTimezone } from "@/lib/timezones";
import { onDutyNow, type Availability } from "@/lib/specialists/availability";

/** Управляющие знаки: текст уходит на публичную страницу. */
const CONTROL = /[\u0000-\u001f\u007f]/;
/** Те же знаки, но перевод строки разрешён — у рассказа о себе есть абзацы. */
const CONTROL_PROSE = /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/;

export const HEADLINE_MAX = 90;
export const ABOUT_MAX = 1200;
/**
 * Подпись места и радиус зоны: сами значения принадлежат направлению (GF) и
 * объявлению частного лица (DN), а правило — одно на проект: это одно и то же
 * расстояние по земле и одна и та же строка места.
 */
export const ZONE_LABEL_MAX = 120;
export const RADIUS_MIN = 1;
export const RADIUS_MAX = 25;

export type ProfileInput = {
  headline?: unknown;
  about?: unknown;
  timezone?: unknown;
};

export type ProfileValues = {
  headline: string | null;
  about: string | null;
  timezone: string | null;
};

export type ProfileRefusal =
  | "headline_too_long"
  | "about_too_long"
  | "text_has_link"
  | "bad_chars"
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

/**
 * Разбор формы профиля. Пустые поля — это пустые поля, а не ноль: профиль
 * заполняется по частям. Включение требует одного — пояса (`enableBlocker`).
 */
export function parseProfileInput(input: ProfileInput): ProfileParse {
  const headline = text(input.headline, HEADLINE_MAX);
  if (!headline.ok) {
    return { ok: false, reason: headline.reason === "too_long" ? "headline_too_long" : "bad_chars" };
  }
  const about = text(input.about, ABOUT_MAX, true);
  if (!about.ok) {
    return { ok: false, reason: about.reason === "too_long" ? "about_too_long" : "bad_chars" };
  }

  // Ссылок в тексте профиля нет вовсе (правило BG и BY): страница публичная, а
  // регистрация открытая, и свободная ссылка в ней — ферма ссылок, а не карточка
  // мастера. Рассказ о себе от этого не беднеет: связь идёт перепиской.
  for (const value of [headline.value, about.value]) {
    if (value && hasLink(value)) return { ok: false, reason: "text_has_link" };
  }

  let timezone: string | null = null;
  if (typeof input.timezone === "string" && input.timezone.trim() !== "") {
    const tz = canonicalTimezone(input.timezone.trim());
    if (!tz || !isKnownTimezone(tz)) return { ok: false, reason: "timezone_unknown" };
    timezone = tz;
  }

  return { ok: true, values: { headline: headline.value, about: about.value, timezone } };
}

export type EnableBlocker = "timezone_required" | null;

/**
 * Почему профиль нельзя включить.
 *
 * С слайса GF у профиля осталось **одно** требование — часовой пояс: по нему
 * считается «свободен сейчас» у каждого направления, и без него человек не на
 * карте, а в состоянии «не знаю» (правило BN). Профессия, зона, график и цена
 * переехали в направление, и спрашивать их у профиля значило бы спрашивать
 * дважды; включённый профиль без направлений законен — он витрина человека, а
 * на карту выводит направление.
 */
export function enableBlocker(v: { timezone: string | null }): EnableBlocker {
  if (!v.timezone) return "timezone_required";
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
