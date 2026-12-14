/**
 * Блоки паспорта (ТЗ WPP 6: «роль определяет, какие блоки он может менять напрямую»),
 * слайс ED. Реестр в коде — как лист проверок AP, лестница уровней BD и библиотека полей
 * рубрик DX: блоку нужны слова на двенадцати языках, а строка из базы выходит на экран
 * пустой (болезнь уборки AU).
 *
 * Границу держит `tests/product-blocks.test.ts`: каждое поле `TRACKED_FIELDS` принадлежит
 * ровно одному блоку, у каждого блока есть подпись. Забытое поле иначе оказалось бы вне
 * всех блоков — то есть участник правил бы его без всякого разрешения.
 */
import { TRACKED_FIELDS, type TrackedField } from "@/lib/products/validate";

export const PRODUCT_BLOCKS = [
  "general",
  "description",
  "attributes",
  // Происхождение (ТЗ WPP 5, слайс FE) — свой блок: его заполняют производитель и
  // логист, а не создатель карточки, и товароведу с открытым «описанием» страна выпуска
  // не принадлежит.
  "origin",
  "media",
  "documents",
] as const;
export type ProductBlock = (typeof PRODUCT_BLOCKS)[number];

/** Поля паспорта по блокам. Разбивка не по форме экрана, а по тому, кому что доверяют. */
export const BLOCK_FIELDS: Record<ProductBlock, readonly TrackedField[]> = {
  general: [
    "name",
    "kind",
    "brand",
    "category",
    "language",
    "gtin",
    "rubricId",
    "rubricStyleIds",
    // Группа ограничений (EH) — утверждение о сути вещи, а не о её описании или кадрах.
    "restrictions",
    // Гарантия производителя (EJ) — обязательство за вещь, а не её описание: товароведу
    // с открытым «описанием» срок гарантии не принадлежит.
    "warrantyMonths",
    "warrantyTerms",
    // Таможня (EP): код HS. Страна происхождения уехала в блок `origin` слайсом FE —
    // это происхождение, а HS-код классификация.
    "hsCode",
    // Ссылки бренда (ET): куда идти за брендом — утверждение бренда, а не описание.
    "brandWebsite",
    "socials",
    // Ставка рекомендателю (GI): обещание владельца паспорта тому, кто приведёт
    // покупателя. Такое же утверждение о вещи, как гарантия, — и доверено тому же.
    "referralPercent",
  ],
  description: ["description", "usage", "ingredients"],
  // Размерная сетка (FB) — такая же характеристика вещи, как состав и вес: доверена
  // тому же, кому доверены характеристики.
  attributes: ["attributes", "sizeChart"],
  // Происхождение (ТЗ WPP 5, слайс FE): производитель, страна выпуска, сырьё и цепочка
  // поставки. Партии здесь нет — она живёт у остатка продавца (EY). HS-код остался в
  // `general`: это код классификации для таможни, а не утверждение о происхождении.
  origin: ["manufacturerName", "originCountry", "materials", "supplyChain"],
  media: ["photos", "videoUrl"],
  documents: ["documents"],
};

const FIELD_BLOCK: Map<string, ProductBlock> = new Map(
  PRODUCT_BLOCKS.flatMap((block) => BLOCK_FIELDS[block].map((field) => [field as string, block] as const)),
);

export function blockOfField(field: string): ProductBlock | null {
  return FIELD_BLOCK.get(field) ?? null;
}

export function isProductBlock(value: unknown): value is ProductBlock {
  return typeof value === "string" && (PRODUCT_BLOCKS as readonly string[]).includes(value);
}

/**
 * Набор блоков из того, что прислала форма: порядок реестра, без повторов, негодное
 * отброшено. Пустой набор участием не является — отказ выдаёт вызывающий, а не этот
 * разбор: «доступ без единого блока» это отказ другими словами (правило DF о частичном
 * доступе без бумаг).
 */
export function parseBlocks(raw: unknown): ProductBlock[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
  const seen = new Set<ProductBlock>();
  for (const v of list) if (isProductBlock(v)) seen.add(v);
  return PRODUCT_BLOCKS.filter((b) => seen.has(b));
}

/**
 * Поля правки, которые участнику не разрешены. Отвечаем **списком блоков**, а не полей:
 * человеку говорят «вам не открыт блок «Характеристики»», а не «поле attributes».
 *
 * Молча отбросить чужие поля нельзя: форма присылает весь паспорт, и обрезанное
 * сохранение читалось бы как «сохранили всё» (правило BK «no silent caps»).
 */
export function blocksOutside(changedFields: readonly string[], allowed: readonly string[]): ProductBlock[] {
  const out = new Set<ProductBlock>();
  for (const field of changedFields) {
    const block = blockOfField(field);
    // Поле вне всех блоков правит только стюард: у него нет разрешения, которое можно
    // выдать. Тест запрещает такому полю появиться у `TRACKED_FIELDS`, но правка приходит
    // и из истории (откат), поэтому здесь это тоже отказ, а не пропуск.
    if (!block) return [...PRODUCT_BLOCKS];
    if (!allowed.includes(block)) out.add(block);
  }
  return PRODUCT_BLOCKS.filter((b) => out.has(b));
}

/** Проверка полноты реестра для теста: поле без блока — дыра в правиле. */
export function fieldsWithoutBlock(): string[] {
  return (TRACKED_FIELDS as readonly string[]).filter((f) => !FIELD_BLOCK.has(f));
}

/** Ключ подписи блока для вестей и экранов: слова живут в переводах, а не в базе. */
export const BLOCK_LABEL_KEY: Record<ProductBlock, string> = {
  general: "cabinetProducts.blocks.general",
  description: "cabinetProducts.blocks.description",
  attributes: "cabinetProducts.blocks.attributes",
  origin: "cabinetProducts.blocks.origin",
  media: "cabinetProducts.blocks.media",
  documents: "cabinetProducts.blocks.documents",
};
