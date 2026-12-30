import { describe, expect, it } from "vitest";
import { API_SCOPES, LEGACY_SCOPES, hasScope, isApiScope, parseScopes, scopesValid } from "@/lib/public-api/scopes";
import { gs1DigitalLink, parseGs1Path } from "@/lib/public-api/gs1";
import {
  productJsonLd,
  publicLifecycleState,
  publicProductView,
  type ProductSource,
} from "@/lib/public-api/product-view";

const ORIGIN = "https://trientes.org";

function product(over: Partial<ProductSource> = {}): ProductSource {
  return {
    id: "p1",
    slug: "tea",
    trientesNo: 42,
    gtin: "4006381333931",
    name: "Чай зелёный",
    brand: "Zelen",
    manufacturerName: "Zelen GmbH",
    kind: "GOODS",
    category: "food",
    language: "ru",
    description: "Листовой чай",
    usage: null,
    ingredients: null,
    attributes: [{ key: "weight", value: "250", unit: "g" }],
    photos: [{ url: "/uploads/products/a.jpg" }, { url: "https://evil.example/x.jpg" }],
    videoUrl: null,
    documents: [{ kind: "manual", url: "/uploads/products/m.pdf", label: " Инструкция " }],
    sizeChart: null,
    // Происхождение (слайс FE): страна выпуска, сырьё и цепочка поставки.
    originCountry: null,
    materials: null,
    supplyChain: null,
    restrictions: [],
    warrantyMonths: 24,
    warrantyTerms: null,
    brandWebsite: null,
    socials: null,
    exportClass: "NONE",
    exportCodes: null,
    exportBannedCountries: [],
    exportReviewCountries: [],
    exportMinAge: null,
    exportRequiresLicense: false,
    exportRequiresKyc: false,
    exportRequiresEndUse: false,
    exportNote: null,
    rubricId: null,
    rubricStyleIds: [],
    discontinuedAt: null,
    replacedBy: null,
    recalls: [],
    parentId: null,
    parent: null,
    owner: { id: "c1", displayName: "Лавка" },
    family: [],
    publishedAt: new Date("2026-12-01T10:00:00Z"),
    updatedAt: new Date("2026-12-02T10:00:00Z"),
    ...over,
  };
}

function offer(over: Partial<Parameters<typeof publicProductView>[0]["offers"][number]> = {}) {
  return {
    offerId: "o1",
    companyId: "c1",
    companyName: "Лавка",
    price: 9.5,
    // Режим цены (слайс ER): у фиксированной число наружу идёт, у договорной — нет.
    priceMode: "FIXED",
    priceTiers: [],
    currency: "EUR",
    unit: "pcs",
    cashbackPercent: 3,
    inStock: true,
    // Видимость остатка (слайс EX): умолчание фикстуры — полоса, как у живых предложений.
    stock: { kind: "band" as const, band: "in" as const },
    stockVisibility: "BANDS" as const,
    sellCountries: ["AT"],
    deliveryDays: 3,
    returnDays: 30,
    showReturns: true,
    warrantyMonths: 36,
    acceptsCrypto: true,
    onlineUrl: null,
    sale: null,
    places: [
      {
        pointId: "pt1",
        name: "Лавка в центре",
        city: "Wien",
        countryCode: "AT",
        lat: 48.2,
        lon: 16.37,
        inStock: true,
        stock: { kind: "band" as const, band: "in" as const },
      },
    ],
    ...over,
  };
}

function view(over: { product?: Partial<ProductSource>; offers?: ReturnType<typeof offer>[]; rating?: { average: number; count: number } | null } = {}) {
  return publicProductView({
    product: product(over.product),
    offers: over.offers ?? [offer()],
    rating: over.rating ?? { average: 4, count: 2 },
    origin: ORIGIN,
    locale: "en",
  });
}

describe("права ключа API", () => {
  it("прежним ключам достаются ровно те права, которыми они работали", () => {
    expect(LEGACY_SCOPES).toEqual(["sales:read", "events:read"]);
    // Права записи (слайс EN) бэкфиллом не выдаются: приписать ключу право, которого у
    // него не было, значило бы расширить доступ задним числом (прецеденты AR, DR, DV).
    expect(LEGACY_SCOPES).not.toContain("offers:write" as never);
    expect(LEGACY_SCOPES).not.toContain("stock:write" as never);
  });

  it("незнакомое слово выбрасывается, порядок — реестра, повторы снимаются", () => {
    expect(parseScopes(["catalogue:read", "sales:read", "sales:read", "nope"])).toEqual([
      "sales:read",
      "catalogue:read",
    ]);
    expect(parseScopes("sales:read")).toEqual([]);
    expect(isApiScope("events:read")).toBe(true);
    expect(isApiScope("events:write")).toBe(false);
  });

  it("ключ без прав ключом не является", () => {
    expect(scopesValid([])).toBe(false);
    expect(scopesValid(["sales:read"])).toBe(true);
    expect(hasScope(["sales:read"], "catalogue:read")).toBe(false);
  });
});

describe("GS1 Digital Link", () => {
  it("читает код и приводит UPC-12 к EAN-13", () => {
    expect(parseGs1Path(["4006381333931"])?.gtin).toBe("4006381333931");
    // UPC-12 того же товара: один и тот же паспорт, а не второй (правило BB).
    expect(parseGs1Path(["012345678905"])?.gtin).toBe("0012345678905");
  });

  it("хвост партии и серии принимается и не теряется", () => {
    const link = parseGs1Path(["4006381333931", "10", "LOT42", "21", "S7"]);
    expect(link?.qualifiers).toEqual({ "10": "LOT42", "21": "S7" });
  });

  it("негодный код и незнакомый хвост — отказ, а не догадка", () => {
    expect(parseGs1Path(["4006381333930"])).toBeNull(); // контрольная цифра не сходится
    expect(parseGs1Path([])).toBeNull();
    expect(parseGs1Path(["4006381333931", "99", "x"])).toBeNull();
    expect(parseGs1Path(["4006381333931", "10"])).toBeNull();
  });

  it("адрес для QR печатается только при годном коде", () => {
    expect(gs1DigitalLink(ORIGIN, "4006381333931")).toBe(`${ORIGIN}/01/4006381333931`);
    expect(gs1DigitalLink(ORIGIN, null)).toBeNull();
    expect(gs1DigitalLink(ORIGIN, "нет")).toBeNull();
  });
});

describe("публичное представление паспорта", () => {
  it("отдаёт адреса, медиа и ставку, но не остаток числом", () => {
    const v = view();
    expect(v.url).toBe(`${ORIGIN}/en/product/tea`);
    expect(v.gs1_digital_link).toBe(`${ORIGIN}/01/4006381333931`);
    // Чужой адрес в JSONB наружу не идёт.
    expect(v.photos).toEqual([`${ORIGIN}/uploads/products/a.jpg`]);
    expect(v.documents[0].label).toBe("Инструкция");
    expect(v.offers[0].in_stock).toBe(true);
    expect(JSON.stringify(v)).not.toContain("onHand");
    expect(Object.keys(v.offers[0])).not.toContain("qty");
  });

  it("выключенная политика возврата не отдаётся и здесь", () => {
    const v = view({ offers: [offer({ showReturns: false })] });
    expect(v.offers[0].return_days).toBeNull();
  });

  it("черновик варианта снаружи не существует", () => {
    const v = view({
      product: {
        family: [
          { id: "v1", slug: "tea-m", name: "Чай M", gtin: null, published: true, values: [] },
          { id: "v2", slug: "tea-l", name: "Чай L", gtin: null, published: false, values: [] },
          { id: "p1", slug: "tea", name: "Чай", gtin: null, published: true, values: [] },
        ],
      },
    });
    expect(v.variants.map((x) => x.id)).toEqual(["v1"]);
  });

  it("состояние жизненного цикла: отзыв сильнее замены и снятия с производства", () => {
    expect(publicLifecycleState({ recalls: [{}], replacedBy: { slug: "x" }, discontinuedAt: new Date() })).toBe(
      "RECALLED",
    );
    expect(publicLifecycleState({ recalls: [], replacedBy: { slug: "x" }, discontinuedAt: null })).toBe("REPLACED");
    expect(publicLifecycleState({ recalls: [], replacedBy: null, discontinuedAt: new Date() })).toBe("DISCONTINUED");
    expect(publicLifecycleState({ recalls: [], replacedBy: null, discontinuedAt: null })).toBe("ACTIVE");
  });
});

describe("ссылки бренда (слайс ET)", () => {
  it("читаются в ответе и уходят в `sameAs` самого бренда", () => {
    const v = view({
      product: {
        brandWebsite: "https://zelen.example",
        socials: [{ url: "https://t.me/zelen" }, { url: "javascript:alert(1)" }],
      },
    });
    expect(v.brand_website).toBe("https://zelen.example");
    // Негодная строка в JSONB ответа не роняет и в него не попадает.
    expect(v.socials).toEqual([{ network: "telegram", url: "https://t.me/zelen" }]);
    const ld = productJsonLd(v) as { brand: { sameAs?: string[] } };
    expect(ld.brand.sameAs).toEqual(["https://zelen.example", "https://t.me/zelen"]);
  });

  it("без ссылок `sameAs` у бренда не объявляется", () => {
    const ld = productJsonLd(view()) as { brand: { sameAs?: string[] } };
    expect(ld.brand.sameAs).toBeUndefined();
  });
});

describe("происхождение наружу (слайс FE)", () => {
  it("страна, сырьё и цепочка уходят блоком `provenance`", () => {
    const view = publicProductView({
      product: product({
        originCountry: "IT",
        materials: [{ material: "Cotton", country: "IN", supplier: "Mill Ltd" }],
        supplyChain: [{ stage: "production", country: "PT" }, { stage: "qc" }],
      }),
      offers: [],
      rating: null,
      origin: ORIGIN,
      locale: "ru",
    });
    expect(view.provenance.country).toBe("IT");
    expect(view.provenance.materials).toEqual([
      { material: "Cotton", country: "IN", supplier: "Mill Ltd", note: null },
    ]);
    // Порядок шагов сохраняется: это маршрут, а не классификация.
    expect(view.provenance.supply_chain.map((s) => s.stage)).toEqual(["production", "qc"]);
  });

  it("негодная запись читается как «ничего нет», а не роняет ответ", () => {
    const view = publicProductView({
      product: product({ materials: "мусор", supplyChain: [{ stage: "nope" }] }),
      offers: [],
      rating: null,
      origin: ORIGIN,
      locale: "ru",
    });
    expect(view.provenance.materials).toEqual([]);
    expect(view.provenance.supply_chain).toEqual([]);
  });

  it("в разметке стоит `countryOfOrigin`, а цепочки в ней нет", () => {
    const view = publicProductView({
      product: product({ originCountry: "IT", materials: [{ material: "Cotton" }], supplyChain: [{ stage: "qc" }] }),
      offers: [],
      rating: null,
      origin: ORIGIN,
      locale: "ru",
    });
    const ld = productJsonLd(view);
    expect(ld.countryOfOrigin).toEqual({ "@type": "Country", name: "IT" });
    expect(ld.material).toEqual(["Cotton"]);
    // Цепочки поставки в словаре schema.org нет, и свой ключ внешняя система не прочтёт.
    expect("supplyChain" in ld).toBe(false);
  });
});

describe("schema.org Product", () => {
  it("несёт только факты", () => {
    const ld = productJsonLd(view());
    expect(ld["@type"]).toBe("Product");
    expect(ld.gtin13).toBe("4006381333931");
    expect(ld.itemCondition).toBeUndefined();
    expect(ld.aggregateRating).toMatchObject({ ratingValue: 4, reviewCount: 2 });
  });

  it("без отзывов средней не объявляет", () => {
    const ld = productJsonLd(view({ rating: { average: 0, count: 0 } }));
    expect(ld.aggregateRating).toBeUndefined();
  });

  it("сводит цены только в одной валюте", () => {
    const one = productJsonLd(view({ offers: [offer(), offer({ offerId: "o2", price: 12 })] }));
    expect(one.offers).toMatchObject({ "@type": "AggregateOffer", lowPrice: 9.5, highPrice: 12 });

    const two = productJsonLd(view({ offers: [offer(), offer({ offerId: "o2", price: 300, currency: "CZK" })] }));
    expect(Array.isArray(two.offers)).toBe(true);
    expect((two.offers as unknown[]).length).toBe(2);
  });

  it("наличие ставится только там, где оно известно", () => {
    const service = productJsonLd(view({ offers: [offer({ inStock: null })] }));
    expect((service.offers as Record<string, unknown>).availability).toBeUndefined();
    const out = productJsonLd(view({ offers: [offer({ inStock: false })] }));
    expect((out.offers as Record<string, unknown>).availability).toBe("https://schema.org/OutOfStock");
  });

  it("восьмизначный код не выдаётся за тринадцатизначный", () => {
    const ld = productJsonLd(view({ product: { gtin: "96385074" } }));
    expect(ld.gtin8).toBe("96385074");
    expect(ld.gtin13).toBeUndefined();
  });
});

describe("режим цены наружу (слайс ER)", () => {
  it("у договорной цены числа в ответе нет, а режим назван", () => {
    // Базовая цена продавца покупателю не обещана: отдай её наружу — и внешняя система
    // объявила бы цену, которой нет (правило BD в применении к цене).
    const v = view({ offers: [offer({ priceMode: "NEGOTIABLE" })] });
    expect(v.offers[0].price).toBeNull();
    expect(v.offers[0].price_mode).toBe("NEGOTIABLE");
  });

  it("ступени отдаются как есть, и цена ступени не подменяет базовую", () => {
    const v = view({
      offers: [
        offer({
          priceMode: "TIERED",
          priceTiers: [{ minQty: 10, price: 8, discountPercent: null }],
        }),
      ],
    });
    expect(v.offers[0].price).toBe(9.5);
    expect(v.offers[0].price_tiers).toEqual([{ min_qty: 10, price: 8, discount_percent: null }]);
  });

  it("предложение без публичной цены в разметку schema.org не идёт", () => {
    const only = productJsonLd(view({ offers: [offer({ priceMode: "ON_REQUEST" })] }));
    expect(only.offers).toBeUndefined();
    const mixed = productJsonLd(
      view({
        offers: [offer({ priceMode: "ON_REQUEST" }), offer({ offerId: "o2", price: 12 })],
      }),
    );
    // Остаётся одно предложение с ценой, значит это `Offer`, а не агрегат по двум.
    expect((mixed.offers as Record<string, unknown>)["@type"]).toBe("Offer");
    expect((mixed.offers as Record<string, unknown>).price).toBe(12);
  });
});
