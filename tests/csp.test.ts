import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { BUY_PAGE_CSP, MAP_TILE_HOSTS, PAY_ORIGIN } from "@/lib/csp";

/**
 * Граница починки FV: слайс FU поставил CSP на страницу товара и погасил карту, потому
 * что адреса плиток в списке не было. Тест держит список в согласии с тем, у кого карта
 * их действительно берёт.
 */
describe("CSP страниц покупки", () => {
  const basemap = fs.readFileSync(path.join(process.cwd(), "src/lib/basemap.ts"), "utf8");

  it("каждый хост подложки карты разрешён", () => {
    for (const host of MAP_TILE_HOSTS) expect(BUY_PAGE_CSP).toContain(host);
  });

  it("в basemap нет хоста, которого нет в списке CSP", () => {
    const hosts = [...basemap.matchAll(/https:\/\/([a-z0-9.-]+)\//g)].map((m) => `https://${m[1]}`);
    for (const host of new Set(hosts)) {
      expect(MAP_TILE_HOSTS as readonly string[], host).toContain(host);
    }
  });

  it("служба оплаты остаётся разрешённой: иначе кнопка «Купить» перестанет заводить счёт", () => {
    expect(BUY_PAGE_CSP).toContain(PAY_ORIGIN);
    expect(BUY_PAGE_CSP.startsWith("connect-src 'self'")).toBe(true);
  });

  it("конфиг Next берёт строку отсюда, а не держит свою копию", () => {
    const cfg = fs.readFileSync(path.join(process.cwd(), "next.config.ts"), "utf8");
    expect(cfg).toContain("BUY_PAGE_CSP");
    expect(cfg).not.toContain("connect-src 'self' https://pay.trientes.com");
  });
});
