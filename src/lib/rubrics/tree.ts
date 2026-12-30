/**
 * Правила справочника рубрик (ТЗ конструктора занятий), слайс DX. Всё чистое: уровни
 * дерева, проверка ввода администратора, имя по локали, путь, поиск по слову и сборка
 * шаблона полей направления. Ни одного запроса — существование родителя и занятость
 * ключа проверяет действие, как проверку дубля штрихкода делает `createProduct`.
 */
import type { AttrField } from "@/lib/products/attr-field";
import { isProductCategory } from "@/lib/products/categories";
import { isLibraryField, libraryField } from "@/lib/rubrics/field-library";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/locales";

export const RUBRIC_LEVELS = ["SECTION", "DIRECTION", "STYLE"] as const;
export type RubricLevel = (typeof RUBRIC_LEVELS)[number];

/**
 * Три вида из ТЗ. Колонка заводится слайсом DX, читать её начинает слайс трёх видов в
 * одном паспорте: плавание без онлайна нельзя описать иначе, а структуру справочника ТЗ
 * требует сдать целиком.
 */
export const RUBRIC_FORMATS = ["onsite", "online", "course"] as const;
export type RubricFormat = (typeof RUBRIC_FORMATS)[number];

export function isRubricFormat(v: unknown): v is RubricFormat {
  return typeof v === "string" && (RUBRIC_FORMATS as readonly string[]).includes(v);
}

/**
 * Ветка дерева (слайс JR). Товары и услуги — одно дерево и одна разметка выбора, но
 * тип позиции решает, из какой ветки её описывать: у чая не бывает «хатхи», а у занятия
 * — «срока годности». Ветку несёт раздел; направление и вид берут её у родителя.
 */
export const RUBRIC_BRANCHES = ["GOODS", "SERVICES"] as const;
export type RubricBranch = (typeof RUBRIC_BRANCHES)[number];

export function isRubricBranch(v: unknown): v is RubricBranch {
  return typeof v === "string" && (RUBRIC_BRANCHES as readonly string[]).includes(v);
}

/**
 * Из какой ветки описывается позиция этого типа. Услуга и аренда — `null`: у них ось —
 * группа каталога (FX, JE), и рубрику у них не спрашиваем вовсе.
 */
const BRANCH_OF_KIND: Record<string, RubricBranch> = {
  GOODS: "GOODS",
  DIGITAL: "GOODS",
  CLASS: "SERVICES",
  PASS: "SERVICES",
};

export function rubricBranchOfKind(kind: string): RubricBranch | null {
  return Object.prototype.hasOwnProperty.call(BRANCH_OF_KIND, kind) ? BRANCH_OF_KIND[kind] : null;
}

/** Сколько видов можно отметить: у вещи вид один, занятие бывает и хатхой, и йин. */
export function maxStylesFor(branch: RubricBranch): number {
  return branch === "GOODS" ? 1 : MAX_PRODUCT_STYLES;
}

/** Разделы одной ветки — ровно то, из чего позиция этого типа вправе выбирать. */
export function branchTree(tree: readonly RubricNode[], branch: RubricBranch | null): RubricNode[] {
  return branch ? tree.filter((s) => s.branch === branch) : [];
}

export function isRubricLevel(v: unknown): v is RubricLevel {
  return typeof v === "string" && (RUBRIC_LEVELS as readonly string[]).includes(v);
}

/** Родитель уровня: раздел — корень, направление живёт в разделе, стиль — в направлении. */
export function parentLevelOf(level: RubricLevel): RubricLevel | null {
  if (level === "SECTION") return null;
  if (level === "DIRECTION") return "SECTION";
  return "DIRECTION";
}

export type RubricNames = Partial<Record<Locale, string>> & { en: string };

export type CustomRubricField = {
  key: string;
  label: string;
  type: "text" | "number" | "select";
  unit?: string;
  options?: string[];
};

export type RubricRow = {
  id: string;
  slug: string;
  level: RubricLevel;
  branch: string;
  parentId: string | null;
  names: unknown;
  naceCode: string | null;
  gpcCode?: string | null;
  unspscCode?: string | null;
  tccCode?: string | null;
  categoryKey: string | null;
  fieldKeys: string[];
  customFields: unknown;
  formats: string[];
  sortOrder: number;
  archivedAt: Date | null;
};

export type RubricNode = {
  id: string;
  slug: string;
  level: RubricLevel;
  branch: RubricBranch;
  parentId: string | null;
  names: RubricNames;
  naceCode: string | null;
  gpcCode: string | null;
  unspscCode: string | null;
  /** Свой код класса Trientes (слайс JV); ставит система, у старой строки бывает пусто. */
  tccCode: string | null;
  categoryKey: string | null;
  fieldKeys: string[];
  customFields: CustomRubricField[];
  formats: RubricFormat[];
  sortOrder: number;
  archived: boolean;
  children: RubricNode[];
};

const MAX_NAME = 80;
const MAX_NACE = 40;
const MAX_FIELDS = 14;
const MAX_CUSTOM = 6;

/**
 * Имя по языку страницы. Нет перевода — английское: ровно так поступает загрузчик
 * переводов, и пустая строка на экране недопустима (болезнь уборки AU).
 */
export function rubricName(names: RubricNames, locale: string): string {
  const own = (names as Record<string, string | undefined>)[locale];
  return (own && own.trim()) || names.en;
}

export function parseRubricNames(raw: unknown): RubricNames | null {
  if (!raw || typeof raw !== "object") return null;
  const src = raw as Record<string, unknown>;
  const en = typeof src.en === "string" ? src.en.trim() : "";
  if (!en || en.length > MAX_NAME) return null;
  const out: Record<string, string> = { en };
  for (const locale of SUPPORTED_LOCALES) {
    if (locale === "en") continue;
    const v = src[locale];
    if (typeof v !== "string") continue;
    const text = v.trim();
    if (!text) continue;
    if (text.length > MAX_NAME) return null;
    out[locale] = text;
  }
  return out as RubricNames;
}

export function parseCustomFields(raw: unknown): CustomRubricField[] | null {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw)) return null;
  if (raw.length > MAX_CUSTOM) return null;
  const out: CustomRubricField[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const src = item as Record<string, unknown>;
    const label = typeof src.label === "string" ? src.label.trim() : "";
    if (!label || label.length > MAX_NAME) return null;
    const type = src.type;
    if (type !== "text" && type !== "number" && type !== "select") return null;
    // Ключ выводим из названия: администратор задаёт слова, а не идентификатор, и два
    // своих поля с одним ключом затирали бы друг друга в характеристиках паспорта.
    const key = typeof src.key === "string" && /^custom_[a-z0-9_]{1,32}$/.test(src.key) ? src.key : customKey(label);
    if (!key || seen.has(key)) return null;
    seen.add(key);
    const unit = typeof src.unit === "string" && src.unit.trim() ? src.unit.trim().slice(0, 12) : undefined;
    let options: string[] | undefined;
    if (type === "select") {
      const list = Array.isArray(src.options) ? src.options : [];
      options = list
        .map((o) => (typeof o === "string" ? o.trim() : ""))
        .filter((o) => o && o.length <= MAX_NAME)
        .slice(0, 12);
      if (!options.length) return null;
    }
    out.push({ key, label, type, ...(unit ? { unit } : {}), ...(options ? { options } : {}) });
  }
  return out;
}

/** Ключ своего поля — из названия латиницей; не вышло — из его длины и кода знаков. */
export function customKey(label: string): string {
  const base = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
  if (base) return `custom_${base}`;
  let hash = 0;
  for (const ch of label) hash = (hash * 31 + ch.codePointAt(0)!) % 0xffffff;
  return `custom_${hash.toString(36)}`;
}

export type RubricInput = {
  slug?: unknown;
  level?: unknown;
  /** Ветка: у раздела её выбирает владелец, у детей её подставляет действие от родителя. */
  branch?: unknown;
  parentId?: unknown;
  names?: unknown;
  naceCode?: unknown;
  gpcCode?: unknown;
  unspscCode?: unknown;
  categoryKey?: unknown;
  fieldKeys?: unknown;
  customFields?: unknown;
  formats?: unknown;
};

export type RubricData = {
  slug: string;
  level: RubricLevel;
  branch: RubricBranch;
  parentId: string | null;
  names: RubricNames;
  naceCode: string | null;
  gpcCode: string | null;
  unspscCode: string | null;
  categoryKey: string | null;
  fieldKeys: string[];
  customFields: CustomRubricField[];
  formats: RubricFormat[];
};

export type RubricReason =
  | "slug_invalid"
  | "branch_invalid"
  | "level_invalid"
  | "parent_required"
  | "parent_forbidden"
  | "name_required"
  | "nace_too_long"
  | "gpc_invalid"
  | "unspsc_invalid"
  | "category_invalid"
  | "fields_invalid"
  | "custom_invalid"
  | "formats_invalid";

/**
 * Код GS1 GPC или UNSPSC (слайс JU): восемь цифр. Оба стандарта кодируют каждый уровень
 * двумя цифрами и добивают нулями (сегмент `50000000`, семейство `50200000`), поэтому
 * форма у всех уровней одна. Значение по реестру не сверяем — у GS1 и UNSPSC свои
 * браузеры кодов, а частичная проверка отвергала бы верный код (разборы BV и DR).
 * Пусто — `null`, не та форма — `false`.
 */
export function parseClassCode(raw: unknown): string | null | false {
  const v = typeof raw === "string" ? raw.replace(/[\s.-]/g, "") : "";
  if (!v) return null;
  return /^\d{8}$/.test(v) && !/^0{8}$/.test(v) ? v : false;
}

/**
 * Код ветки для позиции: ближайший вверх по дереву (вид → направление → раздел). Код
 * сегмента у раздела честно описывает всё под ним, а точнее его делает тот, кто вписал
 * код ниже. Источник называется — внешней системе важно, насколько код точен.
 */
export function classificationOf(
  rubricId: string | null,
  byId: Map<string, Pick<RubricNode, "id" | "parentId" | "gpcCode" | "unspscCode">>,
): { gpc: string | null; gpcFrom: string | null; unspsc: string | null; unspscFrom: string | null } {
  const out = { gpc: null as string | null, gpcFrom: null as string | null, unspsc: null as string | null, unspscFrom: null as string | null };
  let node = rubricId ? byId.get(rubricId) : undefined;
  for (let guard = 0; node && guard < 5; guard++) {
    if (!out.gpc && node.gpcCode) { out.gpc = node.gpcCode; out.gpcFrom = node.id; }
    if (!out.unspsc && node.unspscCode) { out.unspsc = node.unspscCode; out.unspscFrom = node.id; }
    node = node.parentId ? byId.get(node.parentId) : undefined;
  }
  return out;
}

/**
 * Коды позиции: от её вида, если вид один (у товара он один всегда), иначе от
 * направления. У занятия с несколькими стилями код вида был бы произволом — какой из них.
 */
export function productClassification(
  rubricId: string | null,
  styleIds: readonly string[],
  byId: Map<string, Pick<RubricNode, "id" | "parentId" | "gpcCode" | "unspscCode">>,
) {
  const start = styleIds.length === 1 && byId.get(styleIds[0])?.parentId === rubricId ? styleIds[0] : rubricId;
  return classificationOf(start, byId);
}

export function validateRubricInput(input: RubricInput): { ok: true; data: RubricData } | { ok: false; reason: RubricReason } {
  const slug = typeof input.slug === "string" ? input.slug.trim().toLowerCase() : "";
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(slug)) return { ok: false, reason: "slug_invalid" };

  const level = input.level;
  if (!isRubricLevel(level)) return { ok: false, reason: "level_invalid" };
  const branch = input.branch;
  if (!isRubricBranch(branch)) return { ok: false, reason: "branch_invalid" };

  const parentId = typeof input.parentId === "string" && input.parentId.trim() ? input.parentId.trim() : null;
  const needsParent = parentLevelOf(level) !== null;
  if (needsParent && !parentId) return { ok: false, reason: "parent_required" };
  if (!needsParent && parentId) return { ok: false, reason: "parent_forbidden" };

  const names = parseRubricNames(input.names);
  if (!names) return { ok: false, reason: "name_required" };

  const naceRaw = typeof input.naceCode === "string" ? input.naceCode.trim() : "";
  if (naceRaw.length > MAX_NACE) return { ok: false, reason: "nace_too_long" };
  // GPC классифицирует только товары: у ветки услуг поле не принимаем, как формы у товара.
  const gpcParsed = parseClassCode(input.gpcCode);
  if (gpcParsed === false) return { ok: false, reason: "gpc_invalid" };
  const gpc = branch === "GOODS" ? gpcParsed : null;
  const unspsc = parseClassCode(input.unspscCode);
  if (unspsc === false) return { ok: false, reason: "unspsc_invalid" };

  // Категория, поля, свои поля и форматы принадлежат **направлению**: у раздела своей
  // формы нет, а стиль — значение, а не позиция. Присланное у чужого уровня не молчим, а
  // просто не принимаем: иначе в базе лежали бы поля, которых никто не читает.
  if (level !== "DIRECTION") {
    // Исключение одно: товарный раздел вправе назвать группу каталога (слайс JR). Паспорт
    // без рубрики с этой группой каталог кладёт в этот раздел — иначе «Продукты питания»
    // стояли бы двумя плитками: рубричной и категорийной.
    let sectionCategory: string | null = null;
    if (level === "SECTION" && branch === "GOODS") {
      const raw = typeof input.categoryKey === "string" ? input.categoryKey.trim() : "";
      if (raw && !isProductCategory(raw)) return { ok: false, reason: "category_invalid" };
      sectionCategory = raw || null;
    }
    return {
      ok: true,
      data: {
        slug,
        level,
        branch,
        parentId,
        names,
        naceCode: naceRaw || null,
        gpcCode: gpc,
        unspscCode: unspsc,
        categoryKey: sectionCategory,
        fieldKeys: [],
        customFields: [],
        formats: [],
      },
    };
  }

  const categoryKey = typeof input.categoryKey === "string" ? input.categoryKey.trim() : "";
  if (!isProductCategory(categoryKey)) return { ok: false, reason: "category_invalid" };

  const rawFields = Array.isArray(input.fieldKeys) ? input.fieldKeys : [];
  if (rawFields.length > MAX_FIELDS) return { ok: false, reason: "fields_invalid" };
  const fieldKeys: string[] = [];
  for (const k of rawFields) {
    if (!isLibraryField(k)) return { ok: false, reason: "fields_invalid" };
    if (!fieldKeys.includes(k)) fieldKeys.push(k);
  }

  const customFields = parseCustomFields(input.customFields);
  if (!customFields) return { ok: false, reason: "custom_invalid" };

  const rawFormats = Array.isArray(input.formats) ? input.formats : [];
  const formats: RubricFormat[] = [];
  for (const f of rawFormats) {
    if (!isRubricFormat(f)) return { ok: false, reason: "formats_invalid" };
    if (!formats.includes(f)) formats.push(f);
  }
  // Виды (очно, онлайн, курс) — свойство занятия: у товарного направления их нет вовсе.
  if (branch === "GOODS") formats.length = 0;
  // Направление занятий без единого вида продать нельзя ничем — это не настройка, а опечатка.
  else if (!formats.length) return { ok: false, reason: "formats_invalid" };

  return { ok: true, data: { slug, level, branch, parentId, names, naceCode: naceRaw || null, gpcCode: gpc, unspscCode: unspsc, categoryKey, fieldKeys, customFields, formats } };
}

function toNode(row: RubricRow): RubricNode | null {
  if (!isRubricLevel(row.level)) return null;
  const names = parseRubricNames(row.names);
  if (!names) return null;
  return {
    id: row.id,
    slug: row.slug,
    level: row.level,
    branch: isRubricBranch(row.branch) ? row.branch : "SERVICES",
    parentId: row.parentId,
    names,
    naceCode: row.naceCode,
    gpcCode: row.gpcCode ?? null,
    unspscCode: row.unspscCode ?? null,
    tccCode: row.tccCode ?? null,
    categoryKey: row.categoryKey,
    fieldKeys: row.fieldKeys.filter(isLibraryField),
    customFields: parseCustomFields(row.customFields) ?? [],
    formats: row.formats.filter(isRubricFormat),
    sortOrder: row.sortOrder,
    archived: Boolean(row.archivedAt),
    children: [],
  };
}

/**
 * Дерево из плоских строк. Строка, у которой родителя в наборе нет (архивный раздел при
 * чтении живых), в дерево не попадает: висячая ветка на экране читалась бы как корень.
 */
export function buildRubricTree(rows: readonly RubricRow[]): RubricNode[] {
  const nodes = new Map<string, RubricNode>();
  for (const row of rows) {
    const node = toNode(row);
    if (node) nodes.set(node.id, node);
  }
  const roots: RubricNode[] = [];
  for (const node of nodes.values()) {
    if (!node.parentId) {
      if (node.level === "SECTION") roots.push(node);
      continue;
    }
    const parent = nodes.get(node.parentId);
    if (parent) parent.children.push(node);
  }
  const sort = (list: RubricNode[]) => {
    list.sort((a, b) => a.sortOrder - b.sortOrder || a.names.en.localeCompare(b.names.en));
    for (const n of list) sort(n.children);
  };
  sort(roots);
  return roots;
}

export type RubricHit = {
  direction: RubricNode;
  section: RubricNode;
  /** Стиль, если слово совпало именно с ним: путь обязан объяснять, почему нашлось. */
  style?: RubricNode;
};

/**
 * Поиск по слову. Ищем **по всем локалям названия**, а не по языку страницы: продавец в
 * Вене набирает «yoga», а дерево ему показано по-русски.
 */
export function searchRubrics(tree: readonly RubricNode[], query: string, limit = 12): RubricHit[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const hit = (node: RubricNode) =>
    Object.values(node.names).some((n) => typeof n === "string" && n.toLowerCase().includes(q));
  const out: RubricHit[] = [];
  for (const section of tree) {
    const sectionHit = hit(section);
    for (const direction of section.children) {
      if (direction.archived) continue;
      if (sectionHit || hit(direction)) {
        out.push({ direction, section });
        continue;
      }
      const style = direction.children.find((s) => !s.archived && hit(s));
      if (style) out.push({ direction, section, style });
    }
  }
  return out.slice(0, limit);
}

/** Путь словами: одно слово «Йога» не говорит, из какого оно раздела. */
export function rubricPathLabels(hit: RubricHit, locale: string): string[] {
  const path = [rubricName(hit.section.names, locale), rubricName(hit.direction.names, locale)];
  if (hit.style) path.push(rubricName(hit.style.names, locale));
  return path;
}

/**
 * Шаблон направления: поля из библиотеки в порядке, которым их выбрал администратор, и
 * следом свои. Свои идут после: они уточнение, а не начало разговора.
 */
export function rubricFields(direction: Pick<RubricNode, "fieldKeys" | "customFields">): AttrField[] {
  const out: AttrField[] = [];
  for (const key of direction.fieldKeys) {
    const field = libraryField(key);
    if (field) out.push(field);
  }
  for (const custom of direction.customFields) {
    out.push({
      key: custom.key,
      type: custom.type,
      level: 2,
      label: custom.label,
      ...(custom.unit ? { unit: custom.unit } : {}),
      ...(custom.options ? { options: custom.options } : {}),
    });
  }
  return out;
}

/** Нашлись ли все стили среди детей этого направления (проверка перед записью паспорта). */
export function styleIdsBelong(direction: Pick<RubricNode, "children">, ids: readonly string[]): boolean {
  const own = new Set(direction.children.map((c) => c.id));
  return ids.every((id) => own.has(id));
}

export const MAX_PRODUCT_STYLES = 5;

/** Плоский обход — для поиска узла и для фильтра каталога. */
export function flattenRubrics(tree: readonly RubricNode[]): RubricNode[] {
  const out: RubricNode[] = [];
  const walk = (list: readonly RubricNode[]) => {
    for (const n of list) {
      out.push(n);
      walk(n.children);
    }
  };
  walk(tree);
  return out;
}

export function findRubricById(tree: readonly RubricNode[], id: string | null | undefined): RubricNode | null {
  if (!id) return null;
  return flattenRubrics(tree).find((n) => n.id === id) ?? null;
}

export function findRubricBySlug(tree: readonly RubricNode[], slug: string): RubricNode | null {
  return flattenRubrics(tree).find((n) => n.slug === slug) ?? null;
}

/** Раздел, в котором живёт направление (или сам раздел). */
export function sectionOf(tree: readonly RubricNode[], node: RubricNode): RubricNode | null {
  if (node.level === "SECTION") return node;
  const parent = findRubricById(tree, node.parentId);
  if (!parent) return null;
  return parent.level === "SECTION" ? parent : findRubricById(tree, parent.parentId);
}

export type RubricFilter = {
  directionIds: string[];
  styleId: string | null;
  /**
   * Товарный раздел с группой каталога (слайс JR): паспорт без рубрики с этой группой
   * лежит в этом же разделе — иначе он пропадал бы из выдачи по разделу, где его плитка.
   */
  fallbackCategory?: string;
};

/**
 * Отбор каталога по рубрике. Раздел означает «все его направления», направление — себя,
 * стиль — паспорта этого направления, у которых стиль отмечен: иначе ссылка на стиль
 * отдавала бы всё направление, то есть молча врала о том, что нашла.
 */
export function resolveRubricFilter(tree: readonly RubricNode[], slug: string): RubricFilter | null {
  const node = findRubricBySlug(tree, slug.trim());
  if (!node) return null;
  if (node.level === "SECTION") {
    const directionIds = node.children.map((c) => c.id);
    return node.branch === "GOODS" && node.categoryKey
      ? { directionIds, styleId: null, fallbackCategory: node.categoryKey }
      : { directionIds, styleId: null };
  }
  if (node.level === "DIRECTION") return { directionIds: [node.id], styleId: null };
  return { directionIds: node.parentId ? [node.parentId] : [], styleId: node.id };
}

/** Путь узла словами — от раздела к нему самому. */
export function pathOf(tree: readonly RubricNode[], node: RubricNode, locale: string): string[] {
  const chain: RubricNode[] = [node];
  let cursor: RubricNode | null = node;
  while (cursor?.parentId) {
    cursor = findRubricById(tree, cursor.parentId);
    if (!cursor) break;
    chain.unshift(cursor);
  }
  return chain.map((n) => rubricName(n.names, locale));
}
