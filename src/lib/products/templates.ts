/**
 * Шаблоны атрибутов паспорта (ТЗ WPP, разделы 4 и 5), слайс DG.
 *
 * До слайса характеристики были свободными парами «ключ — значение», и это верно для
 * хвоста («у кабеля и у сыра общих колонок не бывает», решение BB), но неверно для
 * начала: продавец не знает, **что** от него ждут, и у трёх продавцов одной футболки
 * получались «размер», «Размер» и «size». Шаблон отвечает на этот вопрос за него.
 *
 * Шаблон — в коде, а не в базе: по нему строится форма, проверка и подписи на всех
 * языках, и новое поле приходит с переводом, а не пустой строкой (то же правило, что у
 * реестра типов и видов заведения). Свободные пары **остаются**: шаблон задаёт начало,
 * а не потолок.
 *
 * Собирается шаблон из двух частей — по типу позиции и по категории. Общий ключ у обеих
 * частей не дублируется: ближе к позиции — сильнее (тот же порядок, которым BD выбирает
 * ставку кэшбэка: товар → категория → предприятие).
 */
import { isProductCategory } from "@/lib/products/categories";
import { isProductKind, type ProductKind } from "@/lib/products/kinds";
import { RUBRIC_FIELD_LIBRARY } from "@/lib/rubrics/field-library";

// Тип поля живёт отдельным модулем: его читают оба реестра — этот и библиотека полей
// рубрик (слайс DX), — и обратный импорт замкнул бы круг.
export type { AttrField, AttrType } from "@/lib/products/attr-field";
import type { AttrField } from "@/lib/products/attr-field";

/** Поля по типу позиции — они осмысленны у любой категории этого типа. */
const BY_KIND: Record<ProductKind, readonly AttrField[]> = {
  GOODS: [
    { key: "model", type: "text", level: 2 },
    { key: "weight", type: "number", unit: "g", level: 2 },
    // Страна происхождения **убрана** из шаблона в слайсе EP: у неё появилась своя
    // колонка (`Product.originCountry`), которую читает соответствие по странам, и два
    // автора одного факта расходятся в первый же день (правило BI; то же решение, которым
    // DY убрал `format` из шаблона, когда вид стал свойством варианта). Живых значений в
    // этом атрибуте не было ни у одного паспорта — проверено запросом перед правкой.
  ],
  DIGITAL: [
    { key: "licenseType", type: "select", options: ["personal", "commercial", "team"], level: 2, axis: true },
    { key: "delivery", type: "select", options: ["code", "download", "account"], level: 2 },
    { key: "platform", type: "text", level: 2 },
  ],
  SERVICE: [
    { key: "duration", type: "number", unit: "min", level: 2 },
    { key: "where", type: "select", options: ["onsite", "visit", "online"], level: 2 },
    { key: "includes", type: "text", level: 2 },
  ],
  CLASS: [
    // Минимум шаблона «Занятие» из раздела 11 ТЗ: стиль, уровень, длительность, язык,
    // максимум участников, что взять с собой, противопоказания. Формата тут нет
    // намеренно: он стал осью паспорта (слайс DY), и два автора одного факта расошлись
    // бы — продавец объявил бы вид «онлайн» и характеристику «в студии» (правило BI).
    { key: "style", type: "text", level: 2 },
    { key: "level", type: "select", options: ["beginner", "intermediate", "advanced"], level: 2 },
    { key: "duration", type: "number", unit: "min", level: 2 },
    { key: "capacity", type: "number", unit: "place", level: 2 },
    { key: "forWhom", type: "text", level: 2 },
    { key: "bringWith", type: "text", level: 3 },
    { key: "contraindications", type: "text", level: 3 },
  ],
  BOOKING: [
    { key: "resource", type: "text", level: 2 },
    { key: "slotLength", type: "number", unit: "min", level: 2 },
    { key: "capacity", type: "number", unit: "person", level: 2 },
  ],
  PASS: [
    { key: "visits", type: "number", unit: "visit", level: 2, axis: true },
    // «Длительность абонемента» из ТЗ 12.1 — это и есть ось: 1 / 6 / 12 месяцев.
    { key: "validDays", type: "number", unit: "day", level: 2, axis: true },
    { key: "transferable", type: "select", options: ["yes", "no"], level: 3 },
  ],
};

/** Уточнение по категории — поверх типа. Заведены те, где спрашивать нечего иное. */
const BY_CATEGORY: Record<string, readonly AttrField[]> = {
  food: [
    { key: "netWeight", type: "number", unit: "g", level: 2, axis: true },
    { key: "shelfLife", type: "number", unit: "day", level: 2 },
    { key: "storage", type: "text", level: 3 },
    { key: "allergens", type: "text", level: 3 },
  ],
  drinks: [
    { key: "volume", type: "number", unit: "ml", level: 2, axis: true },
    { key: "abv", type: "number", unit: "%", level: 2 },
    { key: "storage", type: "text", level: 3 },
  ],
  electronics: [
    // «Объём памяти» из ТЗ 12.1 — ось электроники.
    { key: "memory", type: "number", unit: "GB", level: 3, axis: true },
    { key: "power", type: "number", unit: "W", level: 2 },
    { key: "voltage", type: "number", unit: "V", level: 2 },
    { key: "warrantyMonths", type: "number", unit: "mo", level: 3 },
  ],
  clothing: [
    { key: "size", type: "text", level: 2, axis: true },
    { key: "color", type: "text", level: 2, axis: true },
    { key: "material", type: "text", level: 2 },
    { key: "care", type: "text", level: 3 },
  ],
  beauty: [
    { key: "volume", type: "number", unit: "ml", level: 2, axis: true },
    { key: "skinType", type: "text", level: 2 },
    { key: "allergens", type: "text", level: 3 },
  ],
  health: [
    { key: "form", type: "text", level: 2 },
    { key: "contraindications", type: "text", level: 3 },
  ],
  auto: [
    { key: "fits", type: "text", level: 2 },
    { key: "partNumber", type: "text", level: 2 },
  ],
  materials: [
    { key: "dimensions", type: "text", level: 2, axis: true },
    { key: "material", type: "text", level: 2 },
  ],
  home: [{ key: "dimensions", type: "text", level: 2, axis: true }],
  industrial: [{ key: "standard", type: "text", level: 3 }],
  agriculture: [{ key: "netWeight", type: "number", unit: "kg", level: 2, axis: true }],
  services: [],
  other: [],
};

/** Все ключи шаблонов — по ним тест требует подписи на каждом языке. */
const ALL_FIELDS: readonly AttrField[] = [
  ...Object.values(BY_KIND).flat(),
  ...Object.values(BY_CATEGORY).flat(),
  // Библиотека полей рубрик (DX) — те же подписи, тот же тест границы: поле, выбранное
  // администратором справочника, обязано прийти со словами на всех языках.
  ...RUBRIC_FIELD_LIBRARY,
];

export const ALL_ATTR_KEYS: readonly string[] = Array.from(new Set(ALL_FIELDS.map((f) => f.key))).sort();

/** Единицы шаблонов — их печатает страница и произносит синтез аудиоверсии (DL). */
export const ALL_ATTR_UNITS: readonly string[] = Array.from(
  new Set(ALL_FIELDS.map((f) => f.unit).filter((u): u is string => Boolean(u))),
).sort();

/** Все значения закрытых списков — им тоже нужны слова. */
export const ALL_ATTR_OPTIONS: readonly { key: string; option: string }[] = Array.from(
  new Map(
    ALL_FIELDS.filter((f) => f.options).flatMap((f) =>
      f.options!.map((o) => [`${f.key}.${o}`, { key: f.key, option: o }] as const),
    ),
  ).values(),
);

/**
 * Шаблон по тем частям, которые известны. Нужен каталогу (слайс EB): там тип бывает не
 * выбран вовсе, и подставлять за человека `GOODS` значило бы предложить ему фильтры
 * товара на странице, где он ищет занятие. Порядок тот же: рубрика ближе к позиции, чем
 * категория, а категория — чем тип (порядок BD), общий ключ не дублируется.
 */
export function templateForPartial(
  kind: ProductKind | null,
  category: string | null,
  rubricFields: readonly AttrField[] = [],
): AttrField[] {
  const byKind = kind ? BY_KIND[kind] : [];
  const byCategory = category && isProductCategory(category) ? (BY_CATEGORY[category] ?? []) : [];
  const out: AttrField[] = [];
  const seen = new Set<string>();
  for (const field of [...rubricFields, ...byCategory, ...byKind]) {
    if (seen.has(field.key)) continue;
    seen.add(field.key);
    out.push(field);
  }
  return out;
}

/**
 * Шаблон позиции: поля типа, затем уточнения категории. Неизвестный тип читается как
 * товар — у заведения паспорта тип всегда есть, и форма без полей была бы пустой.
 */
export function templateFor(kind: string, category: string, rubricFields: readonly AttrField[] = []): AttrField[] {
  return templateForPartial(isProductKind(kind) ? kind : "GOODS", category, rubricFields);
}

export type AttrValue = { key: string; value: string; unit?: string };

/**
 * Значение по шаблону: число — числом, закрытый список — своим значением. Отказ вслух, а
 * не молчаливое обнуление: молча выброшенная характеристика через месяц читается как
 * «продавец её не указал».
 */
export function checkAttrValue(field: AttrField, value: string): boolean {
  const text = value.trim();
  if (!text) return true;
  if (field.type === "number") return /^-?\d+([.,]\d+)?$/.test(text);
  if (field.type === "select") return (field.options ?? []).includes(text);
  return text.length <= 400;
}

/** Первая негодная строка шаблона — её ключ и уходит в отказ формы. */
export function badTemplateAttr(
  kind: string,
  category: string,
  attrs: readonly AttrValue[],
  rubricFields: readonly AttrField[] = [],
): string | null {
  const fields = new Map(templateFor(kind, category, rubricFields).map((f) => [f.key, f]));
  for (const a of attrs) {
    const field = fields.get(a.key);
    if (field && !checkAttrValue(field, a.value)) return a.key;
  }
  return null;
}

/**
 * Чего не хватает по шаблону до уровня `level`. Пустое значение и отсутствие строки —
 * одно и то же: незаполненное поле не заполнено.
 */
export function missingTemplateFields(
  kind: string,
  category: string,
  attrs: readonly AttrValue[],
  level: 1 | 2 | 3,
  rubricFields: readonly AttrField[] = [],
): string[] {
  const filled = new Set(attrs.filter((a) => a.value.trim()).map((a) => a.key));
  return templateFor(kind, category, rubricFields)
    .filter((f) => f.level <= level && !filled.has(f.key))
    .map((f) => f.key);
}

/** Единица поля шаблона: её печатает страница, а продавец не набирает руками. */
export function unitOfField(
  kind: string,
  category: string,
  key: string,
  rubricFields: readonly AttrField[] = [],
): string | undefined {
  return templateFor(kind, category, rubricFields).find((f) => f.key === key)?.unit;
}

/**
 * Оси, по которым модель этой категории разветвляется на варианты (ТЗ 12.1). Пусто —
 * ось задаётся своим названием: закрытый список без двери наружу был бы тупиком у
 * «прочего» (приём своей рубрики документов BV).
 */
export function axisFieldsFor(kind: string, category: string): AttrField[] {
  return templateFor(kind, category).filter((f) => f.axis === true);
}
