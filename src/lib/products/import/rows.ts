/**
 * Строка файла → поля паспорта и предложения (ТЗ WPP 12.2), слайс DU.
 *
 * Чистый разбор: ни Prisma, ни запросов. Проверки те же, что у формы
 * (`validateProductInput`, `validateOffer`) — вторая копия правил расходится с первой в
 * первую же неделю (урок BX о двух сборках одной витрины).
 *
 * Отказ строки говорит код, а не «не удалось»: человек, которому не назвали причину,
 * загружает файл снова (правило AS).
 */
import { parseGtin } from "@/lib/products/gtin";
import { parseTrientesNo } from "@/lib/classification/tcc";
import { kindSpec } from "@/lib/products/kinds";
import {
  parseStockVisibility,
  type StockVisibilityValue,
} from "@/lib/products/stock-visibility";
import { validateOffer, type OfferValue } from "@/lib/products/offers-rules";
import { validateProductInput, type ProductData, type ProductInput } from "@/lib/products/validate";
import { decodeAttributes, type ImportColumn } from "@/lib/products/import/columns";

/** Пределы файла. Текст идёт серверным действием: у CSV нет приватного корня. */
export const MAX_IMPORT_ROWS = 2000;
export const MAX_IMPORT_BYTES = 512 * 1024;
export const MAX_SKU_CHARS = 64;

export type RowKeys = { slug: string | null; gtin: string | null; sku: string | null; trientesNo?: number | null };

export type ReadRow = {
  keys: RowKeys;
  /** Поля паспорта как в форме: годность считается там, где она нужна (создание). */
  product: ProductInput;
  productError: string | null;
  /** Предложение — только когда в строке названа цена. */
  offer: OfferValue | null;
  offerError: string | null;
  /**
   * Видимость остатка (слайс EX) — **только когда она названа в файле**. Иначе `null`, и
   * применение её не трогает: «что не названо, не меняется» (обещание EN), иначе файл с
   * ценами тихо раскрывал бы остаток или прятал его.
   */
  stock: StockVisibilityValue | null;
  /** Отказ, при котором строка не годится ни на что. */
  hardError: string | null;
};

/**
 * Артикул — ключ повторной загрузки, поэтому принимаем его как написан (регистр значим:
 * `A-1` и `a-1` у продавца бывают разными), но без управляющих знаков и не длиннее
 * разумного.
 */
export function parseSku(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  if (text.length > MAX_SKU_CHARS) return null;
  if (/[\u0000-\u001f\u007f]/.test(text)) return null;
  return text;
}

function emptyFail(keys: RowKeys, reason: string): ReadRow {
  return {
    keys,
    product: {},
    productError: reason,
    offer: null,
    offerError: null,
    stock: null,
    hardError: reason,
  };
}

export function readRow(rec: Record<ImportColumn, string>): ReadRow {
  const keys: RowKeys = { slug: rec.product_slug.trim() || null, gtin: null, sku: null };
  const name = rec.name.trim();

  if (rec.trientes_id.trim()) {
    const no = parseTrientesNo(rec.trientes_id);
    // Контрольная цифра не сошлась — отказ вслух: опечатка в номере иначе подключила бы
    // предложение к чужому паспорту.
    if (!no || no === "bad_check" || no.kind !== "P") return emptyFail(keys, "trientes_id_invalid");
    keys.trientesNo = no.n;
  }

  if (rec.gtin.trim()) {
    const gtin = parseGtin(rec.gtin);
    // Негодная контрольная цифра — отказ вслух: молча обнулив код, мы завели бы
    // паспорт-двойник (то же правило, что в форме).
    if (!gtin) return emptyFail(keys, "gtin_invalid");
    keys.gtin = gtin;
  }

  if (rec.sku.trim()) {
    const sku = parseSku(rec.sku);
    if (!sku) return emptyFail(keys, "sku_invalid");
    keys.sku = sku;
  }

  // Строка без ключа и без имени — пустая строка таблицы, а не позиция.
  if (!keys.slug && !keys.trientesNo && !keys.gtin && !keys.sku && !name) return emptyFail(keys, "row_empty");

  const attributes = decodeAttributes(rec.attributes);
  if (attributes === null) return emptyFail(keys, "attributes_invalid");

  const product: ProductInput = {
    name,
    kind: rec.kind.trim().toUpperCase() || "GOODS",
    brand: rec.brand,
    manufacturerName: rec.manufacturer,
    category: rec.category.trim().toLowerCase(),
    language: rec.language.trim().toLowerCase() || "en",
    gtin: keys.gtin ?? "",
    description: rec.description,
    usage: rec.usage,
    ingredients: rec.ingredients,
    attributes,
    photos: [],
    documents: [],
  };

  const v = validateProductInput(product);
  const productError = v.ok ? null : v.reason;

  let offer: OfferValue | null = null;
  let offerError: string | null = null;
  // Видимость остатка названа, только если непуста хоть одна её ячейка.
  let stock: StockVisibilityValue | null = null;
  const stockNamed = Boolean(rec.stock_visibility.trim() || rec.stock_low_qty.trim());
  if (stockNamed) {
    const parsed = parseStockVisibility(rec.stock_visibility, rec.stock_low_qty);
    if (parsed.ok) stock = parsed.value;
    else offerError = parsed.reason;
  }
  if (rec.price.trim()) {
    // Валюту при цене спрашиваем явно: подставить свою значило бы назначить продавцу
    // валюту, в которой он не торгует (решение BC «цена в валюту сайта не пересчитывается»).
    if (!rec.currency.trim()) offerError = "currency_required";
    else {
      // Единица по умолчанию — первая у типа позиции: у занятия это «место», у товара
      // «штука». Это подсказка формы, а не догадка о цене.
      const unit = rec.unit.trim().toLowerCase() || kindSpec(v.ok ? v.data.kind : "GOODS").units[0];
      const o = validateOffer({
        price: rec.price,
        currency: rec.currency.trim().toUpperCase(),
        unit,
        cashbackPercent: rec.cashback_percent,
        taxPercent: rec.tax_percent,
        onlineUrl: rec.online_url || null,
        saleRules: rec.sale_rules || null,
      });
      if (o.ok) offer = o.value;
      else offerError = o.reason;
    }
  }

  return {
    keys,
    product: v.ok ? (v.data as unknown as ProductInput) : product,
    productError,
    offer,
    offerError,
    stock,
    // Негодная цена роняет строку целиком: применить её без цены значило бы выставить
    // позицию, которую продавец собирался продавать за названные деньги.
    hardError: offerError,
  };
}

/** Данные паспорта строки, когда они годны: только их и пишет создание. */
export function productDataOf(row: ReadRow): ProductData | null {
  if (row.productError) return null;
  return row.product as unknown as ProductData;
}
