/**
 * Трудовой договор и расставание — чистые правила (слайс HK, ТЗ «Приём на работу и
 * увольнение по договору»). Prisma здесь нет: те же правила читают экран, серверное
 * действие и прогон воркера.
 *
 * Спека `docs/superpowers/specs/2026-12-19-employment-contract-design.md`.
 */

import type { CompanyRole } from "@prisma/client";
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";

/** Валюты ставки — тот же список, что у цены предложения: второй разошёлся бы с первым. */
export { OFFER_CURRENCIES as RATE_CURRENCIES } from "@/lib/products/offers-rules";

const CURRENCY_SET = new Set<string>(OFFER_CURRENCIES as readonly string[]);

/** Вид договора. `SERVICES` — договор услуг с самозанятым (ТЗ). */
export const EMPLOYMENT_KINDS = ["EMPLOYMENT", "SERVICES"] as const;
export type EmploymentKindKey = (typeof EMPLOYMENT_KINDS)[number];

/** Единица ставки. */
export const RATE_UNITS = ["HOUR", "DAY", "MONTH"] as const;
export type RateUnitKey = (typeof RATE_UNITS)[number];

/**
 * Причины расставания — реестр в коде (развилка DX: ключу нужны слова на тринадцати
 * языках, а строка из базы вышла бы на экран пустой). Разделены по инициатору: человек
 * уходит по своим причинам, компания расстаётся по своим, и один список на обе стороны
 * предлагал бы сотруднику «сокращение штата» как его собственное желание.
 */
export const PERSON_REASONS = [
  "own_wish",
  "mutual",
  "new_job",
  "relocation",
  "personal",
  "project_end",
  "other",
] as const;
export const COMPANY_REASONS = [
  "mutual",
  "probation",
  "redundancy",
  "performance",
  "misconduct",
  "project_end",
  "other",
] as const;
export type TerminationReason = (typeof PERSON_REASONS)[number] | (typeof COMPANY_REASONS)[number];

export function reasonsFor(initiator: "PERSON" | "COMPANY"): readonly string[] {
  return initiator === "PERSON" ? PERSON_REASONS : COMPANY_REASONS;
}

export const POSITION_MAX = 80;
export const TERMS_MAX = 4000;
export const COMMENT_MAX = 2000;
export const SCHEDULE_MAX = 200;
/** Срок предупреждения: от суток до полугода. Ноль сроком не является (правило BD). */
export const NOTICE_DAYS_MIN = 1;
export const NOTICE_DAYS_MAX = 180;
export const HOURS_MAX = 80;
export const PROBATION_MONTHS_MAX = 12;

export type ContractInput = {
  kind?: unknown;
  position?: unknown;
  role?: unknown;
  roleId?: unknown;
  rateAmount?: unknown;
  rateCurrency?: unknown;
  rateUnit?: unknown;
  hoursPerWeek?: unknown;
  scheduleNote?: unknown;
  startDate?: unknown;
  probationUntil?: unknown;
  noticeDays?: unknown;
  terms?: unknown;
};

export type ContractData = {
  kind: EmploymentKindKey;
  position: string;
  role: CompanyRole;
  roleId: string | null;
  rateAmount: string | null;
  rateCurrency: string | null;
  rateUnit: RateUnitKey;
  hoursPerWeek: number | null;
  scheduleNote: string | null;
  startDate: Date;
  probationUntil: Date | null;
  noticeDays: number;
  terms: string | null;
};

export type ContractReason =
  | "kind_invalid"
  | "position_required"
  | "role_invalid"
  | "rate_required"
  | "rate_invalid"
  | "currency_invalid"
  | "unit_invalid"
  | "hours_invalid"
  | "schedule_too_long"
  | "start_invalid"
  | "probation_invalid"
  | "notice_invalid"
  | "notice_below_minimum"
  | "terms_too_long";

export type ContractCheck =
  | { ok: true; data: ContractData }
  | { ok: false; reason: ContractReason; minimum?: number };

const DAY_MS = 86_400_000;

/** Полночь UTC названного дня: срок меряется днями, а не часами (приём BF). */
export function startOfUtcDay(value: Date): Date {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
}

function parseDay(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const d = new Date(`${value.trim()}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim().replace(/\s+/g, " ");
  if (!t) return null;
  return t.slice(0, max);
}

const ROLES: CompanyRole[] = ["EDITOR", "VIEWER"];

/**
 * Разбор условий договора.
 *
 * `minNoticeDays` — законный минимум страны (`CountryProfile.noticeDays`). Он **держит
 * дверь записи**, а не подсказывает: срок предупреждения ниже законного — это обещание,
 * которого страна не разрешает (дословно приём законного минимума возврата в HC). Нет
 * профиля — минимума нет и проверять нечем (fail-open EP).
 */
export function validateContract(input: ContractInput, minNoticeDays: number | null): ContractCheck {
  const kind = typeof input.kind === "string" && (EMPLOYMENT_KINDS as readonly string[]).includes(input.kind)
    ? (input.kind as EmploymentKindKey)
    : null;
  if (!kind) return { ok: false, reason: "kind_invalid" };

  const position = text(input.position, POSITION_MAX);
  if (!position) return { ok: false, reason: "position_required" };

  // Роль `OWNER` договором не выдаётся: иначе кадровик, готовящий договор, завёл бы
  // владельца, то есть запрет `self_grant` (AS) обходился бы через второго человека.
  const role = typeof input.role === "string" && (ROLES as string[]).includes(input.role)
    ? (input.role as CompanyRole)
    : null;
  if (!role) return { ok: false, reason: "role_invalid" };
  const roleId = typeof input.roleId === "string" && input.roleId.trim() ? input.roleId.trim() : null;

  // Ставка обязательна у трудового договора и необязательна у договора услуг: у
  // самозанятого цена живёт в смете заказа (DE), и выдуманная ставка была бы вторым
  // автором того же числа (правило BI).
  let rateAmount: string | null = null;
  let rateCurrency: string | null = null;
  const rawRate = typeof input.rateAmount === "string" ? input.rateAmount.trim().replace(",", ".") : "";
  if (rawRate) {
    const n = Number(rawRate);
    if (!Number.isFinite(n) || n <= 0 || n > 10_000_000) return { ok: false, reason: "rate_invalid" };
    rateAmount = n.toFixed(2);
    const cur = typeof input.rateCurrency === "string" ? input.rateCurrency.trim().toUpperCase() : "";
    if (!CURRENCY_SET.has(cur)) return { ok: false, reason: "currency_invalid" };
    rateCurrency = cur;
  } else if (kind === "EMPLOYMENT") {
    return { ok: false, reason: "rate_required" };
  }

  const rateUnit = typeof input.rateUnit === "string" && (RATE_UNITS as readonly string[]).includes(input.rateUnit)
    ? (input.rateUnit as RateUnitKey)
    : null;
  if (!rateUnit) return { ok: false, reason: "unit_invalid" };

  let hoursPerWeek: number | null = null;
  const rawHours = typeof input.hoursPerWeek === "string" ? input.hoursPerWeek.trim() : "";
  if (rawHours) {
    const h = Number(rawHours);
    if (!Number.isInteger(h) || h <= 0 || h > HOURS_MAX) return { ok: false, reason: "hours_invalid" };
    hoursPerWeek = h;
  }

  if (typeof input.scheduleNote === "string" && input.scheduleNote.trim().length > SCHEDULE_MAX) {
    return { ok: false, reason: "schedule_too_long" };
  }
  const scheduleNote = text(input.scheduleNote, SCHEDULE_MAX);

  const startDate = parseDay(input.startDate);
  if (!startDate) return { ok: false, reason: "start_invalid" };

  let probationUntil: Date | null = null;
  if (typeof input.probationUntil === "string" && input.probationUntil.trim()) {
    probationUntil = parseDay(input.probationUntil);
    if (!probationUntil) return { ok: false, reason: "probation_invalid" };
    // Испытательный срок, кончившийся раньше начала работы, испытательным не является.
    if (probationUntil.getTime() <= startDate.getTime()) return { ok: false, reason: "probation_invalid" };
    const months = (probationUntil.getTime() - startDate.getTime()) / (30 * DAY_MS);
    if (months > PROBATION_MONTHS_MAX) return { ok: false, reason: "probation_invalid" };
  }

  const notice = Number(typeof input.noticeDays === "string" ? input.noticeDays.trim() : input.noticeDays);
  if (!Number.isInteger(notice) || notice < NOTICE_DAYS_MIN || notice > NOTICE_DAYS_MAX) {
    return { ok: false, reason: "notice_invalid" };
  }
  if (minNoticeDays != null && minNoticeDays > 0 && notice < minNoticeDays) {
    return { ok: false, reason: "notice_below_minimum", minimum: minNoticeDays };
  }

  if (typeof input.terms === "string" && input.terms.trim().length > TERMS_MAX) {
    return { ok: false, reason: "terms_too_long" };
  }
  const terms = typeof input.terms === "string" && input.terms.trim() ? input.terms.trim().slice(0, TERMS_MAX) : null;

  return {
    ok: true,
    data: {
      kind,
      position,
      role,
      roleId,
      rateAmount,
      rateCurrency,
      rateUnit,
      hoursPerWeek,
      scheduleNote,
      startDate,
      probationUntil,
      noticeDays: notice,
      terms,
    },
  };
}

/**
 * Последний рабочий день: полночь дня подачи плюс срок предупреждения.
 *
 * Считается **от подачи заявления**, а не от конца месяца: ТЗ говорит «рассчитанный
 * последний рабочий день по сроку предупреждения». Назвать день **позже** человек вправе
 * (предупредить заранее — его право), **раньше** — нет.
 */
export function lastDayFrom(submittedAt: Date, noticeDays: number): Date {
  return new Date(startOfUtcDay(submittedAt).getTime() + noticeDays * DAY_MS);
}

export type TerminationInput = {
  reasonKey?: unknown;
  comment?: unknown;
  lastDay?: unknown;
};

export type TerminationData = {
  reasonKey: string;
  comment: string | null;
  requestedLastDay: Date;
};

export type TerminationReasonCode =
  | "reason_invalid"
  | "comment_required"
  | "comment_too_long"
  | "last_day_invalid"
  | "last_day_too_soon";

export type TerminationCheck =
  | { ok: true; data: TerminationData }
  | { ok: false; reason: TerminationReasonCode; earliest?: string };

/**
 * Разбор заявления или уведомления.
 *
 * Причина «другое» требует слов: список причин затем и заведён, чтобы вторая сторона
 * понимала, что произошло, а «другое» без пояснения не говорит ничего (правило AP о FAIL
 * и NA, требующих примечания).
 */
export function validateTermination(
  input: TerminationInput,
  opts: { initiator: "PERSON" | "COMPANY"; submittedAt: Date; noticeDays: number },
): TerminationCheck {
  const allowed = reasonsFor(opts.initiator);
  const reasonKey = typeof input.reasonKey === "string" && allowed.includes(input.reasonKey)
    ? input.reasonKey
    : null;
  if (!reasonKey) return { ok: false, reason: "reason_invalid" };

  if (typeof input.comment === "string" && input.comment.trim().length > COMMENT_MAX) {
    return { ok: false, reason: "comment_too_long" };
  }
  const comment = typeof input.comment === "string" && input.comment.trim() ? input.comment.trim() : null;
  if (reasonKey === "other" && (!comment || comment.length < 3)) {
    return { ok: false, reason: "comment_required" };
  }

  const earliest = lastDayFrom(opts.submittedAt, opts.noticeDays);
  let requested = earliest;
  if (typeof input.lastDay === "string" && input.lastDay.trim()) {
    const parsed = parseDay(input.lastDay);
    if (!parsed) return { ok: false, reason: "last_day_invalid" };
    if (parsed.getTime() < earliest.getTime()) {
      return { ok: false, reason: "last_day_too_soon", earliest: earliest.toISOString().slice(0, 10) };
    }
    requested = parsed;
  }

  return { ok: true, data: { reasonKey, comment, requestedLastDay: requested } };
}

/** Договор, который сейчас связывает стороны: отправлен человеку или действует. */
export const LIVE_CONTRACT_STATES = ["SENT", "ACTIVE"] as const;

/**
 * Можно ли человеку уйти из команды **кнопкой**. Договор это обязательство со сроком
 * предупреждения, и уход одним нажатием его обходил бы; вместо кнопки — заявление, и
 * дверь к нему построена этим же слайсом (тупик хуже обманки, правило BI).
 */
export function canLeaveByButton(contractState: string | null): boolean {
  return contractState !== "ACTIVE" && contractState !== "SENT";
}
