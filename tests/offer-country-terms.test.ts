import { describe, expect, it } from "vitest";
import {
  offerTermsFor,
  orderByCountry,
  parseCountryTerms,
  pickBuyerCountry,
  sellsToCountry,
} from "@/lib/products/country-terms";

const allowed = ["AT", "DE", "GB"];
const base = {
  price: 20,
  currency: "EUR",
  taxPercent: 20,
  cashbackPercent: 3,
  // Гарантия и возврат самого предложения (слайс EJ): средняя ступень лестницы.
  warrantyMonths: 24,
  warrantyTerms: "гарантия предложения",
  returnDays: null,
  returnPolicy: null,
};

describe("parseCountryTerms (ТЗ WPP 12.5, слайс EI)", () => {
  it("принимает страну из объявленных и переопределяет цену с валютой", () => {
    const r = parseCountryTerms({ country: "gb", price: "19.50", currency: "GBP" }, allowed);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.country).toBe("GB");
      expect(r.value.price).toBe(19.5);
      expect(r.value.currency).toBe("GBP");
    }
  });

  it("валюта вне списка проекта отвергается: второго списка валют не заводим", () => {
    expect(parseCountryTerms({ country: "GB", price: "499", currency: "CZK" }, allowed)).toEqual({
      ok: false,
      reason: "currency_invalid",
    });
  });

  it("страна, в которую продавец не продаёт, отвергается вслух", () => {
    const r = parseCountryTerms({ country: "FR", price: "10", currency: "EUR" }, allowed);
    expect(r).toEqual({ ok: false, reason: "country_not_offered" });
  });

  it("выдуманный код страны отвергается", () => {
    expect(parseCountryTerms({ country: "ZZ", taxPercent: "19" }, allowed)).toEqual({
      ok: false,
      reason: "country_invalid",
    });
  });

  it("цена без валюты не принимается: число неизвестно в чём", () => {
    expect(parseCountryTerms({ country: "DE", price: "25" }, allowed)).toEqual({
      ok: false,
      reason: "currency_invalid",
    });
  });

  it("валюта без цены ничего не меняет и в строку не попадает", () => {
    const r = parseCountryTerms({ country: "DE", currency: "EUR", taxPercent: "19" }, allowed);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.price).toBeNull();
      expect(r.value.currency).toBeNull();
      expect(r.value.taxPercent).toBe(19);
    }
  });

  it("строка без единого названного условия отвергается", () => {
    expect(parseCountryTerms({ country: "DE" }, allowed)).toEqual({ ok: false, reason: "terms_empty" });
  });

  it("ставка налога и кэшбэка проверяются теми же правилами, что в предложении", () => {
    expect(parseCountryTerms({ country: "DE", taxPercent: "120" }, allowed)).toEqual({
      ok: false,
      reason: "tax_invalid",
    });
    expect(parseCountryTerms({ country: "DE", cashbackPercent: "500" }, allowed)).toEqual({
      ok: false,
      reason: "cashback_invalid",
    });
  });

  it("срок доставки и возврата — целые дни в пределах сторожей", () => {
    expect(parseCountryTerms({ country: "DE", deliveryDays: "2.5" }, allowed)).toEqual({
      ok: false,
      reason: "delivery_invalid",
    });
    expect(parseCountryTerms({ country: "DE", returnDays: "99999" }, allowed)).toEqual({
      ok: false,
      reason: "return_invalid",
    });
    const r = parseCountryTerms({ country: "DE", deliveryDays: "3", deliveryNote: " DHL, Post " }, allowed);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.deliveryDays).toBe(3);
      expect(r.value.deliveryNote).toBe("DHL, Post");
    }
  });
});

describe("offerTermsFor", () => {
  const terms = [
    {
      country: "GB",
      price: 19.5,
      currency: "GBP",
      taxPercent: 20,
      cashbackPercent: 5,
      deliveryDays: 2,
      deliveryNote: "Royal Mail",
      returnDays: 30,
      returnPolicy: "Возврат в течение 30 дней",
      warrantyMonths: 72,
      warrantyTerms: null,
    },
    {
      country: "DE",
      price: null,
      currency: null,
      taxPercent: 19,
      cashbackPercent: null,
      deliveryDays: null,
      deliveryNote: null,
      returnDays: null,
      returnPolicy: null,
      warrantyMonths: null,
      warrantyTerms: null,
    },
  ];

  it("страна со своими условиями подменяет цену, ставки, доставку и возврат", () => {
    const t = offerTermsFor({ base, terms, country: "GB", companyReturn: { days: 14, policy: "общая" } });
    expect(t.price).toBe(19.5);
    expect(t.currency).toBe("GBP");
    expect(t.taxPercent).toBe(20);
    expect(t.cashbackPercent).toBe(5);
    expect(t.deliveryDays).toBe(2);
    expect(t.returnDays).toBe(30);
    expect(t.returnFromCountry).toBe(true);
    expect(t.priceFromCountry).toBe(true);
  });

  it("незаполненное поле берётся у предложения, а не читается как ноль", () => {
    const t = offerTermsFor({ base, terms, country: "DE", companyReturn: { days: 14, policy: "общая" } });
    expect(t.price).toBe(20);
    expect(t.currency).toBe("EUR");
    expect(t.taxPercent).toBe(19);
    expect(t.cashbackPercent).toBe(3);
    expect(t.priceFromCountry).toBe(false);
    // Возврат страна не назвала — остаётся политика предприятия (лестница страна → предприятие).
    expect(t.returnDays).toBe(14);
    expect(t.returnFromCountry).toBe(false);
    expect(t.hasCountryTerms).toBe(true);
  });

  it("страны без своей строки — условия предложения, и это сказано признаком", () => {
    const t = offerTermsFor({ base, terms, country: "AT" });
    expect(t.price).toBe(20);
    expect(t.taxPercent).toBe(20);
    expect(t.hasCountryTerms).toBe(false);
    expect(t.country).toBe("AT");
  });

  it("страна не выбрана — условия предложения без упоминания страны", () => {
    const t = offerTermsFor({ base, terms, country: null });
    expect(t.country).toBeNull();
    expect(t.price).toBe(20);
    expect(t.hasCountryTerms).toBe(false);
  });
});

describe("pickBuyerCountry", () => {
  it("выбор человека сильнее данных продавца", () => {
    expect(pickBuyerCountry({ asked: "de", cookie: "GB", leadCountries: ["AT"] })).toBe("DE");
    expect(pickBuyerCountry({ cookie: "gb", leadCountries: ["AT"] })).toBe("GB");
  });

  it("без выбора — первая страна ведущего предложения, затем страна предприятия", () => {
    expect(pickBuyerCountry({ leadCountries: ["AT", "GB"] })).toBe("AT");
    expect(pickBuyerCountry({ leadCompanyCountry: "at" })).toBe("AT");
    expect(pickBuyerCountry({})).toBeNull();
  });

  it("мусор страной не считается", () => {
    expect(pickBuyerCountry({ asked: "ZZ", cookie: "..", leadCountries: [] })).toBeNull();
  });
});

describe("sellsToCountry и orderByCountry", () => {
  it("пустой список стран вопроса не закрывает: предложение считается продающим", () => {
    expect(sellsToCountry([], "DE")).toBe(true);
    expect(sellsToCountry(["AT"], null)).toBe(true);
    expect(sellsToCountry(["AT"], "DE")).toBe(false);
  });

  it("продающие в выбранную страну идут первыми, остальные остаются в списке", () => {
    const rows = [
      { id: "a", sellCountries: ["AT"] },
      { id: "b", sellCountries: ["DE"] },
      { id: "c", sellCountries: ["DE", "GB"] },
    ];
    expect(orderByCountry(rows, "DE").map((r) => r.id)).toEqual(["b", "c", "a"]);
    // Никто не продаёт — порядок не трогаем: пустой раздел хуже честного списка.
    expect(orderByCountry(rows, "FR").map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(orderByCountry(rows, null).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });
});
