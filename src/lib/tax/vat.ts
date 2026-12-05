/**
 * Налог в предложении и чеке — чистые правила, без Prisma. Спека
 * `docs/superpowers/specs/2026-12-05-merchant-vat-receipt-design.md`.
 *
 * Главное решение слайса: **налоговое право мы не исполняем**. Ставку заявляет продавец
 * числом, а платформа считает арифметику и печатает заявленное. Реестр ставок по странам
 * ниже — подсказка со штампом даты проверки, а не закон: ставки меняются (Эстония,
 * Словакия и Румыния сменили их за один 2025 год), и своя таблица отстала бы молча —
 * тот же разбор, которым BN отказался держать свой список часовых зон.
 *
 * Второе решение: **цена включает налог**. Розничная цена в ЕС обязана быть с НДС, и
 * налог выделяется из неё, а не добавляется сверху: иначе в чеке человек заплатил бы
 * больше, чем обещала витрина, то есть витрина перестала бы быть обещанием (правило BC).
 */

export const TAX_REGIMES = ["UNSPECIFIED", "VAT", "NOT_VAT"] as const;
export type TaxRegime = (typeof TAX_REGIMES)[number];

export function isTaxRegime(value: string): value is TaxRegime {
  return (TAX_REGIMES as readonly string[]).includes(value);
}

/** Копейки: считаем в целых сотых и округляем от половины вверх — как касса CK. */
function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Ставка с клавиатуры телефона: запятая и точка значат одно. Один знак после запятой —
 * ставки вида 13,5 % (Ирландия) и 25,5 % (Финляндия) существуют, двух знаков у ставок
 * не бывает. Сотня и больше — это не ставка, а опечатка (прецедент: 500 % кэшбэка в BC).
 */
export function parseTaxPercent(raw: string | null | undefined): { ok: true; value: number | null } | { ok: false } {
  const text = (raw ?? "").trim().replace(",", ".");
  if (!text) return { ok: true, value: null };
  if (!/^\d{1,2}(\.\d)?$/.test(text)) return { ok: false };
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0 || value >= 100) return { ok: false };
  return { ok: true, value };
}

/**
 * Налог внутри суммы. Округление по строке, а не по чеку: строка — то, что человек
 * проверяет глазами, и сумма строк обязана сойтись с итогом до копейки.
 */
export function splitGross(gross: number, percent: number): { net: number; tax: number } {
  if (percent <= 0) return { net: round2(gross), tax: 0 };
  const tax = round2((gross * percent) / (100 + percent));
  return { net: round2(gross - tax), tax };
}

/**
 * Режим предприятия сильнее ставки позиции. Снялся с учёта и забыл почистить ставки —
 * чек всё равно не печатает НДС, которого продавец не платит; режим не назван — мы не
 * знаем и молчим (объявить живое предприятие плательщиком за него нельзя).
 */
export function effectiveTaxPercent(percent: number | null | undefined, regime: TaxRegime): number | null {
  if (regime !== "VAT") return null;
  if (percent === null || percent === undefined) return null;
  if (!Number.isFinite(percent) || percent < 0 || percent >= 100) return null;
  return percent;
}

export function lineTax(
  sum: number,
  percent: number | null | undefined,
  regime: TaxRegime,
): { percent: number | null; tax: number; net: number } {
  const rate = effectiveTaxPercent(percent, regime);
  if (rate === null) return { percent: null, tax: 0, net: round2(sum) };
  const { net, tax } = splitGross(sum, rate);
  return { percent: rate, tax, net };
}

export type TaxRateRow = { percent: number; gross: number; net: number; tax: number };

export type TaxSummary = {
  gross: number;
  net: number;
  taxTotal: number;
  /** Разбивка по ставкам — её требует документ с НДС в ЕС. Считается из строк. */
  byRate: TaxRateRow[];
  /** Сумма строк без заявленной ставки: в разбивку они не идут, в итог входят. */
  untaxedGross: number;
};

export function taxSummary(
  lines: readonly { sum: number; taxPercent: number | null | undefined }[],
  regime: TaxRegime,
): TaxSummary {
  const byRate = new Map<number, TaxRateRow>();
  let gross = 0;
  let taxTotal = 0;
  let untaxedGross = 0;

  for (const line of lines) {
    const { percent, tax, net } = lineTax(line.sum, line.taxPercent, regime);
    gross = round2(gross + line.sum);
    if (percent === null) {
      untaxedGross = round2(untaxedGross + line.sum);
      continue;
    }
    taxTotal = round2(taxTotal + tax);
    const row = byRate.get(percent) ?? { percent, gross: 0, net: 0, tax: 0 };
    row.gross = round2(row.gross + line.sum);
    row.net = round2(row.net + net);
    row.tax = round2(row.tax + tax);
    byRate.set(percent, row);
  }

  return {
    gross,
    net: round2(gross - taxTotal),
    taxTotal,
    // По убыванию: стандартная ставка первой, как в документе.
    byRate: [...byRate.values()].sort((a, b) => b.percent - a.percent),
    untaxedGross,
  };
}

/**
 * Обычные ставки страны — **подсказка** форме, а не закон. Нажатие подставляет число,
 * которое продавец вправе исправить; рядом на экране стоит дата проверки, чтобы
 * устаревшая подсказка была видна глазом, а не принята за истину.
 *
 * Стандартная ставка идёт первой (накрыто тестом). Страны — те, где у нас есть живые
 * предприятия, плюс остальной ЕС и Швейцария: страны без подсказки просто набирают
 * ставку руками, и это честнее выдуманного числа.
 */
export const COUNTRY_TAX_HINTS: Record<string, { rates: number[]; checkedOn: string }> = {
  AT: { rates: [20, 13, 10, 0], checkedOn: "2026-12-05" },
  BE: { rates: [21, 12, 6, 0], checkedOn: "2026-12-05" },
  BG: { rates: [20, 9, 0], checkedOn: "2026-12-05" },
  CH: { rates: [8.1, 3.8, 2.6, 0], checkedOn: "2026-12-05" },
  CY: { rates: [19, 9, 5, 0], checkedOn: "2026-12-05" },
  CZ: { rates: [21, 12, 0], checkedOn: "2026-12-05" },
  DE: { rates: [19, 7, 0], checkedOn: "2026-12-05" },
  DK: { rates: [25, 0], checkedOn: "2026-12-05" },
  EE: { rates: [24, 9, 0], checkedOn: "2026-12-05" },
  ES: { rates: [21, 10, 4, 0], checkedOn: "2026-12-05" },
  FI: { rates: [25.5, 14, 10, 0], checkedOn: "2026-12-05" },
  FR: { rates: [20, 10, 5.5, 2.1], checkedOn: "2026-12-05" },
  GR: { rates: [24, 13, 6, 0], checkedOn: "2026-12-05" },
  HR: { rates: [25, 13, 5, 0], checkedOn: "2026-12-05" },
  HU: { rates: [27, 18, 5, 0], checkedOn: "2026-12-05" },
  IE: { rates: [23, 13.5, 9, 0], checkedOn: "2026-12-05" },
  IT: { rates: [22, 10, 5, 4], checkedOn: "2026-12-05" },
  LT: { rates: [21, 9, 5, 0], checkedOn: "2026-12-05" },
  LU: { rates: [17, 14, 8, 3], checkedOn: "2026-12-05" },
  LV: { rates: [21, 12, 5, 0], checkedOn: "2026-12-05" },
  MT: { rates: [18, 12, 7, 5], checkedOn: "2026-12-05" },
  NL: { rates: [21, 9, 0], checkedOn: "2026-12-05" },
  PL: { rates: [23, 8, 5, 0], checkedOn: "2026-12-05" },
  PT: { rates: [23, 13, 6, 0], checkedOn: "2026-12-05" },
  RO: { rates: [21, 11, 0], checkedOn: "2026-12-05" },
  SE: { rates: [25, 12, 6, 0], checkedOn: "2026-12-05" },
  SI: { rates: [22, 9.5, 5, 0], checkedOn: "2026-12-05" },
  SK: { rates: [23, 19, 5, 0], checkedOn: "2026-12-05" },
};

/** Код страны читается в любом написании; название страны кодом не считается. */
export function countryTaxHint(code: string | null | undefined): { rates: number[]; checkedOn: string } | null {
  const key = (code ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(key)) return null;
  return COUNTRY_TAX_HINTS[key] ?? null;
}
