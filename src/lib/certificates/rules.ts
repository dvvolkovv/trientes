/**
 * Подарочный сертификат на сумму — чистые правила (слайс IU, ТЗ аналитика «Подарки:
 * товары, услуги, занятия и сертификаты»: «тратится в этом магазине частями до срока
 * действия, остаток виден владельцу»).
 *
 * Сертификат — **обязательство магазина, а не выручка**: выручку даёт чек, которым его
 * гасят. Поэтому выпуск — свой документ, а не строка чека; иначе одна сумма стала бы
 * выручкой дважды — при продаже сертификата и при покупке по нему.
 */
import { parseAmount, OFFER_CURRENCIES } from "@/lib/products/offers-rules";

/** Номинал не больше этого: выше почти наверняка набрали лишний ноль. */
export const CERT_MAX_AMOUNT = 10_000;
/** Срок в месяцах: по умолчанию год, не дольше пяти лет. */
export const CERT_DEFAULT_MONTHS = 12;
export const CERT_MAX_MONTHS = 60;
/** Выпусков в сутки на предприятие — счёт до работы (приём BC). */
export const DAILY_CERTIFICATES = 100;
export const CERT_REASON_CHARS = 3;

export type CertIssueInput = {
  amount: string;
  currency: string;
  months: string;
  payment: string;
  email: string | null;
  name: string | null;
};

export type CertIssueReason =
  | "amount_invalid"
  | "currency_invalid"
  | "months_invalid"
  | "payment_invalid"
  | "email_invalid"
  | "daily_limit";

export type CertIssueValue = {
  amount: number;
  currency: string;
  months: number;
  payment: "CASH" | "CARD" | "TRANSFER" | "CRYPTO" | "OTHER";
  email: string | null;
  name: string | null;
};

const CASHIER_PAYMENTS = ["CASH", "CARD", "TRANSFER", "CRYPTO", "OTHER"] as const;

export function validateCertIssue(
  input: CertIssueInput,
  ctx: { issuedToday: number },
): { ok: true; value: CertIssueValue } | { ok: false; reason: CertIssueReason } {
  if (ctx.issuedToday >= DAILY_CERTIFICATES) return { ok: false, reason: "daily_limit" };
  const amount = parseAmount(input.amount);
  if (amount === null || amount > CERT_MAX_AMOUNT) return { ok: false, reason: "amount_invalid" };
  if (!(OFFER_CURRENCIES as readonly string[]).includes(input.currency)) {
    return { ok: false, reason: "currency_invalid" };
  }
  const monthsText = input.months.trim();
  const months = monthsText === "" ? CERT_DEFAULT_MONTHS : Number(monthsText);
  if (!Number.isInteger(months) || months < 1 || months > CERT_MAX_MONTHS) {
    return { ok: false, reason: "months_invalid" };
  }
  if (!(CASHIER_PAYMENTS as readonly string[]).includes(input.payment)) {
    return { ok: false, reason: "payment_invalid" };
  }
  const email = input.email?.trim() || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, reason: "email_invalid" };
  return {
    ok: true,
    value: {
      amount,
      currency: input.currency,
      months,
      payment: input.payment as CertIssueValue["payment"],
      email,
      name: input.name?.trim().slice(0, 120) || null,
    },
  };
}

/** Срок действия: столько-то месяцев от выпуска, концом суток по UTC. */
export function certExpiry(now: Date, months: number): Date {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, now.getUTCDate(), 23, 59, 59));
  return d;
}

export type CertState = "active" | "spent" | "expired" | "cancelled";

/**
 * Состояние выводится, а не хранится (прецедент `EXPIRED` абонемента DJ): истёкший срок
 * гасит сертификат сам, проверкой при чтении, а не прогоном.
 */
export function certState(c: { status: string; balance: number; expiresAt: Date }, now: Date): CertState {
  if (c.status === "CANCELLED") return "cancelled";
  if (c.balance <= 0) return "spent";
  if (c.expiresAt.getTime() <= now.getTime()) return "expired";
  return "active";
}

export type CertRedeemReason =
  | "certificate_unknown"
  | "certificate_spent"
  | "certificate_expired"
  | "certificate_cancelled"
  | "certificate_currency";

/**
 * Сколько спишется с сертификата этим чеком: меньшее из остатка и суммы чека. Остаток
 * чека доплачивается обычным способом; покрыл целиком — способ оплаты ставит сервер.
 */
export function redeemPlan(
  cert: { status: string; balance: number; expiresAt: Date; currency: string } | null,
  sale: { total: number; currency: string },
  now: Date,
): { ok: true; amount: number; rest: number } | { ok: false; reason: CertRedeemReason } {
  if (!cert) return { ok: false, reason: "certificate_unknown" };
  const state = certState(cert, now);
  if (state === "cancelled") return { ok: false, reason: "certificate_cancelled" };
  if (state === "spent") return { ok: false, reason: "certificate_spent" };
  if (state === "expired") return { ok: false, reason: "certificate_expired" };
  // Валюты не складываются и не пересчитываются (CK, CL, EI): сертификат в евро чек в
  // долларах не оплачивает.
  if (cert.currency !== sale.currency) return { ok: false, reason: "certificate_currency" };
  const amount = round2(Math.min(cert.balance, sale.total));
  return { ok: true, amount, rest: round2(sale.total - amount) };
}

export function cancelCertAllowed(input: { status: string; reason: string }):
  | { ok: true }
  | { ok: false; reason: "already_cancelled" | "reason_required" } {
  if (input.status === "CANCELLED") return { ok: false, reason: "already_cancelled" };
  if (input.reason.trim().length < CERT_REASON_CHARS) return { ok: false, reason: "reason_required" };
  return { ok: true };
}

function round2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}
