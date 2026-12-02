import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { SUPPORTED_LOCALES } from "@/lib/locales";
import { companyScreens } from "@/lib/company-screens";

/**
 * Граница подписей трёх экранов (ТЗ от 29.11.2026, § 10).
 *
 * Подписи стоят рядом на одной полосе, и две одинаковые делают нажатие
 * неоднозначным и для человека, и для прогона — ровно та болезнь, которую
 * слайс AI закрыл у кнопок карточки точки. Живой случай нашёлся сразу: по-немецки
 * «Karte» означает и карту, и карточку.
 */
describe("подписи экранов предприятия", () => {
  const read = (locale: string) =>
    JSON.parse(fs.readFileSync(path.join(process.cwd(), "messages", `${locale}.json`), "utf8")) as {
      companyScreens?: Record<string, string>;
    };

  it("у каждого экрана есть подпись во всех языках", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const strings = read(locale).companyScreens ?? {};
      for (const screen of companyScreens(true)) {
        expect(strings[screen], `${locale}: ${screen}`).toBeTruthy();
      }
    }
  });

  it("подписи не повторяются ни в одном языке", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const strings = read(locale).companyScreens ?? {};
      const labels = companyScreens(true).map((s) => strings[s]);
      expect(new Set(labels).size, `${locale}: ${labels.join(" / ")}`).toBe(labels.length);
    }
  });
});
