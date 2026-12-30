/**
 * Свои группы витрины магазина (слайс JT, прототип каталога 29.12 — экран «Свои группы»).
 *
 * Группа — это полка **страницы магазина**, а не ветка каталога: модерации нет, каталог
 * Trientes её не читает, у позиции для каталога своя ветка дерева (JR). Поэтому правила
 * здесь простые и чистые, без базы: их читают и экран кабинета (предпросмотр «подходит
 * N позиций» на каждый набранный знак), и витрина (`?group=`) — вторая копия разошлась
 * бы с первой (урок BX).
 *
 * Группа бывает ручной (отмеченные позиции) или по правилу — цена, ветка, группа
 * каталога, страна происхождения, наличие (как «умные коллекции» у Shopify). Состав по
 * правилу **не хранится, а считается** при показе: сохранённый список отставал бы от цен
 * и остатков в первую же минуту (правило BI — у факта один автор).
 */
import { hasLink } from "@/lib/promos/rules";
import { isProductCategory } from "@/lib/products/categories";
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";

export const SHOP_GROUP_KINDS = ["MANUAL", "RULE"] as const;
export type ShopGroupKind = (typeof SHOP_GROUP_KINDS)[number];

export const SHOP_GROUP_NAME_MIN = 2;
export const SHOP_GROUP_NAME_MAX = 40;
/** Групп у предприятия: полка, которую никто не долистает, полкой не является. */
export const SHOP_GROUP_MAX = 30;
/** Позиций в ручной группе — потолок формы, а не норма. */
export const SHOP_GROUP_ITEMS_MAX = 200;
const PRICE_MAX = 10_000_000;

export type ShopGroupRule = {
  /** Цена не выше — в своей валюте: суммы разных валют не сравниваем (CK, CL, EI). */
  priceMax?: { amount: number; currency: string };
  /** Ветка дерева: раздел значит «все его направления», направление — себя. */
  rubricId?: string;
  /** Группа каталога (`products.category.*`). */
  category?: string;
  /** Страна происхождения, код ISO (EP). */
  originCountry?: string;
  /** Только то, что есть в наличии. У услуги наличия нет — она проходит (BC). */
  inStock?: true;
};

export type ShopGroupReason =
  | "name_short"
  | "name_long"
  | "name_link"
  | "kind_invalid"
  | "rule_empty"
  | "price_invalid"
  | "currency_invalid"
  | "category_invalid"
  | "country_invalid"
  | "rubric_invalid"
  | "items_empty"
  | "items_too_many";

export type ShopGroupInput = {
  name: string;
  kind: string;
  /** Поля правила строками — как их прислала форма. */
  rule?: {
    priceMax?: string;
    currency?: string;
    rubricId?: string;
    category?: string;
    originCountry?: string;
    inStock?: boolean;
  };
  productIds?: string[];
};

export type ShopGroupData =
  | { name: string; kind: "MANUAL"; productIds: string[] }
  | { name: string; kind: "RULE"; rule: ShopGroupRule };

/** Число из формы: запятая и точка, пробелы тысяч — как их набирают. */
function parseAmount(raw: string): number | null {
  const s = raw.replace(/[\s\u00a0]/g, "").replace(",", ".");
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 && n <= PRICE_MAX ? n : null;
}

const ID_RE = /^[a-z0-9]{8,40}$/i;

export function validateShopGroup(input: ShopGroupInput): { ok: true; data: ShopGroupData } | { ok: false; reason: ShopGroupReason } {
  const name = input.name.replace(/\s+/g, " ").trim();
  if (name.length < SHOP_GROUP_NAME_MIN) return { ok: false, reason: "name_short" };
  if (name.length > SHOP_GROUP_NAME_MAX) return { ok: false, reason: "name_long" };
  // Имя группы видно на странице магазина всем: ссылка в нём — ферма ссылок (BG).
  if (hasLink(name)) return { ok: false, reason: "name_link" };

  if (input.kind === "MANUAL") {
    const ids = [...new Set((input.productIds ?? []).filter((id) => ID_RE.test(id)))];
    if (ids.length === 0) return { ok: false, reason: "items_empty" };
    if (ids.length > SHOP_GROUP_ITEMS_MAX) return { ok: false, reason: "items_too_many" };
    return { ok: true, data: { name, kind: "MANUAL", productIds: ids } };
  }
  if (input.kind !== "RULE") return { ok: false, reason: "kind_invalid" };

  const r = input.rule ?? {};
  const rule: ShopGroupRule = {};
  const priceRaw = (r.priceMax ?? "").trim();
  if (priceRaw) {
    const amount = parseAmount(priceRaw);
    if (amount === null) return { ok: false, reason: "price_invalid" };
    const currency = (r.currency ?? "").trim().toUpperCase();
    // Цена без валюты условием не является (решение EB).
    if (!(OFFER_CURRENCIES as readonly string[]).includes(currency)) return { ok: false, reason: "currency_invalid" };
    rule.priceMax = { amount, currency };
  }
  const rubricId = (r.rubricId ?? "").trim();
  if (rubricId) {
    if (!ID_RE.test(rubricId)) return { ok: false, reason: "rubric_invalid" };
    rule.rubricId = rubricId;
  }
  const category = (r.category ?? "").trim();
  if (category) {
    if (!isProductCategory(category)) return { ok: false, reason: "category_invalid" };
    rule.category = category;
  }
  const country = (r.originCountry ?? "").trim().toUpperCase();
  if (country) {
    if (!/^[A-Z]{2}$/.test(country)) return { ok: false, reason: "country_invalid" };
    rule.originCountry = country;
  }
  if (r.inStock) rule.inStock = true;
  // Правило без условий — это «все позиции», а для этого полка не нужна: она уже есть.
  if (Object.keys(rule).length === 0) return { ok: false, reason: "rule_empty" };
  return { ok: true, data: { name, kind: "RULE", rule } };
}

/**
 * Правило из базы. Негодная запись — `null`, и такая группа пуста, а не «все позиции»:
 * молча расширить полку до всего магазина хуже, чем показать её пустой (fail-closed).
 */
export function readShopGroupRule(raw: unknown): ShopGroupRule | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const rule: ShopGroupRule = {};
  if (o.priceMax !== undefined) {
    const p = o.priceMax as { amount?: unknown; currency?: unknown } | null;
    if (!p || typeof p.amount !== "number" || !(p.amount > 0) || typeof p.currency !== "string") return null;
    rule.priceMax = { amount: p.amount, currency: p.currency };
  }
  if (o.rubricId !== undefined) {
    if (typeof o.rubricId !== "string" || !ID_RE.test(o.rubricId)) return null;
    rule.rubricId = o.rubricId;
  }
  if (o.category !== undefined) {
    if (!isProductCategory(o.category)) return null;
    rule.category = o.category;
  }
  if (o.originCountry !== undefined) {
    if (typeof o.originCountry !== "string" || !/^[A-Z]{2}$/.test(o.originCountry)) return null;
    rule.originCountry = o.originCountry;
  }
  if (o.inStock !== undefined) {
    if (o.inStock !== true) return null;
    rule.inStock = true;
  }
  return Object.keys(rule).length > 0 ? rule : null;
}

/** Что правилу нужно знать о позиции витрины. */
export type GroupFacts = {
  productId: string;
  price: number;
  currency: string;
  rubricId: string | null;
  /** Родитель ветки позиции — чтобы раздел значил «все его направления». */
  rubricParentId: string | null;
  category: string;
  originCountry: string | null;
  /** `null` — у позиции наличия нет (услуга, занятие). */
  inStock: boolean | null;
};

export function matchesRule(f: GroupFacts, rule: ShopGroupRule): boolean {
  if (rule.priceMax) {
    if (f.currency !== rule.priceMax.currency) return false;
    if (f.price > rule.priceMax.amount) return false;
  }
  if (rule.rubricId && f.rubricId !== rule.rubricId && f.rubricParentId !== rule.rubricId) return false;
  if (rule.category && f.category !== rule.category) return false;
  if (rule.originCountry && f.originCountry !== rule.originCountry) return false;
  if (rule.inStock && f.inStock === false) return false;
  return true;
}

export type GroupDef =
  | { id: string; kind: "MANUAL"; productIds: readonly string[] }
  | { id: string; kind: "RULE"; rule: ShopGroupRule | null };

/** Позиции группы — в порядке витрины, а не в порядке добавления. */
export function groupMembers<T extends GroupFacts>(group: GroupDef, items: readonly T[]): T[] {
  if (group.kind === "MANUAL") {
    const set = new Set(group.productIds);
    return items.filter((i) => set.has(i.productId));
  }
  const rule = group.rule;
  if (!rule) return [];
  return items.filter((i) => matchesRule(i, rule));
}

/** Перестановка соседей: `null`, когда двигать некуда. */
export function moveInOrder<T>(list: readonly T[], index: number, dir: -1 | 1): T[] | null {
  const to = index + dir;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return null;
  const out = [...list];
  [out[index], out[to]] = [out[to], out[index]];
  return out;
}
