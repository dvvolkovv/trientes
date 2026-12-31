import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { DEX_LANGS, dexHref, dexLang, dexUrlWithLang } from "@/lib/dex-link";
import { SUPPORTED_LOCALES } from "@/lib/locales";

describe("dexHref", () => {
  it("передаёт обмену язык сайта как есть — у него те же локали", () => {
    expect(dexHref("ru")).toBe("/exchange/?lang=ru#/swap");
    expect(dexHref("ja")).toBe("/exchange/?lang=ja#/swap");
    expect(dexHref("zh-CN")).toBe("/exchange/?lang=zh-CN#/swap");
    for (const locale of SUPPORTED_LOCALES) {
      expect(dexHref(locale)).toBe(`/exchange/?lang=${dexLang(locale)}#/swap`);
    }
  });

  it("вариант языка уходит обмену своим корнем — вариантов у обмена нет", () => {
    expect(dexHref("es-MX")).toBe("/exchange/?lang=es#/swap");
    expect(dexHref("pt-PT")).toBe("/exchange/?lang=pt-BR#/swap");
  });

  it("незнакомую локаль в адрес не пишет — обмен сам выберет язык", () => {
    for (const junk of ["", "xx", "en-US", "zh", "ru;en"]) {
      expect(dexHref(junk)).toBe("/exchange/#/swap");
    }
  });
});

describe("dexUrlWithLang", () => {
  it("вставляет язык сайта в сохранённый адрес пары, не теряя хеш-путь", () => {
    expect(dexUrlWithLang("https://trientes.org/exchange/#/swap/USDT-TAL", "ja")).toBe(
      "https://trientes.org/exchange/?lang=ja#/swap/USDT-TAL",
    );
    expect(dexUrlWithLang("https://trientes.org/exchange/", "zh-CN")).toBe(
      "https://trientes.org/exchange/?lang=zh-CN",
    );
  });

  it("не трогает адрес при незнакомой локали и при чужом адресе", () => {
    const url = "https://trientes.org/exchange/#/swap/USDT-TAL";
    expect(dexUrlWithLang(url, "xx")).toBe(url);
    const foreign = "https://crypto.com/exchange/document/fees-limits";
    expect(dexUrlWithLang(foreign, "ja")).toBe(foreign);
  });

  it("заменяет уже стоящий язык, а остальные параметры оставляет", () => {
    expect(dexUrlWithLang("https://trientes.org/exchange/?lang=ru&ref=card#/swap", "de")).toBe(
      "https://trientes.org/exchange/?lang=de&ref=card#/swap",
    );
  });
});

describe("язык, которого у обмена нет", () => {
  it("арабский и иврит уходят английским, а не молча русским умолчанием обмена", () => {
    expect(dexHref("ar")).toBe("/exchange/?lang=en#/swap");
    expect(dexHref("he")).toBe("/exchange/?lang=en#/swap");
    expect(dexUrlWithLang("/exchange/#/swap/USDT-TAL", "he")).toBe("/exchange/?lang=en#/swap/USDT-TAL");
  });
  it("в готовом адресе вариант языка тоже уходит корнем", () => {
    expect(dexUrlWithLang("/exchange/#/swap/USDT-TAL", "es-MX")).toBe("/exchange/?lang=es#/swap/USDT-TAL");
  });
  it("каждая локаль сайта даёт язык, который обмен знает", () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(DEX_LANGS as readonly string[]).toContain(dexLang(locale));
    }
  });
  const theirs = "/home/dv/trientes-dex-ui/dex-ui/src/i18n/langs.ts";
  it.skipIf(!existsSync(theirs))("копия списка совпадает с LANGS обмена", () => {
    const m = /export const LANGS = \[([^\]]*)\]/.exec(readFileSync(theirs, "utf8"));
    const list = m![1].split(",").map((x) => x.trim().replace(/^'|'$/g, "")).filter(Boolean);
    expect([...DEX_LANGS]).toEqual(list);
  });
});
