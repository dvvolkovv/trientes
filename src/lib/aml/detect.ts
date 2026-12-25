/**
 * Сигналы AML — чистые правила (слайс IV, ТЗ «Безопасность, AML и защита данных»:
 * «подозрительные операции — дробление платежей, круговые переводы, резкий рост оборота у
 * новой компании — автоматические сигналы в очередь комплаенса; решение принимает
 * человек, всё в журнале»).
 *
 * Сигнал — **повод посмотреть, а не обвинение**: он ничего не блокирует и никого не
 * снимает. Снимает предприятие только человек (правило AR).
 *
 * **Числа — константы платформы, а не таблица по странам.** ТЗ просит лимиты «по странам
 * в админке», но лимиты без подтверждённой личности требуют KYC, а данных проверки Taler
 * ID у нас нет; порог по стране без человека, которого он ограничивает, — обещание, а не
 * правило (BE). Поэтому пороги здесь — пороги внимания, одни на всех, и названы словами.
 *
 * **Круговых переводов нет честно:** чтобы увидеть круг, нужны адреса плательщиков, а мы
 * знаем только адреса получения продавцов.
 */

/** Компания считается новой столько дней со дня заведения. */
export const NEW_COMPANY_DAYS = 90;
/** Оборот за неделю ниже этого не сигнал, сколько бы раз он ни вырос. */
export const SPIKE_FLOOR = 10_000;
/** Во сколько раз неделя должна превысить предыдущую. */
export const SPIKE_FACTOR = 5;
/** Дробление: столько платежей одного покупателя за сутки… */
export const STRUCTURING_COUNT = 5;
/** …каждый меньше этого… */
export const STRUCTURING_EACH_BELOW = 1_000;
/** …и вместе не меньше этого. */
export const STRUCTURING_SUM = 3_000;

export type Payment = {
  companyId: string;
  at: Date;
  currency: string;
  amount: number;
  /** Покупатель, если известен (привязанный чек, заказ вошедшего). */
  buyerKey: string | null;
};

export type TurnoverSpike = {
  kind: "TURNOVER_SPIKE";
  companyId: string;
  windowKey: string;
  facts: { currency: string; week: number; previousWeek: number; payments: number; companyAgeDays: number };
};

export type Structuring = {
  kind: "STRUCTURING";
  companyId: string;
  windowKey: string;
  facts: { currency: string; day: string; buyer: string; payments: number; sum: number; largest: number };
};

export type SanctionedAddress = {
  kind: "SANCTIONED_ADDRESS";
  companyId: string;
  windowKey: string;
  facts: { address: string; asset: string; listedName: string | null; programs: string | null };
};

export type AmlFinding = TurnoverSpike | Structuring | SanctionedAddress;

const DAY = 86_400_000;

function round2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

/** День в UTC: окно дробления — календарные сутки, как у потолков кассы (CK). */
export function utcDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Рост оборота у новой компании: последние 7 суток против предыдущих 7, по каждой валюте
 * отдельно (валюты не складываются — CK, CL, EI). Окно сигнала — день окончания недели,
 * поэтому ночной прогон завтра заведёт новый сигнал, только если рост продолжился.
 */
export function detectTurnoverSpikes(
  payments: readonly Payment[],
  companies: ReadonlyMap<string, { createdAt: Date }>,
  now: Date,
): TurnoverSpike[] {
  const weekStart = now.getTime() - 7 * DAY;
  const prevStart = now.getTime() - 14 * DAY;
  const sums = new Map<string, { week: number; prev: number; payments: number }>();
  for (const p of payments) {
    const t = p.at.getTime();
    if (t < prevStart || t > now.getTime()) continue;
    const key = `${p.companyId}|${p.currency}`;
    const row = sums.get(key) ?? { week: 0, prev: 0, payments: 0 };
    if (t >= weekStart) {
      row.week += p.amount;
      row.payments += 1;
    } else row.prev += p.amount;
    sums.set(key, row);
  }
  const out: TurnoverSpike[] = [];
  for (const [key, row] of sums) {
    const [companyId, currency] = key.split("|");
    const company = companies.get(companyId);
    if (!company) continue;
    const ageDays = Math.floor((now.getTime() - company.createdAt.getTime()) / DAY);
    if (ageDays > NEW_COMPANY_DAYS) continue;
    if (row.week < SPIKE_FLOOR) continue;
    // Прошлой недели не было — рост считается от нуля: у новой компании это и есть повод.
    if (row.prev > 0 && row.week < row.prev * SPIKE_FACTOR) continue;
    out.push({
      kind: "TURNOVER_SPIKE",
      companyId,
      windowKey: `${utcDay(now)}|${currency}`,
      facts: {
        currency,
        week: round2(row.week),
        previousWeek: round2(row.prev),
        payments: row.payments,
        companyAgeDays: ageDays,
      },
    });
  }
  return out;
}

/**
 * Дробление: один покупатель, одна компания, одни сутки, одна валюта — много платежей,
 * каждый под порогом, а вместе выше суммы. Покупатель без имени не группируется: по
 * анонимному чеку сказать «тот же человек» нечем, и выдумывать это нельзя.
 */
export function detectStructuring(payments: readonly Payment[]): Structuring[] {
  const groups = new Map<string, Payment[]>();
  for (const p of payments) {
    if (!p.buyerKey) continue;
    if (p.amount >= STRUCTURING_EACH_BELOW) continue;
    const key = `${p.companyId}|${p.buyerKey}|${utcDay(p.at)}|${p.currency}`;
    const list = groups.get(key) ?? [];
    list.push(p);
    groups.set(key, list);
  }
  const out: Structuring[] = [];
  for (const [key, list] of groups) {
    if (list.length < STRUCTURING_COUNT) continue;
    const sum = round2(list.reduce((a, p) => a + p.amount, 0));
    if (sum < STRUCTURING_SUM) continue;
    const [companyId, buyer, day, currency] = key.split("|");
    out.push({
      kind: "STRUCTURING",
      companyId,
      windowKey: `${day}|${buyer}|${currency}`,
      facts: {
        currency,
        day,
        buyer,
        payments: list.length,
        sum,
        largest: round2(Math.max(...list.map((p) => p.amount))),
      },
    });
  }
  return out;
}
