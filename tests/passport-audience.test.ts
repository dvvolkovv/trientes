/**
 * Кто причастен к паспорту (слайс EO). Чистое правило, поэтому его видно тесту: веер
 * событий идёт по нему, и ошибка здесь означает либо молчание в чужой учётной системе,
 * либо чужую правку, уехавшую конкуренту.
 */
import { describe, expect, it } from "vitest";
import { MAX_AUDIENCE, buildPassportAudience } from "@/lib/products/audience";

describe("аудитория паспорта", () => {
  it("хозяин — стюард, создатель при нём не считается", () => {
    const { entries } = buildPassportAudience({
      ownerCompanyId: "owner",
      createdByCompanyId: "creator",
      offerCompanyIds: [],
      memberCompanyIds: [],
    });
    expect(entries).toEqual([{ companyId: "owner", role: "steward" }]);
  });

  it("без хозяина стюардом остаётся создатель", () => {
    const { entries } = buildPassportAudience({
      ownerCompanyId: null,
      createdByCompanyId: "creator",
      offerCompanyIds: [],
      memberCompanyIds: [],
    });
    expect(entries).toEqual([{ companyId: "creator", role: "steward" }]);
  });

  it("бесхозный паспорт без продавцов аудитории не имеет", () => {
    const { entries } = buildPassportAudience({
      ownerCompanyId: null,
      createdByCompanyId: null,
      offerCompanyIds: [],
      memberCompanyIds: [],
    });
    expect(entries).toEqual([]);
  });

  it("одно предприятие — одна строка, роль самая сильная", () => {
    const { entries } = buildPassportAudience({
      ownerCompanyId: "a",
      createdByCompanyId: null,
      offerCompanyIds: ["a", "b"],
      memberCompanyIds: ["a", "b", "c"],
    });
    expect(entries).toEqual([
      { companyId: "a", role: "steward" },
      { companyId: "b", role: "seller" },
      { companyId: "c", role: "member" },
    ]);
  });

  it("повтор продавца в веер дважды не идёт", () => {
    const { entries } = buildPassportAudience({
      ownerCompanyId: null,
      createdByCompanyId: null,
      offerCompanyIds: ["b", "b", "b"],
      memberCompanyIds: [],
    });
    expect(entries).toHaveLength(1);
  });

  it("обрезанный веер назван числом, а первыми остаются самые причастные", () => {
    const sellers = Array.from({ length: MAX_AUDIENCE + 5 }, (_, i) => `s${i}`);
    const { entries, dropped } = buildPassportAudience({
      ownerCompanyId: "owner",
      createdByCompanyId: null,
      offerCompanyIds: sellers,
      memberCompanyIds: ["m1"],
    });
    expect(entries).toHaveLength(MAX_AUDIENCE);
    expect(entries[0]).toEqual({ companyId: "owner", role: "steward" });
    // 1 стюард + 105 продавцов + 1 участник = 107, в веер влезает 100.
    expect(dropped).toBe(7);
    // Участник отрезан раньше продавца: обрезается менее причастный, а не случайный.
    expect(entries.some((e) => e.companyId === "m1")).toBe(false);
  });
});
