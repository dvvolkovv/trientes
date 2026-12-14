/**
 * Как надиктованный кусок попадает в поле (слайс GJ).
 *
 * `appendDictated` (BB-2) сжимает все пробелы в один — он писан под живую речь браузера,
 * где кусок это одна фраза. Здесь кусок приходит целиком и бывает в несколько абзацев
 * (модель вправе разбить длинную диктовку), поэтому переводы строк внутри **сохраняются**,
 * а от прежнего текста кусок отделяется так же: закончена фраза — с новой, нет — пробелом.
 */

const SENTENCE_END = /[.!?…:;\n]$/;

export function appendVoiceBlock(previous: string, block: string): string {
  const said = block
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!said) return previous;

  const base = previous.replace(/[ \t]+$/, "");
  if (!base) return said;
  if (base.endsWith("\n")) return `${base}${said}`;
  return SENTENCE_END.test(base) ? `${base}\n${said}` : `${base} ${said}`;
}
