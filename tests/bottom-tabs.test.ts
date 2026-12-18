import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "@/lib/locales";
import { LINE_ICON_PATHS } from "@/lib/ui/line-icons";
import {
  GUEST_TABS,
  USER_TABS,
  activeTab,
  tabHref,
  tabsFor,
  type BottomTab,
} from "@/lib/ui/bottom-tabs";

const ROOT = path.resolve(__dirname, "..");
const messages = (locale: string) =>
  JSON.parse(readFileSync(path.join(ROOT, "messages", `${locale}.json`), "utf8"));

/**
 * Нижняя панель вкладок (слайс GW).
 *
 * Панель — единственная навигация, которую человек видит на телефоне, поэтому
 * граница держит три вещи: адрес каждой вкладки ведёт на живой раздел, подпись есть
 * во всех языках и не повторяется (две «Карты» рядом неразличимы), знак не
 * повторяется внутри панели.
 */
describe("нижняя панель вкладок", () => {
  it("у гостя и у вошедшего по пять вкладок", () => {
    expect(GUEST_TABS).toHaveLength(5);
    expect(USER_TABS).toHaveLength(5);
    expect(tabsFor(false)).toBe(GUEST_TABS);
    expect(tabsFor(true)).toBe(USER_TABS);
  });

  it("знаки внутри панели не повторяются", () => {
    for (const tabs of [GUEST_TABS, USER_TABS]) {
      const icons = tabs.map((tab) => tab.icon);
      expect(new Set(icons).size).toBe(icons.length);
      for (const icon of icons) expect(LINE_ICON_PATHS[icon]).toBeTruthy();
    }
  });

  it("подписи есть во всех языках и не повторяются", () => {
    const keys = [...new Set([...GUEST_TABS, ...USER_TABS].map((tab) => tab.label))];
    for (const locale of SUPPORTED_LOCALES) {
      const dict = messages(locale)?.common?.tabs;
      expect(dict, `нет common.tabs в ${locale}`).toBeTruthy();
      const labels: string[] = [];
      for (const key of keys) {
        const label = dict[key];
        expect(label, `нет подписи ${key} в ${locale}`).toBeTruthy();
        labels.push(String(label).trim().toLowerCase());
      }
      expect(new Set(labels).size, `повтор подписи в ${locale}: ${labels.join(", ")}`).toBe(
        labels.length,
      );
      expect(dict.aria, `нет подписи панели для чтения с экрана в ${locale}`).toBeTruthy();
    }
  });

  /**
   * Вкладка на экране 390 px шириной около 74 px, и длинная подпись усечётся
   * многоточием — то есть человек прочтёт «Benachricht…». Короткая форма тут
   * законна (прецеденты: имена дней `dayShort` в BN, единицы остатка в EX), а
   * предел держит тест. Ширина считается в полуширинах: иероглиф шире буквы вдвое.
   */
  it("подписи влезают в ширину вкладки", () => {
    const width = (text: string) =>
      [...text].reduce((sum, ch) => sum + (/[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(ch) ? 2 : 1), 0);
    const keys = [...new Set([...GUEST_TABS, ...USER_TABS].map((tab) => tab.label))];
    for (const locale of SUPPORTED_LOCALES) {
      const dict = messages(locale)?.common?.tabs;
      for (const key of keys) {
        const label = String(dict[key]);
        expect(width(label), `${locale}/${key}: «${label}» не влезает во вкладку`).toBeLessThanOrEqual(13);
      }
    }
  });

  it("адреса ведут на живые разделы, а обмен берётся готовым", () => {
    const dex = "/exchange/?lang=ru";
    const href = (tab: BottomTab, at = "/ru/product/tea") => tabHref(tab, "ru", dex, at);
    expect(href(GUEST_TABS[0])).toBe("/ru/crypto-map");
    expect(href(GUEST_TABS[1])).toBe("/ru/products");
    expect(href(GUEST_TABS[2])).toBe(dex);
    expect(href(GUEST_TABS[3])).toBe("/ru");
    expect(href(GUEST_TABS[4])).toBe("/ru/login?next=%2Fru%2Fproduct%2Ftea");
    expect(href(USER_TABS[3])).toBe("/ru/cabinet/notifications");
    expect(href(USER_TABS[4])).toBe("/ru/cabinet");
  });

  /**
   * Подсветка: главная активна только при точном совпадении (иначе она была бы
   * активна всегда, будучи префиксом любого адреса локали), а на ленте уведомлений
   * не подсвечивается кабинет — иначе горели бы две вкладки сразу.
   */
  it("активная вкладка считается по адресу", () => {
    expect(activeTab(GUEST_TABS, "ru", "/ru")).toBe("crypto");
    expect(activeTab(GUEST_TABS, "ru", "/ru/")).toBe("crypto");
    expect(activeTab(GUEST_TABS, "ru", "/ru/products")).toBe("catalogue");
    expect(activeTab(GUEST_TABS, "ru", "/ru/product/tea")).toBe("catalogue");
    expect(activeTab(GUEST_TABS, "ru", "/ru/crypto-map")).toBe("map");
    expect(activeTab(GUEST_TABS, "ru", "/ru/coin/taler")).toBeNull();
    expect(activeTab(USER_TABS, "ru", "/ru/cabinet")).toBe("cabinet");
    expect(activeTab(USER_TABS, "ru", "/ru/cabinet/companies/x/sales")).toBe("cabinet");
    expect(activeTab(USER_TABS, "ru", "/ru/cabinet/notifications")).toBe("notifications");
    expect(activeTab(USER_TABS, "ru", "/ru")).toBeNull();
  });
});
