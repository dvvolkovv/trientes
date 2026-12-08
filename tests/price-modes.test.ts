import { describe, expect, it } from "vitest";
import {
  PRICE_MODES,
  allowsBuyerPrice,
  allowsNegotiation,
  belowMinPrice,
  canAskPrice,
  hasPublicPrice,
  lowestPrice,
  parsePriceMode,
  priceView,
  replyDeadline,
  replyOverdue,
  tierPrice,
  usesTiers,
} from "@/lib/products/price-modes";
import { validateSale } from "@/lib/sales/rules";
import en from "../messages/en.json";

const empty = { mode: "FIXED", tiers: [], minPrice: "", replyHours: "", fromQty: "" };

describe("режимы цены (ТЗ WPP 19.1, слайс ER)", () => {
  it("у каждого режима есть название, подсказка и объяснение во всех языках", () => {
    // Ключ без слов выходит на экран ключом — болезнь DG и DJ. Границу держим тестом.
    const mode = (en as Record<string, any>).offers.mode as Record<string, any>;
    for (const m of PRICE_MODES) {
      expect(mode[m]?.name, `${m}.name`).toBeTruthy();
      expect(mode[m]?.hint, `${m}.hint`).toBeTruthy();
      expect(mode[m]?.note, `${m}.note`).toBeTruthy();
    }
  });

  it("публичная цена есть только у фиксированной, ступеней и смешанной", () => {
    expect(hasPublicPrice("FIXED")).toBe(true);
    expect(hasPublicPrice("TIERED")).toBe(true);
    expect(hasPublicPrice("MIXED")).toBe(true);
    expect(hasPublicPrice("NEGOTIABLE")).toBe(false);
    expect(hasPublicPrice("ON_REQUEST")).toBe(false);
  });

  it("цену покупатель называет при договорной и смешанной, но не «по запросу»", () => {
    // «По запросу» означает, что расчёт присылает продавец (ТЗ): поле цены покупателю
    // не показывается вовсе, иначе это кнопка, за которой отказ (правило BI).
    expect(allowsBuyerPrice("NEGOTIABLE")).toBe(true);
    expect(allowsBuyerPrice("MIXED")).toBe(true);
    expect(allowsBuyerPrice("ON_REQUEST")).toBe(false);
    expect(allowsNegotiation("ON_REQUEST")).toBe(true);
    expect(allowsNegotiation("TIERED")).toBe(false);
    expect(usesTiers("MIXED")).toBe(true);
  });

  it("смешанный режим торгуется только от названного объёма", () => {
    const offer = { priceMode: "MIXED" as const, negotiateFromQty: 100 };
    expect(canAskPrice(offer, 100)).toBe(true);
    expect(canAskPrice(offer, 250)).toBe(true);
    expect(canAskPrice(offer, 99)).toBe(false);
    expect(canAskPrice(offer, null)).toBe(false);
    expect(canAskPrice({ priceMode: "FIXED", negotiateFromQty: null }, 1000)).toBe(false);
    expect(canAskPrice({ priceMode: "NEGOTIABLE", negotiateFromQty: null }, null)).toBe(true);
  });

  it("выбирается самая большая подходящая ступень, а не самая дешёвая", () => {
    // Ступень от объёма и есть обещание «возьмёшь больше — дешевле»: выбор по
    // дешевизне отдал бы оптовую цену за одну штуку.
    const offer = {
      price: 10,
      priceMode: "TIERED" as const,
      priceTiers: [
        { minQty: 10, price: 9, discountPercent: null },
        { minQty: 100, price: null, discountPercent: 20 },
      ],
    };
    expect(tierPrice(offer, 1)).toEqual({ price: 10, minQty: null, discountPercent: null });
    expect(tierPrice(offer, 10)).toEqual({ price: 9, minQty: 10, discountPercent: null });
    expect(tierPrice(offer, 99)).toEqual({ price: 9, minQty: 10, discountPercent: null });
    expect(tierPrice(offer, 100)).toEqual({ price: 8, minQty: 100, discountPercent: 20 });
    // Процент считается от **базовой** цены: цепочки у ступеней нет, одно количество —
    // одна ступень.
    expect(lowestPrice(offer)).toBe(8);
  });

  it("ступени у режима без ступеней не действуют", () => {
    const offer = {
      price: 10,
      priceMode: "FIXED" as const,
      priceTiers: [{ minQty: 1, price: 1, discountPercent: null }],
    };
    expect(tierPrice(offer, 1000).price).toBe(10);
    expect(lowestPrice(offer)).toBe(10);
  });

  it("покупателю показывается то, что есть: число, «от», слова", () => {
    expect(priceView({ price: 10, priceMode: "FIXED" })).toEqual({ kind: "amount", price: 10 });
    expect(priceView({ price: 10, priceMode: "NEGOTIABLE" })).toEqual({ kind: "negotiable" });
    expect(priceView({ price: 10, priceMode: "ON_REQUEST" })).toEqual({ kind: "on_request" });
    expect(
      priceView({ price: 10, priceMode: "TIERED", priceTiers: [{ minQty: 5, price: 8, discountPercent: null }] }),
    ).toEqual({ kind: "from", price: 8 });
    // Ступень дороже базовой «от» не делает: «от 10» при цене 10 ничего не сообщает.
    expect(
      priceView({ price: 10, priceMode: "TIERED", priceTiers: [{ minQty: 5, price: 12, discountPercent: null }] }),
    ).toEqual({ kind: "amount", price: 10 });
  });

  it("разбор отвергает лишние поля вслух, а не обрезает молча", () => {
    const tiers = [{ minQty: "10", price: "9", discountPercent: "" }];
    expect(parsePriceMode({ ...empty, mode: "NEGOTIABLE", tiers })).toEqual({
      ok: false,
      reason: "tiers_unexpected",
    });
    expect(parsePriceMode({ ...empty, mode: "TIERED" })).toEqual({ ok: false, reason: "tiers_required" });
    expect(parsePriceMode({ ...empty, minPrice: "5" })).toEqual({ ok: false, reason: "min_price_invalid" });
    expect(parsePriceMode({ ...empty, replyHours: "24" })).toEqual({ ok: false, reason: "reply_hours_invalid" });
    expect(parsePriceMode({ ...empty, fromQty: "10" })).toEqual({ ok: false, reason: "from_qty_unexpected" });
    expect(parsePriceMode({ ...empty, mode: "MIXED" })).toEqual({ ok: false, reason: "from_qty_invalid" });
  });

  it("ступень берёт либо цену, либо процент, и пороги не повторяются", () => {
    const row = (minQty: string, price: string, discountPercent: string) => ({ minQty, price, discountPercent });
    expect(parsePriceMode({ ...empty, mode: "TIERED", tiers: [row("10", "9", "5")] })).toEqual({
      ok: false,
      reason: "tier_amount_conflict",
    });
    expect(parsePriceMode({ ...empty, mode: "TIERED", tiers: [row("10", "", "")] })).toEqual({
      ok: false,
      reason: "tier_amount_required",
    });
    expect(parsePriceMode({ ...empty, mode: "TIERED", tiers: [row("0", "9", "")] })).toEqual({
      ok: false,
      reason: "tier_qty_invalid",
    });
    expect(
      parsePriceMode({ ...empty, mode: "TIERED", tiers: [row("10", "9", ""), row("10", "8", "")] }),
    ).toEqual({ ok: false, reason: "tier_duplicate" });
    expect(parsePriceMode({ ...empty, mode: "TIERED", tiers: [row("10", "", "95")] })).toEqual({
      ok: false,
      reason: "tier_discount_invalid",
    });
    const ok = parsePriceMode({
      ...empty,
      mode: "TIERED",
      tiers: [row("100", "", "20"), row("10", "9.50", "")],
    });
    expect(ok.ok).toBe(true);
    // Ступени возвращаются по возрастанию порога — так их читают и так показывают.
    if (ok.ok) expect(ok.value.tiers.map((t) => t.minQty)).toEqual([10, 100]);
  });

  it("минимум продавца отвергает цену ниже себя и не трогает пустую", () => {
    expect(belowMinPrice({ negotiateMinPrice: 5 }, 4.99)).toBe(true);
    expect(belowMinPrice({ negotiateMinPrice: 5 }, 5)).toBe(false);
    expect(belowMinPrice({ negotiateMinPrice: 5 }, null)).toBe(false);
    expect(belowMinPrice({ negotiateMinPrice: null }, 0.01)).toBe(false);
  });

  it("срок ответа считается от просьбы и просрочка видна, но ничего не закрывает", () => {
    const at = new Date("2026-12-08T10:00:00.000Z");
    expect(replyDeadline(null, at)).toBeNull();
    expect(replyDeadline(24, at)?.toISOString()).toBe("2026-12-09T10:00:00.000Z");
    expect(replyOverdue(new Date("2026-12-08T09:59:00.000Z"), at)).toBe(true);
    expect(replyOverdue(new Date("2026-12-08T10:01:00.000Z"), at)).toBe(false);
    expect(replyOverdue(null, at)).toBe(false);
  });
});

describe("касса и режимы цены", () => {
  const base = {
    productId: "p1",
    name: "Чай",
    unit: "pcs",
    currency: "EUR",
    listPrice: 10,
    cashbackPercent: null,
  };
  const input = (qty: string, price = "") => ({
    lines: [{ productId: "p1", qty, price }],
    payment: "CASH",
    payCoin: null,
    payRate: null,
    payCoinAmount: null,
    hasShelf: true,
  });

  it("чек печатает цену ступени, и она же потолок строки", () => {
    const offers = [
      {
        ...base,
        priceMode: "TIERED",
        priceTiers: [{ minQty: 100, price: 8, discountPercent: null }],
      },
    ];
    const one = validateSale(input("1"), { offers, salesToday: 0 });
    expect(one.ok && one.value.lines[0].listPrice).toBe(10);
    const many = validateSale(input("100"), { offers, salesToday: 0 });
    expect(many.ok && many.value.lines[0].listPrice).toBe(8);
    expect(many.ok && many.value.totals.total).toBe(800);
    // Выше ступени поднять цену нельзя: витрина — обещание покупателю.
    expect(validateSale(input("100", "9"), { offers, salesToday: 0 })).toEqual({
      ok: false,
      reason: "price_above_list",
    });
  });

  it("у договорной цены потолка нет, а цена в строке обязательна", () => {
    const offers = [{ ...base, priceMode: "NEGOTIABLE" }];
    expect(validateSale(input("1"), { offers, salesToday: 0 })).toEqual({ ok: false, reason: "price_required" });
    const sold = validateSale(input("1", "25"), { offers, salesToday: 0 });
    expect(sold.ok && sold.value.lines[0].price).toBe(25);
    expect(sold.ok && sold.value.totals.discount).toBe(0);
  });
});
