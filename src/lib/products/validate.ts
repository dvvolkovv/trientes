/**
 * Проверка полей паспорта — чистая, рядом с правилами. Отказ говорит код, а не «не
 * удалось сохранить»: живой прогон слайса AS показал, что человек, которому не назвали
 * причину, нажимает кнопку снова.
 */
import { SUPPORTED_LOCALES, type Locale } from "@/lib/locales";
import { isProductCategory } from "@/lib/products/categories";
import { isProductKind, type ProductKind } from "@/lib/products/kinds";
import { badTemplateAttr } from "@/lib/products/templates";
import type { AttrField } from "@/lib/products/attr-field";
import { MAX_PRODUCT_STYLES } from "@/lib/rubrics/tree";
import { parseGtin } from "@/lib/products/gtin";
import { cleanRestrictions } from "@/lib/products/restrictions";
import { MAX_DOCS, MAX_PHOTOS, cleanAttributes, type ProductAttribute } from "@/lib/products/rules";
import { parseWarranty } from "@/lib/products/warranty";
import { parseReferralRate } from "@/lib/products/offers-rules";
import { isCertMark } from "@/lib/country/marks";
import { safeHttpUrl } from "@/lib/safe-url";
import { isCountryCode, parseHsCode } from "@/lib/country/profile";
import { parseProductSocials, type ProductSocial } from "@/lib/products/socials";
import { parseSizeChart, type SizeChart } from "@/lib/products/size-chart";
import {
  parseMaterials,
  parseSupplyChain,
  type OriginMaterial,
  type SupplyStep,
} from "@/lib/products/origin";

export const DOCUMENT_KINDS = ["certificate", "datasheet", "manual", "declaration", "other"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/**
 * Снимок паспорта. Размеры пишет загрузка (слайс FV) — по ним кадр галереи принимает
 * форму фотографии, а не режет вертикальную по окну 4:3. Их **нет** у снимков,
 * загруженных раньше, и это законно: такой кадр остаётся прежним, а браузер поправляет
 * форму после загрузки картинки (задним числом ничего не приписываем — прецеденты AR, DV).
 */
/**
 * Кадр паспорта. `ai` — метка «сделано ИИ» (слайс GL): её ставит **сервер** при записи
 * полей по журналу заданий, и валидатор её из входа не читает вовсе — иначе клиент мог
 * бы и поставить её чужому кадру, и снять со своего.
 */
export type ProductPhoto = { url: string; label?: string; w?: number; h?: number; ai?: true };
/**
 * Документ паспорта. Поля сертификации (слайс EP, ТЗ WPP 17) необязательны и живут
 * **здесь**, а не своей таблицей: у `documents` уже есть блок прав (ED), согласование
 * версий (EE), история правок (BB) и — главное — жалоба правообладателя ищет ссылки
 * именно в этом поле (EK). Своя таблица потребовала бы расширять `media/refs.ts`, то
 * есть завести место, где легко забыть.
 *
 * `url` (наш файл) и `linkUrl` (адрес реестра, где сертификат можно проверить) — два
 * разных обещания, поэтому два поля (правило BV).
 */
export type ProductDocument = {
  kind: DocumentKind;
  url: string;
  label?: string;
  /** Знак обязательной сертификации из реестра; `other` — со своим названием. */
  mark?: string;
  markCustom?: string;
  /** Страны, на которые распространяется. Пусто — на все: CE не перечисляет 27 стран. */
  countries?: string[];
  number?: string;
  issuedBy?: string;
  /** Срок действия, `YYYY-MM-DD`. Истёкший знак не скрываем, а подписываем (правило DF). */
  expiresOn?: string;
  linkUrl?: string;
};

export type ProductInput = {
  name?: unknown;
  kind?: unknown;
  brand?: unknown;
  manufacturerName?: unknown;
  category?: unknown;
  language?: unknown;
  gtin?: unknown;
  description?: unknown;
  usage?: unknown;
  ingredients?: unknown;
  attributes?: unknown;
  photos?: unknown;
  videoUrl?: unknown;
  documents?: unknown;
  rubricId?: unknown;
  rubricStyleIds?: unknown;
  restrictions?: unknown;
  warrantyMonths?: unknown;
  /// Ставка рекомендателю (слайс GI): умолчание владельца паспорта, наследуемое
  /// продавцами. Пусто — обещания нет.
  referralPercent?: unknown;
  warrantyTerms?: unknown;
  hsCode?: unknown;
  originCountry?: unknown;
  brandWebsite?: unknown;
  socials?: unknown;
  sizeChart?: unknown;
  materials?: unknown;
  supplyChain?: unknown;
};

export type ProductData = {
  name: string;
  kind: ProductKind;
  brand: string | null;
  manufacturerName: string | null;
  category: string;
  language: Locale;
  gtin: string | null;
  description: string;
  usage: string | null;
  ingredients: string | null;
  attributes: ProductAttribute[];
  photos: ProductPhoto[];
  videoUrl: string | null;
  documents: ProductDocument[];
  /** Направление справочника рубрик (слайс DX). Пусто — «не указано», а не «прочее». */
  rubricId: string | null;
  rubricStyleIds: string[];
  /**
   * Запрещённые и ограниченные группы (ТЗ WPP 12.4, слайс EH). Негодный ключ просто
   * отбрасывается, а не отвергает сохранение: это набор галочек закрытого реестра, и
   * выдуманное значение в нём означает устаревшую форму, а не ложь продавца.
   */
  restrictions: string[];
  /**
   * Гарантия **производителя** (ТЗ WPP 12.6, слайс EJ): срок в месяцах и условия
   * словами. Гарантия продавца живёт в его предложении и эту не переопределяет — на
   * карточке стоят обе. Пусто — гарантии не названо; ноль гарантией не является.
   */
  warrantyMonths: number | null;
  referralPercent: number | null;
  warrantyTerms: string | null;
  /**
   * Таможня (ТЗ WPP 17, слайс EP): шесть знаков HS и страна происхождения. Проверяем
   * форму, а не значение: своей таблицы ТН ВЭД у нас нет (разборы DR и BV).
   */
  hsCode: string | null;
  originCountry: string | null;
  /**
   * Ссылки бренда (ТЗ WPP 23.2, слайс ET). Сеть выводится из домена; незнакомый домен не
   * отказ — список сетей в ТЗ прямо назван нефиксированным.
   */
  brandWebsite: string | null;
  socials: ProductSocial[];
  /**
   * Размерная сетка (ТЗ WPP 17, слайс FB) — заявление продавца, а не наша таблица
   * соответствия. Пусто — сетки нет; у занятия и услуги её не бывает вовсе.
   */
  sizeChart: SizeChart | null;
  /**
   * Происхождение (ТЗ WPP 5, слайс FE): сырьё и цепочка поставки. Сырьё — не состав:
   * `ingredients` отвечает «что внутри», эти строки — «откуда взялось».
   */
  materials: OriginMaterial[];
  supplyChain: SupplyStep[];
};

export type ValidationReason =
  | "name_required"
  | "name_too_long"
  | "category_invalid"
  | "kind_invalid"
  | "attr_invalid"
  | "language_invalid"
  | "gtin_invalid"
  | "description_too_long"
  | "text_too_long"
  | "too_many_photos"
  | "too_many_documents"
  | "bad_media_url"
  | "bad_document_kind"
  | "rubric_invalid"
  | "too_many_styles"
  | "warranty_invalid"
  | "referral_invalid"
  | "hs_code_invalid"
  | "origin_invalid"
  | "cert_invalid"
  | "socials_invalid"
  | "too_many_socials"
  | "socials_duplicate"
  | "size_chart_invalid"
  | "size_chart_too_many"
  | "size_row_empty"
  | "origin_rows_invalid"
  | "origin_too_many"
  | "origin_row_empty"
  | "origin_country_invalid"
  | "supply_stage_invalid";

const MAX_NAME = 120;
const MAX_SHORT = 120;
const MAX_DESCRIPTION = 8000;
const MAX_TEXT = 4000;

function text(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * Адрес медиа принимаем только свой: файл пишет наш же маршрут загрузки, и чужая ссылка
 * в этом поле означала бы, что страница товара тянет картинку с чужого хоста (и чужие
 * заголовки) от имени нашего каталога.
 */
export function isOwnMediaUrl(v: unknown): v is string {
  return typeof v === "string" && /^\/uploads\/products\/[A-Za-z0-9_-]+\/[A-Za-z0-9]+\.[a-z0-9]{2,4}$/.test(v);
}

/**
 * `rubricFields` — шаблон выбранного направления справочника: его значения проверяются
 * так же, как поля шаблона по типу и категории. Поля приходят параметром, а не читаются
 * здесь: валидатор чистый, а справочник живёт в базе (слайс DX).
 */
export function validateProductInput(
  input: ProductInput,
  rubricFields: readonly AttrField[] = [],
): { ok: true; data: ProductData } | { ok: false; reason: ValidationReason } {
  const name = text(input.name);
  if (!name) return { ok: false, reason: "name_required" };
  if (name.length > MAX_NAME) return { ok: false, reason: "name_too_long" };

  const category = text(input.category);
  if (!isProductCategory(category)) return { ok: false, reason: "category_invalid" };

  // Тип позиции решает, чем меряется наличие и какой кнопкой покупатель заказывает
  // (ТЗ WPP, раздел 4). Умолчание — товар: так заведены все паспорта до слайса DG.
  const kindRaw = text(input.kind) || "GOODS";
  if (!isProductKind(kindRaw)) return { ok: false, reason: "kind_invalid" };

  const language = text(input.language) || "en";
  if (!(SUPPORTED_LOCALES as readonly string[]).includes(language)) return { ok: false, reason: "language_invalid" };

  const rawGtin = text(input.gtin);
  let gtin: string | null = null;
  if (rawGtin) {
    gtin = parseGtin(rawGtin);
    // Негодный код отвергается вслух: молча обнулив его, мы завели бы паспорт-двойник.
    if (!gtin) return { ok: false, reason: "gtin_invalid" };
  }

  const description = text(input.description);
  // Описание обязательным **не** является, и это починка, найденная мастером (слайс DK):
  // DG объявил первый уровень как «название, категория, обложка», DH разрешил публиковать
  // именно на L1 — а форма не давала даже сохранить шаг «Основное». Описание остаётся
  // требованием второго уровня (≥120 знаков), где и было.
  if (description.length > MAX_DESCRIPTION) return { ok: false, reason: "description_too_long" };

  const usage = text(input.usage);
  const ingredients = text(input.ingredients);
  const brand = text(input.brand);
  const manufacturerName = text(input.manufacturerName);
  if (usage.length > MAX_TEXT || ingredients.length > MAX_TEXT) return { ok: false, reason: "text_too_long" };
  if (brand.length > MAX_SHORT || manufacturerName.length > MAX_NAME) return { ok: false, reason: "text_too_long" };

  const photosRaw = Array.isArray(input.photos) ? input.photos : [];
  if (photosRaw.length > MAX_PHOTOS) return { ok: false, reason: "too_many_photos" };
  const photos: ProductPhoto[] = [];
  for (const row of photosRaw) {
    const r = (row ?? {}) as Record<string, unknown>;
    if (!isOwnMediaUrl(r.url)) return { ok: false, reason: "bad_media_url" };
    const label = text(r.label);
    const w = Number(r.w);
    const h = Number(r.h);
    const size = Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? { w, h } : {};
    photos.push({ url: r.url, ...(label ? { label: label.slice(0, MAX_SHORT) } : {}), ...size });
  }

  const videoRaw = text(input.videoUrl);
  if (videoRaw && !isOwnMediaUrl(videoRaw)) return { ok: false, reason: "bad_media_url" };

  const docsRaw = Array.isArray(input.documents) ? input.documents : [];
  if (docsRaw.length > MAX_DOCS) return { ok: false, reason: "too_many_documents" };
  const documents: ProductDocument[] = [];
  for (const row of docsRaw) {
    const r = (row ?? {}) as Record<string, unknown>;
    if (!isOwnMediaUrl(r.url)) return { ok: false, reason: "bad_media_url" };
    const kind = text(r.kind);
    if (!(DOCUMENT_KINDS as readonly string[]).includes(kind)) return { ok: false, reason: "bad_document_kind" };
    const label = text(r.label);
    const doc: ProductDocument = {
      kind: kind as DocumentKind,
      url: r.url,
      label: label ? label.slice(0, MAX_SHORT) : undefined,
    };

    // Сертификация: знак, номер, кем подтверждён, срок, страны и адрес реестра.
    const mark = text(r.mark);
    if (mark) {
      if (!isCertMark(mark)) return { ok: false, reason: "cert_invalid" };
      doc.mark = mark;
      const custom = text(r.markCustom);
      // «Другое» без названия знаком не является: через год такая строка не значит ничего
      // (тот же разбор, что своя рубрика BV и своя ось DT).
      if (mark === "other" && !custom) return { ok: false, reason: "cert_invalid" };
      if (custom) doc.markCustom = custom.slice(0, MAX_SHORT);

      const countriesRaw = Array.isArray(r.countries) ? r.countries : [];
      const countries: string[] = [];
      for (const c of countriesRaw) {
        const code = text(c).toUpperCase();
        if (!code) continue;
        if (!isCountryCode(code)) return { ok: false, reason: "cert_invalid" };
        if (!countries.includes(code)) countries.push(code);
      }
      if (countries.length) doc.countries = countries;

      const number = text(r.number);
      if (number) doc.number = number.slice(0, MAX_SHORT);
      const issuedBy = text(r.issuedBy);
      if (issuedBy) doc.issuedBy = issuedBy.slice(0, MAX_NAME);
      const expires = text(r.expiresOn);
      if (expires) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(expires)) return { ok: false, reason: "cert_invalid" };
        doc.expiresOn = expires;
      }
      const linkUrl = text(r.linkUrl);
      if (linkUrl) {
        // Ссылку разбираем парсером адресов, а не регуляркой: `javascript:` и чужой
        // логин в адресе иначе попали бы в разметку (правило CP).
        if (!safeHttpUrl(linkUrl)) return { ok: false, reason: "cert_invalid" };
        doc.linkUrl = linkUrl.slice(0, 500);
      }
    }

    documents.push(doc);
  }

  const attributes = cleanAttributes(input.attributes);
  // Значение поля шаблона проверяется по шаблону: число числом, закрытый список своим
  // значением. Молча выброшенная характеристика через месяц читается как «не указана».
  const badAttr = badTemplateAttr(kindRaw, category, attributes, rubricFields);
  if (badAttr) return { ok: false, reason: "attr_invalid" };

  // Рубрика: форма проверяется здесь, существование и принадлежность стилей направлению —
  // запросом в действии (так же проверяется занятый штрихкод).
  const rubricRaw = text(input.rubricId);
  if (rubricRaw && !/^[a-z0-9]{20,32}$/.test(rubricRaw)) return { ok: false, reason: "rubric_invalid" };
  const stylesRaw = Array.isArray(input.rubricStyleIds) ? input.rubricStyleIds : [];
  const rubricStyleIds: string[] = [];
  for (const raw of stylesRaw) {
    const id = text(raw);
    if (!id) continue;
    if (!/^[a-z0-9]{20,32}$/.test(id)) return { ok: false, reason: "rubric_invalid" };
    if (!rubricStyleIds.includes(id)) rubricStyleIds.push(id);
  }
  if (rubricStyleIds.length > MAX_PRODUCT_STYLES) return { ok: false, reason: "too_many_styles" };
  // Стиль без направления ничего не значит: путь рубрики собирается от раздела.
  if (!rubricRaw && rubricStyleIds.length) return { ok: false, reason: "rubric_invalid" };

  // Гарантия производителя (слайс EJ) — тем же модулем, которым её разбирают предложение
  // и страновые условия: вторая копия правила разошлась бы с первой.
  const warranty = parseWarranty({
    warrantyMonths: typeof input.warrantyMonths === "string" ? input.warrantyMonths : null,
    warrantyTerms: typeof input.warrantyTerms === "string" ? input.warrantyTerms : null,
  });
  if (!warranty.ok) return { ok: false, reason: "warranty_invalid" };

  // Ставка рекомендателю (слайс GI) — тем же разбором, которым её читает форма
  // предложения: второй копии правила не заводим.
  const referral = parseReferralRate(typeof input.referralPercent === "string" ? input.referralPercent : "");
  if (!referral.ok) return { ok: false, reason: "referral_invalid" };

  const hs = parseHsCode(typeof input.hsCode === "string" ? input.hsCode : null);
  if (!hs.ok) return { ok: false, reason: "hs_code_invalid" };
  const originRaw = text(input.originCountry).toUpperCase();
  if (originRaw && !isCountryCode(originRaw)) return { ok: false, reason: "origin_invalid" };

  // Ссылки бренда (слайс ET): адрес разбирается парсером адресов, а не регуляркой
  // (правило CP), и сеть выводится из домена тем же модулем, которым её читает карточка.
  const brandWebsiteRaw = text(input.brandWebsite);
  if (brandWebsiteRaw && (!safeHttpUrl(brandWebsiteRaw) || brandWebsiteRaw.length > 500)) {
    return { ok: false, reason: "socials_invalid" };
  }
  const socials = parseProductSocials(input.socials);
  if (!socials.ok) return { ok: false, reason: socials.reason };

  // Размерная сетка (слайс FB). Строка без единого соответствия отвергается вслух, а не
  // выбрасывается молча: на экране она читалась бы как «соответствий нет».
  const chart = parseSizeChart(input.sizeChart);
  if (!chart.ok) return { ok: false, reason: chart.reason };

  // Происхождение (слайс FE). Незнакомый этап цепочки — отказ, а не молчаливый пропуск:
  // шаг несёт страну и предприятие, и выброшенный молча означал бы потерянный маршрут.
  const materials = parseMaterials(input.materials);
  if (!materials.ok) return { ok: false, reason: materials.reason };
  const supplyChain = parseSupplyChain(input.supplyChain);
  if (!supplyChain.ok) return { ok: false, reason: supplyChain.reason };

  return {
    ok: true,
    data: {
      name,
      kind: kindRaw,
      brand: brand || null,
      manufacturerName: manufacturerName || null,
      category,
      language: language as Locale,
      gtin,
      description,
      usage: usage || null,
      ingredients: ingredients || null,
      attributes,
      photos,
      videoUrl: videoRaw || null,
      documents,
      rubricId: rubricRaw || null,
      rubricStyleIds,
      restrictions: cleanRestrictions(input.restrictions),
      warrantyMonths: warranty.value.warrantyMonths,
      warrantyTerms: warranty.value.warrantyTerms,
      referralPercent: referral.value,
      hsCode: hs.value,
      originCountry: originRaw || null,
      brandWebsite: brandWebsiteRaw || null,
      socials: socials.value,
      // У занятия и услуги размеров не бывает: сетка, присланная формой другого типа,
      // не записывается (правило BI «обманка хуже отказа» с другой стороны).
      sizeChart: kindRaw === "GOODS" ? chart.value : null,
      materials: materials.value,
      supplyChain: supplyChain.value,
    },
  };
}

/** Поля, по которым пишется история и считается расхождение паспорта. */
export const TRACKED_FIELDS = [
  "name",
  "kind",
  "brand",
  "manufacturerName",
  "category",
  "language",
  "gtin",
  "description",
  "usage",
  "ingredients",
  "attributes",
  "photos",
  "videoUrl",
  "documents",
  "rubricId",
  "rubricStyleIds",
  "restrictions",
  // Гарантия производителя (слайс EJ): блок `general` — правку доверяем тому же, кому
  // доверены название, категория и группа ограничений.
  "warrantyMonths",
  "warrantyTerms",
  // Таможня (слайс EP): свойства вещи, а не продавца, и блок тот же `general`.
  "hsCode",
  "originCountry",
  // Ссылки бренда (слайс ET, ТЗ 23.2): утверждение о бренде, блок тот же `general`.
  "brandWebsite",
  "socials",
  // Ставка рекомендателю (слайс GI): обещание владельца паспорта, блок тот же `general`.
  "referralPercent",
  // Размерная сетка (слайс FB, ТЗ 17): характеристика вещи, блок `attributes`.
  "sizeChart",
  // Происхождение (слайс FE, ТЗ 5): свой блок `origin` — его правят производитель и
  // логист, а не создатель карточки.
  "materials",
  "supplyChain",
] as const;

export type TrackedField = (typeof TRACKED_FIELDS)[number];

/**
 * Сравнение значений с устойчивым порядком ключей. JSONB в Postgres хранит объект своим
 * порядком ключей (`{key, unit, value}` вместо `{key, value, unit}`), и сравнение простым
 * `JSON.stringify` записывало в историю правку «свойства изменились» при каждом
 * сохранении — поймано живым прогоном.
 */
function canonical(v: unknown): string {
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === "object") {
      const o = x as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(o).sort()) {
        // Отсутствующее поле и поле со значением null — одно и то же: `unit` формы,
        // которого нет в базе, не изменение.
        if (o[k] === undefined || o[k] === null) continue;
        out[k] = walk(o[k]);
      }
      return out;
    }
    return x;
  };
  return JSON.stringify(walk(v));
}

/** Что именно изменилось: история пишется по полям, а не «паспорт правлен». */
export function diffProduct(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): { field: TrackedField; before: unknown; after: unknown }[] {
  const out: { field: TrackedField; before: unknown; after: unknown }[] = [];
  for (const field of TRACKED_FIELDS) {
    const a = emptyAsNull(before[field]);
    const b = emptyAsNull(after[field]);
    if (canonical(a) !== canonical(b)) out.push({ field, before: a, after: b });
  }
  return out;
}

/**
 * Пустой список и отсутствие значения — одно и то же: в базе у паспорта без документов
 * стоит `null`, а форма всегда присылает `[]`, и без этой нормализации каждое первое
 * сохранение писало в историю ложную правку «документы изменились».
 *
 * Найдено живым прогоном ED: у участника паспорта та же ложная правка попадала в блок,
 * который ему не открыт, и сохранение описания отвергалось с «вам не открыты документы».
 */
function emptyAsNull(v: unknown): unknown {
  if (v === undefined || v === null) return null;
  if (Array.isArray(v) && v.length === 0) return null;
  return v;
}
