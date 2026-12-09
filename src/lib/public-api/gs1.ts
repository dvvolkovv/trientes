/**
 * GS1 Digital Link (ТЗ 16.3, слайс EM) — чистый модуль.
 *
 * Стандарт задаёт адрес вида `/01/<GTIN>` с необязательным хвостом
 * `/10/<партия>`, `/21/<серия>`, `/22/<вариант>`: такой адрес печатают в QR-коде на
 * упаковке, и любой читатель ждёт по нему страницу товара.
 *
 * Партий и серий в проекте нет ни одной строкой (решение BC, подтверждено DV: «партий в
 * данных нет, и мы говорим это словами»), поэтому хвост мы **принимаем и ведём туда же**,
 * а не делаем вид, что различаем партию. На портале разработчика это сказано прямо.
 */
import { parseGtin } from "@/lib/products/gtin";

export type Gs1Link = {
  /** Нормализованный GTIN (UPC-12 приведён к EAN-13 тем же разбором, что в форме). */
  gtin: string;
  /** Партия, серия и прочие хвосты — как пришли. Мы их не различаем, но и не теряем. */
  qualifiers: Record<string, string>;
};

/** Ключи хвоста по стандарту. Незнакомый ключ — отказ: адрес не наш, и гадать нельзя. */
const QUALIFIERS = new Set(["10", "21", "22", "235"]);

/**
 * Разбор пути после `/01/`. Отказ — это `null`: маршрут отвечает 404, а не ведёт на
 * поиск (обещание «по коду есть паспорт» ложным быть не должно).
 */
export function parseGs1Path(segments: readonly string[]): Gs1Link | null {
  if (segments.length === 0) return null;
  const gtin = parseGtin(decodeSegment(segments[0]));
  if (!gtin) return null;

  const qualifiers: Record<string, string> = {};
  for (let i = 1; i < segments.length; i += 2) {
    const key = segments[i];
    const value = segments[i + 1];
    if (!QUALIFIERS.has(key) || value === undefined) return null;
    const decoded = decodeSegment(value);
    if (!decoded || decoded.length > 40) return null;
    qualifiers[key] = decoded;
  }
  return { gtin, qualifiers };
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

/** Адрес, который печатают в QR-коде: наш домен как GS1-резолвер. */
export function gs1DigitalLink(origin: string, gtin: string | null | undefined): string | null {
  const code = parseGtin(gtin ?? null);
  return code ? `${origin}/01/${code}` : null;
}

/**
 * Адрес метки **партии** (слайс FA): `/01/<GTIN>/10/<партия>`. Автор адреса один — этикетка
 * для печати и маршрут разбора читают его отсюда, иначе напечатанный на упаковке код
 * однажды разошёлся бы с тем, что мы умеем прочесть.
 *
 * Нет GTIN — нет и GS1-линка: стандарт стоит на нём. Этикетка в таком случае печатает
 * прямую ссылку с `?lot=` (товар без штрихкода живёт своим паспортом — правило BB).
 */
export function gs1LotLink(
  origin: string,
  gtin: string | null | undefined,
  lot: string,
): string | null {
  const base = gs1DigitalLink(origin, gtin);
  const code = lot.trim();
  if (!base || !code) return null;
  return `${base}/10/${encodeURIComponent(code)}`;
}
