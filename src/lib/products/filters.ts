/**
 * Фильтры каталога (ТЗ конструктора занятий, путь покупателя: «поиск или каталог по
 * рубрикам … плюс фильтры шаблона (уровень, язык, цена, кэшбэк)» и «фильтр формата сразу
 * на входе: Рядом со мной (очно), Онлайн, Видеокурс»), слайс EB.
 *
 * Всё чистое: что принято из адреса, какие поля шаблона годятся фильтром и что считается
 * негодным значением. Решения, которые стоит помнить:
 *
 * - **Фильтры шаблона берутся из того самого шаблона, которым спрашивают продавца**
 *   (`templates.ts`, слайс DG). Второй список «по чему фильтровать» разошёлся бы с первым
 *   в тот день, когда направление справочника получит новое поле (правило BI «у числа один
 *   автор», болезнь своей копии локалей из уборки AU). Отсюда же следует, что фильтром
 *   годится **только закрытый список**: «средний уровень» продавец напишет двадцатью
 *   написаниями, и отбор по свободной строке молча врал бы о том, что нашёл.
 * - **Негодное значение — это «без отбора», а не пустой список** (правило DC): ссылку
 *   правят руками, и пустая страница читалась бы как «таких позиций нет».
 * - **Цена требует валюты.** Суммы разных валют не складываются (решения CK и CL), и
 *   «до 20» без валюты — не условие. Выбрана цена без валюты — отбор не применяется, и
 *   экран говорит это словами.
 * - **Язык — язык паспорта, а не язык преподавания.** Язык преподавания в шаблоне
 *   свободное поле (`classLanguage`), а закрытый список из наших двенадцати локалей
 *   отрезал бы чешский — живой случай студии в Праге. Поэтому отбор идёт по колонке
 *   `Product.language`, а список значений берётся из того, что в каталоге есть.
 */
import type { AttrField } from "@/lib/products/attr-field";
import { templateForPartial } from "@/lib/products/templates";
import { isProductKind, type ProductKind } from "@/lib/products/kinds";
import { isProductCategory } from "@/lib/products/categories";
import { isProductFormat, kindForFormat, type ProductFormat } from "@/lib/products/formats";
import { OFFER_CURRENCIES, parseAmount } from "@/lib/products/offers-rules";

/** Приставка параметра поля шаблона: `?attr.level=beginner`. */
export const ATTR_PARAM_PREFIX = "attr.";

/**
 * Сколько полей шаблона принимаем за раз. Сторож, а не норма: закрытых списков у
 * направления обычно два-три, а набранный руками адрес не должен уводить запрос в сотню
 * условий.
 */
export const MAX_ATTR_FILTERS = 4;

export type AttrFilter = { key: string; value: string };

export type CatalogFilters = {
  format: ProductFormat | null;
  attrs: AttrFilter[];
  language: string | null;
  priceMax: number | null;
  priceCurrency: string | null;
  cashbackOnly: boolean;
};

export const NO_FILTERS: CatalogFilters = {
  format: null,
  attrs: [],
  language: null,
  priceMax: null,
  priceCurrency: null,
  cashbackOnly: false,
};

/** Фильтром годится закрытый список; свободная строка и число — нет (разбор выше). */
export function filterableFields(fields: readonly AttrField[]): AttrField[] {
  return fields.filter((f) => f.type === "select" && (f.options?.length ?? 0) > 0);
}

/**
 * Поля шаблона, которые каталог показывает фильтрами. Тип берётся из выбранного вида,
 * когда его не назвали прямо: вид и есть тип позиции (слайс DY), и спрашивать его дважды
 * незачем. Ни тип, ни категория, ни направление не выбраны — фильтров шаблона нет вовсе:
 * «уровень занятия» рядом с кабелем и сыром ничего не значит.
 */
export function catalogTemplateFields(opts: {
  kind?: string | null;
  format?: ProductFormat | null;
  category?: string | null;
  rubricFields?: readonly AttrField[];
}): AttrField[] {
  const rubricFields = opts.rubricFields ?? [];
  const kind: ProductKind | null =
    opts.kind && isProductKind(opts.kind) ? opts.kind : opts.format ? kindForFormat(opts.format) : null;
  const category = opts.category && isProductCategory(opts.category) ? opts.category : null;
  if (!kind && !category && rubricFields.length === 0) return [];
  return filterableFields(templateForPartial(kind, category, rubricFields));
}

function first(raw: string | string[] | undefined): string {
  if (Array.isArray(raw)) return (raw[0] ?? "").trim();
  return (raw ?? "").trim();
}

/**
 * Язык паспорта: двухбуквенный код, иногда с краем региона (`pt-BR`). Колонка в базе
 * длиной пять знаков, и своего списка языков мы не держим — его отдаёт сам каталог.
 */
export function parseLanguageFilter(raw: string): string | null {
  const text = raw.trim();
  if (!/^[a-z]{2}(-[a-z]{2,3})?$/i.test(text)) return null;
  return text.length <= 5 ? text : null;
}

/**
 * Разбор отбора из адреса. `fields` — те поля шаблона, которые каталог сейчас показывает:
 * значение проверяется по их закрытым спискам, поэтому подставленный руками `attr.level=
 * hacker` отбором не станет.
 */
export function parseCatalogFilters(
  raw: Record<string, string | string[] | undefined>,
  fields: readonly AttrField[],
): CatalogFilters {
  const formatRaw = first(raw.format);
  const format = isProductFormat(formatRaw) ? formatRaw : null;

  const byKey = new Map(filterableFields(fields).map((f) => [f.key, f]));
  const attrs: AttrFilter[] = [];
  for (const [param, value] of Object.entries(raw)) {
    if (!param.startsWith(ATTR_PARAM_PREFIX)) continue;
    if (attrs.length >= MAX_ATTR_FILTERS) break;
    const key = param.slice(ATTR_PARAM_PREFIX.length);
    const field = byKey.get(key);
    if (!field) continue;
    const picked = first(value);
    if (!picked || !(field.options ?? []).includes(picked)) continue;
    if (attrs.some((a) => a.key === key)) continue;
    attrs.push({ key, value: picked });
  }

  const language = parseLanguageFilter(first(raw.lang));
  // Цена разбирается тем же правилом, которым её набирает продавец: запятая и точка
  // значат одно и то же, три знака после запятой — опечатка (один автор правила).
  const priceMax = parseAmount(first(raw.priceMax));
  const currencyRaw = first(raw.cur).toUpperCase();
  const priceCurrency = (OFFER_CURRENCIES as readonly string[]).includes(currencyRaw) ? currencyRaw : null;
  const cashbackOnly = first(raw.cashback) === "1";

  return {
    format,
    attrs,
    language,
    // Цена без валюты условием не является: экран говорит это словами, а запрос её не видит.
    priceMax: priceCurrency ? priceMax : null,
    priceCurrency,
    cashbackOnly,
  };
}

/** Набрана цена, но не выбрана валюта — единственный случай, о котором надо сказать вслух. */
export function priceNeedsCurrency(raw: Record<string, string | string[] | undefined>): boolean {
  const amount = parseAmount(first(raw.priceMax));
  const currencyRaw = first(raw.cur).toUpperCase();
  return amount !== null && !(OFFER_CURRENCIES as readonly string[]).includes(currencyRaw);
}

/** Стоит ли хоть один отбор — по этому слову страница рисует кнопку «сбросить». */
export function hasAnyFilter(f: CatalogFilters): boolean {
  return Boolean(f.format || f.attrs.length || f.language || f.priceMax || f.cashbackOnly);
}
