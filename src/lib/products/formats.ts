/**
 * Три вида услуги в одном паспорте (ТЗ конструктора занятий, «Три формата»), слайс DY.
 * Спека `docs/superpowers/specs/2026-12-06-wpp-three-formats-one-passport-design.md`.
 *
 * Вид — **заповедная ось вариантов** (слайс DT), а не новая таблица: ТЗ дословно просит
 * «один объект паспорта с массивом вариантов», а у варианта уже своя цена, кэшбэк,
 * расписание, абонементы, чеки, отзывы и остаток. Поэтому здесь нет ни одной колонки —
 * только правила: какие значения считаются видом, какой тип позиции из вида следует,
 * какой вид открывается по умолчанию и у какого вида бывает физическое место.
 *
 * Список видов берётся у справочника рубрик (DX): второй список тех же трёх слов
 * разошёлся бы с первым (болезнь своей копии локалей из уборки AU).
 */
import type { ProductKind } from "@/lib/products/kinds";
import type { VariantValue } from "@/lib/products/variants";
import { RUBRIC_FORMATS, type RubricFormat } from "@/lib/rubrics/tree";

/** Ключ оси. Он же был характеристикой шаблона «Занятие» до этого слайса — см. спеку. */
export const FORMAT_AXIS = "format";

export type ProductFormat = RubricFormat;

/**
 * Порядок видов фиксирован, потому что он часть сегментированного переключателя: слова
 * на нём одни и те же у всех направлений, и переставлять их продавцу незачем.
 */
export const FORMAT_ORDER: readonly ProductFormat[] = RUBRIC_FORMATS;

/**
 * Вид определяет тип позиции — отсюда у варианта свой шаблон полей, своя единица, своя
 * кнопка и своё правило наличия (всё это выводится из `kind`, слайс DG). ТЗ: «любое
 * занятие — услуга; видеокурс — цифровой продукт».
 */
export const FORMAT_KIND: Record<ProductFormat, ProductKind> = {
  onsite: "CLASS",
  online: "CLASS",
  course: "DIGITAL",
};

export function isProductFormat(v: unknown): v is ProductFormat {
  return typeof v === "string" && (FORMAT_ORDER as readonly string[]).includes(v);
}

export function kindForFormat(format: ProductFormat): ProductKind {
  return FORMAT_KIND[format];
}

/** Вид варианта. Негодное значение видом не считается — тип тогда остаётся от модели. */
export function formatOf(values: readonly VariantValue[] | null | undefined): ProductFormat | null {
  if (!Array.isArray(values)) return null;
  const found = values.find((v) => v.key === FORMAT_AXIS)?.value;
  return isProductFormat(found) ? found : null;
}

export function hasFormatAxis(axes: readonly { key: string }[]): boolean {
  return axes.some((a) => a.key === FORMAT_AXIS);
}

/**
 * Бывает ли у вида физическое место. Онлайн и видеокурс точек предприятия не получают
 * вовсе — ни на карте, ни в блоке «где есть рядом» (ТЗ: «на карте показывается только
 * очный вид»). Позиция **без** оси видов — обычная услуга, и правило её не касается:
 * иначе у стрижки исчезло бы место.
 */
export function showsPhysicalPlaces(format: ProductFormat | null): boolean {
  return format === null || format === "onsite";
}

/** Виды, которые у модели есть, в порядке переключателя и без повторов. */
export function formatsOffered(variants: readonly { values: VariantValue[] }[]): ProductFormat[] {
  const have = new Set<ProductFormat>();
  for (const v of variants) {
    const format = formatOf(v.values);
    if (format) have.add(format);
  }
  return FORMAT_ORDER.filter((f) => have.has(f));
}

/**
 * Вид по умолчанию — первый активный в порядке переключателя, а не выбор владельца, как
 * просит ТЗ: колонка под выбор означала бы, что у двух студий переключатель открывается
 * по-разному, тогда как слова на нём одни и те же, а покупатель приходит либо с
 * навигатора (там всегда очный вид), либо по ссылке конкретного вида.
 */
export function defaultFormatVariant<T extends { values: VariantValue[]; published?: boolean }>(
  variants: readonly T[],
): T | null {
  for (const format of FORMAT_ORDER) {
    const found = variants.find((v) => formatOf(v.values) === format && v.published !== false);
    if (found) return found;
  }
  return null;
}

/**
 * Кнопка вида. У видеокурса ключа нет: ТЗ просит «Купить курс», а платежа по позиции не
 * существует ни одного (живой запрос к службе оплаты 5 декабря), и кнопка, за которой
 * нет оплаты, хуже её отсутствия (правило BI). Такой вид ведёт в «Где взять» общим
 * правилом `primaryAction`.
 */
export function formatActionKey(format: ProductFormat | null): "book" | "book_online" | null {
  if (format === "onsite") return "book";
  if (format === "online") return "book_online";
  return null;
}

/**
 * Предлагать ли продавцу ось видов. Направление, у которого разрешён один вид (плавание
 * без онлайна), оси не получает: «три вида в одном паспорте» имеет смысл при двух и
 * более, а переключатель с одной кнопкой — обманка.
 */
export function offersFormats(allowed: readonly string[]): boolean {
  return allowed.filter(isProductFormat).length > 1;
}
