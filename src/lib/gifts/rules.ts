/**
 * Подарок билета и абонемента (слайс HR, ТЗ «Занятия», путь клиента 4).
 *
 * Чистые правила: что можно дарить, кто вправе принять и до каких пор. Их читают и экран,
 * и серверное действие — экран без серверной проверки не защита (дыра BA), а действие без
 * экрана оставляет человека перед кнопкой, которая молча отказывает (правило BG).
 */
export const MAX_GIFT_MESSAGE = 500;

/** 14 суток: подарок — приглашение, а не бессрочное обязательство дарителя. */
export const GIFT_DAYS = 14;

/**
 * Подарков в сутки на человека. Названный адрес почты — это письмо с нашего домена на
 * непроверенный ящик, и такой двери нужен потолок (правила AT и BG о репутации домена).
 * Счёт идёт по самим подаркам и **до** работы (приём `DAILY_MOVEMENTS` в BC).
 */
export const GIFTS_PER_DAY = 5;

export type GiftKind = "CLASS_BOOKING" | "PASS";

export type GiftableBooking = {
  status: "BOOKED" | "CANCELLED" | "ATTENDED" | "NO_SHOW";
  slotStartsAt: Date;
  slotCancelled: boolean;
  markedAt: Date | null;
  /** Покрыта живым посещением абонемента (слайс DJ). */
  coveredByPass: boolean;
};

export type GiftBookingReason =
  | "not_booked"
  | "slot_cancelled"
  | "slot_started"
  | "already_marked"
  | "covered_by_pass";

/**
 * Билет дарится, пока он «неиспользованный» (дословно ТЗ): занятие впереди, приход не
 * отмечен, запись жива.
 *
 * **Покрытый абонементом не дарится:** посещение списано с абонемента дарителя, и получатель
 * ходил бы по чужому абонементу. Отказ назван своим кодом — «передайте абонемент целиком»
 * это другой разговор, и человек должен его услышать (правило BG).
 */
export function giftableBooking(
  booking: GiftableBooking,
  now: Date,
): { ok: true } | { ok: false; reason: GiftBookingReason } {
  if (booking.status !== "BOOKED") {
    return { ok: false, reason: booking.markedAt ? "already_marked" : "not_booked" };
  }
  if (booking.slotCancelled) return { ok: false, reason: "slot_cancelled" };
  if (booking.slotStartsAt.getTime() <= now.getTime()) return { ok: false, reason: "slot_started" };
  if (booking.markedAt) return { ok: false, reason: "already_marked" };
  if (booking.coveredByPass) return { ok: false, reason: "covered_by_pass" };
  return { ok: true };
}

export type GiftablePass = {
  status: "ISSUED" | "ACTIVE" | "CANCELLED";
  holderUserId: string | null;
  usedVisits: number;
  expiresAt: Date | null;
  /** Заявление продавца `transferable: "no"` в характеристиках паспорта (шаблон DG). */
  transferable: boolean;
};

export type GiftPassReason = "not_activated" | "cancelled" | "expired" | "used" | "not_transferable";

/**
 * Абонемент дарится активированный, без единого использованного посещения (ТЗ:
 * «неиспользованного») и пока продавец не заявил обратного.
 *
 * **Неактивированный этой дверью не дарится, и это сказано словами:** владельца у него нет,
 * передавать нечего — у него есть код активации, и код сам по себе предъявитель (DJ).
 * Молчаливый отказ читался бы как поломка.
 */
export function giftablePass(
  pass: GiftablePass,
  now: Date,
): { ok: true } | { ok: false; reason: GiftPassReason } {
  if (pass.status === "CANCELLED") return { ok: false, reason: "cancelled" };
  if (pass.status !== "ACTIVE" || !pass.holderUserId) return { ok: false, reason: "not_activated" };
  if (pass.expiresAt && pass.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: "expired" };
  if (pass.usedVisits > 0) return { ok: false, reason: "used" };
  if (!pass.transferable) return { ok: false, reason: "not_transferable" };
  return { ok: true };
}

/**
 * Срок: 14 суток, а у билета — не позже начала занятия. Принять билет на прошедшее занятие
 * бессмысленно, и срок обязан это выражать, а не оставлять человеку мёртвую ссылку.
 */
export function giftExpiry(now: Date, slotStartsAt: Date | null): Date {
  const base = new Date(now.getTime() + GIFT_DAYS * 24 * 60 * 60 * 1000);
  if (slotStartsAt && slotStartsAt.getTime() < base.getTime()) return slotStartsAt;
  return base;
}

export type GiftRow = {
  giverUserId: string;
  recipientUserId: string | null;
  expiresAt: Date;
  acceptedAt: Date | null;
  cancelledAt: Date | null;
};

export type GiftState = "OPEN" | "ACCEPTED" | "CANCELLED" | "EXPIRED";

/** Состояние выводится из штампов, а не хранится (правило AS об истёкшем праве). */
export function giftState(gift: GiftRow, now: Date): GiftState {
  if (gift.acceptedAt) return "ACCEPTED";
  if (gift.cancelledAt) return "CANCELLED";
  if (gift.expiresAt.getTime() <= now.getTime()) return "EXPIRED";
  return "OPEN";
}

export type AcceptReason = "accepted" | "cancelled" | "expired" | "not_for_you" | "own_gift";

/**
 * Принять вправе названный получатель, а если он не назван — предъявитель ссылки (у
 * получателя может не быть учётной записи вовсе: ТЗ говорит «или регистрируется»).
 *
 * Своего же подарка не принимают: это ничего не меняет и путало бы дарителя, который
 * открыл ссылку, чтобы проверить её.
 */
export function acceptAllowed(
  gift: GiftRow,
  viewerUserId: string,
  now: Date,
): { ok: true } | { ok: false; reason: AcceptReason } {
  const state = giftState(gift, now);
  if (state === "ACCEPTED") return { ok: false, reason: "accepted" };
  if (state === "CANCELLED") return { ok: false, reason: "cancelled" };
  if (state === "EXPIRED") return { ok: false, reason: "expired" };
  if (gift.giverUserId === viewerUserId) return { ok: false, reason: "own_gift" };
  if (gift.recipientUserId && gift.recipientUserId !== viewerUserId) {
    return { ok: false, reason: "not_for_you" };
  }
  return { ok: true };
}

/**
 * Пожелание: текст без ссылок (правило BG — он уходит письмом с нашего домена) и без
 * управляющих знаков. Пустое пожелание законно: подарок говорит сам за себя.
 */
export type MessageReason = "message_long" | "message_has_link";

const CONTROL = /[\u0000-\u001f\u007f]/g;

export function parseGiftMessage(
  raw: string,
): { ok: true; value: string | null } | { ok: false; reason: MessageReason } {
  const value = raw.replace(CONTROL, "").trim();
  if (!value) return { ok: true, value: null };
  if (value.length > MAX_GIFT_MESSAGE) return { ok: false, reason: "message_long" };
  if (hasLink(value)) return { ok: false, reason: "message_has_link" };
  return { ok: true, value };
}

/** Тот же разбор, что у текста акции (BG): схема, `www.`, почта и голый домен с TLD. */
function hasLink(text: string): boolean {
  const lower = text.toLowerCase();
  if (/[a-z][a-z0-9+.-]*:\/\//.test(lower)) return true;
  if (/\bwww\./.test(lower)) return true;
  if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/.test(lower)) return true;
  if (/\b[a-z0-9-]+\.(com|net|org|ru|io|me|app|shop|store|info|biz|co|de|cz|at|eu|uk)\b/.test(lower)) return true;
  return false;
}
