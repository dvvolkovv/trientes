import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import IntlMessageFormat from "intl-messageformat";
import { SUPPORTED_LOCALES } from "@/lib/locales";

/**
 * Строки с ICU-множественным — первые в проекте (прежде его избегали: прогон
 * переводов такую строку не берёт и оставляет английской, см. находки BD, BQ,
 * BX). Поэтому у них своя граница: строка обязана **разбираться** на своём
 * языке, а не только нести нужные имена аргументов. Сломанная форма иначе
 * падает в браузере ровно там, где человек читает число.
 */
const ICU_KEYS = ["line", "hover", "total", "totalPartial", "last30"] as const;

const ARGS = {
  amount: "16 034,12",
  symbol: "TAL",
  count: 41,
  ours: "7 967,50",
  oursCount: 3,
  /** Итоги подписаны датой, с которой служба знает цепь. */
  date: "7 мар. 2024 г.",
};

function block(locale: string): Record<string, string> {
  const file = path.join(process.cwd(), "messages", `${locale}.json`);
  const raw = JSON.parse(readFileSync(file, "utf8")) as {
    coinCard: { talerNetwork: Record<string, string> };
  };
  return raw.coinCard.talerNetwork;
}

describe("строки переводов сети Taler", () => {
  for (const locale of SUPPORTED_LOCALES) {
    it(`${locale}: ICU разбирается и подставляет числа`, () => {
      const strings = block(locale);
      for (const key of ICU_KEYS) {
        const text = new IntlMessageFormat(strings[key], locale).format(ARGS);
        expect(typeof text).toBe("string");
        expect(String(text).length).toBeGreaterThan(10);
        // Число переводов подставлено, а не потеряно в ветвях.
        expect(String(text)).toContain("41");
      }
    });

    it(`${locale}: есть все подписи блока`, () => {
      const strings = block(locale);
      for (const key of [
        "title",
        "note",
        "bigDays",
        "noDay",
        "chartTitle",
        "byDay",
        "byHour",
        "legendTotal",
        "legendOurs",
        "windowDays",
        "windowHours",
        "asOf",
        "backfill",
      ]) {
        expect(strings[key]?.trim().length ?? 0).toBeGreaterThan(1);
      }
    });
  }

  /**
   * Прогон переводов строку с ICU-множественным **не берёт** и оставляет
   * английской — это находки BD, BQ, BX и GE, и 15.12 оно повторилось в
   * одиннадцати языках разом. Поэтому граница: итоговые строки обязаны
   * отличаться от английских, иначе карточка выходит на сайт по-английски.
   */
  it("итоговые строки переведены, а не оставлены английскими", () => {
    const en = block("en");
    for (const locale of SUPPORTED_LOCALES) {
      if (locale === "en") continue;
      for (const key of ICU_KEYS) {
        expect(block(locale)[key], `${locale}.${key}`).not.toBe(en[key]);
      }
    }
  });

  /** Тест 8 задания: склонения ru по числу — в каждой строке с числом переводов. */
  it("ru: 1 перевод, 2 перевода, 5 переводов, 11 переводов, 21 перевод, 10 115 переводов", () => {
    for (const key of ICU_KEYS) {
      const line = new IntlMessageFormat(block("ru")[key], "ru");
      const say = (count: number) =>
        String(line.format({ ...ARGS, count })).replace(/[\u00a0\u202f]/g, " ");
      expect(say(1)).toContain("1 перевод)");
      expect(say(2)).toContain("2 перевода)");
      expect(say(5)).toContain("5 переводов)");
      expect(say(11)).toContain("11 переводов)");
      expect(say(21)).toContain("21 перевод)");
      // Живое число карточки: 10 135 переводов за всю историю.
      expect(say(10115)).toContain("10 115 переводов)");
    }
  });

  /**
   * Итоги подписаны тремя разными словами, и каждое своим: «за всё время»,
   * «с <дата>» у недогруженной истории и «за 30 суток». Одна фраза на три
   * случая читалась бы как ошибка счёта.
   */
  it("три итоговые строки у каждого языка различаются между собой", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const strings = block(locale);
      const texts = ICU_KEYS.map((k) => String(new IntlMessageFormat(strings[k], locale).format(ARGS)));
      expect(new Set(texts).size).toBe(ICU_KEYS.length);
    }
  });

  /** Сноска задания обязана объяснять, почему объём сети больше суммы переносов. */
  it("ru и en: сноска называет два перевода моста", () => {
    expect(block("ru").note).toMatch(/два перевода/i);
    expect(block("en").note).toMatch(/two Taler transfers/i);
  });
});
