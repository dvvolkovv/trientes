/**
 * Отпечаток английского оригинала, с которого переведены локали (починка IK).
 *
 * Болезнь, найденная трижды (BQ, IC, GV): правка английской строки делает её
 * перевод **отставшим**, и ни одна граница этого не видит — строка переведена,
 * просто с прежней редакции оригинала. Сравнение с английским молчит (строки
 * разные), доля совпадений молчит, а идемпотентный прогон переводов такую
 * строку не трогает: ключ уже переведён. Лечили удалением ключа из локалей руками.
 *
 * Теперь в `scripts/i18n/en.synced.json` лежит снимок: ключ → отпечаток английского
 * значения в тот момент, когда **все** локали были переведены с него. Разошёлся
 * отпечаток с нынешним английским — перевод отстал, и
 *   - прогон переводов переводит такой ключ заново сам (без ручного удаления),
 *   - `tests/messages-en-sync.test.ts` роняет сборку, пока прогона не было.
 *
 * Файл один на все локали, а не по файлу на локаль: тринадцать копий по
 * десять тысяч ключей — шесть мегабайт в репозитории ради того же ответа.
 * Цена названа: прогон одной локали снимок не обновляет (остальные ещё не
 * освежены), обновляет только `--all`, и только по ключам, освежённым во всех.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export type SyncMap = Record<string, string>;

export const SYNC_FILE = path.join(process.cwd(), "scripts", "i18n", "en.synced.json");

/** Отпечаток значения: 12 знаков sha256 хватает — сравниваем значения одного ключа, а не ищем по всем. */
export function enHash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
}

export function readSync(file = SYNC_FILE): SyncMap {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as SyncMap) : {};
}

/** Ключи в порядке английского файла — правка снимка должна читаться в diff глазом. */
export function writeSync(enFlat: readonly [string, string][], map: SyncMap, file = SYNC_FILE): void {
  const out: SyncMap = {};
  for (const [k] of enFlat) if (map[k]) out[k] = map[k];
  writeFileSync(file, `${JSON.stringify(out, null, 0).replace(/,"/g, ',\n"').replace(/^\{/, "{\n").replace(/\}$/, "\n}")}\n`);
}

/**
 * Отставший ключ: английский изменился с последнего полного перевода. Ключа нет в
 * снимке вовсе — это новый ключ, и он отставшим не считается: отсутствующий
 * перевод ловят прогон и тест паритета, а здесь речь о переводе, который есть.
 */
export function isStale(key: string, enValue: string, map: SyncMap): boolean {
  const h = map[key];
  return h !== undefined && h !== enHash(enValue);
}

/** ICU-строку прогон переводов не берёт (находки BD, BQ, GE, GK): её освежают руками и отмечают `--mark-synced`. */
export function isIcu(value: string): boolean {
  return /\{\s*[a-zA-Z_][\w]*\s*,\s*(plural|select|selectordinal)\s*,/.test(value);
}

/** Дерево перевода → пары «ключ → значение». Одно написание ключа на скрипт, тест и снимок (массивы — `a[0]`). */
export function flattenTree(node: unknown, prefix: string, out: [string, string][]): void {
  if (typeof node === "string") {
    out.push([prefix, node]);
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((item, i) => flattenTree(item, `${prefix}[${i}]`, out));
    return;
  }
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) flattenTree(v, prefix ? `${prefix}.${k}` : k, out);
  }
}
