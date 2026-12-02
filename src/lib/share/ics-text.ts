/**
 * Склейка текста календаря (RFC 5545) — отдельно от того, что мы в него пишем.
 *
 * Два правила формата, которые легко потерять глазами и из-за которых файл
 * молча не открывается: знаки `\`, `;`, `,` и перевод строки внутри значения
 * экранируются, а строка длиннее 75 **октетов** складывается с продолжением,
 * начинающимся с пробела. Октеты, а не знаки: у русского текста знак — два
 * байта, и счёт по знакам даёт строки вдвое длиннее предела.
 */

/** Значение поля: экранируем ровно то, что требует RFC. */
export function escapeIcsValue(raw: string): string {
  return raw
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

const LIMIT = 75;

/** Длина в октетах UTF-8 — ею мерит предел сам формат. */
function octets(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * Сложить одну строку. Рвём по знакам (многобайтный знак не разрезается надвое:
 * половина знака сделала бы файл нечитаемым), считая октеты.
 */
export function foldIcsLine(line: string): string[] {
  if (octets(line) <= LIMIT) return [line];
  const out: string[] = [];
  let current = "";
  let limit = LIMIT;
  for (const ch of line) {
    if (octets(current) + octets(ch) > limit) {
      out.push(current);
      current = " ";
      // У продолжения один октет уже занят пробелом.
      limit = LIMIT;
    }
    current += ch;
  }
  if (current !== "" && current !== " ") out.push(current);
  return out;
}

/** Весь файл: складываем каждую строку и склеиваем CRLF, как велит формат. */
export function icsFile(lines: string[]): string {
  return `${lines.flatMap(foldIcsLine).join("\r\n")}\r\n`;
}
