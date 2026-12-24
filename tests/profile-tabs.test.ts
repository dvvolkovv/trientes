import { describe, expect, it } from "vitest";
import { PROFILE_SECTION_TAB, PROFILE_TABS, parseProfileTab, profileHref } from "@/lib/cabinet/profile-tabs";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

describe("профиль пятью вкладками", () => {
  it("чужое значение — карточка", () => {
    expect(parseProfileTab(undefined)).toBe("card");
    expect(parseProfileTab("nonsense")).toBe("card");
    expect(parseProfileTab("security")).toBe("security");
  });
  it("каждый прежний якорь ведёт в свою вкладку", () => {
    for (const tab of Object.values(PROFILE_SECTION_TAB)) expect(PROFILE_TABS).toContain(tab);
    expect(profileHref("ru", "notifications")).toBe("/ru/cabinet/profile?tab=settings#notifications");
    expect(profileHref("ru", "person")).toBe("/ru/cabinet/profile#person");
  });
  it("ни одна ссылка не ведёт в якорь профиля мимо вкладки", () => {
    const bad: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(f) && /\}\/cabinet\/profile#/.test(readFileSync(p, "utf8"))) bad.push(p);
      }
    };
    walk("src");
    expect(bad).toEqual([]);
  });
});
