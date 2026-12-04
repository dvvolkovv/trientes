/**
 * Слова атрибутов на языке паспорта — для текста аудиоглав (слайс DL).
 *
 * В базе у закрытого списка лежит ключ (`beginner`), и синтез обязан прочитать слово, а
 * не ключ. Язык берётся из паспорта, а не из страницы: описание написано продавцом на
 * своём языке (решение BB), и глава «для кого» на другом языке была бы кашей.
 *
 * Читается через `rawMessage` — перевод без контекста запроса (приём AQ): тот же текст
 * главы считают и страница, и маршрут озвучки, а `getTranslations` знает только язык
 * текущего запроса.
 */
import { rawMessage } from "@/lib/messages-raw";
import { ALL_ATTR_KEYS, ALL_ATTR_OPTIONS, ALL_ATTR_UNITS } from "@/lib/products/templates";
import type { AttrWords } from "@/lib/products/audio";

export async function audioWordsFor(language: string): Promise<AttrWords> {
  const dict = new Map<string, string>();
  await Promise.all([
    ...ALL_ATTR_KEYS.map(async (k) => dict.set(`attr.${k}`, await rawMessage(language, `products.attr.${k}`, {}, k))),
    ...ALL_ATTR_OPTIONS.map(async ({ key, option }) =>
      dict.set(`opt.${key}.${option}`, await rawMessage(language, `products.attrOption.${key}.${option}`, {}, option)),
    ),
    ...ALL_ATTR_UNITS.map(async (u) => dict.set(`unit.${u}`, await rawMessage(language, `products.attrUnit.${u}`, {}, u))),
  ]);

  return {
    label: (key) => dict.get(`attr.${key}`) ?? key,
    // Свободное значение остаётся как есть: словарь знает только закрытые списки.
    value: (key, value) => dict.get(`opt.${key}.${value}`) ?? value,
    unit: (unit) => dict.get(`unit.${unit}`) ?? unit,
  };
}
