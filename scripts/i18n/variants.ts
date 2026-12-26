/**
 * Варианты одного языка: основа плюс отличия (этап 7 ТЗ аналитика).
 *
 * `es-419`, `es-MX` и `pt-PT` — не новые переводы, а региональные правки уже
 * переведённых `es` и `pt-BR`. Полная копия по двенадцать тысяч строк разошлась бы
 * с основой со второй правки, поэтому источник правды у варианта — только отличия:
 *
 *   scripts/i18n/variants/<locale>.json          — ключ → строка, которую в регионе
 *                                                  говорят иначе, чем в основе;
 *   scripts/i18n/variants/<locale>.reviewed.json — ключ → отпечаток строки основы,
 *                                                  которую модель уже просмотрела
 *                                                  (в том числе «менять не нужно»).
 *
 * Полный словарь `messages/<locale>.json` **собирается** из основы и отличий
 * (`buildVariantTree`) — загрузчик, клиентский словарь и все проверки читают его как
 * любой другой язык. Сборка и отпечатки сверяются тестом `tests/locale-variants.test.ts`:
 * правка основы без нового просмотра варианта роняет сборку — тот же приём, что
 * снимок английского в `en-sync.ts` (починка IK).
 *
 * Отличие, просмотренное с прежней строки основы, в сборку не идёт: региональная
 * правка старого текста может уже не совпадать по смыслу с новым — тогда честнее
 * основа, пока прогон не посмотрит заново.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { LOCALE_BASE, type Locale } from "../../src/lib/locales";
import { enHash, flattenTree } from "./en-sync";

type Node = string | string[] | Tree;
type Tree = { [k: string]: Node };
export type FlatMap = Record<string, string>;

export const VARIANT_DIR = path.join(process.cwd(), "scripts", "i18n", "variants");
const MESSAGES = path.join(process.cwd(), "messages");

/** Варианты в порядке сборки: основа раньше варианта (`es-419` раньше `es-MX`). */
export function variantsInBuildOrder(): Locale[] {
  const all = Object.keys(LOCALE_BASE) as Locale[];
  const depth = (l: Locale): number => {
    const b = LOCALE_BASE[l];
    return b ? 1 + depth(b) : 0;
  };
  return all.sort((a, b) => depth(a) - depth(b));
}

export function baseOf(variant: Locale): Locale {
  const b = LOCALE_BASE[variant];
  if (!b) throw new Error(`${variant} is not a variant`);
  return b;
}

function readJson<T>(file: string, fallback: T): T {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : fallback;
}

export function readMessages(locale: string): Tree {
  return readJson<Tree>(path.join(MESSAGES, `${locale}.json`), {});
}

export function flat(tree: Tree): [string, string][] {
  const out: [string, string][] = [];
  flattenTree(tree, "", out);
  return out;
}

export function readDiff(variant: string): FlatMap {
  return readJson<FlatMap>(path.join(VARIANT_DIR, `${variant}.json`), {});
}

export function readReviewed(variant: string): FlatMap {
  return readJson<FlatMap>(path.join(VARIANT_DIR, `${variant}.reviewed.json`), {});
}

/** Ключи в порядке английского файла — правка должна читаться в diff глазом. */
function writeFlat(file: string, order: readonly [string, string][], map: FlatMap): void {
  const out: FlatMap = {};
  for (const [k] of order) if (map[k] !== undefined) out[k] = map[k];
  writeFileSync(file, `${JSON.stringify(out, null, 1)}\n`);
}

export function writeDiff(variant: string, order: readonly [string, string][], map: FlatMap): void {
  writeFlat(path.join(VARIANT_DIR, `${variant}.json`), order, map);
}

export function writeReviewed(variant: string, order: readonly [string, string][], map: FlatMap): void {
  writeFlat(path.join(VARIANT_DIR, `${variant}.reviewed.json`), order, map);
}

/** Отличие действует, только если просмотрено с нынешней строки основы. */
export function liveDiff(base: FlatMap, diff: FlatMap, reviewed: FlatMap): FlatMap {
  const out: FlatMap = {};
  for (const [k, v] of Object.entries(diff)) {
    const b = base[k];
    if (b !== undefined && reviewed[k] === enHash(b)) out[k] = v;
  }
  return out;
}

/** Ключи основы, которые вариант ещё не смотрел или смотрел с прежней строки. */
export function unreviewed(base: FlatMap, reviewed: FlatMap): string[] {
  return Object.entries(base)
    .filter(([k, v]) => reviewed[k] !== enHash(v))
    .map(([k]) => k);
}

/** Собирает дерево по форме английского файла: значение — отличие, иначе основа, иначе нет ключа. */
function rebuild(enNode: Node, prefix: string, values: FlatMap): Node | undefined {
  if (typeof enNode === "string") return values[prefix];
  if (Array.isArray(enNode)) {
    const items = enNode.map((item, i) => rebuild(item, `${prefix}[${i}]`, values));
    return items.every((x) => typeof x === "string") ? (items as string[]) : undefined;
  }
  const out: Tree = {};
  for (const [k, v] of Object.entries(enNode)) {
    const got = rebuild(v, prefix ? `${prefix}.${k}` : k, values);
    if (got !== undefined) out[k] = got;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Полный словарь варианта: основа, поверх неё живые отличия. Ключа, которого нет в
 * основе, нет и здесь — загрузчик подставит английский, как у любого языка.
 */
export function buildVariantTree(variant: Locale, baseTree: Tree = readMessages(baseOf(variant))): Tree {
  const en = readMessages("en");
  const base = Object.fromEntries(flat(baseTree));
  const values = { ...base, ...liveDiff(base, readDiff(variant), readReviewed(variant)) };
  return (rebuild(en, "", values) as Tree | undefined) ?? {};
}

export function serialize(tree: Tree): string {
  return `${JSON.stringify(tree, null, 2)}\n`;
}

/** Пересобирает все варианты по цепочке; отдаёт, какие файлы изменились. */
export function buildAllVariants(): string[] {
  const changed: string[] = [];
  for (const v of variantsInBuildOrder()) {
    const file = path.join(MESSAGES, `${v}.json`);
    const next = serialize(buildVariantTree(v));
    const prev = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (prev !== next) {
      writeFileSync(file, next);
      changed.push(v);
    }
  }
  return changed;
}

if (process.argv[1]?.endsWith("variants.ts") && process.argv[2] === "--build") {
  const changed = buildAllVariants();
  console.log(changed.length ? `rebuilt: ${changed.join(", ")}` : "variants up to date");
}
