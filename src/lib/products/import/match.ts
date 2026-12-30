/**
 * Лестница сопоставления строк файла с паспортами (ТЗ WPP 12.2), слайс DU.
 *
 * Сопоставляем только по тому, что **является ключом**: наш номер паспорта (им же мы и
 * выгружали) → штрихкод с проверенной контрольной цифрой → артикул этого продавца.
 * Имя ключом не считается (правило CJ «по имени не опознаём вовсе»): «Чай» и «Чай»
 * законно бывают двумя разными вещами. Поэтому похожее имя делает строку **спорной**, и
 * решает её человек — ровно как требует ТЗ.
 *
 * Функция чистая: на вход готовые карты поиска, на выход исход каждой строки. Выборка из
 * базы — только её ускорение.
 */
import type { SimilarMatch } from "@/lib/products/similar";
import type { ReadRow } from "@/lib/products/import/rows";

export type MatchKind = "SLUG" | "GTIN" | "SKU" | "NAME" | "NEW" | "ERROR";
export type RowDecision = "PENDING" | "ATTACH" | "CREATE" | "SKIP";

export type FoundProduct = {
  id: string;
  slug: string;
  name: string;
  /**
   * Чужой черновик: подключиться нельзя (его страницы продавец не видит), завести — тоже
   * (штрихкод уникален глобально). Это честный отказ, а не «паспорт не найден».
   */
  foreignDraft?: boolean;
  /**
   * Снят надзором или слит в другой паспорт: предложения он не принимает (правило BC), а
   * штрихкод держит — значит и это свой отказ, а не «не найден».
   */
  blocked?: boolean;
};

export type MatchLookup = {
  bySlug: Map<string, FoundProduct>;
  /** Номер позиции Trientes (слайс JV) — тот же наш ключ, что адрес паспорта. */
  byNo?: Map<number, FoundProduct>;
  byGtin: Map<string, FoundProduct>;
  bySku: Map<string, FoundProduct>;
  similar: (row: ReadRow) => SimilarMatch[];
};

export type MatchedRow = {
  lineNo: number;
  match: MatchKind;
  productId: string | null;
  candidates: { id: string; slug: string; name: string; score: number }[];
  error: string | null;
  decision: RowDecision;
};

/**
 * Решения расставляются при разборе: однозначное — подключить, новое — завести, спорное
 * ждёт человека. Иначе продавец триста раз нажимал бы «подключить» там, где выбора нет.
 */
export function matchRows(
  rows: readonly { lineNo: number; row: ReadRow }[],
  lookup: MatchLookup,
): MatchedRow[] {
  const seenSlug = new Set<string>();
  const seenGtin = new Set<string>();
  const seenSku = new Set<string>();
  const seenNo = new Set<number>();
  const out: MatchedRow[] = [];

  for (const { lineNo, row } of rows) {
    const base = { lineNo, productId: null as string | null, candidates: [] as MatchedRow["candidates"] };

    if (row.hardError) {
      out.push({ ...base, match: "ERROR", error: row.hardError, decision: "SKIP" });
      continue;
    }

    // Повтор ключа внутри одного файла: вторая строка молча затёрла бы первую, и продавец
    // не узнал бы, какая из двух цен встала на витрину.
    const dup =
      (row.keys.slug && seenSlug.has(row.keys.slug)) ||
      (row.keys.gtin && seenGtin.has(row.keys.gtin)) ||
      (row.keys.sku && seenSku.has(row.keys.sku)) ||
      (row.keys.trientesNo && seenNo.has(row.keys.trientesNo));
    if (dup) {
      out.push({ ...base, match: "ERROR", error: "duplicate_in_file", decision: "SKIP" });
      continue;
    }
    if (row.keys.slug) seenSlug.add(row.keys.slug);
    if (row.keys.gtin) seenGtin.add(row.keys.gtin);
    if (row.keys.sku) seenSku.add(row.keys.sku);
    if (row.keys.trientesNo) seenNo.add(row.keys.trientesNo);

    const byOwnKey =
      (row.keys.slug ? lookup.bySlug.get(row.keys.slug) : undefined) ??
      (row.keys.trientesNo ? lookup.byNo?.get(row.keys.trientesNo) : undefined);
    const bySlug = byOwnKey;
    // Номер назвали, а такого паспорта нет: завести «новый с чужим номером» нельзя —
    // номер наш и выдаём его мы.
    if ((row.keys.slug || row.keys.trientesNo) && !bySlug) {
      out.push({ ...base, match: "ERROR", error: "slug_not_found", decision: "SKIP" });
      continue;
    }
    const byGtin = row.keys.gtin ? lookup.byGtin.get(row.keys.gtin) : undefined;
    if (byGtin?.foreignDraft) {
      out.push({ ...base, match: "ERROR", error: "gtin_taken_draft", decision: "SKIP" });
      continue;
    }
    if (bySlug?.blocked || byGtin?.blocked) {
      out.push({ ...base, match: "ERROR", error: "product_unavailable", decision: "SKIP" });
      continue;
    }
    const bySku = row.keys.sku ? lookup.bySku.get(row.keys.sku) : undefined;

    const found = bySlug ?? byGtin ?? bySku;
    if (found) {
      const match: MatchKind = bySlug ? "SLUG" : byGtin ? "GTIN" : "SKU";
      out.push({ ...base, match, productId: found.id, error: null, decision: "ATTACH" });
      continue;
    }

    const candidates = lookup.similar(row).map((c) => ({ id: c.id, slug: c.slug, name: c.name, score: c.score }));
    if (candidates.length > 0) {
      // Спорная строка: подключить к найденному или завести новый — решает человек.
      out.push({ ...base, match: "NAME", candidates, error: null, decision: "PENDING" });
      continue;
    }

    // Новая позиция: вот тут поля паспорта обязаны быть годными — именно их мы и запишем.
    if (row.productError) {
      out.push({ ...base, match: "ERROR", error: row.productError, decision: "SKIP" });
      continue;
    }
    out.push({ ...base, match: "NEW", error: null, decision: "CREATE" });
  }

  return out;
}

/** Сводка пакета: эти четыре числа и показываются человеку до подписи. */
export function summarize(rows: readonly { match: MatchKind; decision: RowDecision }[]) {
  return {
    attach: rows.filter((r) => r.decision === "ATTACH").length,
    create: rows.filter((r) => r.decision === "CREATE").length,
    pending: rows.filter((r) => r.decision === "PENDING").length,
    errors: rows.filter((r) => r.match === "ERROR").length,
  };
}
