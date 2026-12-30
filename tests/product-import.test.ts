import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import { parseCsv, sniffDelimiter } from "@/lib/products/import/csv";
import {
  IMPORT_COLUMNS,
  PRICE_COLUMNS,
  decodeAttributes,
  encodeAttributes,
  mapHeader,
  normalizeHeader,
  recordOf,
  templateCsv,
} from "@/lib/products/import/columns";
import { readRow, parseSku, type ReadRow } from "@/lib/products/import/rows";
import { matchRows, summarize, type MatchLookup } from "@/lib/products/import/match";
import { exportRow, catalogCsv } from "@/lib/products/import/export";

/**
 * Границы слайса DU (ТЗ WPP 12.2): разбор файла, лестница сопоставления и круг
 * «выгрузил — поправил — загрузил». Правила чистые, поэтому проверяются здесь, а не
 * живым прогоном: живой прогон смотрит на экраны.
 */

function rec(part: Partial<Record<(typeof IMPORT_COLUMNS)[number], string>>) {
  const out = {} as Record<(typeof IMPORT_COLUMNS)[number], string>;
  for (const c of IMPORT_COLUMNS) out[c] = part[c] ?? "";
  return out;
}

const emptyLookup: MatchLookup = {
  bySlug: new Map(),
  byGtin: new Map(),
  bySku: new Map(),
  similar: () => [],
};

describe("CSV загружаемой номенклатуры", () => {
  it("разделитель определяется по содержимому, а не задаётся нами", () => {
    expect(sniffDelimiter("a,b,c")).toBe(",");
    // Русский Excel пишет точку с запятой — файл, собранный в нём же, обязан прочитаться.
    expect(sniffDelimiter("a;b;c")).toBe(";");
    expect(sniffDelimiter("a\tb\tc")).toBe("\t");
    // Запятая внутри кавычек разделителем не считается.
    expect(sniffDelimiter('"чай, зелёный";цена')).toBe(";");
  });

  it("BOM снимается, кавычки и переносы внутри поля сохраняются", () => {
    const text = '﻿name,description\r\n"Чай ""Да""","первая\nвторая"\r\n';
    const parsed = parseCsv(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.header).toEqual(["name", "description"]);
    expect(parsed.rows[0][0]).toBe('Чай "Да"');
    expect(parsed.rows[0][1]).toBe("первая\nвторая");
  });

  it("файл не в UTF-8 отвергается вслух, а не читается кракозябрами", () => {
    const parsed = parseCsv("name,price\n���,10\n");
    expect(parsed).toEqual({ ok: false, reason: "encoding" });
  });

  it("файл без строк и без заголовка отвергается своими кодами", () => {
    expect(parseCsv("")).toEqual({ ok: false, reason: "empty" });
    expect(parseCsv("name,price\n")).toEqual({ ok: false, reason: "empty" });
    expect(parseCsv("name\nЧай\n")).toEqual({ ok: false, reason: "no_header" });
  });
});

describe("столбцы шаблона", () => {
  it("заголовок прощается в написании, но не в словах", () => {
    expect(normalizeHeader(" Cashback Percent ")).toBe("cashback_percent");
    expect(normalizeHeader("GTIN")).toBe("gtin");
    expect(normalizeHeader("tax-percent")).toBe("tax_percent");
    expect(normalizeHeader("стоимость")).toBeNull();
    expect(normalizeHeader("cost")).toBeNull();
  });

  it("незнакомые столбцы названы, а повтор не затирает первый", () => {
    const map = mapHeader(["name", "Цена моя", "price", "price"]);
    expect(map.unknown).toEqual(["Цена моя"]);
    expect(map.index.price).toBe(2);
    const row = recordOf(["Чай", "x", "9.90", "99"], map);
    expect(row.price).toBe("9.90");
  });

  it("шаблон — только заголовок: строка-пример стала бы паспортом", () => {
    const lines = templateCsv().trim().split("\r\n");
    expect(lines).toHaveLength(1);
    expect(lines[0].replace("﻿", "").split(",")).toEqual([...IMPORT_COLUMNS]);
  });

  it("свойства кругом: пары, а при опасном знаке — JSON", () => {
    const attrs = [{ key: "weight", value: "250", unit: "g" }, { key: "style", value: "hatha" }];
    expect(encodeAttributes(attrs)).toBe("weight=250|g;style=hatha");
    expect(decodeAttributes("weight=250|g;style=hatha")).toEqual(attrs);
    const tricky = [{ key: "note", value: "a;b=c" }];
    const encoded = encodeAttributes(tricky);
    expect(encoded.startsWith("[")).toBe(true);
    expect(decodeAttributes(encoded)).toEqual(tricky);
    // Негодная ячейка — `null`: молча выброшенные свойства читаются как «не указаны».
    expect(decodeAttributes("weight")).toBeNull();
    expect(decodeAttributes("[{")).toBeNull();
    expect(decodeAttributes("")).toEqual([]);
  });

  it("столбцы денег перечислены: по ним решается право на цену", () => {
    expect([...PRICE_COLUMNS]).toEqual(["price", "currency", "cashback_percent", "tax_percent"]);
  });
});

describe("разбор строки", () => {
  it("годная строка даёт паспорт и предложение", () => {
    const row = readRow(rec({ name: "Чай зелёный", category: "drinks", gtin: "5449000000996", price: "9,90", currency: "eur", sku: "A-1" }));
    expect(row.hardError).toBeNull();
    expect(row.productError).toBeNull();
    expect(row.keys).toEqual({ slug: null, gtin: "5449000000996", sku: "A-1" });
    expect(row.offer?.price).toBe(9.9);
    expect(row.offer?.currency).toBe("EUR");
    // Единица по умолчанию — первая у типа позиции.
    expect(row.offer?.unit).toBe("pcs");
  });

  it("негодный штрихкод отвергается вслух, а не обнуляется молча", () => {
    expect(readRow(rec({ name: "Чай", category: "drinks", gtin: "5449000000997" })).hardError).toBe("gtin_invalid");
  });

  it("цена без валюты — отказ: валюту за продавца не выбираем", () => {
    const row = readRow(rec({ name: "Чай", category: "drinks", price: "10" }));
    expect(row.hardError).toBe("currency_required");
  });

  it("строка без ключа и без имени — пустая строка таблицы", () => {
    expect(readRow(rec({ description: "просто текст" })).hardError).toBe("row_empty");
  });

  it("строка только с ключом годится на подключение: имя у такой не обязательно", () => {
    const row = readRow(rec({ product_slug: "chai-zelenyi", price: "12", currency: "EUR" }));
    expect(row.hardError).toBeNull();
    // Поля паспорта негодны (имени нет) — и это не мешает подключению.
    expect(row.productError).toBe("name_required");
    expect(row.offer?.price).toBe(12);
  });

  it("у занятия единица по умолчанию своя", () => {
    const row = readRow(rec({ name: "Хатха", category: "services", kind: "class", price: "20", currency: "EUR" }));
    expect(row.offer?.unit).toBe("place");
  });

  it("артикул принимается как написан, но без управляющих знаков", () => {
    expect(parseSku(" A-1 ")).toBe("A-1");
    expect(parseSku("A")).toBeNull();
    expect(parseSku("x".repeat(65))).toBeNull();
    expect(parseSku("")).toBeNull();
  });
});

describe("лестница сопоставления", () => {
  const rows = (...recs: Record<(typeof IMPORT_COLUMNS)[number], string>[]) =>
    recs.map((r, i) => ({ lineNo: i + 2, row: readRow(r) }));

  it("номер сильнее штрихкода, штрихкод сильнее артикула", () => {
    const lookup: MatchLookup = {
      bySlug: new Map([["chai", { id: "p1", slug: "chai", name: "Чай" }]]),
      byGtin: new Map([["5449000000996", { id: "p2", slug: "cola", name: "Cola" }]]),
      bySku: new Map([["A-1", { id: "p3", slug: "sku", name: "Sku" }]]),
      similar: () => [],
    };
    const out = matchRows(
      rows(
        rec({ product_slug: "chai", gtin: "5449000000996", sku: "A-1", name: "Чай", category: "drinks" }),
        rec({ gtin: "4006381333931", sku: "A-2", name: "Другое", category: "other" }),
      ),
      { ...lookup, byGtin: new Map([...lookup.byGtin, ["4006381333931", { id: "p2", slug: "cola", name: "Cola" }]]) },
    );
    expect(out[0]).toMatchObject({ match: "SLUG", productId: "p1", decision: "ATTACH" });
    expect(out[1]).toMatchObject({ match: "GTIN", productId: "p2", decision: "ATTACH" });
  });

  it("похожее имя делает строку спорной, а не подключает молча", () => {
    const lookup: MatchLookup = {
      ...emptyLookup,
      similar: () => [{ id: "p9", slug: "chai-zelenyi", name: "Чай зелёный", brand: null, kind: "GOODS", score: 1, sameBrand: false }],
    };
    const out = matchRows(rows(rec({ name: "Чай зелёный", category: "drinks" })), lookup);
    expect(out[0]).toMatchObject({ match: "NAME", decision: "PENDING", productId: null });
    expect(out[0].candidates[0]).toMatchObject({ id: "p9", name: "Чай зелёный" });
  });

  it("новая позиция требует годных полей паспорта — их мы и запишем", () => {
    const out = matchRows(
      rows(
        rec({ name: "Новый чай", category: "drinks" }),
        rec({ name: "Без категории" }),
        rec({ name: "Чужая категория", category: "cars" }),
      ),
      emptyLookup,
    );
    expect(out[0]).toMatchObject({ match: "NEW", decision: "CREATE" });
    expect(out[1]).toMatchObject({ match: "ERROR", error: "category_invalid", decision: "SKIP" });
    expect(out[2]).toMatchObject({ match: "ERROR", error: "category_invalid" });
  });

  it("повтор ключа внутри файла — отказ, а не тихое затирание первой строки", () => {
    const out = matchRows(
      rows(
        rec({ name: "Чай", category: "drinks", sku: "A-1" }),
        rec({ name: "Кофе", category: "drinks", sku: "A-1" }),
      ),
      emptyLookup,
    );
    expect(out[0].match).toBe("NEW");
    expect(out[1]).toMatchObject({ match: "ERROR", error: "duplicate_in_file" });
  });

  it("чужой черновик и снятый паспорт получают свои коды, а не «не найден»", () => {
    const out = matchRows(
      rows(
        rec({ name: "Cola", category: "drinks", gtin: "5449000000996" }),
        rec({ product_slug: "gone", name: "Нет такого", category: "other" }),
        rec({ product_slug: "off", name: "Снят", category: "other" }),
      ),
      {
        ...emptyLookup,
        byGtin: new Map([["5449000000996", { id: "p1", slug: "cola", name: "Cola", foreignDraft: true }]]),
        bySlug: new Map([["off", { id: "p2", slug: "off", name: "Снят", blocked: true }]]),
      },
    );
    expect(out[0]).toMatchObject({ match: "ERROR", error: "gtin_taken_draft" });
    expect(out[1]).toMatchObject({ match: "ERROR", error: "slug_not_found" });
    expect(out[2]).toMatchObject({ match: "ERROR", error: "product_unavailable" });
  });

  it("сводка считает то, что показано человеку до подписи", () => {
    const out = matchRows(
      rows(
        rec({ name: "Новый", category: "drinks" }),
        rec({ name: "Пустая" }),
      ),
      emptyLookup,
    );
    expect(summarize(out)).toEqual({ attach: 0, create: 1, pending: 0, errors: 1 });
  });
});

describe("круг «выгрузил — поправил — загрузил»", () => {
  const source = {
    slug: "chai-zelenyi",
    gtin: "5449000000996",
    name: "Чай зелёный",
    kind: "GOODS",
    brand: "Трава",
    manufacturerName: "Завод",
    category: "drinks",
    language: "ru",
    description: "Описание",
    usage: "Заварить",
    ingredients: "Чай",
    attributes: [{ key: "weight", value: "250", unit: "g" }],
    offer: {
      sku: "A-1",
      price: "9.90",
      currency: "EUR",
      unit: "pcs",
      cashbackPercent: "3",
      taxPercent: "20",
      saleRules: "Без возврата",
      onlineUrl: "https://example.org/chai",
      // Видимость остатка (слайс EX): формат один в обе стороны.
      stockVisibility: "EXACT",
      stockLowQty: "5",
    },
  };

  it("выгруженная строка читается загрузкой без потерь", () => {
    const row = exportRow(source, { prices: true });
    const read = readRow(row as never);
    expect(read.hardError).toBeNull();
    expect(read.productError).toBeNull();
    expect(read.keys).toEqual({ slug: "chai-zelenyi", gtin: "5449000000996", sku: "A-1" });
    expect(read.offer).toMatchObject({ price: 9.9, currency: "EUR", unit: "pcs", cashbackPercent: 3, taxPercent: 20 });
    expect(read.product.attributes).toEqual(source.attributes);
    // Видимость остатка доезжает через файл: иначе круг «выгрузил — поправил — загрузил»
    // тихо сбрасывал бы её к умолчанию (слайс EX).
    expect(read.stock).toEqual({ visibility: "EXACT", lowQty: 5 });
  });

  it("видимость остатка без своих столбцов не трогается вовсе", () => {
    const row = exportRow(source, { prices: true });
    const read = readRow({ ...row, stock_visibility: "", stock_low_qty: "" } as never);
    expect(read.stock).toBeNull();
    expect(read.hardError).toBeNull();
  });

  it("негодный уровень видимости роняет строку своими словами", () => {
    const row = exportRow(source, { prices: true });
    const read = readRow({ ...row, stock_visibility: "SOMETIMES" } as never);
    expect(read.offerError).toBe("stock_visibility_invalid");
  });

  it("без права на цену столбцы денег пустые, а единица остаётся", () => {
    const row = exportRow(source, { prices: false });
    expect(row.price).toBe("");
    expect(row.currency).toBe("");
    expect(row.cashback_percent).toBe("");
    expect(row.tax_percent).toBe("");
    expect(row.unit).toBe("pcs");
    expect(row.sku).toBe("A-1");
  });

  it("файл выгрузки начинается с BOM и несёт те же столбцы", () => {
    const csv = catalogCsv([source], { prices: true });
    expect(csv.startsWith("﻿")).toBe(true);
    const parsed = parseCsv(csv);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.header).toEqual([...IMPORT_COLUMNS]);
    expect(parsed.rows).toHaveLength(1);
  });
});

describe("слова", () => {
  const dict = (en as Record<string, unknown>).cabinetImport as Record<string, Record<string, string>>;

  it("у каждого исхода сопоставления есть подпись", () => {
    for (const kind of ["SLUG", "GTIN", "SKU", "NAME", "NEW", "ERROR"]) {
      expect(dict.match[kind], kind).toBeTruthy();
    }
    for (const decision of ["PENDING", "ATTACH", "CREATE", "SKIP"]) {
      expect(dict.decision[decision], decision).toBeTruthy();
    }
  });

  it("у каждого кода отказа строки есть слова: код без слов выходит на экран кодом", () => {
    const codes = [
      "row_empty", "duplicate_in_file", "slug_not_found", "trientes_id_invalid", "product_unavailable", "gtin_invalid",
      "gtin_taken_draft", "sku_invalid", "attributes_invalid", "name_required", "category_invalid",
      "kind_invalid", "attr_invalid", "language_invalid", "currency_required", "price_invalid",
      "currency_invalid", "unit_invalid", "cashback_invalid", "tax_invalid", "url_invalid",
      "encoding", "no_header", "no_columns", "too_many_rows", "file_too_big", "pricing_forbidden",
    ];
    for (const code of codes) expect(dict.error[code], code).toBeTruthy();
  });

  it("у каждого исхода применения есть слова", () => {
    const outcomes = [
      "attached", "created", "created_with_offer", "no_price", "sku_taken", "pricing_forbidden",
      "product_unavailable", "not_found", "gtin_taken", "gtin_taken_draft",
      // Слайс EF: файл — такая же дверь к записи предложения, как форма, и режим
      // доступа производителя обойти им нельзя.
      "access_denied",
    ];
    for (const code of outcomes) expect(dict.outcome[code], code).toBeTruthy();
  });
});
