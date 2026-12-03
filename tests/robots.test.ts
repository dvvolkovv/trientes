import { existsSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import robots, { BLOCKED } from "@/app/robots";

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

/**
 * Вторая половина того же решения живёт не в репозитории, а в nginx: 3 декабря
 * живой лог показал, что KeenableBot и Amazonbot `robots.txt` не читают вовсе,
 * и им отвечает 403 по подписи клиента. Два списка в двух местах расходятся
 * молча (болезнь списка локалей из уборки AU), поэтому здесь сверяются оба.
 * На машине без прода файла нет — тогда проверка пропускается, как чтение
 * памяти о фазах проекта.
 */
describe("отказ nginx по подписи клиента", () => {
  const CONF = "/etc/nginx/conf.d/trientes-limits.conf";
  const conf = existsSync(CONF) ? readFileSync(CONF, "utf8") : null;

  it.skipIf(!conf)("каждый закрытый в robots.txt паук закрыт и в nginx", () => {
    for (const ua of BLOCKED) expect(conf).toContain(ua);
  });

  it.skipIf(!conf)("поисковикам и ИИ-поиску со ссылкой nginx не отказывает", () => {
    // Берём именно список подписей, а не весь файл: в разборе рядом честные
    // пауки названы по имени, и поиск по файлу ловил бы комментарий.
    const deny = /"~\*\(([^)]*)\)"/.exec(conf!)?.[1] ?? "";
    expect(deny).not.toBe("");
    for (const ua of ["Googlebot", "bingbot", "YandexBot", "GPTBot", "OAI-SearchBot", "PerplexityBot", "ClaudeBot", "Applebot", "DuckDuckBot", "TelegramBot", "facebookexternalhit"]) {
      expect(deny).not.toContain(ua);
    }
  });

  it.skipIf(!conf)("свой адрес мерой не считается: отчёт запрашивает страницы у себя же", () => {
    expect(conf).toMatch(/geo \$trientes_trusted \{[^}]*127\.0\.0\.1 1;/);
  });
});
