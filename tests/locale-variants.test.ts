/**
 * Варианты языка: основа плюс отличия (`scripts/i18n/variants.ts`).
 *
 * Граница держит три вещи: собранный словарь варианта совпадает со сборкой из основы
 * и отличий (правка руками в `messages/es-MX.json` иначе тихо переписалась бы следующей
 * сборкой), каждая строка основы просмотрена с её нынешней редакции (правка основы без
 * нового просмотра — региональная правка старого текста), и отличие не теряет
 * плейсхолдеров основы.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  LOCALE_BASE, SUPPORTED_LOCALES, contentLocale, isVariantLocale, localeChain, localeRoot,
  type Locale,
} from "@/lib/locales";
import {
  baseOf, buildVariantTree, flat, readDiff, readMessages, readReviewed, serialize, unreviewed,
  variantsInBuildOrder,
} from "../scripts/i18n/variants";

const placeholders = (s: string) => (s.match(/\{[^}]+\}/g) ?? []).sort().join("|");

describe("цепочки вариантов", () => {
  it("основа варианта — поддерживаемая локаль, корень — язык с полным переводом", () => {
    for (const [v, b] of Object.entries(LOCALE_BASE)) {
      expect(SUPPORTED_LOCALES).toContain(v);
      expect(SUPPORTED_LOCALES).toContain(b);
      expect(isVariantLocale(localeRoot(v))).toBe(false);
    }
    expect(localeChain("es-MX")).toEqual(["es-MX", "es-419", "es"]);
    expect(localeRoot("pt-PT")).toBe("pt-BR");
    expect(localeRoot("ru")).toBe("ru");
  });

  it("основа собирается раньше варианта", () => {
    const order = variantsInBuildOrder();
    expect(order.indexOf("es-419")).toBeLessThan(order.indexOf("es-MX"));
  });

  it("испанские варианты читают прозу общего испанского, португальский — свою", () => {
    expect(contentLocale("es-MX")).toBe("es");
    expect(contentLocale("es-419")).toBe("es");
    expect(contentLocale("pt-PT")).toBe("pt-PT");
    expect(contentLocale("ru")).toBe("ru");
  });
});

describe.each(variantsInBuildOrder())("вариант %s", (variant: Locale) => {
  it("собранный словарь совпадает со сборкой из основы и отличий", () => {
    const shipped = readFileSync(`messages/${variant}.json`, "utf8");
    expect(shipped).toBe(serialize(buildVariantTree(variant)));
  });

  it("каждая строка основы просмотрена с её нынешней редакции", () => {
    const base = Object.fromEntries(flat(readMessages(baseOf(variant))));
    const left = unreviewed(base, readReviewed(variant));
    expect(left.slice(0, 20), `запустите: npx tsx scripts/translate-messages.ts ${variant}`).toEqual([]);
  });

  it("отличие стоит на ключе основы и не теряет плейсхолдеров", () => {
    const base = Object.fromEntries(flat(readMessages(baseOf(variant))));
    const bad: string[] = [];
    for (const [k, v] of Object.entries(readDiff(variant))) {
      if (base[k] === undefined || placeholders(v) !== placeholders(base[k])) bad.push(k);
    }
    expect(bad).toEqual([]);
  });
});
