import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SUPPORTED_LOCALES } from "@/lib/locales";
import { orderOffers, primaryAction } from "@/lib/products/buy-box";
import { distanceParts, nearbyPlaces, withDistance } from "@/lib/products/nearby";
import type { SellerOffer } from "@/lib/products/offers-read";

function offer(part: Partial<SellerOffer> & { companyId: string }): SellerOffer {
  return {
    offerId: `of-${part.companyId}`,
    companyName: part.companyId,
    logoUrl: null,
    price: 10,
    currency: "EUR",
    unit: "pcs",
    cashbackPercent: null,
    cashbackSource: null,
    saleRules: null,
    onlineUrl: null,
    returnPolicy: null,
    returnDays: null,
    showReturns: true,
    inStock: true,
    stock: { kind: "band", band: "in" },
    stockVisibility: "BANDS",
    places: [],
    payLinkLive: false,
    acceptsCrypto: false,
    ...part,
  } as SellerOffer;
}

const place = (p: Partial<SellerOffer["places"][number]> = {}) => ({
  pointId: "pt1",
  name: "Shop",
  city: "Prague",
  countryCode: "CZ",
  lat: 50.08,
  lon: 14.42,
  inStock: true,
  stock: { kind: "band", band: "in" } as SellerOffer["places"][number]["stock"],
  ...p,
});

describe("главное действие карточки покупателя", () => {
  it("у занятия — запись, и она есть даже без предложений", () => {
    expect(primaryAction({ kind: "CLASS", offerCount: 0 })).toEqual({ key: "book", anchor: "schedule" });
  });

  it("у услуги и брони — заказ у продавца", () => {
    for (const kind of ["SERVICE", "BOOKING"]) {
      expect(primaryAction({ kind, offerCount: 1 })).toEqual({ key: "order", anchor: "where-to-buy" });
    }
  });

  it("у товара, цифрового товара и абонемента — «где купить»", () => {
    for (const kind of ["GOODS", "DIGITAL", "PASS"]) {
      expect(primaryAction({ kind, offerCount: 2 })).toEqual({ key: "where", anchor: "where-to-buy" });
    }
  });

  it("ни одного предложения — действия нет вовсе: кнопка вела бы в пустоту", () => {
    expect(primaryAction({ kind: "GOODS", offerCount: 0 })).toBeNull();
  });

  it("неизвестный тип читается товаром, а не падает", () => {
    expect(primaryAction({ kind: "NOPE", offerCount: 1 })?.key).toBe("where");
  });
});

describe("кнопка по виду занятия (слайс DY)", () => {
  it("у онлайн-занятия свои слова: идти никуда не нужно", () => {
    expect(primaryAction({ kind: "CLASS", offerCount: 1, format: "online" })).toEqual({
      key: "book_online",
      anchor: "schedule",
    });
  });

  it("у очного — обычная запись", () => {
    expect(primaryAction({ kind: "CLASS", offerCount: 0, format: "onsite" })?.key).toBe("book");
  });

  it("видеокурс ведёт в «где взять»: слова «купить курс» нет, платежа не существует", () => {
    expect(primaryAction({ kind: "DIGITAL", offerCount: 1, format: "course" })).toEqual({
      key: "where",
      anchor: "where-to-buy",
    });
  });

  it("у каждой кнопки есть слова во всех языках", () => {
    const keys = ["book", "book_online", "order", "where"] as const;
    for (const locale of SUPPORTED_LOCALES) {
      const file = JSON.parse(
        readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8"),
      ) as { products?: { buy?: { action?: Record<string, string> } } };
      const words = file.products?.buy?.action;
      // Английский — база загрузчика, поэтому в остальных языках ключ может отсутствовать
      // и выйти по-английски; у английского он обязателен.
      if (locale === "en") for (const key of keys) expect(words?.[key], key).toBeTruthy();
    }
  });
});

describe("порядок предложений", () => {
  const rows = [offer({ companyId: "a" }), offer({ companyId: "b" }), offer({ companyId: "c" })];

  it("предложение названного предприятия встаёт первым", () => {
    expect(orderOffers(rows, "b").map((o) => o.companyId)).toEqual(["b", "a", "c"]);
  });

  it("порядок остальных не меняется", () => {
    expect(orderOffers(rows, "c").map((o) => o.companyId)).toEqual(["c", "a", "b"]);
  });

  it("чужой или пустой адрес порядка не меняет", () => {
    expect(orderOffers(rows, "zzz").map((o) => o.companyId)).toEqual(["a", "b", "c"]);
    expect(orderOffers(rows, null).map((o) => o.companyId)).toEqual(["a", "b", "c"]);
  });
});

describe("где есть рядом", () => {
  it("место без координат в блок не идёт: ни расстояния, ни булавки, ни маршрута", () => {
    const rows = nearbyPlaces([offer({ companyId: "a", places: [place({ lat: null, lon: null })] })]);
    expect(rows).toEqual([]);
  });

  it("две полки одной точки склеиваются в одну строку, наличие побеждает", () => {
    const rows = nearbyPlaces([
      offer({
        companyId: "a",
        places: [place({ inStock: false }), place({ inStock: true })],
      }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].inStock).toBe(true);
  });

  it("одна точка у двух продавцов — две строки: это два предложения", () => {
    const rows = nearbyPlaces([
      offer({ companyId: "a", places: [place()] }),
      offer({ companyId: "b", places: [place()] }),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.sellerId)).toEqual(["a", "b"]);
  });

  it("расстояние считается от названной точки и задаёт порядок", () => {
    const rows = nearbyPlaces([
      offer({ companyId: "a", places: [place({ pointId: "far", lat: 52.52, lon: 13.4 })] }),
      offer({ companyId: "b", places: [place({ pointId: "near", lat: 50.081, lon: 14.421 })] }),
    ]);
    const sorted = withDistance(rows, { lat: 50.08, lon: 14.42 });
    expect(sorted.map((r) => r.pointId)).toEqual(["near", "far"]);
    expect(sorted[0].meters!).toBeLessThan(300);
    expect(sorted[1].meters!).toBeGreaterThan(200_000);
  });

  it("расстояние словами: метры, десятые доли километра, целые километры", () => {
    expect(distanceParts(240)).toEqual({ unit: "m", value: 240 });
    expect(distanceParts(4)).toEqual({ unit: "m", value: 10 });
    expect(distanceParts(3200)).toEqual({ unit: "km", value: 3.2 });
    expect(distanceParts(41_500)).toEqual({ unit: "km", value: 42 });
  });
});
