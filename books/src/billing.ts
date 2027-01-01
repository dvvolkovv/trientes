/**
 * Подписка организации (слайс KO): состояние выводится из тарифа и трёх штампов, а не
 * хранится — иначе штамп «оплачено» и состояние «оплачено» разошлись бы в первый же день.
 *
 * Состояния: free (тариф без цены) · trial (идёт пробный период) · paid (оплачено по день)
 * · due (покрытие кончилось, идёт отсрочка) · lapsed (отсрочка кончилась). Только lapsed
 * запирает запись проводок; чтение, отчёты и выгрузки остаются — данные принадлежат
 * организации, а не подписке.
 */

export const GRACE_DAYS = 14;
const DAY = 86_400_000;

export type BillingState = "free" | "trial" | "paid" | "due" | "lapsed";
export type BillingView = {
  state: BillingState;
  /** trial — конец пробного периода; paid — последний оплаченный день; due — конец отсрочки. */
  until: string | null;
};

export type PlanPrice = { price: { toString(): string } | null };
export type TenantBilling = { planSince: Date; trialEndsAt: Date | null; paidUntil: Date | null };

export function isPaidPlan(p: PlanPrice): boolean {
  return p.price !== null && Number(p.price.toString()) > 0;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Конец оплаченного дня (UTC): paidUntil — дата, оплачен весь день целиком. */
function paidEnd(d: Date): number {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + DAY;
}

export function billingState(plan: PlanPrice, t: TenantBilling, now: Date = new Date()): BillingView {
  if (!isPaidPlan(plan)) return { state: "free", until: null };
  const n = now.getTime();
  if (t.trialEndsAt && n < t.trialEndsAt.getTime()) return { state: "trial", until: iso(t.trialEndsAt) };
  if (t.paidUntil && n < paidEnd(t.paidUntil)) return { state: "paid", until: iso(t.paidUntil) };
  // Покрытие кончилось — отсрочка считается от самого позднего из: перехода на тариф,
  // конца пробного периода, конца оплаченного дня. Новый платный тариф без пробного
  // периода получает те же четырнадцать дней, чтобы успеть оплатить первый счёт.
  const covered = Math.max(t.planSince.getTime(), t.trialEndsAt?.getTime() ?? 0, t.paidUntil ? paidEnd(t.paidUntil) : 0);
  const graceEnd = covered + GRACE_DAYS * DAY;
  if (n < graceEnd) return { state: "due", until: iso(new Date(graceEnd - 1)) };
  return { state: "lapsed", until: null };
}

/** Прибавить период: месяц или год, с конца месяца на конец (31 янв + месяц = 28/29 фев). */
function addPeriod(from: Date, period: "MONTH" | "YEAR"): Date {
  const y = from.getUTCFullYear(), m = from.getUTCMonth(), d = from.getUTCDate();
  const ty = period === "YEAR" ? y + 1 : y + Math.floor((m + 1) / 12);
  const tm = period === "YEAR" ? m : (m + 1) % 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return new Date(Date.UTC(ty, tm, Math.min(d, last)));
}

/**
 * Следующий период к оплате: со дня после оплаченного, а если оплаченного нет или оно давно
 * кончилось — с сегодня (задним числом за простой счёт не выставляем). Конец — день перед
 * тем же числом следующего периода.
 */
export function nextPeriod(period: "MONTH" | "YEAR", paidUntil: Date | null, now: Date = new Date(), trialEndsAt: Date | null = null): { from: string; to: string } {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const afterPaid = paidUntil ? new Date(paidEnd(paidUntil)) : null;
  // Пробный период не продаётся: оплачиваемый период начинается со дня после его конца.
  const afterTrial = trialEndsAt && trialEndsAt.getTime() > now.getTime()
    ? new Date(Date.UTC(trialEndsAt.getUTCFullYear(), trialEndsAt.getUTCMonth(), trialEndsAt.getUTCDate())) : null;
  const from = new Date(Math.max(today.getTime(), afterPaid?.getTime() ?? 0, afterTrial?.getTime() ?? 0));
  const to = new Date(addPeriod(from, period).getTime() - DAY);
  return { from: iso(from), to: iso(to) };
}

/** Новый оплаченный день — позднейший из прежнего и конца оплаченного периода. */
export function extendPaid(paidUntil: Date | null, periodTo: Date): Date {
  return paidUntil && paidUntil.getTime() > periodTo.getTime() ? paidUntil : periodTo;
}

export type Limits = { users: number | null; documentsPerMonth: number | null; countries: number | null; features: string[] };

export function limitsOf(raw: unknown): Limits {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null);
  return {
    users: num(o.users),
    documentsPerMonth: num(o.documentsPerMonth),
    countries: num(o.countries),
    features: Array.isArray(o.features) ? o.features.filter((x): x is string => typeof x === "string") : [],
  };
}

/** Начало текущего месяца UTC — окно счёта документов. */
export function monthStart(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}
