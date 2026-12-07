import { describe, expect, it } from "vitest";
import {
  aggregateProducerInsights,
  insightsActor,
  type InsightsLine,
  type InsightsOffer,
} from "@/lib/products/insights";

const offer = (over: Partial<InsightsOffer> = {}): InsightsOffer => ({
  offerId: "o1",
  companyId: "c1",
  companyName: "Shop One",
  logoUrl: null,
  price: 10,
  currency: "EUR",
  unit: "pcs",
  sellable: true,
  countries: ["AT"],
  countryPrices: [],
  shareSalesWithOwner: false,
  ...over,
});

const line = (over: Partial<InsightsLine> = {}): InsightsLine => ({
  companyId: "c1",
  currency: "EUR",
  status: "COMPLETED",
  saleId: "s1",
  qty: 2,
  amount: 20,
  ...over,
});

const base = {
  places: [],
  reviews: [],
  starCounts: {},
  selfCompanyIds: [] as string[],
  truncated: false,
};

describe("согласие продавца", () => {
  it("без согласия продажи не показываются и в итог не идут", () => {
    const out = aggregateProducerInsights({ ...base, offers: [offer()], lines: [line()] });
    expect(out.sellers[0].sales).toBeNull();
    expect(out.sellers[0].sharesSales).toBe(false);
    expect(out.totals.receipts).toBe(0);
    expect(out.totals.byCurrency).toEqual([]);
    expect(out.sharingCount).toBe(0);
  });

  it("с согласием — показываются и считаются в итоге", () => {
    const out = aggregateProducerInsights({
      ...base,
      offers: [offer({ shareSalesWithOwner: true })],
      lines: [line()],
    });
    expect(out.sellers[0].sales?.receipts).toBe(1);
    expect(out.totals.byCurrency).toEqual([{ currency: "EUR", qty: 2, revenue: 20, receipts: 1 }]);
    expect(out.sharingCount).toBe(1);
  });

  it("свои продажи видны без согласия — это своя касса", () => {
    const out = aggregateProducerInsights({
      ...base,
      offers: [offer()],
      lines: [line()],
      selfCompanyIds: ["c1"],
    });
    expect(out.sellers[0].isSelf).toBe(true);
    expect(out.sellers[0].sales?.receipts).toBe(1);
    expect(out.totals.receipts).toBe(1);
  });
});

describe("счёт", () => {
  it("валюты не складываются", () => {
    const out = aggregateProducerInsights({
      ...base,
      offers: [offer({ shareSalesWithOwner: true })],
      lines: [
        line({ saleId: "s1", currency: "EUR", qty: 1, amount: 10 }),
        line({ saleId: "s2", currency: "CZK", qty: 3, amount: 300 }),
      ],
    });
    expect(out.totals.byCurrency.map((r) => r.currency).sort()).toEqual(["CZK", "EUR"]);
    expect(out.totals.byCurrency.find((r) => r.currency === "EUR")?.revenue).toBe(10);
    expect(out.totals.byCurrency.find((r) => r.currency === "CZK")?.revenue).toBe(300);
  });

  it("отмена из выручки не вычитается и считается долей", () => {
    const out = aggregateProducerInsights({
      ...base,
      offers: [offer({ shareSalesWithOwner: true })],
      lines: [
        line({ saleId: "s1", amount: 20 }),
        line({ saleId: "s2", amount: 20, status: "CANCELLED" }),
      ],
    });
    expect(out.totals.receipts).toBe(1);
    expect(out.totals.cancelled).toBe(1);
    expect(out.totals.byCurrency[0].revenue).toBe(20);
    expect(out.cancelRate).toBe(50);
  });

  it("без чеков доля отмен — не ноль, а «не знаем»", () => {
    const out = aggregateProducerInsights({ ...base, offers: [offer()], lines: [] });
    expect(out.cancelRate).toBeNull();
  });

  it("диапазон цен берёт продаваемые предложения и страновые цены", () => {
    const out = aggregateProducerInsights({
      ...base,
      offers: [
        offer({ price: 10, countryPrices: [{ currency: "EUR", price: 12.5 }] }),
        offer({ offerId: "o2", companyId: "c2", companyName: "Shop Two", price: 8 }),
        // Снятое предложение обещанием не является и в диапазон не идёт.
        offer({ offerId: "o3", companyId: "c3", companyName: "Shop Three", price: 999, sellable: false }),
      ],
      lines: [],
    });
    expect(out.priceRange).toEqual([{ currency: "EUR", min: 8, max: 12.5 }]);
    expect(out.sellerCount).toBe(3);
  });

  it("одно предприятие с предложениями на модель и вариант — одна строка продавца", () => {
    const out = aggregateProducerInsights({
      ...base,
      offers: [offer({ offerId: "o1", price: 10 }), offer({ offerId: "o2", price: 12 })],
      lines: [],
    });
    expect(out.sellers).toHaveLength(1);
  });

  it("средняя оценка считается по звёздам, без отзывов — «не знаем»", () => {
    const empty = aggregateProducerInsights({ ...base, offers: [offer()], lines: [] });
    expect(empty.reviews.avg).toBeNull();
    const out = aggregateProducerInsights({
      ...base,
      offers: [offer()],
      lines: [],
      reviews: [{ companyId: "c1", count: 2, avg: 4.5 }],
      starCounts: { 4: 1, 5: 1 },
    });
    expect(out.reviews.avg).toBe(4.5);
    expect(out.reviews.count).toBe(2);
  });

  it("делящиеся продажами идут первыми", () => {
    const out = aggregateProducerInsights({
      ...base,
      offers: [
        offer({ companyId: "c1", companyName: "Quiet", price: 5 }),
        offer({ offerId: "o2", companyId: "c2", companyName: "Sharing", price: 9, shareSalesWithOwner: true }),
      ],
      lines: [],
    });
    expect(out.sellers.map((s) => s.companyId)).toEqual(["c2", "c1"]);
  });
});

describe("кто смотрит", () => {
  const viewer = { companyId: "c1", hasOffer: false, canSeeProducts: true, canSeePricing: true };

  it("хозяин паспорта — производитель", () => {
    expect(insightsActor({ publishedAt: new Date(), ownerCompanyId: "c1", createdByCompanyId: "c9" }, viewer)).toBe(
      "OWNER",
    );
  });

  it("у черновика стюард — завёдшее предприятие", () => {
    expect(insightsActor({ publishedAt: null, ownerCompanyId: null, createdByCompanyId: "c1" }, viewer)).toBe("OWNER");
  });

  it("у опубликованного бесхозного паспорта аналитики нет ни у кого", () => {
    expect(insightsActor({ publishedAt: new Date(), ownerCompanyId: null, createdByCompanyId: "c1" }, viewer)).toBeNull();
  });

  it("продавец со своим предложением видит себя", () => {
    expect(
      insightsActor({ publishedAt: new Date(), ownerCompanyId: "c9", createdByCompanyId: "c9" }, { ...viewer, hasOffer: true }),
    ).toBe("SELLER");
  });

  it("без права на паспорт хозяин аналитики не получает", () => {
    expect(
      insightsActor(
        { publishedAt: new Date(), ownerCompanyId: "c1", createdByCompanyId: "c1" },
        { ...viewer, canSeeProducts: false, canSeePricing: false },
      ),
    ).toBeNull();
  });

  it("продавцу довольно права на цену", () => {
    expect(
      insightsActor(
        { publishedAt: new Date(), ownerCompanyId: "c9", createdByCompanyId: "c9" },
        { companyId: "c1", hasOffer: true, canSeeProducts: false, canSeePricing: true },
      ),
    ).toBe("SELLER");
  });
});
