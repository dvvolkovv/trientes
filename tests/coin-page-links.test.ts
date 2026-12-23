/**
 * Граница: ссылку на страницу монеты предлагаем только там, где страница есть.
 *
 * Живой замер 23.12.2026: 52 активные монеты без цены и без карточки, их страницы отдают
 * 404 — и 23 прихода человека за сутки на `/en/coin/flow` с нашего же сайта (поиск) при
 * 16 вхождениях того же адреса в карте сайта.
 *
 * Правило одно (`COIN_HAS_PAGE`), и оба места обязаны его нести: своя копия условия
 * разошлась бы с первой (болезнь AU).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COIN_HAS_PAGE } from "@/lib/coin-page-exists";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("правило страницы монеты", () => {
  it("снимок цены или карточка — и ничего больше", () => {
    expect(COIN_HAS_PAGE).toEqual({
      OR: [{ snapshots: { some: {} } }, { card: { isNot: null } }],
    });
  });
});

describe("места, предлагающие монету", () => {
  for (const file of ["src/app/api/search/route.ts", "src/app/sitemap.ts"]) {
    it(file, () => {
      expect(read(file)).toMatch(/COIN_HAS_PAGE/);
    });
  }

  it("в поиске правило идёт через AND — у него уже есть свой OR (ловушка AR)", () => {
    const src = read("src/app/api/search/route.ts");
    expect(src).toMatch(/AND:\s*\[COIN_HAS_PAGE\]/);
    expect(src).not.toMatch(/\.\.\.COIN_HAS_PAGE/);
  });
});
