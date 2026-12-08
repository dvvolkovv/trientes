import { describe, expect, it } from "vitest";
import {
  SALE_MAX_DAYS,
  applySale,
  isStaleStock,
  parseSale,
  saleAppliesHere,
  saleState,
  type SalePromoRow,
} from "@/lib/promos/offer-sale";
import { saleLimits } from "@/lib/policies/settings";

const NOW = new Date("2026-12-08T12:00:00.000Z");
const NO_LIMITS = saleLimits(null);

function input(over: Partial<Parameters<typeof parseSale>[0]> = {}) {
  return { discountPercent: "20", cashbackPercent: "", endsAt: "2026-12-20", ...over };
}

function row(over: Partial<SalePromoRow> = {}): SalePromoRow {
  return {
    id: "p1",
    discountPercent: 20,
    cashbackPercent: null,
    bulkDeal: false,
    urgent: false,
    note: null,
    warehouseId: null,
    startsAt: new Date("2026-12-08T00:00:00.000Z"),
    endsAt: new Date("2026-12-20T23:59:59.999Z"),
    stoppedAt: null,
    ...over,
  };
}

describe("parseSale", () => {
  it("принимает скидку и срок, названный день входит в срок целиком", () => {
    const got = parseSale(input(), NO_LIMITS, NOW);
    expect(got.ok).toBe(true);
    if (!got.ok) return;
    expect(got.value.discountPercent).toBe(20);
    expect(got.value.endsAt.toISOString()).toBe("2026-12-20T23:59:59.999Z");
  });

  it("акция без скидки и без кэшбэка ничего не обещает", () => {
    const got = parseSale(input({ discountPercent: "", cashbackPercent: "" }), NO_LIMITS, NOW);
    expect(got).toEqual({ ok: false, reason: "promo_empty" });
  });

  it("скидка выше предела производителя отвергается с числом предела", () => {
    const limits = saleLimits({ saleDiscountMax: 15 });
    const got = parseSale(input({ discountPercent: "20" }), limits, NOW);
    expect(got.ok).toBe(false);
    if (got.ok) return;
    expect(got.reason).toBe("discount_over_limit");
    expect(got.limit).toBe(15);
    // В пределах — проходит сразу, без согласования.
    expect(parseSale(input({ discountPercent: "15" }), limits, NOW).ok).toBe(true);
  });

  it("повышенный кэшбэк проверяется теми же пределами, что ставка предложения", () => {
    const forbidden = saleLimits({ cashbackAllowed: false });
    expect(parseSale(input({ discountPercent: "", cashbackPercent: "7" }), forbidden, NOW)).toMatchObject({
      ok: false,
      reason: "cashback_forbidden",
    });
    const range = saleLimits({ cashbackMin: 1, cashbackMax: 5 });
    expect(parseSale(input({ discountPercent: "", cashbackPercent: "9" }), range, NOW)).toMatchObject({
      ok: false,
      reason: "cashback_out_of_range",
      limit: 5,
    });
    expect(parseSale(input({ discountPercent: "", cashbackPercent: "5" }), range, NOW).ok).toBe(true);
  });

  it("срок обязателен, прошедший и слишком длинный отвергаются", () => {
    expect(parseSale(input({ endsAt: "" }), NO_LIMITS, NOW)).toMatchObject({ reason: "window_invalid" });
    expect(parseSale(input({ endsAt: "2026-12-01" }), NO_LIMITS, NOW)).toMatchObject({ reason: "window_past" });
    const far = new Date(NOW.getTime() + (SALE_MAX_DAYS + 10) * 86_400_000).toISOString().slice(0, 10);
    expect(parseSale(input({ endsAt: far }), NO_LIMITS, NOW)).toMatchObject({ reason: "window_too_long" });
  });

  it("ссылка в подписи покупателю не принимается", () => {
    expect(parseSale(input({ note: "скидка на example.com" }), NO_LIMITS, NOW)).toMatchObject({
      reason: "note_has_link",
    });
    expect(parseSale(input({ note: "партия со сроком до 15.12" }), NO_LIMITS, NOW).ok).toBe(true);
  });

  it("негодные числа отвергаются вслух, а не обнуляются", () => {
    expect(parseSale(input({ discountPercent: "500" }), NO_LIMITS, NOW)).toMatchObject({ reason: "discount_invalid" });
    expect(parseSale(input({ discountPercent: "", cashbackPercent: "0" }), NO_LIMITS, NOW)).toMatchObject({
      reason: "cashback_invalid",
    });
  });
});

describe("saleState", () => {
  it("истёкшая гаснет сама, остановленная остаётся историей", () => {
    expect(saleState(row(), NOW)).toBe("running");
    expect(saleState(row(), new Date("2026-12-21T00:00:01.000Z"))).toBe("finished");
    expect(saleState(row({ stoppedAt: NOW }), NOW)).toBe("stopped");
  });
});

describe("saleAppliesHere", () => {
  it("без привязки действует везде", () => {
    expect(saleAppliesHere(row(), "w1")).toBe(true);
    expect(saleAppliesHere(row(), undefined)).toBe(true);
  });

  it("привязка к складу сужает цену, но витрина её показывает", () => {
    const bound = row({ warehouseId: "w1" });
    expect(saleAppliesHere(bound, "w1")).toBe(true);
    expect(saleAppliesHere(bound, "w2")).toBe(false);
    // Место не названо — витрина и карточка товара: акция у продавца есть.
    expect(saleAppliesHere(bound, undefined)).toBe(true);
  });
});

describe("applySale", () => {
  it("скидка считается от действующей цены, прежняя остаётся рядом", () => {
    const got = applySale({ price: 12.5, cashbackPercent: 3, promo: row(), at: NOW });
    expect(got).toEqual({ price: 10, priceBefore: 12.5, cashbackPercent: 3, discountPercent: 20, applied: true });
  });

  it("акция только с кэшбэком цену не трогает", () => {
    const got = applySale({
      price: 20,
      cashbackPercent: 3,
      promo: row({ discountPercent: null, cashbackPercent: 10 }),
      at: NOW,
    });
    expect(got).toMatchObject({ price: 20, cashbackPercent: 10, discountPercent: null, applied: true });
  });

  it("истёкшая, остановленная и чужая полка цену не меняют", () => {
    const base = { price: 20, cashbackPercent: 3, at: NOW };
    expect(applySale({ ...base, promo: row({ stoppedAt: NOW }) }).applied).toBe(false);
    expect(applySale({ ...base, promo: row(), at: new Date("2027-01-01T00:00:00.000Z") }).applied).toBe(false);
    expect(applySale({ ...base, promo: row({ warehouseId: "w1" }), warehouseId: "w2" }).price).toBe(20);
    expect(applySale({ ...base, promo: null }).applied).toBe(false);
  });
});

describe("isStaleStock", () => {
  it("залежалось — это остаток, который не двигается", () => {
    expect(isStaleStock({ inStock: true, lastSaleAt: null }, NOW)).toBe(true);
    expect(isStaleStock({ inStock: true, lastSaleAt: new Date("2026-10-01T00:00:00.000Z") }, NOW)).toBe(true);
    expect(isStaleStock({ inStock: true, lastSaleAt: new Date("2026-12-01T00:00:00.000Z") }, NOW)).toBe(false);
    // Нет остатка — нечего распродавать: подсказка молчит.
    expect(isStaleStock({ inStock: false, lastSaleAt: null }, NOW)).toBe(false);
  });
});

describe("слова отказов", () => {
  it("у каждого кода отказа есть строка во всех языках, и лишних строк нет", async () => {
    const { SALE_REASONS } = await import("@/lib/promos/offer-sale");
    const { readdirSync, readFileSync } = await import("node:fs");
    const files = readdirSync("messages").filter((f) => f.endsWith(".json"));
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const dict = JSON.parse(readFileSync(`messages/${file}`, "utf8"));
      const errors = dict?.cabinetProducts?.sale?.error;
      // Английский — база словаря; остальные языки загрузчик подмешивает им, поэтому
      // требовать полноты можно только от базы, а у прочих — отсутствия лишнего.
      if (file === "en.json") {
        for (const reason of SALE_REASONS) expect(Object.keys(errors ?? {})).toContain(reason);
      }
      // `failed` — не код причины, а слова на случай сбоя связи: он в списке причин не
      // живёт и жить не должен.
      for (const key of Object.keys(errors ?? {})) {
        if (key === "failed") continue;
        expect(SALE_REASONS as readonly string[]).toContain(key);
      }
    }
  });
});
