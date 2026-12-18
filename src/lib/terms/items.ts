/**
 * Пункты правил продажи — реестр в коде.
 *
 * Почему в коде, а не в базе: пункту нужны подпись и пояснение на тринадцати
 * языках, а строка из базы выходит на экран пустой (ровно развилка справочника
 * рубрик DX и болезнь уборки AU). В базе лежат **значения** продавца: сроки и
 * его собственная проза, которая показывается как есть и машинно не переводится
 * (решение BB).
 *
 * Своего пункта (`custom`) бывает несколько, остальные — по одному: два срока
 * возврата у одного предприятия означали бы, что покупатель не знает, какой
 * настоящий (правило BC о двух ценах одной вещи).
 */
export const TERMS_ITEM_KEYS = [
  "exceptions",
  "classCancel",
  "delivery",
  "cryptoRefund",
  "custom",
] as const;

export type TermsItemKey = (typeof TERMS_ITEM_KEYS)[number];

export type TermsItem = {
  key: TermsItemKey;
  /** Своё название — только у `custom`; у остальных подпись берётся из переводов. */
  title: string | null;
  text: string;
};

/** Пункт, который бывает только в одном экземпляре. */
export function isSingleton(key: TermsItemKey): boolean {
  return key !== "custom";
}

export function isTermsItemKey(raw: unknown): raw is TermsItemKey {
  return typeof raw === "string" && (TERMS_ITEM_KEYS as readonly string[]).includes(raw);
}

export const TERMS_TEXT_MAX = 2000;
export const TERMS_TITLE_MAX = 80;
export const TERMS_ITEMS_MAX = 12;

/**
 * Разбор пунктов из формы или из снимка версии.
 *
 * Пустая строка пунктом не является и молча пропускается (человек нажал
 * «добавить» и не стал заполнять — приём `size_row_empty` в FB), а вот
 * незнакомый ключ — **отказ**: он нёс бы текст, который на экране никак не
 * подписан (правило BK о молчаливом обрезании).
 */
export function parseTermsItems(raw: unknown):
  | { ok: true; value: TermsItem[] }
  | { ok: false; reason: string } {
  if (raw === null || raw === undefined) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return { ok: false, reason: "items_invalid" };

  const items: TermsItem[] = [];
  const seen = new Set<string>();
  for (const row of raw) {
    if (!row || typeof row !== "object") return { ok: false, reason: "items_invalid" };
    const r = row as { key?: unknown; title?: unknown; text?: unknown };
    const text = typeof r.text === "string" ? r.text.trim() : "";
    const title = typeof r.title === "string" ? r.title.trim() : "";
    if (!isTermsItemKey(r.key)) {
      // Строка, которую человек завёл и не заполнил, — не ошибка.
      if (!text && !title) continue;
      return { ok: false, reason: "item_key_invalid" };
    }
    if (!text) {
      if (!title) continue;
      return { ok: false, reason: "item_text_required" };
    }
    if (text.length > TERMS_TEXT_MAX) return { ok: false, reason: "item_text_long" };
    if (r.key === "custom") {
      if (!title) return { ok: false, reason: "item_title_required" };
      if (title.length > TERMS_TITLE_MAX) return { ok: false, reason: "item_title_long" };
    }
    if (isSingleton(r.key)) {
      if (seen.has(r.key)) return { ok: false, reason: "item_duplicate" };
      seen.add(r.key);
    }
    items.push({ key: r.key, title: r.key === "custom" ? title : null, text });
  }
  if (items.length > TERMS_ITEMS_MAX) return { ok: false, reason: "items_too_many" };
  return { ok: true, value: items };
}
