import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { acquiringFeePercent, FEE_PPM_MAX, parseAcquiringTerms } from "@/lib/pay-link/terms";

/**
 * Доля службы оплаты (слайс IB): число приходит из ответа службы, а не из текста.
 *
 * До правки «сервис удерживает 1%» стояло словом на тринадцати языках, а `fee_ppm`
 * читался и не показывался нигде. Сторож держит обе половины: расчёт и то, что число не
 * вернётся в строки перевода.
 */
describe("доля службы в процентах", () => {
  it("переводит миллионные доли в проценты", () => {
    expect(acquiringFeePercent(10_000)).toBe(1);
    expect(acquiringFeePercent(2_500)).toBe(0.25);
    expect(acquiringFeePercent(15_000)).toBe(1.5);
    expect(acquiringFeePercent(0)).toBe(0);
  });

  it("не знаем — значит null, а не ноль", () => {
    expect(acquiringFeePercent(null)).toBeNull();
    expect(acquiringFeePercent(Number.NaN)).toBeNull();
  });

  it("нелепое значение ответом не считается", () => {
    expect(acquiringFeePercent(-1)).toBeNull();
    expect(acquiringFeePercent(FEE_PPM_MAX + 1)).toBeNull();
  });

  it("читается из живой формы ответа службы", () => {
    const terms = parseAcquiringTerms({
      fee_ppm: 10_000,
      coins: [{ coin: 0, symbol: "BTC", network: "bitcoin", signs: false }],
    });
    expect(terms).not.toBeNull();
    expect(acquiringFeePercent(terms!.feePpm)).toBe(1);
  });
});

describe("процент не вписан в слова", () => {
  const locales = readdirSync("messages").filter((f) => f.endsWith(".json"));

  it("строка о доле несёт плейсхолдер, а не число", () => {
    for (const file of locales) {
      const m = JSON.parse(readFileSync(`messages/${file}`, "utf8")) as Record<string, any>;
      for (const ns of ["personalPay", "payLink"] as const) {
        const fee = m[ns]?.fee;
        if (typeof fee !== "string") continue;
        expect(fee, `${file} ${ns}.fee`).toContain("{percent}");
        expect(fee, `${file} ${ns}.fee`).not.toMatch(/\d\s?%/);
      }
    }
  });

  it("подзаголовки о доле молчат", () => {
    for (const file of locales) {
      const m = JSON.parse(readFileSync(`messages/${file}`, "utf8")) as Record<string, any>;
      for (const ns of ["personalPay", "payLink"] as const) {
        const subtitle = m[ns]?.subtitle;
        if (typeof subtitle !== "string") continue;
        expect(subtitle, `${file} ${ns}.subtitle`).not.toMatch(/\d\s?%/);
      }
    }
  });
});
