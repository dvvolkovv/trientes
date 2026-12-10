/**
 * Варианты товара (ТЗ WPP 12.1), слайс DT. Спека
 * `docs/superpowers/specs/2026-12-05-wpp-product-variants-design.md`.
 *
 * Вариант — такая же строка `Product` с `parentId`: у него свой штрихкод, фото, остаток,
 * цена в предложении, отзывы и чеки, и отдельная таблица потребовала бы второй оси в
 * полутора десятках мест (правило BI «у числа один автор»). Здесь — только чистые
 * правила: что принимается в оси, как собирается имя, что наследуется от модели и какой
 * вариант открывается при нажатии на чип. Выборка базы — ускорение этих правил, а не они
 * сами.
 */

import { FORMAT_AXIS, isProductFormat } from "@/lib/products/formats";

/** Руками больше не заводят: пачкой — массовая загрузка номенклатуры (ТЗ 12.2). */
export const MAX_VARIANTS = 24;
/**
 * Третья ось — это матрица в сотню строк, которую руками не заполняют. Две оси (размер ×
 * цвет) и есть то, что ТЗ перечисляет примерами.
 */
export const MAX_VARIANT_AXES = 2;
/** Своя ось: у категории без осей шаблона иначе был бы тупик (приём своей рубрики BV). */
export const CUSTOM_AXIS = "custom";
export const MAX_AXIS_LABEL = 40;
export const MAX_AXIS_VALUE = 60;

export type VariantValue = { key: string; label?: string; value: string };

/**
 * Ключ оси для сравнения. Своя ось опознаётся по названию **без учёта регистра**:
 * «Длительность» и «длительность» — одна ось, иначе опечатка делит варианты модели
 * надвое (тот же разбор, что `docRubricKey` в BV).
 */
export function axisKey(axis: { key: string; label?: string | null }): string {
  if (axis.key !== CUSTOM_AXIS) return axis.key;
  return `${CUSTOM_AXIS}:${(axis.label ?? "").trim().toLowerCase()}`;
}

/** Значения осей из JSONB: негодная строка выбрасывается, а не делает вариант безосевым. */
export function parseVariantValues(raw: unknown): VariantValue[] {
  if (!Array.isArray(raw)) return [];
  const out: VariantValue[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const key = typeof r.key === "string" ? r.key.trim() : "";
    const value = typeof r.value === "string" ? r.value.trim() : "";
    const label = typeof r.label === "string" ? r.label.trim() : "";
    if (!key || !value) continue;
    out.push(label ? { key, label, value } : { key, value });
    if (out.length >= MAX_VARIANT_AXES) break;
  }
  return out;
}

/** Отпечаток комбинации: по нему и ловится второй вариант «M» у той же модели. */
export function comboKey(values: readonly VariantValue[]): string {
  return values
    .map((v) => `${axisKey(v)}=${v.value.trim().toLowerCase()}`)
    .sort()
    .join("|");
}

/** Оси модели: их задаёт первый вариант, и порядок тоже его. */
export function axesOf(variants: readonly { values: VariantValue[] }[]): { key: string; label?: string }[] {
  const first = variants.find((v) => v.values.length > 0);
  if (!first) return [];
  return first.values.map((v) => (v.label ? { key: v.key, label: v.label } : { key: v.key }));
}

export type VariantCheckInput = {
  /** Оси уже заведённых вариантов — пусто, если вариант первый. */
  axes: readonly { key: string; label?: string }[];
  existing: readonly { id: string; values: VariantValue[] }[];
  values: readonly VariantValue[];
  /** Правится существующий вариант: его прежняя комбинация повтором не считается. */
  selfId?: string | null;
  /**
   * Виды, разрешённые направлением рубрики (слайс DX). Пусто — ось видов у этой модели
   * не заводится вовсе: плавание онлайн обещать нельзя (слайс DY).
   */
  allowedFormats?: readonly string[];
};

export type VariantCheckFail =
  | "axes_required"
  | "axes_too_many"
  | "axes_mismatch"
  | "value_required"
  | "value_too_long"
  | "label_required"
  | "variant_duplicate"
  | "too_many_variants"
  | "format_invalid"
  | "format_not_allowed";

export function checkVariantValues(input: VariantCheckInput): { ok: true; values: VariantValue[] } | { ok: false; reason: VariantCheckFail } {
  const values = input.values.map((v) => ({
    key: v.key,
    label: v.label?.trim() ? v.label.trim().slice(0, MAX_AXIS_LABEL) : undefined,
    value: v.value.trim(),
  }));
  if (values.length === 0) return { ok: false, reason: "axes_required" };
  if (values.length > MAX_VARIANT_AXES) return { ok: false, reason: "axes_too_many" };
  // Своя ось без названия — ось без вопроса: покупатель увидел бы чипы без подписи.
  if (values.some((v) => v.key === CUSTOM_AXIS && !v.label)) return { ok: false, reason: "label_required" };
  // «Размер: ничего» вариантом не является.
  if (values.some((v) => !v.value)) return { ok: false, reason: "value_required" };
  if (values.some((v) => v.value.length > MAX_AXIS_VALUE)) return { ok: false, reason: "value_too_long" };

  const fresh = input.existing.filter((e) => e.id !== input.selfId);
  if (input.selfId == null && input.existing.length >= MAX_VARIANTS) {
    return { ok: false, reason: "too_many_variants" };
  }
  // Набор осей задаёт первый вариант: иначе переключатель «100 г | красный» не значит
  // ничего, и покупателю нечего выбирать.
  if (input.axes.length > 0) {
    const want = input.axes.map(axisKey).sort().join("|");
    const got = values.map(axisKey).sort().join("|");
    if (want !== got) return { ok: false, reason: "axes_mismatch" };
  }
  // Ось видов заповедная: её значения — закрытый список, а не слово продавца, потому
  // что из вида следует тип позиции, кнопка покупателя и место на карте (слайс DY).
  const format = values.find((v) => v.key === FORMAT_AXIS);
  if (format) {
    if (!isProductFormat(format.value)) return { ok: false, reason: "format_invalid" };
    const allowed = (input.allowedFormats ?? []).filter(isProductFormat);
    if (!allowed.includes(format.value)) return { ok: false, reason: "format_not_allowed" };
  }
  const combo = comboKey(values);
  if (fresh.some((e) => comboKey(e.values) === combo)) return { ok: false, reason: "variant_duplicate" };
  return { ok: true, values };
}

/**
 * Имя варианта собирается само: «Чай зелёный · 100 г». Продавцу не предлагают набрать
 * имя заново — он уже назвал модель, а разночтение («Чай 100г» против «чай, 100 гр»)
 * делает из одной модели две в любом списке.
 */
export function variantName(
  parentName: string,
  values: readonly VariantValue[],
  /**
   * Как показать значение оси. У обычной оси значение и есть слово («M», «100 г»), а у
   * заповедной оси видов в базе лежит ключ (`onsite`), и в имени он читался бы мусором —
   * поймано живым прогоном DY. Слова берёт `variantValueWords` на языке паспорта.
   */
  show: (value: VariantValue) => string = (v) => v.value,
): string {
  const tail = values.map((v) => show(v).trim()).filter(Boolean).join(" · ");
  return tail ? `${parentName.trim()} · ${tail}` : parentName.trim();
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Порядок вариантов: по значениям осей с числами по-человечески («2 ГБ» перед «16 ГБ»). */
export function sortVariants<T extends { values: VariantValue[] }>(variants: readonly T[]): T[] {
  return [...variants].sort((a, b) => {
    const len = Math.max(a.values.length, b.values.length);
    for (let i = 0; i < len; i += 1) {
      const diff = collator.compare(a.values[i]?.value ?? "", b.values[i]?.value ?? "");
      if (diff !== 0) return diff;
    }
    return 0;
  });
}

/** Значение варианта по оси — его и показывает чип. */
export function valueOfAxis(values: readonly VariantValue[], axis: { key: string; label?: string }): string | null {
  const key = axisKey(axis);
  return values.find((v) => axisKey(v) === key)?.value ?? null;
}

/**
 * Куда ведёт нажатие на чип. При двух осях сперва ищем вариант с нажатым значением и
 * прежним значением второй оси; нет такой комбинации — первый вариант с нажатым
 * значением. Вести в 404 нельзя: сочетания «XL красный» у продавца может не быть вовсе.
 */
export function pickVariant<T extends { values: VariantValue[] }>(
  variants: readonly T[],
  axis: { key: string; label?: string },
  value: string,
  current: readonly VariantValue[],
): T | null {
  const sorted = sortVariants(variants);
  const key = axisKey(axis);
  const others = current.filter((v) => axisKey(v) !== key);
  const exact = sorted.find(
    (v) =>
      valueOfAxis(v.values, axis) === value &&
      others.every((o) => valueOfAxis(v.values, o) === o.value),
  );
  return exact ?? sorted.find((v) => valueOfAxis(v.values, axis) === value) ?? null;
}

/** Все значения оси у модели, в порядке показа и без повторов. */
export function axisOptions(
  variants: readonly { values: VariantValue[] }[],
  axis: { key: string; label?: string },
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of sortVariants(variants)) {
    const value = valueOfAxis(v.values, axis);
    if (!value || seen.has(value.toLowerCase())) continue;
    seen.add(value.toLowerCase());
    out.push(value);
  }
  return out;
}

export type InheritableProduct = {
  brand: string | null;
  manufacturerName: string | null;
  description: string;
  usage: string | null;
  ingredients: string | null;
  attributes: unknown;
  photos: unknown;
  videoUrl: string | null;
  documents: unknown;
  /**
   * Гарантия производителя (слайс EJ) — свойство вещи, значит варианту она достаётся от
   * модели: у футболки размера M та же гарантия, что у модели. Своя непустая сильнее.
   */
  warrantyMonths?: number | null;
  warrantyTerms?: string | null;
  /**
   * Таможня (слайс EP) — по той же причине, что гарантия: код HS и страна происхождения
   * описывают вещь, а не её размер. Своё непустое значение сильнее (бывает, что вариант
   * шьют в другой стране).
   */
  hsCode?: string | null;
  originCountry?: string | null;
  /**
   * Ссылки бренда (слайс ET) — тем же порядком: бренд у модели и её вариантов один, и
   * писать их в каждый размер значило бы править ссылку тринадцать раз.
   */
  brandWebsite?: string | null;
  socials?: unknown;
  /**
   * Происхождение (слайс FE) — свойство вещи: сырьё и путь у размеров одной футболки
   * общие. Своё непустое значение сильнее (вариант бывает собран на другой площадке).
   */
  materials?: unknown;
  supplyChain?: unknown;
  /**
   * Размерная сетка (слайс FB) — свойство модели, а не её размера: писать её в каждый
   * вариант значило бы править тринадцать раз. Своя непустая сильнее.
   */
  sizeChart?: unknown;
};

const nonEmptyText = (v: string | null | undefined): boolean => Boolean(v && v.trim());
const nonEmptyList = (v: unknown): boolean => Array.isArray(v) && v.length > 0;

/**
 * Общие поля от модели: своё непустое значение варианта сильнее, иначе родительское
 * (тот же порядок, которым BD выбирает ставку, а BX — часы точки). Наследование идёт
 * **при чтении**: запиши родительские значения в строку варианта при заведении — и
 * правка описания модели не дойдёт ни до одного варианта (разбор AP).
 */
export function inheritProduct<T extends InheritableProduct>(
  variant: T,
  parent: InheritableProduct | null,
  values: readonly VariantValue[] = [],
): T {
  if (!parent) return { ...variant, attributes: mergeAttributes(variant.attributes, values) };
  return {
    ...variant,
    brand: nonEmptyText(variant.brand) ? variant.brand : parent.brand,
    manufacturerName: nonEmptyText(variant.manufacturerName) ? variant.manufacturerName : parent.manufacturerName,
    description: nonEmptyText(variant.description) ? variant.description : parent.description,
    usage: nonEmptyText(variant.usage) ? variant.usage : parent.usage,
    ingredients: nonEmptyText(variant.ingredients) ? variant.ingredients : parent.ingredients,
    photos: nonEmptyList(variant.photos) ? variant.photos : parent.photos,
    videoUrl: nonEmptyText(variant.videoUrl) ? variant.videoUrl : parent.videoUrl,
    documents: nonEmptyList(variant.documents) ? variant.documents : parent.documents,
    attributes: mergeAttributes(pickAttributes(variant.attributes, parent.attributes), values),
    warrantyMonths: variant.warrantyMonths ?? parent.warrantyMonths ?? null,
    warrantyTerms: nonEmptyText(variant.warrantyTerms) ? variant.warrantyTerms : (parent.warrantyTerms ?? null),
    hsCode: nonEmptyText(variant.hsCode) ? variant.hsCode : (parent.hsCode ?? null),
    originCountry: nonEmptyText(variant.originCountry) ? variant.originCountry : (parent.originCountry ?? null),
    brandWebsite: nonEmptyText(variant.brandWebsite) ? variant.brandWebsite : (parent.brandWebsite ?? null),
    socials: nonEmptyList(variant.socials) ? variant.socials : (parent.socials ?? null),
    sizeChart: variant.sizeChart ?? parent.sizeChart ?? null,
    materials: nonEmptyList(variant.materials) ? variant.materials : (parent.materials ?? null),
    supplyChain: nonEmptyList(variant.supplyChain) ? variant.supplyChain : (parent.supplyChain ?? null),
  };
}

/**
 * Какой список характеристик действует у вида: свой непустой сильнее родительского, и
 * берётся он **целиком**, а не поле за полем (так наследование и устроено с DT).
 *
 * Отдельной функцией затем, что это правило нужно не только форме и карточке: кабинет
 * клиента читает из характеристик «что взять с собой» (слайс FI), и второй копии правила
 * там быть не должно — у правила один автор (BI, урок BX о двух сборках одной витрины).
 */
export function pickAttributes(variantAttrs: unknown, parentAttrs: unknown): unknown {
  return nonEmptyList(variantAttrs) ? variantAttrs : parentAttrs;
}

/**
 * Значение поля характеристик по ключу. `null` — поля нет или оно пустое: пустая строка
 * значением не является (правило BD «пустое поле снимает ставку, а не пишет ноль»).
 */
export function attrValueOf(raw: unknown, key: string): string | null {
  if (!Array.isArray(raw)) return null;
  for (const row of raw as Record<string, unknown>[]) {
    if (!row || row.key !== key) continue;
    const value = typeof row.value === "string" ? row.value.trim() : "";
    if (value) return value;
  }
  return null;
}

/**
 * Поля ядра, которые вид переопределил (критерий приёмки 4 ТЗ: «переопределение поля во
 * вкладке помечено»). Считается по тому же правилу, которым идёт наследование: своё
 * непустое значение сильнее родительского. `attributes` в список не входит — значения
 * осей ложатся в характеристики всегда, и пометка стояла бы у каждого вида.
 */
export function overriddenFields(variant: InheritableProduct, parent: InheritableProduct | null): string[] {
  if (!parent) return [];
  const out: string[] = [];
  const text: (keyof InheritableProduct)[] = ["brand", "manufacturerName", "description", "usage", "ingredients", "videoUrl"];
  for (const key of text) {
    const own = variant[key];
    if (nonEmptyText(own as string | null) && own !== parent[key]) out.push(String(key));
  }
  const lists: (keyof InheritableProduct)[] = ["photos", "documents"];
  for (const key of lists) {
    if (nonEmptyList(variant[key])) out.push(String(key));
  }
  // Гарантия: своя у вида бывает другой (у видеокурса её не бывает вовсе), и тогда это
  // переопределение, о котором критерий приёмки ТЗ велит сказать словами.
  if (variant.warrantyMonths !== null && variant.warrantyMonths !== undefined && variant.warrantyMonths !== parent.warrantyMonths) {
    out.push("warrantyMonths");
  }
  if (nonEmptyText(variant.warrantyTerms) && variant.warrantyTerms !== parent.warrantyTerms) out.push("warrantyTerms");
  return out;
}

export type Attr = { key: string; value: string; unit?: string };

/**
 * Характеристики варианта: шаблонные пары модели плюс значения осей поверх одноимённых.
 * Так «Размер: M» стоит в таблице характеристик, а не только в переключателе.
 */
export function mergeAttributes(raw: unknown, values: readonly VariantValue[]): Attr[] {
  const base: Attr[] = Array.isArray(raw)
    ? (raw as Record<string, unknown>[])
        .filter((r) => r && typeof r.key === "string" && typeof r.value === "string")
        .map((r) => ({
          key: String(r.key),
          value: String(r.value),
          unit: typeof r.unit === "string" ? r.unit : undefined,
        }))
    : [];
  const out = [...base];
  for (const v of values) {
    // Своя ось своего поля шаблона не имеет — она и становится свободной парой с
    // набранным названием.
    const key = v.key === CUSTOM_AXIS ? (v.label ?? CUSTOM_AXIS) : v.key;
    const at = out.findIndex((a) => a.key === key);
    if (at >= 0) out[at] = { ...out[at], value: v.value };
    else out.push({ key, value: v.value });
  }
  return out;
}
