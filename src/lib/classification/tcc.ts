/**
 * Свой код классификации Trientes (TCC) и номер позиции — слайс JV. Всё чистое: формат,
 * разбор того, что набрал человек, контрольная цифра. Спека —
 * `docs/superpowers/specs/2026-12-30-trientes-class-codes-design.md`.
 *
 * Два разных кода, и путать их нельзя: код класса говорит, к какой полке мира относится
 * вещь (как GS1 GPC), номер позиции — какая это вещь (как штрихкод). Класс в номер не
 * вшит: перенос в другую ветку не должен ломать наклейки и записи чужих систем.
 */
import type { ProductCategory } from "@/lib/products/categories";

/** `G` — товары, `S` — услуги, `C` — группа каталога у позиции без рубрики. */
export type TccBranch = "G" | "S" | "C";

export const TCC_LEVEL_MAX = { SECTION: 99, DIRECTION: 999, STYLE: 999 } as const;

/**
 * Коды групп каталога. Явной картой, а не номером в списке: перестановка списка
 * `PRODUCT_CATEGORIES` не должна переписывать коды, которые уже ушли наружу.
 */
export const CATEGORY_TCC: Record<ProductCategory, string> = {
  food: "C01000000",
  drinks: "C02000000",
  electronics: "C03000000",
  clothing: "C04000000",
  home: "C05000000",
  beauty: "C06000000",
  health: "C07000000",
  auto: "C08000000",
  industrial: "C09000000",
  materials: "C10000000",
  agriculture: "C11000000",
  services: "C12000000",
  other: "C13000000",
};

const TCC_RE = /^[GSC]\d{8}$/;

export function isTccCode(v: unknown): v is string {
  return typeof v === "string" && TCC_RE.test(v);
}

/** `G05012003` → `G05.012.003`. Чужое показывается как есть. */
export function formatTcc(code: string): string {
  if (!isTccCode(code)) return code;
  return `${code.slice(0, 3)}.${code.slice(3, 6)}.${code.slice(6, 9)}`;
}

/** Код раздела: `G` + номер на две цифры + нули. */
export function sectionTcc(branch: "G" | "S", n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > TCC_LEVEL_MAX.SECTION) throw new Error("tcc_full");
  return `${branch}${String(n).padStart(2, "0")}000000`;
}

/** Код ребёнка: у направления — средняя тройка, у вида — последняя. */
export function childTcc(parent: string, level: "DIRECTION" | "STYLE", n: number): string {
  if (!isTccCode(parent)) throw new Error("tcc_parent");
  if (!Number.isInteger(n) || n < 1 || n > TCC_LEVEL_MAX[level]) throw new Error("tcc_full");
  const three = String(n).padStart(3, "0");
  return level === "DIRECTION" ? `${parent.slice(0, 3)}${three}000` : `${parent.slice(0, 6)}${three}`;
}

/**
 * Что набрал человек → начало кода для поиска. `g05`, `G05.012`, `G05 012 003` →
 * `G05`, `G05012`, `G05012003`. Хвост из нулей отрезается: `G05.000` значит «весь
 * раздел», как и `G05`. Не код — `null`.
 */
export function parseTccQuery(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toUpperCase().replace(/[\s.\-]/g, "");
  if (!/^[GSC]\d{2}(\d{3}){0,2}$/.test(s)) return null;
  const sec = s.slice(0, 3);
  const dir = s.slice(3, 6);
  const sty = s.slice(6, 9);
  if (sec.slice(1) === "00") return null;
  if (!dir || dir === "000") return sec;
  if (!sty || sty === "000") return sec + dir;
  return sec + dir + sty;
}

/** Подходит ли код под набранное начало. */
export function tccMatches(code: string | null | undefined, prefix: string): boolean {
  return Boolean(code) && code!.startsWith(prefix);
}

// ——— номер позиции ———

export type TrientesNoKind = "P" | "M";

/** Контрольная цифра Луна по десятичной записи. */
export function luhnDigit(digits: string): number {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return (10 - (sum % 10)) % 10;
}

/** `42` → `TRP-0000042-7`. Номер до семи цифр, дальше растёт без обрезки. */
export function formatTrientesNo(n: number, kind: TrientesNoKind = "P"): string {
  const body = String(n).padStart(7, "0");
  return `TR${kind}-${body}-${luhnDigit(body)}`;
}

/**
 * Разбор набранного номера. Регистр, пробелы и дефисы прощаем, контрольную цифру — нет:
 * опечатка в одной цифре иначе открыла бы чужой товар. `bad_check` — номер похож на наш,
 * но цифры не сходятся; не похож — `null`.
 */
export function parseTrientesNo(raw: unknown): { kind: TrientesNoKind; n: number } | "bad_check" | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toUpperCase().replace(/[\s\-]/g, "");
  const m = /^TR([PM])(\d{2,12})$/.exec(s);
  if (!m) return null;
  const body = m[2].slice(0, -1);
  const check = Number(m[2].slice(-1));
  if (luhnDigit(body) !== check) return "bad_check";
  const n = Number(body);
  if (!Number.isSafeInteger(n) || n < 1) return null;
  return { kind: m[1] as TrientesNoKind, n };
}

/**
 * Код класса позиции: от вида, если он один и принадлежит направлению, иначе от
 * направления (то же правило, что у GPC в `productClassification`, JU), иначе — группа
 * каталога у позиции без рубрики.
 */
export function productTcc(
  rubricId: string | null,
  styleIds: readonly string[],
  category: string | null,
  byId: Map<string, { parentId: string | null; tccCode: string | null }>,
): string | null {
  const style = styleIds.length === 1 ? byId.get(styleIds[0]) : undefined;
  if (style && style.parentId === rubricId && style.tccCode) return style.tccCode;
  const rubric = rubricId ? byId.get(rubricId) : undefined;
  if (rubric?.tccCode) return rubric.tccCode;
  if (category && Object.prototype.hasOwnProperty.call(CATEGORY_TCC, category)) {
    return CATEGORY_TCC[category as ProductCategory];
  }
  return null;
}

/** Группы каталога под набранным началом `C…` (у них уровней ниже раздела нет). */
export function categoriesForPrefix(prefix: string): ProductCategory[] {
  if (!prefix.startsWith("C")) return [];
  return (Object.keys(CATEGORY_TCC) as ProductCategory[]).filter((k) => CATEGORY_TCC[k].startsWith(prefix));
}
