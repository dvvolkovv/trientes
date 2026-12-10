/**
 * Абонемент — чистые правила, без Prisma. Спека
 * `docs/superpowers/specs/2026-12-04-wpp-pass-activation-card-design.md` (слайс DJ).
 *
 * Здесь живут вопросы, на которые обязан отвечать один и тот же код у экрана и у
 * действия: годен ли абонемент сейчас, можно ли его активировать, можно ли списать
 * посещение и что показывать на карточке. Вторая копия правила в браузере разошлась бы
 * с первой (прецеденты `canTransition` в BF и `bookingAllowed` в DI).
 */
import { intlLocale } from "@/lib/locales";


/** Посещений в абонементе: больше — почти наверняка набрали лишний ноль. */
export const MAX_PASS_VISITS = 1000;
/** Срок действия: пять лет — предел, за которым обязательство перестаёт быть обещанием. */
export const MAX_PASS_VALID_DAYS = 1825;
/** Год на активацию: бессрочный код держал бы обязательство продавца вечно. */
export const ACTIVATION_DAYS = 365;
/** Выпуск за раз рукой продавца: пачка больше — это касса, а не подарок. */
export const MAX_ISSUE_BATCH = 20;
/**
 * Абонементов по одной строке чека. Количество в строке — число абонементов (продали три
 * — выпускаем три), но дробное количество у абонемента смысла не имеет, а сотня в одной
 * строке — почти наверняка опечатка кассира.
 */
export const MAX_PASSES_PER_SALE_LINE = 20;
/** Абонементов в сутки на предприятие: счёт до работы (приём `DAILY_MOVEMENTS` в BC). */
export const DAILY_PASSES = 200;
/** Порог причины во всём проекте: три знака. */
export const MIN_REASON = 3;
/**
 * Повторное нажатие «отметить посещение» в этом окне отвергается словами, а не молча:
 * двойное списание у входа — самая частая ошибка руки.
 */
export const DOUBLE_MARK_MINUTES = 10;
/** Живых абонементов одного предприятия на человека: защита от «набрал сто кодов». */
export const MAX_HOLDER_ACTIVE = 20;

const DAY_MS = 86_400_000;

/**
 * Причины автоматической отмены посещения: запись сняли, занятие снял продавец. В базе
 * это **коды** (строка неизменяема и одна на все языки), а на экране — перевод.
 */
export const AUTO_REVERT_REASONS = ["booking_cancelled", "slot_cancelled"] as const;
export type AutoRevertReason = (typeof AUTO_REVERT_REASONS)[number];

export type PassStatusRaw = "ISSUED" | "ACTIVE" | "CANCELLED";

/**
 * Состояние абонемента для человека. `EXPIRED` и `USED_UP` **не хранятся** в базе: они
 * следуют из срока и остатка, и колонка под них потребовала бы держать её в согласии с
 * числами руками (прецеденты `passportLevel` в DG и `offerVisible` в BC).
 */
export type PassState = "ISSUED" | "ACTIVE" | "EXPIRED" | "USED_UP" | "CANCELLED";

export type PassView = {
  status: PassStatusRaw;
  totalVisits: number | null;
  usedVisits: number;
  expiresAt: Date | null;
  activationExpiresAt: Date;
};

/** Безлимит — это `totalVisits = null`, а не ноль: ноль значил бы «посещений не осталось». */
export function isUnlimited(pass: Pick<PassView, "totalVisits">): boolean {
  return pass.totalVisits === null;
}

/** Остаток посещений; у безлимита остатка нет вовсе, и печатать ноль было бы ложью. */
export function visitsLeft(pass: Pick<PassView, "totalVisits" | "usedVisits">): number | null {
  if (pass.totalVisits === null) return null;
  return Math.max(0, pass.totalVisits - pass.usedVisits);
}

export function passState(pass: PassView, now: Date = new Date()): PassState {
  if (pass.status === "CANCELLED") return "CANCELLED";
  if (pass.status === "ISSUED") {
    // Истёкший код активации — это тот же «просрочен», и говорить о нём надо так же.
    return pass.activationExpiresAt.getTime() <= now.getTime() ? "EXPIRED" : "ISSUED";
  }
  if (pass.expiresAt && pass.expiresAt.getTime() <= now.getTime()) return "EXPIRED";
  const left = visitsLeft(pass);
  if (left !== null && left <= 0) return "USED_UP";
  return "ACTIVE";
}

/** Можно ли сейчас списать посещение — один ответ на оба пути списания. */
export function passUsable(pass: PassView, now: Date = new Date()): boolean {
  return passState(pass, now) === "ACTIVE";
}

export type ActivateReason =
  | "not_found"
  | "already_activated"
  | "cancelled"
  | "activation_expired"
  | "too_many";

export function activationAllowed(
  pass: PassView,
  input: { now: Date; holderActive: number },
): { ok: true } | { ok: false; reason: ActivateReason } {
  if (pass.status === "CANCELLED") return { ok: false, reason: "cancelled" };
  if (pass.status === "ACTIVE") return { ok: false, reason: "already_activated" };
  if (pass.activationExpiresAt.getTime() <= input.now.getTime()) {
    return { ok: false, reason: "activation_expired" };
  }
  if (input.holderActive >= MAX_HOLDER_ACTIVE) return { ok: false, reason: "too_many" };
  return { ok: true };
}

/** Срок действия ставится **при активации**: считай с продажи — и у подарка украдена треть. */
export function expiryFromActivation(validDays: number | null, now: Date): Date | null {
  if (validDays === null) return null;
  return new Date(now.getTime() + validDays * DAY_MS);
}

export function activationExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + ACTIVATION_DAYS * DAY_MS);
}

export type MarkReason =
  | "not_active"
  | "expired"
  | "used_up"
  | "cancelled"
  | "not_activated"
  | "too_soon"
  | "wrong_product";

export type MarkInput = {
  now: Date;
  /** Когда по этому абонементу отметили посещение в прошлый раз (не отменённое). */
  lastVisitAt: Date | null;
  /** Паспорт занятия, за которое списываем; пусто — списание у входа без занятия. */
  productId?: string | null;
  /** Сужение абонемента до одного паспорта занятия. */
  appliesToProductId: string | null;
};

/**
 * Можно ли списать посещение. Отказ по состоянию называется **своим словом**: «истёк» и
 * «исчерпан» — разные вести человеку у стойки (правило BG о погасшей кнопке).
 */
export function markAllowed(pass: PassView, input: MarkInput): { ok: true } | { ok: false; reason: MarkReason } {
  const state = passState(pass, input.now);
  if (state === "CANCELLED") return { ok: false, reason: "cancelled" };
  if (state === "ISSUED") return { ok: false, reason: "not_activated" };
  if (state === "EXPIRED") return { ok: false, reason: "expired" };
  if (state === "USED_UP") return { ok: false, reason: "used_up" };
  if (
    input.appliesToProductId &&
    input.productId &&
    input.appliesToProductId !== input.productId
  ) {
    return { ok: false, reason: "wrong_product" };
  }
  if (input.lastVisitAt) {
    const minutes = (input.now.getTime() - input.lastVisitAt.getTime()) / 60_000;
    if (minutes >= 0 && minutes < DOUBLE_MARK_MINUTES) return { ok: false, reason: "too_soon" };
  }
  return { ok: true };
}

export type IssueInput = {
  visits: string;
  validDays: string;
  email: string;
  name: string;
  count: string;
};

export type IssueReason =
  | "visits_invalid"
  | "valid_days_invalid"
  | "email_invalid"
  | "count_invalid"
  | "name_too_long"
  | "daily_limit";

export type IssueValue = {
  totalVisits: number | null;
  validDays: number | null;
  email: string | null;
  name: string | null;
  count: number;
};

const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
const MAX_NAME = 120;

/** Пустое поле числа — это «не ограничено», а не ноль (правило `levelFor(null)` в BD). */
export function parseOptionalCount(raw: string, max: number): number | null | "bad" {
  const text = raw.trim();
  if (!text) return null;
  if (!/^\d{1,6}$/.test(text)) return "bad";
  const n = Number(text);
  if (n < 1 || n > max) return "bad";
  return n;
}

export function validateIssue(
  input: IssueInput,
  ctx: { issuedToday: number },
): { ok: true; value: IssueValue } | { ok: false; reason: IssueReason } {
  const visits = parseOptionalCount(input.visits, MAX_PASS_VISITS);
  if (visits === "bad") return { ok: false, reason: "visits_invalid" };
  const validDays = parseOptionalCount(input.validDays, MAX_PASS_VALID_DAYS);
  if (validDays === "bad") return { ok: false, reason: "valid_days_invalid" };

  const email = input.email.trim();
  if (email && !EMAIL_RE.test(email)) return { ok: false, reason: "email_invalid" };
  const name = input.name.trim();
  if (name.length > MAX_NAME) return { ok: false, reason: "name_too_long" };

  const countRaw = input.count.trim() || "1";
  if (!/^\d{1,2}$/.test(countRaw)) return { ok: false, reason: "count_invalid" };
  const count = Number(countRaw);
  if (count < 1 || count > MAX_ISSUE_BATCH) return { ok: false, reason: "count_invalid" };
  // Пачка считается целиком: выпустить половину и промолчать о второй половине нельзя
  // (правило CE о загрузке кадров, не влезающей в потолок).
  if (ctx.issuedToday + count > DAILY_PASSES) return { ok: false, reason: "daily_limit" };

  return {
    ok: true,
    value: { totalVisits: visits, validDays, email: email || null, name: name || null, count },
  };
}

/** Условия абонемента в предложении продавца: те же пределы, что у выпуска. */
export function validateOfferPass(input: { visits: string; validDays: string }):
  | { ok: true; value: { visits: number | null; validDays: number | null } }
  | { ok: false; reason: "visits_invalid" | "valid_days_invalid" } {
  const visits = parseOptionalCount(input.visits, MAX_PASS_VISITS);
  if (visits === "bad") return { ok: false, reason: "visits_invalid" };
  const validDays = parseOptionalCount(input.validDays, MAX_PASS_VALID_DAYS);
  if (validDays === "bad") return { ok: false, reason: "valid_days_invalid" };
  return { ok: true, value: { visits, validDays } };
}

/**
 * Имя на карточке — «тот, кто им владеет»: имя активировавшего из его учётной записи.
 * Нет имени — `@имя-входа`: наружу человек виден им (решение BT). Не активирован — то,
 * что набрал кассир, и только как подпись «кому выписан».
 */
export function holderLabel(input: {
  firstName?: string | null;
  lastName?: string | null;
  username?: string | null;
  name?: string | null;
}): string | null {
  const full = [input.firstName, input.lastName].filter((p) => p && p.trim()).join(" ").trim();
  if (full) return full;
  if (input.username) return `@${input.username}`;
  if (input.name && input.name.trim()) return input.name.trim();
  return null;
}

/** Можно ли отменить абонемент: уже отменённый отменять нечего. */
export function cancelAllowed(pass: { status: PassStatusRaw }, reason: string):
  | { ok: true }
  | { ok: false; reason: "already_cancelled" | "reason_required" } {
  if (pass.status === "CANCELLED") return { ok: false, reason: "already_cancelled" };
  if (reason.trim().length < MIN_REASON) return { ok: false, reason: "reason_required" };
  return { ok: true };
}

/**
 * Срок на карточке — «с какого по какое число», как просил владелец.
 *
 * Вид короткий (`04.12.2026`), а не словесный: живой прогон показал, что «4 дек. 2026 г.
 * — 2 февр. 2027 г.» на экране 390 px переносится на две строки и ломает сетку карточки.
 */
export function formatPassPeriod(
  pass: { activatedAt: Date | null; expiresAt: Date | null },
  locale: string,
): { from: string | null; to: string | null } {
  const fmt = (at: Date | null) =>
    at ? new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "short", timeZone: "UTC" }).format(at) : null;
  return { from: fmt(pass.activatedAt), to: fmt(pass.expiresAt) };
}
