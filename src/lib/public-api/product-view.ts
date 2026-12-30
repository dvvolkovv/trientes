/**
 * Публичное представление паспорта (ТЗ 16, слайс EM) — чистый модуль: ни Prisma, ни сети.
 *
 * Одна сборка на три двери — `GET /api/public/v1/products/<id>`, schema.org Product на
 * странице и поиск, — потому что «что у паспорта публично» обязано иметь одного автора:
 * второй набор правил расходится с первым (урок BX о двух сборках одной витрины, болезнь
 * своей копии списка локалей в AU).
 *
 * Три отказа записаны здесь, а не оставлены на усмотрение маршрута:
 * - **остатка числом нет** — точное число это тайна продавца и к тому же заявление,
 *   которого мы не проверяли (решение BC): наружу идёт «есть / нет / не меряется»;
 * - **имён людей нет** — наружу человек виден именем входа (решение BT), а в паспорте
 *   людей нет вовсе: продавец это предприятие;
 * - закупочных цен, заявок и переписки нет — их видят только стороны (ТЗ 16.2).
 */
import { formatTcc, formatTrientesNo } from "@/lib/classification/tcc";
import { cleanAttributes, type ProductAttribute } from "@/lib/products/rules";
import { gs1DigitalLink } from "@/lib/public-api/gs1";
import { hasPublicPrice, isPriceMode } from "@/lib/products/price-modes";
import { asProductSocials } from "@/lib/products/socials";
import { asMaterials, asSupplyChain } from "@/lib/products/origin";
import { parseSizeChart } from "@/lib/products/size-chart";
import { safeHttpUrl } from "@/lib/safe-url";
import type { StockView } from "@/lib/products/stock-visibility";

export type PublicPlace = {
  point_id: string | null;
  name: string;
  city: string | null;
  country: string | null;
  lat: number | null;
  lon: number | null;
  in_stock: boolean | null;
  /**
   * Точное число — **только когда продавец его раскрыл** (`stock_visibility: "EXACT"`,
   * ТЗ WPP раздел 7, слайс EX). Иначе `null`, и это не «ноль»: уровень видимости назван
   * рядом, чтобы внешняя система отличала «не раскрывает» от «не считается».
   */
  stock_qty: number | null;
};

export type PublicOffer = {
  offer_id: string;
  seller: { id: string; name: string; url: string };
  /**
   * Цена. `null` у договорной и «по запросу» (ТЗ WPP 19.1, слайс ER): публичной цены у
   * этих режимов нет вовсе, и базовую цену продавца наружу отдавать нельзя — он её
   * покупателю не обещал. Режим назван рядом, чтобы внешняя система поняла, почему
   * числа нет, а не считала это сбоем.
   */
  price: number | null;
  price_mode: string;
  /** Ступени по объёму — только у режимов, где цена зависит от количества. */
  price_tiers: { min_qty: number; price: number | null; discount_percent: number | null }[];
  currency: string;
  unit: string;
  cashback_percent: number | null;
  /**
   * Есть ли вообще. `null` — наличие у позиции не считается (услуга) **или** продавец
   * его не раскрывает: различить эти два состояния даёт `stock_visibility` (слайс EX).
   */
  in_stock: boolean | null;
  /** `BANDS` | `EXACT` | `HIDDEN` — что продавец разрешил показывать. */
  stock_visibility: string;
  /** Сумма по полкам, если продавец раскрыл точное число; иначе `null`. */
  stock_qty: number | null;
  sell_countries: string[];
  delivery_days: number | null;
  return_days: number | null;
  warranty_months: number | null;
  accepts_crypto: boolean;
  online_url: string | null;
  /**
   * Живая акция продавца (ТЗ WPP 25, слайс EU). `price` выше — уже уценённый: это та
   * цена, которую покупатель видит на витрине, а `price_before` даёт прежнюю. `place`
   * стоит, когда уценка действует только на одном складе продавца.
   */
  sale: {
    discount_percent: number | null;
    cashback_percent: number | null;
    price_before: number;
    urgent: boolean;
    bulk_deal: boolean;
    ends_at: string;
    note: string | null;
    place: string | null;
  } | null;
  places: PublicPlace[];
};

export type PublicProduct = {
  id: string;
  slug: string;
  url: string;
  gtin: string | null;
  gs1_digital_link: string | null;
  name: string;
  brand: string | null;
  manufacturer: string | null;
  kind: string;
  category: string;
  /** `gpc`/`unspsc` — ближайшие коды вверх по дереву (слайс JU), `*_from` — какая ветка их дала. */
  rubric: { id: string; styles: string[]; gpc: string | null; gpc_from: string | null; unspsc: string | null; unspsc_from: string | null } | null;
  /** Номер позиции Trientes (`TRP-0000042-7`) и код класса TCC (`G01.001.001`), слайс JV. */
  trientes_id: string;
  tcc: string | null;
  language: string;
  description: string | null;
  usage: string | null;
  ingredients: string | null;
  attributes: ProductAttribute[];
  photos: string[];
  video_url: string | null;
  documents: { kind: string; url: string; label: string | null }[];
  owner: { id: string; name: string; url: string } | null;
  warranty: { months: number | null; terms: string | null };
  /**
   * Ссылки бренда (ТЗ WPP 23.2, слайс ET): читаются, а не пишутся. Паспорт через API не
   * правится вовсе (решение EN), поэтому операции «управление ссылками» тут нет — и это
   * сказано на портале разработчика, а не оставлено на догадку.
   */
  brand_website: string | null;
  socials: { network: string; url: string }[];
  /**
   * Размерная сетка (ТЗ WPP 17, слайс FB) — как её заявил продавец, в сантиметрах.
   * Пересчёт в имперские единицы наружу не уходит: он принадлежит экрану (как видимость
   * остатка в EX), а внешняя система считает сама и знает, какая система ей нужна.
   */
  size_chart: { measure_label: string | null; rows: { label: string; us: string | null; eu: string | null; uk: string | null; jp: string | null; cn: string | null; measure_cm: number | null }[] } | null;
  /**
   * Происхождение (ТЗ WPP 5, слайс FE). Страна происхождения наружу не отдавалась вовсе,
   * хотя портал обещает таможенным брокерам «страну происхождения» (ТЗ 16). Партии здесь
   * нет: она принадлежит продавцу и живёт у остатка (EY).
   *
   * Поле зовётся `provenance`, а не `origin`: у внешней системы `origin` — это адрес
   * (и так же зовётся параметр этой же функции), а два смысла одним словом — болезнь BQ.
   */
  provenance: {
    country: string | null;
    materials: { material: string; country: string | null; supplier: string | null; note: string | null }[];
    supply_chain: { stage: string; country: string | null; company: string | null; note: string | null }[];
  };
  /**
   * Подтверждения экспертов (ТЗ WPP 5, слайс FD). Отдаём то же, что видит покупатель:
   * живое, истёкшее и устаревшее после правки блока. Отозванное наружу не идёт — это
   * больше не утверждение эксперта. В schema.org поля под подтверждение третьей стороны
   * нет, и свой ключ в `additionalProperty` внешняя система не прочтёт.
   */
  attestations: {
    block: string;
    state: string;
    expert: { id: string; name: string; kind: string | null; scope: string | null; url: string };
    scope: string | null;
    doc_number: string | null;
    doc_url: string | null;
    issued_at: string | null;
    expires_at: string | null;
  }[];
  restrictions: string[];
  export_control: {
    class: string;
    codes: string | null;
    banned_countries: string[];
    review_countries: string[];
    min_age: number | null;
    requires_license: boolean;
    requires_kyc: boolean;
    requires_end_use: boolean;
    note: string | null;
  };
  lifecycle: {
    state: "ACTIVE" | "RECALLED" | "DISCONTINUED" | "REPLACED";
    discontinued_at: string | null;
    replaced_by_slug: string | null;
    recall: { mode: string; scope: string; batches: string | null; reason: string; instruction: string | null } | null;
  };
  parent: { id: string; slug: string } | null;
  variants: { id: string; slug: string; name: string; gtin: string | null; values: ProductAttribute[] }[];
  rating: { average: number; count: number } | null;
  offers: PublicOffer[];
  published_at: string | null;
  updated_at: string | null;
};

/** Что отдаёт поиск: та же карточка, что в каталоге, плюс адреса. */
export type PublicCatalogRow = {
  id: string;
  slug: string;
  url: string;
  gtin: string | null;
  gs1_digital_link: string | null;
  name: string;
  brand: string | null;
  kind: string;
  category: string;
  photo_url: string | null;
  variant_count: number;
  formats: string[];
  lifecycle: string;
  rubric_id: string | null;
  /** Номер позиции Trientes и код класса TCC (слайс JV). */
  trientes_id: string;
  tcc: string | null;
};

type PhotoRow = { url?: unknown };
type DocRow = { kind?: unknown; url?: unknown; label?: unknown };

function photoList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const row of raw as PhotoRow[]) {
    const url = row && typeof row === "object" ? row.url : null;
    // Адреса приходят из нашей же загрузки, но проверяем: в JSONB мог лечь и чужой.
    if (typeof url === "string" && url.startsWith("/uploads/")) out.push(url);
  }
  return out;
}

function docList(raw: unknown): { kind: string; url: string; label: string | null }[] {
  if (!Array.isArray(raw)) return [];
  const out: { kind: string; url: string; label: string | null }[] = [];
  for (const row of raw as DocRow[]) {
    if (!row || typeof row !== "object") continue;
    const url = typeof row.url === "string" ? row.url : "";
    if (!url.startsWith("/uploads/")) continue;
    out.push({
      kind: typeof row.kind === "string" ? row.kind : "other",
      url,
      label: typeof row.label === "string" && row.label.trim() ? row.label.trim() : null,
    });
  }
  return out;
}

/** Абсолютный адрес медиа: внешняя система не обязана знать наш домен. */
function absolute(origin: string, path: string): string {
  return path.startsWith("http") ? path : `${origin}${path}`;
}

export type ProductSource = {
  id: string;
  slug: string;
  trientesNo: number;
  gtin: string | null;
  name: string;
  brand: string | null;
  manufacturerName: string | null;
  kind: string;
  category: string;
  language: string;
  description: string | null;
  usage: string | null;
  ingredients: string | null;
  attributes: unknown;
  photos: unknown;
  videoUrl: string | null;
  documents: unknown;
  restrictions: string[];
  warrantyMonths: number | null;
  warrantyTerms: string | null;
  brandWebsite: string | null;
  socials: unknown;
  sizeChart: unknown;
  originCountry: string | null;
  materials: unknown;
  supplyChain: unknown;
  exportClass: string;
  exportCodes: string | null;
  exportBannedCountries: string[];
  exportReviewCountries: string[];
  exportMinAge: number | null;
  exportRequiresLicense: boolean;
  exportRequiresKyc: boolean;
  exportRequiresEndUse: boolean;
  exportNote: string | null;
  rubricId: string | null;
  rubricStyleIds: string[];
  discontinuedAt: Date | null;
  replacedBy: { slug: string } | null;
  recalls: { mode: string; scope: string; batches: string | null; reason: string; instruction: string | null }[];
  parentId: string | null;
  parent: { id: string; slug: string } | null;
  owner: { id: string; displayName: string } | null;
  family: { id: string; slug: string; name: string; gtin: string | null; published: boolean; values: ProductAttribute[] }[];
  publishedAt: Date | null;
  updatedAt: Date | null;
};

type OfferSource = {
  offerId: string;
  companyId: string;
  companyName: string;
  price: number;
  priceMode: string;
  priceTiers: readonly { minQty: number; price: number | null; discountPercent: number | null }[];
  currency: string;
  unit: string;
  cashbackPercent: number | null;
  inStock: boolean | null;
  /** Видимость остатка (слайс EX): наружу уходит числом только при `EXACT`. */
  stock: StockView;
  stockVisibility: string;
  sellCountries: string[];
  deliveryDays: number | null;
  returnDays: number | null;
  showReturns: boolean;
  warrantyMonths: number | null;
  acceptsCrypto: boolean;
  onlineUrl: string | null;
  /** Живая акция продавца (слайс EU): цену выше она уже уценила. */
  sale: {
    discountPercent: number | null;
    cashbackPercent: number | null;
    priceBefore: number;
    urgent: boolean;
    bulkDeal: boolean;
    endsAt: Date;
    note: string | null;
    placeName: string | null;
  } | null;
  places: {
    pointId: string | null;
    name: string;
    city: string | null;
    countryCode: string | null;
    lat: number | null;
    lon: number | null;
    stock: StockView;
    inStock: boolean | null;
  }[];
};

export function publicLifecycleState(src: {
  recalls: unknown[];
  replacedBy: { slug: string } | null;
  discontinuedAt: Date | null;
}): "ACTIVE" | "RECALLED" | "DISCONTINUED" | "REPLACED" {
  if (src.recalls.length > 0) return "RECALLED";
  if (src.replacedBy) return "REPLACED";
  if (src.discontinuedAt) return "DISCONTINUED";
  return "ACTIVE";
}

export type AttestationForApi = {
  block: string;
  state: string;
  expert: { id: string; name: string; kind: string | null; scope: string | null };
  scope: string | null;
  docNumber: string | null;
  docUrl: string | null;
  issuedAt: Date | null;
  expiresAt: Date | null;
};

export function publicProductView(input: {
  product: ProductSource;
  offers: readonly OfferSource[];
  rating: { average: number; count: number } | null;
  origin: string;
  locale: string;
  /** Подтверждения экспертов (слайс FD): считает состояние вызывающий, тем же правилом. */
  attestations?: readonly AttestationForApi[];
  classification?: { gpc: string | null; gpcFrom: string | null; unspsc: string | null; unspscFrom: string | null } | null;
  tcc?: string | null;
}): PublicProduct {
  const { product: p, origin, locale } = input;
  const recall = p.recalls[0] ?? null;
  return {
    id: p.id,
    slug: p.slug,
    url: `${origin}/${locale}/product/${p.slug}`,
    gtin: p.gtin,
    gs1_digital_link: gs1DigitalLink(origin, p.gtin),
    name: p.name,
    brand: p.brand,
    manufacturer: p.manufacturerName,
    kind: p.kind,
    category: p.category,
    rubric: p.rubricId
      ? {
          id: p.rubricId,
          styles: p.rubricStyleIds,
          gpc: input.classification?.gpc ?? null,
          gpc_from: input.classification?.gpcFrom ?? null,
          unspsc: input.classification?.unspsc ?? null,
          unspsc_from: input.classification?.unspscFrom ?? null,
        }
      : null,
    trientes_id: formatTrientesNo(p.trientesNo),
    tcc: input.tcc ? formatTcc(input.tcc) : null,
    language: p.language,
    description: p.description,
    usage: p.usage,
    ingredients: p.ingredients,
    attributes: cleanAttributes(p.attributes),
    photos: photoList(p.photos).map((url) => absolute(origin, url)),
    video_url: p.videoUrl ? absolute(origin, p.videoUrl) : null,
    documents: docList(p.documents).map((d) => ({ ...d, url: absolute(origin, d.url) })),
    owner: p.owner
      ? { id: p.owner.id, name: p.owner.displayName, url: `${origin}/${locale}/companies/${p.owner.id}` }
      : null,
    warranty: { months: p.warrantyMonths, terms: p.warrantyTerms },
    brand_website: safeHttpUrl(p.brandWebsite),
    socials: asProductSocials(p.socials),
    size_chart: publicSizeChart(p.sizeChart),
    provenance: {
      country: p.originCountry,
      materials: asMaterials(p.materials).map((m) => ({
        material: m.material,
        country: m.country ?? null,
        supplier: m.supplier ?? null,
        note: m.note ?? null,
      })),
      supply_chain: asSupplyChain(p.supplyChain).map((step) => ({
        stage: step.stage,
        country: step.country ?? null,
        company: step.company ?? null,
        note: step.note ?? null,
      })),
    },
    attestations: (input.attestations ?? []).map((a) => ({
      block: a.block,
      state: a.state,
      expert: {
        id: a.expert.id,
        name: a.expert.name,
        kind: a.expert.kind,
        scope: a.expert.scope,
        url: `${origin}/${locale}/companies/${a.expert.id}`,
      },
      scope: a.scope,
      doc_number: a.docNumber,
      doc_url: a.docUrl,
      issued_at: a.issuedAt ? a.issuedAt.toISOString() : null,
      expires_at: a.expiresAt ? a.expiresAt.toISOString() : null,
    })),
    restrictions: p.restrictions,
    export_control: {
      class: p.exportClass,
      codes: p.exportCodes,
      banned_countries: p.exportBannedCountries,
      review_countries: p.exportReviewCountries,
      min_age: p.exportMinAge,
      requires_license: p.exportRequiresLicense,
      requires_kyc: p.exportRequiresKyc,
      requires_end_use: p.exportRequiresEndUse,
      note: p.exportNote,
    },
    lifecycle: {
      state: publicLifecycleState(p),
      discontinued_at: p.discontinuedAt ? p.discontinuedAt.toISOString() : null,
      replaced_by_slug: p.replacedBy?.slug ?? null,
      recall: recall
        ? {
            mode: recall.mode,
            scope: recall.scope,
            batches: recall.batches,
            reason: recall.reason,
            instruction: recall.instruction,
          }
        : null,
    },
    parent: p.parent ? { id: p.parent.id, slug: p.parent.slug } : null,
    // Варианты — только опубликованные: черновик варианта снаружи не существует (DH/DT).
    variants: p.family
      .filter((v) => v.published && v.id !== p.id)
      .map((v) => ({ id: v.id, slug: v.slug, name: v.name, gtin: v.gtin, values: v.values })),
    rating: input.rating && input.rating.count > 0 ? input.rating : null,
    offers: input.offers.map((o) => ({
      offer_id: o.offerId,
      seller: { id: o.companyId, name: o.companyName, url: `${origin}/${locale}/companies/${o.companyId}` },
      // Публичной цены у договорного режима нет: число наружу не идёт (слайс ER).
      price: hasPublicPrice(isPriceMode(o.priceMode) ? o.priceMode : "FIXED") ? o.price : null,
      price_mode: o.priceMode,
      price_tiers: o.priceTiers.map((t) => ({
        min_qty: t.minQty,
        price: t.price,
        discount_percent: t.discountPercent,
      })),
      currency: o.currency,
      unit: o.unit,
      cashback_percent: o.cashbackPercent,
      // Скрытый остаток наружу уходит как «не знаю»: `in_stock` молчит, а уровень
      // видимости стоит рядом — внешняя система обязана отличать «не раскрывает» от
      // «не считается» (слайс EX).
      in_stock: o.stock.kind === "hidden" ? null : o.inStock,
      stock_visibility: o.stockVisibility,
      stock_qty: o.stock.kind === "exact" ? o.stock.qty : null,
      sell_countries: o.sellCountries,
      delivery_days: o.deliveryDays,
      // Выключатель публичности политики возврата — один на все места, где её видно
      // (решение BW): выключено — числа нет и здесь.
      return_days: o.showReturns ? o.returnDays : null,
      warranty_months: o.warrantyMonths,
      accepts_crypto: o.acceptsCrypto,
      online_url: o.onlineUrl,
      sale: o.sale
        ? {
            discount_percent: o.sale.discountPercent,
            cashback_percent: o.sale.cashbackPercent,
            price_before: o.sale.priceBefore,
            urgent: o.sale.urgent,
            bulk_deal: o.sale.bulkDeal,
            ends_at: o.sale.endsAt.toISOString(),
            note: o.sale.note,
            place: o.sale.placeName,
          }
        : null,
      places: o.places.map((pl) => ({
        point_id: pl.pointId,
        name: pl.name,
        city: pl.city,
        country: pl.countryCode,
        lat: pl.lat,
        lon: pl.lon,
        in_stock: pl.stock.kind === "hidden" ? null : pl.inStock,
        stock_qty: pl.stock.kind === "exact" ? pl.stock.qty : null,
      })),
    })),
    published_at: p.publishedAt ? p.publishedAt.toISOString() : null,
    updated_at: p.updatedAt ? p.updatedAt.toISOString() : null,
  };
}

/**
 * schema.org Product (ТЗ 16.3) — **из того же публичного представления**, что отдаёт API.
 *
 * Только факты: состояния вещи (`itemCondition`) в данных нет, и писать «новое» значило бы
 * придумать его. `AggregateOffer` складывается лишь когда у всех продавцов одна валюта:
 * валюты не складываются (решения CK, CL, EI), а «от 9 до 19» в двух валютах — не число.
 */
export function productJsonLd(view: PublicProduct): Record<string, unknown> {
  const ld: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: view.name,
    url: view.url,
  };
  if (view.description) ld.description = view.description;
  if (view.photos.length > 0) ld.image = view.photos;
  if (view.brand) {
    // Ссылки бренда (слайс ET) — `sameAs` у самого бренда, а не у товара: это страницы
    // бренда, а не страницы этой вещи. Сайт бренда идёт тем же списком первым.
    const sameAs = [view.brand_website, ...view.socials.map((s) => s.url)].filter(
      (u): u is string => typeof u === "string" && u.length > 0,
    );
    ld.brand = sameAs.length > 0
      ? { "@type": "Brand", name: view.brand, sameAs }
      : { "@type": "Brand", name: view.brand };
  }
  if (view.manufacturer) ld.manufacturer = { "@type": "Organization", name: view.manufacturer };
  // Происхождение (слайс FE): у schema.org есть `countryOfOrigin` и `material` — их и
  // пишем. Цепочки поставки в словаре нет, и свой ключ внешняя система не прочтёт
  // (разбор FD о подтверждениях): она берёт её открытым API.
  if (view.provenance.country) ld.countryOfOrigin = { "@type": "Country", name: view.provenance.country };
  if (view.provenance.materials.length > 0) ld.material = view.provenance.materials.map((m) => m.material);
  // `gtin13` ставим только у тринадцатизначного кода, восьмизначный — своим полем:
  // подпись не должна лгать о виде кода.
  if (view.gtin && view.gtin.length === 13) ld.gtin13 = view.gtin;
  else if (view.gtin) ld.gtin8 = view.gtin;
  ld.category = view.category;
  if (view.language) ld.inLanguage = view.language;
  if (view.rating) {
    ld.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: view.rating.average,
      reviewCount: view.rating.count,
      bestRating: 5,
      worstRating: 1,
    };
  }
  const offers = jsonLdOffers(view);
  if (offers) ld.offers = offers;
  return ld;
}

function jsonLdOffers(view: PublicProduct): Record<string, unknown> | null {
  // Предложение без публичной цены (договорная, по запросу) в разметку не идёт вовсе:
  // `Offer` без цены поисковик всё равно отбросит, а подставить базовую цену продавца
  // значило бы объявить цену, которой он не обещал (слайс ER).
  const priced = view.offers.filter((o) => o.price !== null);
  if (priced.length === 0) return null;
  const currencies = new Set(priced.map((o) => o.currency));
  if (currencies.size > 1) {
    // Разные валюты одним числом не сводятся — отдаём список предложений как есть.
    return priced.map((o) => singleOffer(view, o)) as unknown as Record<string, unknown>;
  }
  if (priced.length === 1) return singleOffer(view, priced[0]);
  const prices = priced.map((o) => o.price as number);
  return {
    "@type": "AggregateOffer",
    priceCurrency: [...currencies][0],
    lowPrice: Math.min(...prices),
    highPrice: Math.max(...prices),
    offerCount: priced.length,
    url: view.url,
  };
}

function singleOffer(view: PublicProduct, offer: PublicOffer): Record<string, unknown> {
  const out: Record<string, unknown> = {
    "@type": "Offer",
    price: offer.price,
    priceCurrency: offer.currency,
    url: view.url,
    seller: { "@type": "Organization", name: offer.seller.name, url: offer.seller.url },
  };
  // Наличие ставим только там, где оно известно: у услуги его нет вовсе (правило BC), и
  // «нет в наличии» было бы неправдой о занятии по записи.
  if (offer.in_stock === true) out.availability = "https://schema.org/InStock";
  else if (offer.in_stock === false) out.availability = "https://schema.org/OutOfStock";
  // Точное число — только если продавец его раскрыл (слайс EX): скрытый остаток в
  // разметке молчит так же, как молчит на карточке.
  if (offer.stock_qty !== null) {
    out.inventoryLevel = { "@type": "QuantitativeValue", value: offer.stock_qty, unitText: offer.unit };
  }
  if (offer.sell_countries.length > 0) {
    out.eligibleRegion = offer.sell_countries.map((code) => ({ "@type": "Country", identifier: code }));
  }
  return out;
}

/** Сетка наружу: ключи в стиле API, пустые колонки — `null`, а не пропущенные поля. */
function publicSizeChart(raw: unknown): PublicProduct["size_chart"] {
  const parsed = parseSizeChart(raw);
  const chart = parsed.ok ? parsed.value : null;
  if (!chart) return null;
  return {
    measure_label: chart.measureLabel ?? null,
    rows: chart.rows.map((r) => ({
      label: r.label,
      us: r.us ?? null,
      eu: r.eu ?? null,
      uk: r.uk ?? null,
      jp: r.jp ?? null,
      cn: r.cn ?? null,
      measure_cm: r.measureCm ?? null,
    })),
  };
}
