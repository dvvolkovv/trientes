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
const ICU_KEYS = ["line", "hover"] as const;

const ARGS = {
  amount: "16 034,12",
  symbol: "TAL",
  count: 41,
  ours: "7 967,50",
  oursCount: 3,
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

  /** Тест 8 задания: склонения ru по числу. */
  it("ru: 1 перевод, 2 перевода, 5 переводов, 11 переводов, 21 перевод", () => {
    const line = new IntlMessageFormat(block("ru").line, "ru");
    const say = (count: number) => String(line.format({ ...ARGS, count }));
    expect(say(1)).toContain("1 перевод)");
    expect(say(2)).toContain("2 перевода)");
    expect(say(5)).toContain("5 переводов)");
    expect(say(11)).toContain("11 переводов)");
    expect(say(21)).toContain("21 перевод)");
  });

  /** Сноска задания обязана объяснять, почему объём сети больше суммы переносов. */
  it("ru и en: сноска называет два перевода моста", () => {
    expect(block("ru").note).toMatch(/два перевода/i);
    expect(block("en").note).toMatch(/two Taler transfers/i);
  });
});
