import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  OFFER_API_FIELDS,
  emptyOfferInput,
  mergeOfferInput,
  offerInputFromRow,
  parseOfferPatch,
  type OfferRow,
} from "@/lib/products/offer-api";
import { validateOffer } from "@/lib/products/offers-rules";
import { API_SCOPES, LEGACY_SCOPES, parseScopes, scopesValid } from "@/lib/public-api/scopes";
import { actorMeta, actorPointScope, actorUserId, type WriteActor } from "@/lib/write-actor";

/** Строка живого предложения занятия: именно её поля частичная запись не должна стирать. */
const ROW: OfferRow = {
  price: "18.00",
  currency: "EUR",
  unit: "place",
  cashbackPercent: "3",
  referralPercent: null,
  taxPercent: "20",
  saleRules: "Приходите за десять минут",
  lotTracking: false,
  onlineUrl: null,
  passVisits: 10,
  passValidDays: 60,
  passAppliesToProductId: null,
  livePlatform: "zoom",
  livePlatformCustom: null,
  liveUrl: "https://zoom.us/j/1",
  liveOpensMin: 15,
  cancelCutoffHours: 24,
  cancelPolicy: "Отмена позже — место держим",
  courseAccessDays: 30,
  courseDeviceLimit: 2,
  sellCountries: ["AT", "DE"],
  sellChannels: ["OFFLINE", "ONLINE"],
  warrantyMonths: 24,
  warrantyTerms: "Гарантия производителя",
  returnDays: 14,
  returnPolicy: "Возврат в две недели",
  providerCancelTerms: "Вернём оплату",
  shareSalesWithOwner: true,
  // Режим цены и ступени (слайс ER): их API не меняет, но частичная запись обязана
  // донести их до проверки — иначе первый же `PUT` сбросил бы режим и стёр ступени.
  priceMode: "TIERED",
  negotiateMinPrice: null,
  negotiateReplyHours: null,
  negotiateFromQty: null,
  priceTiers: [{ minQty: "10", price: "16.00", discountPercent: null }],
  // Видимость остатка (слайс EX): её API меняет, но без своих полей не сбрасывает.
  stockVisibility: "EXACT",
  stockLowQty: "4",
};

describe("права ключа", () => {
  it("два новых права есть, и каждое — слово из реестра", () => {
    expect(API_SCOPES).toContain("offers:write");
    expect(API_SCOPES).toContain("stock:write");
    expect(parseScopes(["offers:write", "nope", "stock:write"])).toEqual(["offers:write", "stock:write"]);
  });

  it("прежним ключам записи не приписано: бэкфилл остаётся читающим", () => {
    expect(LEGACY_SCOPES).toEqual(["sales:read", "events:read"]);
    expect(LEGACY_SCOPES).not.toContain("offers:write");
    expect(LEGACY_SCOPES).not.toContain("stock:write");
  });

  it("ключ без прав ключом не является", () => {
    expect(scopesValid([])).toBe(false);
    expect(scopesValid(["stock:write"])).toBe(true);
  });
});

describe("автор записи", () => {
  const user: WriteActor = { kind: "user", userId: "u1", name: "Магазин" };
  const key: WriteActor = { kind: "key", keyId: "k1", name: "Магазин" };

  it("у ключа человека нет, и приписывать его нельзя", () => {
    expect(actorUserId(user)).toBe("u1");
    expect(actorUserId(key)).toBeNull();
  });

  it("строку журнала подписывает сам ключ", () => {
    expect(actorMeta(user)).toEqual({});
    expect(actorMeta(key)).toEqual({ via: "api", keyId: "k1" });
  });

  it("участок по точкам у ключа пуст: он принадлежит предприятию целиком", () => {
    expect(actorPointScope(user, ["p1"])).toEqual(["p1"]);
    expect(actorPointScope(key, ["p1"])).toEqual([]);
  });
});

describe("частичная запись предложения", () => {
  it("названа одна цена — остальное доезжает до проверки из базы", () => {
    const parsed = parseOfferPatch({ price: "19.50" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const merged = mergeOfferInput(offerInputFromRow(ROW), parsed.patch.offer);
    expect(merged.price).toBe("19.50");
    // Главное решение слайса: условия занятия, курса и гарантии живы.
    expect(merged.passVisits).toBe("10");
    expect(merged.liveUrl).toBe("https://zoom.us/j/1");
    expect(merged.courseAccessDays).toBe("30");
    expect(merged.warrantyMonths).toBe("24");
    expect(merged.sellCountries).toEqual(["AT", "DE"]);
    expect(merged.shareSalesWithOwner).toBe(true);
    const v = validateOffer(merged);
    expect(v.ok, v.ok ? "" : v.reason).toBe(true);
  });

  it("число и строка значат одно и то же", () => {
    const a = parseOfferPatch({ price: 9.5, tax_percent: 20 });
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(a.patch.offer.price).toBe("9.5");
    expect(a.patch.offer.taxPercent).toBe("20");
  });

  it("null снимает ставку, а не пишет ноль", () => {
    const parsed = parseOfferPatch({ cashback_percent: null });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const merged = mergeOfferInput(offerInputFromRow(ROW), parsed.patch.offer);
    expect(merged.cashbackPercent).toBe("");
    const v = validateOffer(merged);
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.value.cashbackPercent).toBeNull();
  });

  it("незнакомый ключ — отказ по имени, а не тишина", () => {
    const parsed = parseOfferPatch({ prise: "9.90" });
    expect(parsed).toEqual({ ok: false, reason: "field_invalid", field: "prise" });
  });

  it("негодный тип поля назван своим именем", () => {
    expect(parseOfferPatch({ price: {} })).toEqual({ ok: false, reason: "field_invalid", field: "price" });
    expect(parseOfferPatch({ sell_countries: "AT" })).toEqual({
      ok: false,
      reason: "field_invalid",
      field: "sell_countries",
    });
    expect(parseOfferPatch({ share_sales_with_owner: "yes" })).toEqual({
      ok: false,
      reason: "field_invalid",
      field: "share_sales_with_owner",
    });
    expect(parseOfferPatch({ status: "SLEEPING" })).toEqual({ ok: false, reason: "field_invalid", field: "status" });
  });

  it("тело не того вида и пустое тело — отказ: PUT без полей ничего не значит", () => {
    expect(parseOfferPatch([]).ok).toBe(false);
    expect(parseOfferPatch("price=9").ok).toBe(false);
    expect(parseOfferPatch({})).toEqual({ ok: false, reason: "empty" });
  });

  it("валюта и страны приводятся к верхнему регистру, пустые коды выбрасываются", () => {
    const parsed = parseOfferPatch({ currency: "eur", sell_countries: ["at", " de ", ""] });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.patch.offer.currency).toBe("EUR");
    expect(parsed.patch.offer.sellCountries).toEqual(["AT", "DE"]);
  });

  it("пауза и артикул разбираются своими полями, а не как цена", () => {
    const parsed = parseOfferPatch({ status: "PAUSED", sku: "ART-7" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.patch.status).toBe("PAUSED");
    expect(parsed.patch.sku).toBe("ART-7");
    expect(Object.keys(parsed.patch.offer)).toHaveLength(0);
  });

  it("снятие артикула — это null, а не пустая строка в базе", () => {
    const parsed = parseOfferPatch({ sku: null });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.patch.sku).toBeNull();
  });

  it("у нового предложения умолчания не притворяются ценой", () => {
    const empty = emptyOfferInput();
    const v = validateOffer(empty);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toBe("price_invalid");
    // А с названной ценой и валютой то же умолчание проходит проверку.
    const ok = validateOffer(mergeOfferInput(empty, { price: "5", currency: "EUR" }));
    expect(ok.ok, ok.ok ? "" : ok.reason).toBe(true);
  });

  it("каждое принимаемое поле действительно разбирается", () => {
    const body: Record<string, unknown> = {
      price: "1",
      currency: "EUR",
      unit: "pcs",
      cashback_percent: "1",
      tax_percent: "0",
      sale_rules: "x",
      online_url: "https://example.org",
      sell_countries: ["AT"],
      sell_channels: ["ONLINE"],
      share_sales_with_owner: false,
      // Видимость остатка (слайс EX): её API меняет — учётная система знает свой склад.
      stock_visibility: "EXACT",
      stock_low_qty: "3",
      sku: "a",
      status: "ACTIVE",
    };
    // Границей служит сам реестр: поле, попавшее в него без разбора, осталось бы
    // обещанием (правило BE).
    expect(Object.keys(body).sort()).toEqual([...OFFER_API_FIELDS].sort());
    const parsed = parseOfferPatch(body);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.patch.status).toBe("ACTIVE");
    expect(parsed.patch.sku).toBe("a");
    const merged = mergeOfferInput(emptyOfferInput(), parsed.patch.offer);
    const v = validateOffer(merged);
    expect(v.ok, v.ok ? "" : v.reason).toBe(true);
    expect(v.ok && v.value.stockVisibility).toBe("EXACT");
    expect(v.ok && v.value.stockLowQty).toBe(3);
  });
});

describe("граница: у каждого права есть слова и дверь", () => {
  const read = (file: string) => readFileSync(join(process.cwd(), file), "utf8");

  it("право названо и в кабинете, и на портале разработчика", () => {
    const en = JSON.parse(read("messages/en.json")) as {
      cabinetReports: { api: { scope: Record<string, string>; scopeHint: Record<string, string> } };
      developers: { keys: { scope: Record<string, string> } };
    };
    for (const scope of API_SCOPES) {
      expect(en.cabinetReports.api.scope[scope], scope).toBeTruthy();
      expect(en.cabinetReports.api.scopeHint[scope], scope).toBeTruthy();
      expect(en.developers.keys.scope[scope], scope).toBeTruthy();
    }
    // И наоборот: слов для права, которого нет, в файле не остаётся — иначе плитка
    // обещала бы доступ, за которым ничего не стоит (правило BE).
    for (const key of Object.keys(en.cabinetReports.api.scope)) {
      expect(API_SCOPES, key).toContain(key);
    }
  });

  it("за каждым правом стоит хотя бы один маршрут, который его требует", () => {
    const routes = execSync("grep -rho 'authenticateApi(req, \"[^\"]*\"' src/app/api", { encoding: "utf8" });
    for (const scope of API_SCOPES) {
      expect(routes.includes(`"${scope}"`), scope).toBe(true);
    }
  });
});

describe("режим цены и частичная запись (слайс ER)", () => {
  it("правка одной цены не сбрасывает режим и не стирает ступени", () => {
    // Обещание этого модуля дословно: «что не названо, не меняется». Без этого первый
    // же `PUT` от учётной системы превратил бы ступенчатую цену в фиксированную.
    const patch = parseOfferPatch({ price: "20.00" });
    expect(patch.ok).toBe(true);
    if (!patch.ok) return;
    const merged = mergeOfferInput(offerInputFromRow(ROW), patch.patch.offer);
    expect(merged.priceMode).toBe("TIERED");
    expect(merged.priceTiers).toEqual([{ minQty: "10", price: "16.00", discountPercent: "" }]);
    const v = validateOffer(merged);
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.value.priceMode).toBe("TIERED");
      expect(v.value.priceTiers).toEqual([{ minQty: 10, price: 16, discountPercent: null }]);
      expect(v.value.price).toBe(20);
    }
  });

  it("режим цены в поля API не входит: его меняет продавец, а не учётная система", () => {
    expect(OFFER_API_FIELDS).not.toContain("price_mode");
    expect(OFFER_API_FIELDS).not.toContain("price_tiers");
    // Новое предложение, заведённое ключом, — с фиксированной ценой: умолчание ничего
    // не обещает покупателю.
    expect(emptyOfferInput().priceMode).toBe("FIXED");
  });
});
