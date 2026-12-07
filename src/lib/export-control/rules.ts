/**
 * Страны продаж, каналы и экспортный контроль (ТЗ WPP 9.3), слайс EG — чистые правила,
 * без Prisma. Спека `docs/superpowers/specs/2026-12-07-wpp-export-control-countries-design.md`.
 *
 * Три разных решения, и путать их нельзя:
 * - **платформа** запрещает страну под комплексным эмбарго — жёстко, независимо от
 *   решения производителя (`embargo.ts`);
 * - **производитель** запрещает страну или требует согласования по каждой заявке;
 * - **продавец** объявляет, где и какими каналами продаёт.
 */
import { COUNTRIES } from "@/lib/countries";
import { isEmbargoed } from "@/lib/export-control/embargo";

export const EXPORT_CLASSES = ["NORMAL", "DUAL_USE"] as const;
export type ExportClass = (typeof EXPORT_CLASSES)[number];

/**
 * Каналы продаж (ТЗ 9.3: «онлайн, офлайн-точки, экспорт»). Офлайн у нас проверяется
 * фактом — страны одобренных точек продаж; онлайн и экспорт остаются **заявлением
 * продавца**, и это сказано на экране, а не выдано за проверку.
 */
export const SELL_CHANNELS = ["ONLINE", "OFFLINE", "EXPORT"] as const;
export type SellChannel = (typeof SELL_CHANNELS)[number];

/** Сторожа, а не нормы. */
export const MAX_EXPORT_CODES = 200;
export const MAX_EXPORT_NOTE = 2000;
export const MAX_END_USE_NOTE = 2000;
export const MAX_COUNTRIES = 60;
export const MIN_BUYER_AGE = 1;
export const MAX_BUYER_AGE = 120;

const KNOWN = new Set(COUNTRIES.map((c) => c.code));

export function isCountryCode(raw: unknown): raw is string {
  return typeof raw === "string" && KNOWN.has(raw.trim().toUpperCase());
}

export function isSellChannel(raw: unknown): raw is SellChannel {
  return typeof raw === "string" && (SELL_CHANNELS as readonly string[]).includes(raw);
}

export function isExportClass(raw: unknown): raw is ExportClass {
  return typeof raw === "string" && (EXPORT_CLASSES as readonly string[]).includes(raw);
}

/** Список кодов стран: верхний регистр, без повторов, только известные, с потолком. */
export function cleanCountryList(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: string[] = [];
  for (const item of list) {
    if (!isCountryCode(item)) continue;
    const code = String(item).trim().toUpperCase();
    if (!out.includes(code)) out.push(code);
    if (out.length >= MAX_COUNTRIES) break;
  }
  return out.sort();
}

export type ExportControlInput = {
  exportClass: ExportClass;
  exportCodes: string | null;
  bannedCountries: string[];
  reviewCountries: string[];
  minAge: number | null;
  requiresLicense: boolean;
  requiresKyc: boolean;
  requiresEndUse: boolean;
  note: string | null;
};

export type ExportControlReason = "class_invalid" | "age_invalid" | "country_overlap";

/**
 * Разбор блока «Экспортный контроль». Коды списков (ЕС 2021/821, ECCN, SECO) — строка без
 * проверки по реестру: своя таблица кодов отстала бы в тот же месяц, а частичная проверка
 * отвергала бы верный код (дословно разбор BN о синтаксисе OSM и DR о ставках налога).
 *
 * Страна разом в «запрещённых» и «с согласованием» отвергается **вслух**: это два разных
 * ответа на один вопрос, и молча выбрать один из них значило бы решить за производителя.
 */
export function parseExportControl(raw: {
  exportClass?: unknown;
  exportCodes?: unknown;
  bannedCountries?: unknown;
  reviewCountries?: unknown;
  minAge?: unknown;
  requiresLicense?: unknown;
  requiresKyc?: unknown;
  requiresEndUse?: unknown;
  note?: unknown;
}): { ok: true; value: ExportControlInput } | { ok: false; reason: ExportControlReason } {
  const cls = raw.exportClass === undefined || raw.exportClass === null || raw.exportClass === "" ? "NORMAL" : raw.exportClass;
  if (!isExportClass(cls)) return { ok: false, reason: "class_invalid" };

  const banned = cleanCountryList(raw.bannedCountries);
  const review = cleanCountryList(raw.reviewCountries);
  const overlap = banned.find((c) => review.includes(c));
  if (overlap) return { ok: false, reason: "country_overlap" };

  let minAge: number | null = null;
  if (raw.minAge !== undefined && raw.minAge !== null && String(raw.minAge).trim() !== "") {
    const n = Number(String(raw.minAge).trim());
    if (!Number.isInteger(n) || n < MIN_BUYER_AGE || n > MAX_BUYER_AGE) return { ok: false, reason: "age_invalid" };
    minAge = n;
  }

  const str = (v: unknown, max: number): string | null => {
    if (typeof v !== "string") return null;
    const t = v.trim();
    return t ? t.slice(0, max) : null;
  };

  return {
    ok: true,
    value: {
      exportClass: cls,
      exportCodes: str(raw.exportCodes, MAX_EXPORT_CODES),
      bannedCountries: banned,
      reviewCountries: review,
      minAge,
      requiresLicense: Boolean(raw.requiresLicense),
      requiresKyc: Boolean(raw.requiresKyc),
      requiresEndUse: Boolean(raw.requiresEndUse),
      note: str(raw.note, MAX_EXPORT_NOTE),
    },
  };
}

export type SellScope = { countries: string[]; channels: SellChannel[] };
export type SellScopeReason = "country_embargo" | "channels_empty" | "country_invalid";

/**
 * Страны и каналы продавца. Страна под эмбарго отвергается **при вводе**: дать объявить
 * её и погасить предложение потом значило бы принять заявление, которое платформа всё
 * равно не исполнит (правило BI «обманка хуже отказа»).
 *
 * Пустой список стран законен и означает **страну предприятия** (см. `effectiveSellCountries`):
 * требовать страны задним числом значило бы погасить предложения, заведённые до слайса.
 */
export function parseSellScope(raw: { countries?: unknown; channels?: unknown }):
  | { ok: true; value: SellScope }
  | { ok: false; reason: SellScopeReason } {
  const list = Array.isArray(raw.countries) ? raw.countries : [];
  for (const item of list) {
    if (typeof item !== "string" || !item.trim()) continue;
    const code = item.trim().toUpperCase();
    if (isEmbargoed(code)) return { ok: false, reason: "country_embargo" };
    if (!KNOWN.has(code)) return { ok: false, reason: "country_invalid" };
  }
  const countries = cleanCountryList(list);

  const channelsRaw = Array.isArray(raw.channels) ? raw.channels : [];
  const channels: SellChannel[] = [];
  for (const item of channelsRaw) {
    if (isSellChannel(item) && !channels.includes(item)) channels.push(item);
  }
  // Канал без единой отметки — это «не знаю, как продаю»: предложение без канала не
  // проверить ни фактом точек, ни заявлением. Пустые страны законны, пустые каналы нет.
  if (channels.length === 0) return { ok: false, reason: "channels_empty" };

  return { ok: true, value: { countries, channels } };
}

/**
 * Где предложение считается продаваемым. Пусто — страна предприятия: продавец без
 * объявленных стран продаёт там, где стоит сам, а «везде» было бы утверждением, которого
 * он не делал. Страны предприятия тоже нет — список пуст, и тогда проверять нечего
 * (предложение живёт, как жило до слайса).
 */
export function effectiveSellCountries(
  offer: { sellCountries: readonly string[] },
  company: { countryCode: string | null; country: string | null },
): string[] {
  if (offer.sellCountries.length > 0) return [...offer.sellCountries];
  const own = (company.countryCode ?? company.country ?? "").trim().toUpperCase();
  return own && KNOWN.has(own) ? [own] : [];
}

export type CountryDecision = { country: string; status: "APPROVED" | "REJECTED"; note?: string | null };

/** Решения по странам из заявки: форму чужих данных не угадываем, разбираем строго. */
export function parseCountryDecisions(raw: unknown): CountryDecision[] {
  if (!Array.isArray(raw)) return [];
  const out: CountryDecision[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (!isCountryCode(rec.country)) continue;
    const status = rec.status === "APPROVED" || rec.status === "REJECTED" ? rec.status : null;
    if (!status) continue;
    const country = String(rec.country).trim().toUpperCase();
    if (out.some((d) => d.country === country)) continue;
    out.push({ country, status, note: typeof rec.note === "string" && rec.note.trim() ? rec.note.trim().slice(0, 300) : null });
  }
  return out;
}

export type CountryVerdict = "allowed" | "embargo" | "banned" | "needs_review" | "not_approved";

export type ExportProduct = {
  exportBannedCountries: readonly string[];
  exportReviewCountries: readonly string[];
};

/**
 * Можно ли продавать в эту страну. Порядок проверок — порядок их силы:
 *
 * 1. эмбарго платформы — жёстко, решение производителя тут ничего не меняет (ТЗ: «совпадение
 *    блокирует продажу независимо от решения производителя»);
 * 2. запрет производителя;
 * 3. страна «с согласованием» — нужно решение по **этой** стране, и это верно **даже в
 *    открытом режиме**: иначе режим доступа отменял бы экспортный блок;
 * 4. режим «по заявке» и «только авторизованные» — нужно разрешение (его даёт одобренная
 *    заявка, дилерство или собственное стюардство: это решает `sellerAccessDecision` EF, а
 *    здесь остаётся вопрос по стране).
 */
export function countryVerdict(input: {
  product: ExportProduct;
  /** Пустить ли вообще (итог правил EF): `false` — разрешения на продажу нет. */
  accessAllowed: boolean;
  decisions: readonly CountryDecision[];
  country: string;
}): CountryVerdict {
  const code = input.country.trim().toUpperCase();
  if (isEmbargoed(code)) return "embargo";
  if (input.product.exportBannedCountries.includes(code)) return "banned";

  const decision = input.decisions.find((d) => d.country === code);
  if (decision?.status === "REJECTED") return "not_approved";

  if (input.product.exportReviewCountries.includes(code)) {
    return decision?.status === "APPROVED" ? "allowed" : "needs_review";
  }
  if (!input.accessAllowed) return "not_approved";
  return "allowed";
}

export type CountryState = { country: string; verdict: CountryVerdict };

export function countryStates(input: {
  product: ExportProduct;
  accessAllowed: boolean;
  decisions: readonly CountryDecision[];
  countries: readonly string[];
}): CountryState[] {
  return input.countries.map((country) => ({
    country,
    verdict: countryVerdict({ ...input, country }),
  }));
}

export type HoldReason = "seller_country_embargo" | "no_allowed_country";

/**
 * Жёсткий фильтр предложения. Гаснет, если:
 *
 * - страна **самого продавца** под комплексным эмбарго — тогда не помогает ни одно
 *   разрешение производителя;
 * - **ни одна** объявленная страна не разрешена. Разрешена часть — предложение живёт, а
 *   покупателю названы страны: гасить из-за одной запрещённой страны значило бы отнять
 *   торговлю там, где она законна.
 *
 * Страны вывести не удалось (ни своих, ни страны предприятия) — не гасим: это молчание
 * данных, а не запрет (прецедент «не проверено» вместо «не сходится» в CR).
 */
export function exportHoldFor(input: {
  product: ExportProduct;
  accessAllowed: boolean;
  decisions: readonly CountryDecision[];
  countries: readonly string[];
  sellerCountry: string | null;
}): { hold: boolean; reason: HoldReason | null } {
  if (isEmbargoed(input.sellerCountry)) return { hold: true, reason: "seller_country_embargo" };
  if (input.countries.length === 0) return { hold: false, reason: null };
  const states = countryStates(input);
  const allowed = states.some((s) => s.verdict === "allowed");
  return allowed ? { hold: false, reason: null } : { hold: true, reason: "no_allowed_country" };
}

/** Есть ли у паспорта что сказать покупателю про ограничения (пустого блока не рисуем). */
export function hasExportLimits(product: {
  exportClass: ExportClass;
  exportCodes: string | null;
  exportBannedCountries: readonly string[];
  exportReviewCountries: readonly string[];
  exportMinAge: number | null;
  exportRequiresLicense: boolean;
  exportRequiresKyc: boolean;
  exportRequiresEndUse: boolean;
  exportNote: string | null;
}): boolean {
  return (
    product.exportClass === "DUAL_USE" ||
    Boolean(product.exportCodes) ||
    product.exportBannedCountries.length > 0 ||
    product.exportReviewCountries.length > 0 ||
    product.exportMinAge !== null ||
    product.exportRequiresLicense ||
    product.exportRequiresKyc ||
    product.exportRequiresEndUse ||
    Boolean(product.exportNote)
  );
}
