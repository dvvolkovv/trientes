import { describe, expect, it } from "vitest";

import robots from "@/app/robots";

/**
 * Граница, которую легко сдвинуть молча: закрыть не того робота — значит закрыть
 * себе поиск. Поисковики и ИИ-поиск со ссылкой обязаны остаться открытыми, а
 * пустые пауки (ссылочные базы на продажу, обход без переходов) — закрытыми,
 * потому что каждая их страница биржи стоит нам вызова чужой платной службы.
 */
const rules = () => {
  const r = robots().rules;
  return Array.isArray(r) ? r : [r];
};

const ruleFor = (ua: string) => rules().find((x) => x.userAgent === ua);

describe("robots.txt", () => {
  it("общее правило открывает сайт и закрывает вход с админкой", () => {
    const all = ruleFor("*");
    expect(all?.allow).toBe("/");
    expect(all?.disallow).toContain("/admin/");
    expect(all?.disallow).toContain("/cabinet");
  });

  it("пустые пауки закрыты целиком", () => {
    for (const ua of ["KeenableBot", "Amazonbot", "SemrushBot", "MJ12bot", "DotBot"]) {
      expect(ruleFor(ua)?.disallow).toBe("/");
    }
  });

  it("поисковики и ИИ-поиск со ссылкой не закрыты: запрет обхода — запрет на будущие переходы", () => {
    for (const ua of ["Googlebot", "bingbot", "YandexBot", "GPTBot", "PerplexityBot", "ClaudeBot"]) {
      expect(ruleFor(ua)).toBeUndefined();
    }
  });

  it("карта сайта на месте", () => {
    expect(robots().sitemap).toMatch(/sitemap\.xml$/);
  });
});
