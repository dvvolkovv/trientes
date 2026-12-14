import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CASHBACK_MAX,
  OFFER_CURRENCIES,
  OFFER_UNITS,
  availabilityOf,
  isServiceUnit,
  offerVisible,
  parseAmount,
  validateOffer,
} from "@/lib/products/offers-rules";

describe("parseAmount", () => {
  it("takes a dot and a comma alike — the keypad gives what the phone gives", () => {
    expect(parseAmount("12.50")).toBe(12.5);
    expect(parseAmount("12,50")).toBe(12.5);
    expect(parseAmount(" 7 ")).toBe(7);
  });

  it("refuses nonsense, zero and more than two decimals", () => {
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("0")).toBeNull();
    expect(parseAmount("-3")).toBeNull();
    expect(parseAmount("1.005")).toBeNull();
  });
});

const offer = {
  price: "19.90",
  currency: "EUR",
  unit: "pcs",
  cashbackPercent: "5",
  onlineUrl: "https://shop.example.org/item",
  saleRules: null,
};

describe("validateOffer", () => {
  it("takes a filled offer and normalises its numbers", () => {
    expect(validateOffer(offer)).toEqual({
      ok: true,
      value: {
        price: 19.9,
        currency: "EUR",
        unit: "pcs",
        cashbackPercent: 5,
        taxPercent: null,
        // Учёт партий (слайс EY): выключен, пока продавец его не включил.
        lotTracking: false,
        onlineUrl: "https://shop.example.org/item",
        saleRules: null,
        // Условия абонемента (слайс DJ): у обычного товара их нет, и это null, а не ноль.
        passVisits: null,
        passValidDays: null,
        passAppliesToProductId: null,
      livePlatform: null,
      livePlatformCustom: null,
      liveUrl: null,
      liveOpensMin: null,
      // Срок отмены записи (слайс EA): молчание продавца правилом не является.
      cancelCutoffHours: null,
      cancelPolicy: null,
      // Условия видеокурса (слайс EC): пусто — без срока и без ограничения устройств.
      courseAccessDays: null,
      courseDeviceLimit: null,
      // Страны и каналы продаж (слайс EG): пустые страны читаются как страна
      // предприятия уже при чтении, а канал по умолчанию — физические точки.
      sellCountries: [],
      sellChannels: ["OFFLINE"],
      // Гарантия, возврат и обещание при отмене исполнителем (слайс EJ, ТЗ WPP 12.6):
      // пусто — обещания нет, и это не ноль (правило BD).
      warrantyMonths: null,
      warrantyTerms: null,
      returnDays: null,
      returnPolicy: null,
      providerCancelTerms: null,
      // Ставка рекомендателю (слайс GI): пусто — обещания нет вовсе, и это не ноль.
      referralPercent: null,
      // Согласие показать продажи производителю (слайс EL): умолчание — «нет».
      shareSalesWithOwner: false,
      // Режим цены (слайс ER, ТЗ WPP 19.1): умолчание — фиксированная цена. Так жили
      // все живые предложения до слайса, и объявить их договорными задним числом
      // значило бы придумать факт.
      priceMode: "FIXED",
      priceTiers: [],
      negotiateMinPrice: null,
      negotiateReplyHours: null,
      negotiateFromQty: null,
      // Видимость остатка (слайс EX, ТЗ WPP раздел 7): умолчание — полоса «в наличии /
      // нет в наличии», то есть ровно то, что прод показывал до слайса.
      stockVisibility: "BANDS",
      stockLowQty: null,
      },
    });
  });

  it("гарантия и возврат продавца: ноль отвергается, пустое поле — отсутствие обещания", () => {
    const ok = validateOffer({ ...offer, warrantyMonths: "24", returnDays: "14", warrantyTerms: "на корпус" });
    expect(ok.ok && ok.value.warrantyMonths).toBe(24);
    expect(ok.ok && ok.value.returnDays).toBe(14);
    expect(ok.ok && ok.value.warrantyTerms).toBe("на корпус");
    expect(validateOffer({ ...offer, warrantyMonths: "0" })).toMatchObject({ reason: "warranty_invalid" });
    expect(validateOffer({ ...offer, returnDays: "0" })).toMatchObject({ reason: "return_invalid" });
  });

  it("принимает условия абонемента и отвергает ноль посещений", () => {
    const pass = { ...offer, unit: "visit", passVisits: "10", passValidDays: "60" };
    const ok = validateOffer(pass);
    expect(ok.ok && ok.value.passVisits).toBe(10);
    expect(ok.ok && ok.value.passValidDays).toBe(60);
    // Пустое поле — «не ограничено», ноль — негодное значение (правило BD).
    const unlimited = validateOffer({ ...pass, passVisits: "" });
    expect(unlimited.ok && unlimited.value.passVisits).toBeNull();
    expect(validateOffer({ ...pass, passVisits: "0" })).toEqual({ ok: false, reason: "visits_invalid" });
  });

  it("keeps the currency inside the list the site already shows", () => {
    expect(OFFER_CURRENCIES).toContain("USD");
    // Монет в списке цен нет: цену продажи задаёт фиат, монету выбирает покупатель.
    expect(OFFER_CURRENCIES).not.toContain("BTC");
    expect(validateOffer({ ...offer, currency: "XYZ" })).toEqual({ ok: false, reason: "currency_invalid" });
    expect(validateOffer({ ...offer, currency: "BTC" })).toEqual({ ok: false, reason: "currency_invalid" });
  });

  it("keeps the unit inside the white list", () => {
    expect(validateOffer({ ...offer, unit: "kg" }).ok).toBe(true);
    expect(validateOffer({ ...offer, unit: "barrels" })).toEqual({ ok: false, reason: "unit_invalid" });
  });

  it("refuses a price that is not a price", () => {
    expect(validateOffer({ ...offer, price: "0" })).toEqual({ ok: false, reason: "price_invalid" });
  });

  it("treats a cashback above the ceiling as a typo, and says so", () => {
    expect(validateOffer({ ...offer, cashbackPercent: "500" })).toEqual({ ok: false, reason: "cashback_invalid" });
    expect(validateOffer({ ...offer, cashbackPercent: String(CASHBACK_MAX) }).ok).toBe(true);
    expect(validateOffer({ ...offer, cashbackPercent: "0" })).toEqual({ ok: false, reason: "cashback_invalid" });
  });

  it("lets the cashback be absent — not every seller offers one", () => {
    const res = validateOffer({ ...offer, cashbackPercent: "" });
    expect(res.ok && res.value.cashbackPercent).toBeNull();
  });

  it("takes only http(s) links", () => {
    expect(validateOffer({ ...offer, onlineUrl: "javascript:alert(1)" })).toEqual({ ok: false, reason: "url_invalid" });
    const res = validateOffer({ ...offer, onlineUrl: "" });
    expect(res.ok && res.value.onlineUrl).toBeNull();
  });
});

const liveCompany = { status: "APPROVED" as const, suspendedAt: null, deletedAt: null };
// Черновик наружу не идёт (слайс DH): у живого паспорта есть штамп публикации.
const liveProduct = { publishedAt: new Date("2026-12-01"), suspendedAt: null, deletedAt: null, mergedIntoId: null };

describe("offerVisible", () => {
  it("shows an active offer of a listed company on a live passport", () => {
    expect(offerVisible({ status: "ACTIVE", recallHoldAt: null, accessRevokedAt: null, exportHoldAt: null, licenseHoldAt: null }, liveCompany, liveProduct)).toBe(true);
  });

  it("hides a paused offer: out of stock is the seller's own word", () => {
    expect(offerVisible({ status: "PAUSED", recallHoldAt: null, accessRevokedAt: null, exportHoldAt: null, licenseHoldAt: null }, liveCompany, liveProduct)).toBe(false);
  });

  it("hides offers of a company under supervision or not yet listed", () => {
    expect(offerVisible({ status: "ACTIVE", recallHoldAt: null, accessRevokedAt: null, exportHoldAt: null, licenseHoldAt: null }, { ...liveCompany, suspendedAt: new Date() }, liveProduct)).toBe(false);
    expect(offerVisible({ status: "ACTIVE", recallHoldAt: null, accessRevokedAt: null, exportHoldAt: null, licenseHoldAt: null }, { ...liveCompany, status: "PENDING" }, liveProduct)).toBe(false);
    expect(offerVisible({ status: "ACTIVE", recallHoldAt: null, accessRevokedAt: null, exportHoldAt: null, licenseHoldAt: null }, { ...liveCompany, deletedAt: new Date() }, liveProduct)).toBe(false);
  });

  it("скрывает предложение под жёстким фильтром стран (слайс EG)", () => {
    // Третья свёртка, гасящая торговлю: ни одна объявленная страна не разрешена либо
    // страна продавца под эмбарго. Решение производителя её не отменяет.
    expect(
      offerVisible(
        { status: "ACTIVE", recallHoldAt: null, accessRevokedAt: null, exportHoldAt: new Date(), licenseHoldAt: null },
        liveCompany,
        liveProduct,
      ),
    ).toBe(false);
  });

  it("hides offers on a suspended or merged passport", () => {
    expect(offerVisible({ status: "ACTIVE", recallHoldAt: null, accessRevokedAt: null, exportHoldAt: null, licenseHoldAt: null }, liveCompany, { ...liveProduct, suspendedAt: new Date() })).toBe(false);
    expect(offerVisible({ status: "ACTIVE", recallHoldAt: null, accessRevokedAt: null, exportHoldAt: null, licenseHoldAt: null }, liveCompany, { ...liveProduct, mergedIntoId: "x" })).toBe(false);
  });
});

describe("availabilityOf", () => {
  it("says yes while any shelf holds something", () => {
    expect(availabilityOf([{ qty: 0 }, { qty: 2 }])).toBe(true);
    expect(availabilityOf([{ qty: 0 }])).toBe(false);
    expect(availabilityOf([])).toBe(false);
    // Отрицательный остаток «в наличии» не значит: это разбор, а не товар на полке.
    expect(availabilityOf([{ qty: -3 }])).toBe(false);
  });
});

describe("isServiceUnit", () => {
  it("знает единицы, которые работа, а не товар", () => {
    expect(isServiceUnit("service")).toBe(true);
    expect(isServiceUnit("hour")).toBe(true);
  });

  it("товарные единицы услугой не считает — иначе остаток перестал бы считаться", () => {
    for (const unit of ["pcs", "pack", "kg", "l", "m2"]) expect(isServiceUnit(unit)).toBe(false);
  });
});

describe("слова единиц измерения", () => {
  it("у каждой единицы есть подпись и в форме продавца, и в разделе «где взять»", () => {
    // Живой прогон DJ нашёл это в логе прода: слайс DG завёл `place`, `visit` и
    // `license`, подписи им дал только в `offers.units`, и раздел «где взять» на
    // паспорте занятия **падал** с `MISSING_MESSAGE` на любом языке, кроме английского.
    // Граница тут, а не в глазах: новая единица без слов не должна компилироваться мимо.
    const en = JSON.parse(readFileSync("messages/en.json", "utf8")) as {
      offers: { units: Record<string, string> };
      products: { whereToBuy: { units: Record<string, string> } };
    };
    for (const unit of OFFER_UNITS) {
      expect(en.offers.units[unit], `offers.units.${unit}`).toBeTruthy();
      expect(en.products.whereToBuy.units[unit], `products.whereToBuy.units.${unit}`).toBeTruthy();
    }
    // И наоборот: слов для исчезнувших единиц не держим.
    for (const key of Object.keys(en.products.whereToBuy.units)) {
      expect(OFFER_UNITS as readonly string[], `stale unit ${key}`).toContain(key);
    }
  });
});

describe("ставка налога в предложении (слайс DR)", () => {
  const offer = {
    price: "100",
    currency: "EUR",
    unit: "pcs",
    cashbackPercent: "",
    onlineUrl: null,
    saleRules: null,
  };

  it("принимается число до сотни, пустое поле значит «ставки нет»", () => {
    expect(validateOffer({ ...offer, taxPercent: "20" })).toMatchObject({ ok: true });
    const res = validateOffer({ ...offer, taxPercent: "13,5" });
    expect(res.ok && res.value.taxPercent).toBe(13.5);
    const none = validateOffer({ ...offer, taxPercent: "" });
    expect(none.ok && none.value.taxPercent).toBeNull();
  });

  it("негодная ставка отвергается своими словами", () => {
    expect(validateOffer({ ...offer, taxPercent: "2000" })).toEqual({ ok: false, reason: "tax_invalid" });
    expect(validateOffer({ ...offer, taxPercent: "-5" })).toEqual({ ok: false, reason: "tax_invalid" });
  });
});
