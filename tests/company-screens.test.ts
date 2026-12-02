import { describe, expect, it } from "vitest";
import {
  SCREEN_SWIPE_MIN_DX,
  claimsScreenSwipe,
  companyScreenHref,
  companyScreens,
  nextCompanyScreen,
} from "@/lib/company-screens";

describe("три экрана предприятия", () => {
  it("карточка стоит в середине", () => {
    expect(companyScreens(true)).toEqual(["nav", "card", "showcase"]);
  });

  it("без точки на карте навигатора нет вовсе", () => {
    expect(companyScreens(false)).toEqual(["card", "showcase"]);
  });

  it("адрес навигатора несёт точку и обратный путь", () => {
    expect(
      companyScreenHref("nav", { locale: "ru", companyId: "c1", mapPointId: "p1" }),
    ).toBe("/ru/crypto-map?point=p1&from=c1");
  });

  it("адреса карточки и витрины — страницы предприятия", () => {
    const args = { locale: "en", companyId: "c1", mapPointId: null };
    expect(companyScreenHref("card", args)).toBe("/en/companies/c1");
    expect(companyScreenHref("showcase", args)).toBe("/en/companies/c1/showcase");
  });

  it("без точки адреса навигатора не существует", () => {
    expect(companyScreenHref("nav", { locale: "ru", companyId: "c1", mapPointId: null })).toBeNull();
  });

  it("жест влево ведёт к следующему экрану справа", () => {
    const screens = companyScreens(true);
    expect(nextCompanyScreen(screens, "card", 1)).toBe("showcase");
    expect(nextCompanyScreen(screens, "card", -1)).toBe("nav");
  });

  it("за крайним экраном соседа нет — круга не делаем", () => {
    const screens = companyScreens(true);
    expect(nextCompanyScreen(screens, "showcase", 1)).toBeNull();
    expect(nextCompanyScreen(screens, "nav", -1)).toBeNull();
  });

  it("без навигатора свайп вправо с карточки никуда не ведёт", () => {
    const screens = companyScreens(false);
    expect(nextCompanyScreen(screens, "card", -1)).toBeNull();
    expect(nextCompanyScreen(screens, "card", 1)).toBe("showcase");
  });
});

describe("жест между экранами", () => {
  it("короткий жест переходом не считается", () => {
    expect(claimsScreenSwipe({ dx: 40, dy: 2 })).toBe(false);
  });

  it("длинный горизонтальный — считается", () => {
    expect(claimsScreenSwipe({ dx: -90, dy: 10 })).toBe(true);
  });

  it("прокрутка вниз страницу не меняет", () => {
    expect(claimsScreenSwipe({ dx: 70, dy: 200 })).toBe(false);
  });

  it("порог больше, чем у листалки внутри карточки точки", () => {
    expect(SCREEN_SWIPE_MIN_DX).toBeGreaterThan(8);
  });
});
