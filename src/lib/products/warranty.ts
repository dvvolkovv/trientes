/**
 * Гарантия и возврат (ТЗ WPP 12.6), слайс EJ — чистые правила, без Prisma. Спека
 * `docs/superpowers/specs/2026-12-07-wpp-warranty-returns-reschedule-design.md`.
 *
 * Гарантий две, и это два разных утверждения: производитель обещает за вещь (одна на
 * паспорт), продавец — за свою продажу (у двадцати продавцов одной вещи она разная).
 * Поэтому на карточке стоят **обе** (дословно ТЗ), и ни одна не переопределяет другую.
 *
 * Срок — в месяцах: мир меряет гарантию месяцами (12, 24), а возврат днями (14, 30), и
 * общей единицы у них нет.
 */
import { MAX_RETURN_DAYS, MAX_RETURN_POLICY } from "@/lib/products/country-terms";

/** Сторож, а не норма: «пожизненная гарантия» выражается словами, а не числом. */
export const MAX_WARRANTY_MONTHS = 600;
export const MAX_WARRANTY_TERMS = 2000;
/** Правила при отмене со стороны исполнителя — обещание продавца, а не договор. */
export const MAX_PROVIDER_CANCEL = 1000;

export type WarrantyInput = {
  warrantyMonths?: string | null;
  warrantyTerms?: string | null;
};

export type WarrantyValue = {
  /** Пусто — гарантии не названо; ноль гарантией не является (прецедент BD). */
  warrantyMonths: number | null;
  warrantyTerms: string | null;
};

export type ReturnsInput = {
  returnDays?: string | null;
  returnPolicy?: string | null;
};

export type ReturnsValue = {
  returnDays: number | null;
  returnPolicy: string | null;
};

export type WarrantyReason = "warranty_invalid" | "return_invalid";

function trimmed(raw: string | null | undefined, max: number): string | null {
  const t = (raw ?? "").trim();
  return t ? t.slice(0, max) : null;
}

/**
 * Целое число или пустота. Ноль **законен не везде**: у срока гарантии и возврата он
 * значил бы «ноль дней», то есть «возврата нет», и это другое утверждение, чем
 * «не названо» — поэтому ноль отвергаем, а отсутствие обещания выражается пустотой.
 */
function months(raw: string | null | undefined, max: number): { ok: true; value: number | null } | { ok: false } {
  const t = (raw ?? "").trim();
  if (!t) return { ok: true, value: null };
  const n = Number(t);
  if (!Number.isInteger(n) || n < 1 || n > max) return { ok: false };
  return { ok: true, value: n };
}

/** Разбор гарантии — один на паспорт, предложение и страновые условия. */
export function parseWarranty(
  input: WarrantyInput,
): { ok: true; value: WarrantyValue } | { ok: false; reason: "warranty_invalid" } {
  const m = months(input.warrantyMonths, MAX_WARRANTY_MONTHS);
  if (!m.ok) return { ok: false, reason: "warranty_invalid" };
  return { ok: true, value: { warrantyMonths: m.value, warrantyTerms: trimmed(input.warrantyTerms, MAX_WARRANTY_TERMS) } };
}

/** Разбор возврата продавца: срок в днях и условия словами. */
export function parseReturns(
  input: ReturnsInput,
): { ok: true; value: ReturnsValue } | { ok: false; reason: "return_invalid" } {
  const d = months(input.returnDays, MAX_RETURN_DAYS);
  if (!d.ok) return { ok: false, reason: "return_invalid" };
  return { ok: true, value: { returnDays: d.value, returnPolicy: trimmed(input.returnPolicy, MAX_RETURN_POLICY) } };
}

export type WarrantyLevel = { months: number | null; terms: string | null };

/**
 * Гарантия продавца: страна сильнее предложения. Пустое поле страны означает «как у
 * предложения», а не «гарантии нет» — то же правило, которым EI считает цену и возврат.
 * Срок и условия берутся **как пара со своего уровня**: страна, назвавшая 24 месяца без
 * слов, не должна тащить за собой слова общего обещания — иначе выйдет «24 месяца» рядом
 * с условиями, писанными под другой срок.
 */
export function sellerWarranty(input: {
  offer: WarrantyLevel;
  country?: WarrantyLevel | null;
}): { months: number | null; terms: string | null; fromCountry: boolean } {
  const c = input.country ?? null;
  const named = Boolean(c && (c.months !== null || c.terms !== null));
  if (named && c) return { months: c.months, terms: c.terms, fromCountry: true };
  return { months: input.offer.months, terms: input.offer.terms, fromCountry: false };
}

/**
 * Возврат продавца — лестница, обещанная слайсом EI: страна → предложение → предприятие.
 * Уровень считается названным, если на нём есть **хотя бы одно** из двух полей: продавец,
 * назвавший «30 дней» без условий, обещает тридцать дней, а не условия предприятия.
 */
export function sellerReturns(input: {
  country?: { days: number | null; policy: string | null } | null;
  offer: { days: number | null; policy: string | null };
  company: { days: number | null; policy: string | null };
}): { days: number | null; policy: string | null; source: "country" | "offer" | "company" | null } {
  const levels: { source: "country" | "offer" | "company"; value: { days: number | null; policy: string | null } }[] = [
    { source: "country", value: input.country ?? { days: null, policy: null } },
    { source: "offer", value: input.offer },
    { source: "company", value: input.company },
  ];
  for (const level of levels) {
    if (level.value.days !== null || level.value.policy !== null) {
      return { days: level.value.days, policy: level.value.policy, source: level.source };
    }
  }
  return { days: null, policy: null, source: null };
}

/**
 * Можно ли перенести запись (ТЗ WPP 12.6 «перенос записи»).
 *
 * Перенос — это отмена без потери места: билет, списанное посещение абонемента и сама
 * запись сохраняются. Отсюда правила:
 *
 * - **только пока отмена своевременна**: это и есть «удержание при поздней отмене»,
 *   выраженное без денег (платежа по позиции у нас нет — решения CK и EA). Поздно —
 *   выбирай между приходом и поздней отменой. Своего срока переноса не заводим: второе
 *   число рядом с первым разошлось бы с ним.
 * - **один раз на запись**: иначе место гуляет по расписанию без конца.
 * - только в живое будущее занятие **того же предложения** со свободным местом.
 */
export type RescheduleReason =
  | "not_booked"
  | "slot_started"
  | "already_moved"
  | "too_late"
  | "same_slot"
  | "other_offer"
  | "target_cancelled"
  | "target_started"
  | "target_full"
  /** Запись на несколько сеансов подряд (слайс JM): у цели своя длина и свои соседи. */
  | "span_no_move";

export function rescheduleAllowed(
  booking: { status: "BOOKED" | "CANCELLED" | "ATTENDED" | "NO_SHOW"; movedFromSlotId: string | null },
  from: { id: string; startsAt: Date; offerId: string; spanCount?: number },
  opts: { now: Date; late: boolean },
): { ok: true } | { ok: false; reason: RescheduleReason } {
  if (booking.status !== "BOOKED") return { ok: false, reason: "not_booked" };
  if ((from.spanCount ?? 1) > 1) return { ok: false, reason: "span_no_move" };
  if (from.startsAt.getTime() <= opts.now.getTime()) return { ok: false, reason: "slot_started" };
  if (booking.movedFromSlotId) return { ok: false, reason: "already_moved" };
  if (opts.late) return { ok: false, reason: "too_late" };
  return { ok: true };
}

/** Годно ли занятие как цель переноса. Ёмкость `null` — мест без ограничения (DZ). */
export function rescheduleTargetAllowed(
  from: { id: string; offerId: string },
  to: {
    id: string;
    offerId: string;
    status: "SCHEDULED" | "CANCELLED";
    startsAt: Date;
    capacity: number | null;
    bookedSeats: number;
  },
  now: Date,
): { ok: true } | { ok: false; reason: RescheduleReason } {
  if (to.id === from.id) return { ok: false, reason: "same_slot" };
  if (to.offerId !== from.offerId) return { ok: false, reason: "other_offer" };
  if (to.status !== "SCHEDULED") return { ok: false, reason: "target_cancelled" };
  if (to.startsAt.getTime() <= now.getTime()) return { ok: false, reason: "target_started" };
  if (to.capacity !== null && to.capacity - to.bookedSeats <= 0) return { ok: false, reason: "target_full" };
  return { ok: true };
}
