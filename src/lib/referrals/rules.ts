/**
 * Реферальные рекомендации — чистые правила, без Prisma (слайс GI, ТЗ универсального
 * профиля, раздел «Рекомендации и реферальный кешбэк»; спека
 * `docs/superpowers/specs/2026-12-14-referral-links-design.md`).
 *
 * Правила живут одним местом, потому что их читают четыре разные двери: страница
 * ссылки, карточка позиции, запись покупки и кабинет «Мои рекомендации». Вторая копия
 * разошлась бы с первой — болезнь своей копии списка локалей (уборка AU).
 */

/** Ссылка живёт сутки — так в ТЗ дословно. */
export const REFERRAL_LINK_TTL_HOURS = 24;

/**
 * Сколько ждать до «готово к начислению», когда продавец срока возврата не назвал.
 * Наше правило платформы, и на экране оно сказано словами (прецедент лестницы BD и
 * листа AP: число живёт в коде, а не в базе).
 */
export const REFERRAL_HOLD_DAYS = 14;

/** Потолок ссылок в сутки на человека — защита от накруток (ТЗ: «лимиты»). */
export const REFERRAL_LINKS_PER_DAY = 20;

/** Длина кода в адресе `/{locale}/r/<code>`. */
export const REFERRAL_CODE_LENGTH = 10;

/**
 * Разбор ставки живёт рядом с пределами и разбором цены (`offers-rules.ts`) — иначе два
 * модуля ссылались бы друг на друга. Здесь он переэкспортирован, чтобы читающий
 * реферальные правила нашёл его в одном месте с остальными.
 */
export { parseReferralRate } from "@/lib/products/offers-rules";

export type ReferralSource = "offer" | "passport";

/**
 * Ближайшая к продавцу ставка побеждает — дословно порядок `effectiveCashback` (BD).
 * Ставка паспорта это умолчание владельца паспорта («наследуется карточками продавцов»,
 * ТЗ), и продавец вправе назвать своё число, в том числе меньшее: максимум отнял бы у
 * него эту возможность.
 */
export function effectiveReferral(input: {
  offer: number | null;
  passport: number | null;
}): { percent: number; source: ReferralSource } | null {
  if (input.offer !== null) return { percent: input.offer, source: "offer" };
  if (input.passport !== null) return { percent: input.passport, source: "passport" };
  return null;
}

/** Что сейчас со ссылкой. Выводится из штампов, а не хранится (правило AS). */
export type ReferralState =
  /** Создана, никем не закреплена, сутки ещё идут. */
  | "active"
  /** Закреплена за человеком, покупки пока нет, сутки ещё идут. */
  | "claimed"
  /** Покупка есть, срок возврата не вышел. */
  | "hold"
  /** Покупка есть, срок возврата вышел: обещание готово к начислению. */
  | "ready"
  /** Покупку отменили — обещание погашено. */
  | "cancelled"
  /** Сутки вышли, покупки не было. */
  | "expired";

export type ReferralStamps = {
  expiresAt: Date;
  claimedAt: Date | null;
  purchasedAt: Date | null;
  holdUntil: Date | null;
  cancelledAt: Date | null;
};

export function referralState(link: ReferralStamps, now: Date): ReferralState {
  if (link.cancelledAt) return "cancelled";
  if (link.purchasedAt) {
    // Нет срока — ждать нечего: обещание готово сразу. Такого не бывает у наших
    // записей (срок ставит та же дверь, что и покупку), но строка старого вида должна
    // остаться читаемой (правило журнала).
    if (!link.holdUntil || link.holdUntil.getTime() <= now.getTime()) return "ready";
    return "hold";
  }
  if (now.getTime() >= link.expiresAt.getTime()) return "expired";
  return link.claimedAt ? "claimed" : "active";
}

/** Живая ссылка — та, которая ещё может привести покупку. */
export function referralLive(link: ReferralStamps, now: Date): boolean {
  const state = referralState(link, now);
  return state === "active" || state === "claimed";
}

export type ClaimReason =
  /** Сутки вышли или покупка уже засчитана. */
  | "link_expired"
  /** Закреплена за другим человеком. */
  | "already_taken"
  /** Своя же ссылка: рекомендовать самому себе нельзя (ТЗ). */
  | "self_referral"
  /** У человека уже есть живая рекомендация на этот паспорт — побеждает первая (ТЗ). */
  | "already_bound";

/**
 * Можно ли закрепить ссылку за этим человеком.
 *
 * «Две ссылки на один товар» из ТЗ решается здесь: первая закреплённая выигрывает, и
 * вторая отвечает словами, а не молча перезакрепляется. Считаем по паре «покупатель ×
 * паспорт», а не по продавцу: человек открыл две рекомендации **одной вещи**.
 */
export function claimVerdict(input: {
  link: ReferralStamps & { recommenderUserId: string; claimedByUserId: string | null };
  viewerId: string;
  /** Есть ли у человека другая живая закреплённая ссылка на этот же паспорт. */
  boundElsewhere: boolean;
  now: Date;
}): { ok: true; already: boolean } | { ok: false; reason: ClaimReason } {
  const { link, viewerId } = input;
  if (link.recommenderUserId === viewerId) return { ok: false, reason: "self_referral" };
  if (link.claimedByUserId === viewerId) {
    // Повторный переход по своей же закреплённой ссылке — не отказ: человек открыл её
    // второй раз, и состояние ему надо показать, а не отругать.
    return referralLive(link, input.now) ? { ok: true, already: true } : { ok: false, reason: "link_expired" };
  }
  if (link.claimedByUserId) return { ok: false, reason: "already_taken" };
  if (!referralLive(link, input.now)) return { ok: false, reason: "link_expired" };
  if (input.boundElsewhere) return { ok: false, reason: "already_bound" };
  return { ok: true, already: false };
}

/** Сутки от создания. */
export function linkExpiry(createdAt: Date): Date {
  return new Date(createdAt.getTime() + REFERRAL_LINK_TTL_HOURS * 3_600_000);
}

/**
 * Когда обещание становится готовым к начислению: названный продавцом срок возврата,
 * иначе правило платформы. Ноль днями возврата не является — «не указано» и «ноль» это
 * разные вещи (правило BD), поэтому `null` и `0` ведут к одному умолчанию.
 */
export function holdUntilFor(purchasedAt: Date, returnDays: number | null): Date {
  const days = returnDays && returnDays > 0 ? returnDays : REFERRAL_HOLD_DAYS;
  return new Date(purchasedAt.getTime() + days * 86_400_000);
}

/**
 * Обещанное вознаграждение от суммы покупки. Сумма неизвестна (запись на бесплатное
 * занятие, покупка без названной цены) — числа нет вовсе, а не ноль: ноль объявлял бы
 * измерение, которого не было (правило BD).
 */
export function rewardAmount(amount: number | null, percent: number): number | null {
  if (amount === null || !(amount > 0)) return null;
  return Math.round(((amount * percent) / 100) * 100) / 100;
}
