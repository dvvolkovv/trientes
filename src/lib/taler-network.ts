/**
 * Переводы в сети Taler: ряд, который ведёт служба статистики сети (`taler-stats`).
 *
 * У карточки Taler уже есть **наше** чтение цепи (слайс FR, `chain-turnover.ts`):
 * прогон слушает новые блоки и складывает прочитанное, потому что узел помнит
 * состояние около ста минут и сутки задним числом не прочитать. Служба считает то
 * же самое и считает лучше — вся история с генезиса, ноль пропусков, сверка со
 * вторым источником и доля моста Trientes, которой у нас нет вовсе.
 *
 * Поэтому у Taler число даёт служба, а наше чтение прячется: два числа об одном
 * факте на одной карточке — это правило CV («один факт — одно место») и BI («у
 * числа один автор»). Молчит служба — возвращается наше, со своей подписью.
 *
 * **Суммы — целые планки строкой, и ни одного `number`.** Дневная сумма доходит до
 * 7×10^16 планок, а это за пределом точного целого в JavaScript: разбираем
 * `BigInt` и делим на 10^decimals только при показе (задание, раздел 0).
 *
 * **В доллары не переводим.** Эти числа не прибавляются к «Объёму 24 ч»: объём
 * обмена — торги одной площадки, переводы сети — всё движение монеты.
 */

export const TALER_NETWORK_API = "/exchange-api/taler-network";

/** Служба пишет `summary.json` раз в две минуты — чаще спрашивать нечего. */
export const TALER_NETWORK_POLL_MS = 120_000;

/**
 * Старше этого — к строке приписка «данные на ЧЧ:ММ» (дополнение к заданию,
 * п. 1: пять пропущенных записей службы). Строку и график при этом не прячем.
 */
export const TALER_STALE_MS = 10 * 60 * 1000;

/**
 * Окно часового графика. Служба отдаёт часовой ряд за 90 суток (2160 строк), а
 * показываем последние трое: подпись говорит, какое окно показано (правило BK).
 *
 * **Дневной ряд не режем вовсе** (этап 3, раздел 3): «весь объём сети» — это вся
 * история, и график под строкой итогов обязан показывать те же строки, которые в
 * ней сложены. Тысяча столбцов — её и рисуем, а масштаб и прокрутку человек
 * выбирает сам, как у свечей.
 */
export const TALER_HOUR_WINDOW = 72;

/** Второй итог — тридцать последних полных суток (этап 3, раздел 2). */
export const TALER_RECENT_DAYS = 30;

export const TALER_INTERVALS = ["1d", "1h"] as const;
export type TalerInterval = (typeof TALER_INTERVALS)[number];

export type TalerLast24h = {
  transfers: number;
  /** Сумма в планках (10^-decimals TAL). */
  amount: bigint;
  /** Число транзакций с комиссией; служба бывает его не знает. */
  txs: number | null;
  /** Доля моста Trientes — часть `amount`, а не слагаемое к нему. */
  ours: { transfers: number; amount: bigint };
};

export type TalerNetworkSummary = {
  decimals: number;
  updatedAt: number;
  coverage: { fromTime: number; complete: boolean };
  /** `null` — суток ещё не покрыто: строки не будет, график будет. */
  last24h: TalerLast24h | null;
};

export type TalerRow = {
  /** Начало периода, секунды UTC. */
  t: number;
  transfers: number;
  amount: bigint;
  txs: number | null;
  oursTransfers: number;
  oursAmount: bigint;
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const whole = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;

/**
 * Сумма приходит **строкой из одних цифр** — так в задании, и проверяем строго:
 * число вместо строки означает, что служба (или прокси) потеряла точность, а
 * дробная запись — что это уже не планки.
 */
const planck = (v: unknown): bigint | null => {
  if (typeof v !== "string" || !/^\d+$/.test(v)) return null;
  try {
    return BigInt(v);
  } catch {
    return null;
  }
};

/**
 * Разбор `summary.json`. Любое расхождение формы — отказ целиком (дополнение,
 * п. 2–3): «разобралось наполовину» на экране выглядит как настоящее число.
 *
 * `check` — сверка службы со вторым источником. `mismatch` (числа не сошлись) и
 * `stale` (сверка старше двух часов) значат, что **служба сама им не верит**, —
 * такие числа не показываем даже с припиской.
 */
export function parseTalerSummary(raw: unknown): TalerNetworkSummary | null {
  if (!isObject(raw)) return null;
  if (raw.chain !== "taler" || raw.symbol !== "TAL") return null;
  if (raw.decimals !== 12) return null;
  if (typeof raw.check !== "string" || raw.check !== "ok") return null;
  const updatedAt = whole(raw.updatedAt);
  if (updatedAt == null) return null;

  if (!isObject(raw.coverage)) return null;
  const fromTime = whole(raw.coverage.fromTime);
  if (fromTime == null || typeof raw.coverage.complete !== "boolean") return null;

  let last24h: TalerLast24h | null = null;
  if (raw.last24h !== null) {
    if (!isObject(raw.last24h)) return null;
    const transfers = whole(raw.last24h.transfers);
    const amount = planck(raw.last24h.amount);
    const txs = raw.last24h.txs === null ? null : whole(raw.last24h.txs);
    if (transfers == null || amount == null) return null;
    if (raw.last24h.txs !== null && txs == null) return null;
    if (!isObject(raw.last24h.ours)) return null;
    const oursTransfers = whole(raw.last24h.ours.transfers);
    const oursAmount = planck(raw.last24h.ours.amount);
    if (oursTransfers == null || oursAmount == null) return null;
    // Доля — часть целого: больше целого её не бывает, и такой ответ не верен.
    if (oursAmount > amount || oursTransfers > transfers) return null;
    last24h = { transfers, amount, txs, ours: { transfers: oursTransfers, amount: oursAmount } };
  }

  return {
    decimals: raw.decimals,
    updatedAt,
    coverage: { fromTime, complete: raw.coverage.complete },
    last24h,
  };
}

/**
 * Разбор ряда. Строка — ровно шесть элементов (дополнение, п. 3), время строго
 * по возрастанию: неупорядоченный ряд рисует график, который читается как
 * настоящий.
 */
export function parseTalerSeries(raw: unknown, interval: TalerInterval): TalerRow[] | null {
  if (!isObject(raw) || raw.interval !== interval || !Array.isArray(raw.rows)) return null;
  const out: TalerRow[] = [];
  for (const row of raw.rows) {
    if (!Array.isArray(row) || row.length !== 6) return null;
    const t = whole(row[0]);
    const transfers = whole(row[1]);
    const amount = planck(row[2]);
    const txs = row[3] === null ? null : whole(row[3]);
    const oursTransfers = whole(row[4]);
    const oursAmount = planck(row[5]);
    if (t == null || t <= 0 || transfers == null || amount == null) return null;
    if (row[3] !== null && txs == null) return null;
    if (oursTransfers == null || oursAmount == null) return null;
    if (oursAmount > amount || oursTransfers > transfers) return null;
    const prev = out[out.length - 1];
    if (prev && t <= prev.t) return null;
    out.push({ t, transfers, amount, txs, oursTransfers, oursAmount });
  }
  return out;
}

/**
 * Планки → строка на языке страницы, два знака.
 *
 * **Отсекаем, а не округляем**: чужое число не завышаем, и правило задания
 * «меньше 0,01 — «< 0,01»» получается из этого само. Ноль — это ноль, а не
 * «мало»: «< 0,01» у нулевого столбца было бы неправдой.
 */
/** Проект целится в ES2017, где литерала `0n` нет (см. `coin-card-supply.ts`). */
export function formatPlanck(amount: bigint, decimals: number, locale: string): string {
  if (amount === BigInt(0)) return "0";
  const scale = BigInt(10) ** BigInt(decimals);
  const cents = (amount * BigInt(100)) / scale;
  if (cents === BigInt(0)) {
    const zero = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(0.01);
    return `< ${zero}`;
  }
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(cents) / 100);
}

/** Планки → число для графика. Там нужна высота столбца, а не точная копейка. */
export function planckToNumber(amount: bigint, decimals: number): number {
  const scale = BigInt(10) ** BigInt(decimals);
  const whole = amount / scale;
  const rest = amount % scale;
  return Number(whole) + Number(rest) / Number(scale);
}

/** Штамп из будущего ветхим не считается: часы службы могут спешить (приём AZ). */
export function isSummaryStale(updatedAt: number, now: number): boolean {
  return now - updatedAt > TALER_STALE_MS;
}

export function takeSeriesWindow(rows: readonly TalerRow[], interval: TalerInterval): TalerRow[] {
  if (interval === "1d") return rows.slice();
  return rows.slice(Math.max(0, rows.length - TALER_HOUR_WINDOW));
}

/**
 * Итоги ряда: за всё время и за тридцать последних полных суток.
 *
 * Считаются **суммой строк `1d.json`**, а не берутся готовым полем службы, хотя
 * с 15.12 она отдаёт и `total`, и `last30d`. Их определения другие — все полные
 * **часы** до сейчас и скользящие 720 часов против полных **суток**, — и числа
 * расходятся. Строка итогов стоит прямо над графиком этих же строк: человек
 * вправе сложить столбцы и получить её число (правило CV, «один факт — одно
 * место»).
 *
 * `last30` — `null`, пока суток меньше тридцати: число за неполное окно под
 * подписью «за 30 суток» занижает его молча (правило BK).
 */
export type TalerTotals = {
  transfers: number;
  amount: bigint;
  oursTransfers: number;
  oursAmount: bigint;
};

export function sumTalerRows(rows: readonly TalerRow[]): TalerTotals {
  let transfers = 0;
  let oursTransfers = 0;
  let amount = BigInt(0);
  let oursAmount = BigInt(0);
  for (const r of rows) {
    transfers += r.transfers;
    oursTransfers += r.oursTransfers;
    amount += r.amount;
    oursAmount += r.oursAmount;
  }
  return { transfers, amount, oursTransfers, oursAmount };
}

export type TalerSeriesTotals = {
  all: TalerTotals;
  last30: TalerTotals | null;
};

export function talerTotals(rows: readonly TalerRow[]): TalerSeriesTotals | null {
  if (rows.length === 0) return null;
  return {
    all: sumTalerRows(rows),
    last30:
      rows.length >= TALER_RECENT_DAYS
        ? sumTalerRows(rows.slice(rows.length - TALER_RECENT_DAYS))
        : null,
  };
}

/**
 * Итоги через границу сервер → браузер. `BigInt` в полезной нагрузке не
 * передаётся, поэтому суммы едут **строкой из цифр** — той же записью, какой их
 * пишет сама служба, и тем же разбором поднимаются обратно.
 */
export type SerializedTotals = {
  all: [transfers: number, amount: string, oursTransfers: number, oursAmount: string];
  last30: [transfers: number, amount: string, oursTransfers: number, oursAmount: string] | null;
};

const packTotals = (t: TalerTotals): SerializedTotals["all"] => [
  t.transfers,
  t.amount.toString(),
  t.oursTransfers,
  t.oursAmount.toString(),
];

export function serializeTotals(totals: TalerSeriesTotals): SerializedTotals {
  return { all: packTotals(totals.all), last30: totals.last30 ? packTotals(totals.last30) : null };
}

const unpackTotals = (p: unknown): TalerTotals | null => {
  if (!Array.isArray(p) || p.length !== 4) return null;
  const transfers = whole(p[0]);
  const amount = planck(p[1]);
  const oursTransfers = whole(p[2]);
  const oursAmount = planck(p[3]);
  if (transfers == null || amount == null || oursTransfers == null || oursAmount == null) return null;
  if (oursAmount > amount || oursTransfers > transfers) return null;
  return { transfers, amount, oursTransfers, oursAmount };
};

/** Разбор итогов на стороне браузера; форма не та — итогов нет (не «нули»). */
export function parseTotals(raw: unknown): TalerSeriesTotals | null {
  if (!isObject(raw)) return null;
  const all = unpackTotals(raw.all);
  if (!all) return null;
  if (raw.last30 === null) return { all, last30: null };
  const last30 = unpackTotals(raw.last30);
  return last30 ? { all, last30 } : null;
}
