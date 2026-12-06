/**
 * Слова видов занятия на языке паспорта (слайс DY).
 *
 * У заповедной оси видов в базе лежит **ключ** (`onsite`), а имя варианта собирается в
 * базу один раз и читается всеми — покупателем на карточке, кассой в чеке, поиском. Пока
 * слово не подставлялось, живой прогон показал на экране «dylive Хатха-йога · onsite»:
 * ровно та болезнь «ключ на экране», от которой охраняют DG и DJ.
 *
 * Язык — языка **паспорта**, а не страницы: имя одно на все языки (прозу продавца мы не
 * переводим, решение BB), и собирать его на языке случайного запроса значило бы, что имя
 * зависит от того, кто первым нажал кнопку. Читается `rawMessage` — перевод без контекста
 * запроса (приём AQ и DL).
 */
import { rawMessage } from "@/lib/messages-raw";
import { FORMAT_AXIS, FORMAT_ORDER, isProductFormat } from "@/lib/products/formats";
import type { VariantValue } from "@/lib/products/variants";

/** Подпись значения оси: у видов — слово, у остальных осей значение как набрал продавец. */
export async function variantValueWords(
  language: string,
): Promise<(value: VariantValue) => string> {
  const dict = new Map<string, string>();
  await Promise.all(
    FORMAT_ORDER.map(async (f) => dict.set(f, await rawMessage(language, `products.format.${f}`, {}, f))),
  );
  return (value) =>
    value.key === FORMAT_AXIS && isProductFormat(value.value)
      ? (dict.get(value.value) ?? value.value)
      : value.value;
}
