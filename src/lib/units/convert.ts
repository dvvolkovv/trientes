/**
 * Пересчёт метрических величин в имперские (ТЗ WPP 17, строка «Единицы измерения и
 * размеры»), слайс FB.
 *
 * Пересчёт — **показ, а не данные**: в базе остаётся то, что заявил продавец в метрике, а
 * имперское значение считается при отрисовке и стоит рядом. Подменить значение продавца
 * своим вычислением нельзя (правило BI «у факта один автор»), а в публичное API и в
 * schema.org уходит метрика: пересчёт принадлежит экрану, как видимость остатка в EX.
 *
 * Систем три, а не две. Масса и длина у США и Великобритании одинаковы (oz, lb, in, ft),
 * а **объём различается**: жидкая унция 29,5735 мл против 28,4131, галлон 3,7854 л против
 * 4,5461. Один переключатель «имперские» на оба соврал бы в объёме — то же решение,
 * которым DR отказался держать одну ставку налога на все страны.
 */

export const UNIT_SYSTEMS = ["METRIC", "US", "UK"] as const;
export type UnitSystem = (typeof UNIT_SYSTEMS)[number];

export function isUnitSystem(v: unknown): v is UnitSystem {
  return typeof v === "string" && (UNIT_SYSTEMS as readonly string[]).includes(v);
}

/**
 * Делители: сколько метрических единиц в одной имперской. Числа точные по определению
 * (фунт и дюйм закреплены соглашением 1959 года), поэтому они в коде, а не в базе —
 * здесь нечему устареть.
 */
const FACTORS: Record<string, { us?: { unit: string; per: number }; uk?: { unit: string; per: number } }> = {
  // Масса — одинаково в обеих системах.
  g: { us: { unit: "oz", per: 28.349523125 }, uk: { unit: "oz", per: 28.349523125 } },
  kg: { us: { unit: "lb", per: 0.45359237 }, uk: { unit: "lb", per: 0.45359237 } },
  // Длина — тоже одинаково.
  mm: { us: { unit: "in", per: 25.4 }, uk: { unit: "in", per: 25.4 } },
  cm: { us: { unit: "in", per: 2.54 }, uk: { unit: "in", per: 2.54 } },
  m: { us: { unit: "ft", per: 0.3048 }, uk: { unit: "ft", per: 0.3048 } },
  // Объём — здесь системы расходятся, и ровно поэтому их две, а не одна.
  ml: { us: { unit: "flozUs", per: 29.5735295625 }, uk: { unit: "flozUk", per: 28.4130625 } },
  l: { us: { unit: "galUs", per: 3.785411784 }, uk: { unit: "galUk", per: 4.54609 } },
};

/** Единицы, которые вообще умеем пересчитать — их печатает тест границы. */
export const CONVERTIBLE_UNITS: readonly string[] = Object.keys(FACTORS).sort();

export type Converted = { value: number; unit: string };

/**
 * Пересчёт одной величины. `null` — не пересчитываем, и это нормальный ответ: минуты,
 * гигабайты, ватты и места в системе измерения не нуждаются, а в метрике покупателю
 * показывается исходное значение без скобок.
 *
 * Округление — до двух знаков и не меньше трёх значащих цифр: «8.8 oz» читается, а
 * «8.81849 oz» выдаёт наш калькулятор за точность, которой у заявленного значения нет.
 */
export function convertUnit(value: number, unit: string, system: UnitSystem): Converted | null {
  if (system === "METRIC") return null;
  if (!Number.isFinite(value)) return null;
  const row = FACTORS[unit];
  if (!row) return null;
  const target = system === "US" ? row.us : row.uk;
  if (!target) return null;
  const raw = value / target.per;
  return { value: round(raw), unit: target.unit };
}

function round(v: number): number {
  const abs = Math.abs(v);
  // Мелкая величина теряет смысл при округлении до двух знаков: 0,5 мм это 0,02 дюйма.
  const digits = abs === 0 ? 0 : abs < 1 ? 3 : abs < 10 ? 2 : 1;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/**
 * Число из строки характеристики: продавец пишет и «250», и «2,5» (запятая — живой ввод
 * по-русски), а всё остальное числом не является и пересчёту не подлежит.
 */
export function numberFromText(raw: string): number | null {
  const text = raw.trim().replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}
