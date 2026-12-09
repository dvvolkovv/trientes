import { describe, expect, it } from "vitest";
import { lotCheck, normalizeLotQuery } from "@/lib/products/lot-check";
import { gs1DigitalLink, gs1LotLink, parseGs1Path } from "@/lib/public-api/gs1";

/**
 * Метка на упаковке (слайс FA, ТЗ WPP 13А.1). Границы здесь две: код из чужой строки и
 * ответ про партию — «не знаем» никогда не должно читаться как «всё в порядке».
 */

const NOW = new Date("2026-12-09T12:00:00.000Z");
const RECALL = {
  mode: "WITHDRAW" as const,
  scope: "BATCHES" as const,
  codes: ["L-BAD", "L-2411"],
  reason: "стекло в партии",
  instruction: "вернуть в магазин",
};

describe("нормализация кода из адреса", () => {
  it("обрезает пробелы и схлопывает внутренние", () => {
    expect(normalizeLotQuery("  L-01   A ")).toBe("L-01 A");
  });

  it("массив из адреса читается первым значением", () => {
    expect(normalizeLotQuery(["L-7", "L-8"])).toBe("L-7");
  });

  it("пустое, слишком длинное и не строка — не код", () => {
    expect(normalizeLotQuery("   ")).toBeNull();
    expect(normalizeLotQuery("x".repeat(41))).toBeNull();
    expect(normalizeLotQuery(undefined)).toBeNull();
    expect(normalizeLotQuery(42)).toBeNull();
  });

  it("управляющие знаки отвергаются целиком", () => {
    expect(normalizeLotQuery("L\u0001-1")).toBeNull();
  });
});

describe("ответ про партию", () => {
  it("названный код — отозвана, с причиной и инструкцией", () => {
    const v = lotCheck({ code: "l-bad", lots: [{ expiresAt: null }], recall: RECALL, now: NOW });
    expect(v.recalled).toBe(true);
    expect(v.otherRecall).toBe(false);
    expect(v.recall?.instruction).toBe("вернуть в магазин");
  });

  it("другой код при живом отзыве — не отозвана, но человек слышит про отзыв", () => {
    const v = lotCheck({ code: "L-GOOD", lots: [{ expiresAt: null }], recall: RECALL, now: NOW });
    expect(v.recalled).toBe(false);
    expect(v.otherRecall).toBe(true);
    expect(v.recall).toBeNull();
  });

  it("отзыв всех выпусков накрывает любую партию", () => {
    const v = lotCheck({
      code: "L-WHATEVER",
      lots: [],
      recall: { ...RECALL, scope: "ALL", codes: [] },
      now: NOW,
    });
    expect(v.recalled).toBe(true);
  });

  it("без отзыва обе пометки пусты", () => {
    const v = lotCheck({ code: "L-1", lots: [{ expiresAt: null }], recall: null, now: NOW });
    expect(v.recalled).toBe(false);
    expect(v.otherRecall).toBe(false);
  });

  it("строк нет — «не знаем», а не «всё в порядке»", () => {
    const v = lotCheck({ code: "L-1", lots: [], recall: null, now: NOW });
    expect(v.known).toBe(false);
    expect(v.expiry.kind).toBe("unknown");
  });

  it("один срок в будущем — живой, в прошлом — истёк", () => {
    const live = lotCheck({
      code: "L-1",
      lots: [{ expiresAt: new Date("2027-01-01T00:00:00.000Z") }],
      recall: null,
      now: NOW,
    });
    expect(live.expiry).toEqual({ kind: "live", date: new Date("2027-01-01T00:00:00.000Z") });
    const dead = lotCheck({
      code: "L-1",
      lots: [{ expiresAt: new Date("2026-12-01T00:00:00.000Z") }],
      recall: null,
      now: NOW,
    });
    expect(dead.expiry.kind).toBe("expired");
  });

  it("один и тот же срок у двух продавцов — это один срок", () => {
    const d = new Date("2027-03-01T00:00:00.000Z");
    const v = lotCheck({ code: "L-1", lots: [{ expiresAt: d }, { expiresAt: new Date(d) }], recall: null, now: NOW });
    expect(v.expiry.kind).toBe("live");
  });

  it("разные сроки и смесь «срок / без срока» — к упаковке, а не к нашему экрану", () => {
    const mixed = lotCheck({
      code: "L-1",
      lots: [{ expiresAt: new Date("2027-01-01T00:00:00.000Z") }, { expiresAt: new Date("2027-02-01T00:00:00.000Z") }],
      recall: null,
      now: NOW,
    });
    expect(mixed.expiry.kind).toBe("mixed");
    const half = lotCheck({
      code: "L-1",
      lots: [{ expiresAt: new Date("2027-01-01T00:00:00.000Z") }, { expiresAt: null }],
      recall: null,
      now: NOW,
    });
    expect(half.expiry.kind).toBe("mixed");
  });

  it("строки есть, сроков нет — бессрочная партия", () => {
    const v = lotCheck({ code: "L-1", lots: [{ expiresAt: null }, { expiresAt: null }], recall: null, now: NOW });
    expect(v.expiry.kind).toBe("none");
  });
});

describe("адрес метки", () => {
  it("хвост партии разбирается и собирается одним и тем же кодом", () => {
    const url = gs1LotLink("https://trientes.org", "4006381333931", "L-2411");
    expect(url).toBe("https://trientes.org/01/4006381333931/10/L-2411");
    const link = parseGs1Path(["4006381333931", "10", "L-2411"]);
    expect(link?.qualifiers["10"]).toBe("L-2411");
  });

  it("код со знаками адреса переживает круг", () => {
    const url = gs1LotLink("https://trientes.org", "4006381333931", "L/24 #1")!;
    const tail = url.split("/01/4006381333931/")[1].split("/");
    const link = parseGs1Path(["4006381333931", tail[0], tail[1]]);
    expect(link?.qualifiers["10"]).toBe("L/24 #1");
  });

  it("без штрихкода GS1-линка нет: стандарт стоит на нём", () => {
    expect(gs1LotLink("https://trientes.org", null, "L-1")).toBeNull();
    expect(gs1DigitalLink("https://trientes.org", null)).toBeNull();
  });

  it("пустой код партии ссылкой не становится", () => {
    expect(gs1LotLink("https://trientes.org", "4006381333931", "   ")).toBeNull();
  });
});
