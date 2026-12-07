import { describe, expect, it } from "vitest";
import { EMBARGO_CHECKED_ON, EMBARGO_COUNTRIES, isEmbargoed } from "@/lib/export-control/embargo";
import {
  cleanCountryList,
  countryStates,
  countryVerdict,
  effectiveSellCountries,
  exportHoldFor,
  hasExportLimits,
  parseCountryDecisions,
  parseExportControl,
  parseSellScope,
} from "@/lib/export-control/rules";

const product = { exportBannedCountries: [] as string[], exportReviewCountries: [] as string[] };

describe("реестр эмбарго", () => {
  it("несёт штамп даты проверки — старая дата честнее тихой свежести", () => {
    expect(EMBARGO_CHECKED_ON).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(EMBARGO_COUNTRIES.length).toBeGreaterThan(0);
  });

  it("частичные отраслевые режимы полным эмбарго не считает", () => {
    // Запрет части товаров — не запрет торговли: объявить его эмбарго значило бы
    // запретить продажу хлеба.
    expect(isEmbargoed("RU")).toBe(false);
    expect(isEmbargoed("BY")).toBe(false);
    expect(isEmbargoed("IR")).toBe(true);
    expect(isEmbargoed("ir")).toBe(true);
    expect(isEmbargoed(null)).toBe(false);
  });
});

describe("блок экспортного контроля", () => {
  it("страна разом в запрещённых и с согласованием отвергается вслух", () => {
    const res = parseExportControl({ bannedCountries: ["DE"], reviewCountries: ["DE"] });
    expect(res).toEqual({ ok: false, reason: "country_overlap" });
  });

  it("коды списков принимает строкой и по реестру не проверяет", () => {
    const res = parseExportControl({ exportClass: "DUAL_USE", exportCodes: " 5A002.a.1 / ECCN 5A002 " });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.exportClass).toBe("DUAL_USE");
      expect(res.value.exportCodes).toBe("5A002.a.1 / ECCN 5A002");
    }
  });

  it("возраст вне 1…120 и выдуманный класс отвергает", () => {
    expect(parseExportControl({ minAge: "0" })).toEqual({ ok: false, reason: "age_invalid" });
    expect(parseExportControl({ minAge: "18.5" })).toEqual({ ok: false, reason: "age_invalid" });
    expect(parseExportControl({ exportClass: "WEAPON" })).toEqual({ ok: false, reason: "class_invalid" });
  });

  it("пустой класс читается как обычный товар", () => {
    const res = parseExportControl({ exportClass: "" });
    expect(res.ok && res.value.exportClass).toBe("NORMAL");
  });

  it("список стран чистит регистр, повторы и неизвестные коды", () => {
    expect(cleanCountryList(["de", "DE", "XX", 7, "at"])).toEqual(["AT", "DE"]);
  });

  it("пустой блок покупателю не показывается", () => {
    const empty = {
      exportClass: "NORMAL" as const,
      exportCodes: null,
      exportBannedCountries: [],
      exportReviewCountries: [],
      exportMinAge: null,
      exportRequiresLicense: false,
      exportRequiresKyc: false,
      exportRequiresEndUse: false,
      exportNote: null,
    };
    expect(hasExportLimits(empty)).toBe(false);
    expect(hasExportLimits({ ...empty, exportMinAge: 18 })).toBe(true);
    expect(hasExportLimits({ ...empty, exportClass: "DUAL_USE" })).toBe(true);
  });
});

describe("страны и каналы продавца", () => {
  it("страну под эмбарго отвергает при вводе, а не гасит потом", () => {
    expect(parseSellScope({ countries: ["AT", "IR"], channels: ["ONLINE"] })).toEqual({
      ok: false,
      reason: "country_embargo",
    });
  });

  it("каналов без единой отметки не принимает, а пустые страны принимает", () => {
    expect(parseSellScope({ countries: ["AT"], channels: [] })).toEqual({ ok: false, reason: "channels_empty" });
    const res = parseSellScope({ countries: [], channels: ["OFFLINE", "OFFLINE", "nope"] });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value).toEqual({ countries: [], channels: ["OFFLINE"] });
  });

  it("пустой список стран означает страну предприятия, а не «везде»", () => {
    expect(effectiveSellCountries({ sellCountries: [] }, { countryCode: "AT", country: null })).toEqual(["AT"]);
    expect(effectiveSellCountries({ sellCountries: ["DE"] }, { countryCode: "AT", country: null })).toEqual(["DE"]);
    // Страны предприятия тоже нет — проверять нечего, и это не запрет.
    expect(effectiveSellCountries({ sellCountries: [] }, { countryCode: null, country: null })).toEqual([]);
  });
});

describe("решение по стране", () => {
  it("эмбарго сильнее любого решения производителя", () => {
    const verdict = countryVerdict({
      product,
      accessAllowed: true,
      decisions: [{ country: "KP", status: "APPROVED" }],
      country: "KP",
    });
    expect(verdict).toBe("embargo");
  });

  it("запрет производителя гасит страну", () => {
    expect(
      countryVerdict({ product: { ...product, exportBannedCountries: ["CH"] }, accessAllowed: true, decisions: [], country: "CH" }),
    ).toBe("banned");
  });

  it("страна с согласованием требует решения даже в открытом режиме", () => {
    const review = { ...product, exportReviewCountries: ["TR"] };
    expect(countryVerdict({ product: review, accessAllowed: true, decisions: [], country: "TR" })).toBe("needs_review");
    expect(
      countryVerdict({ product: review, accessAllowed: true, decisions: [{ country: "TR", status: "APPROVED" }], country: "TR" }),
    ).toBe("allowed");
    expect(
      countryVerdict({ product: review, accessAllowed: true, decisions: [{ country: "TR", status: "REJECTED" }], country: "TR" }),
    ).toBe("not_approved");
  });

  it("без разрешения на продажу обычная страна не одобрена", () => {
    expect(countryVerdict({ product, accessAllowed: false, decisions: [], country: "AT" })).toBe("not_approved");
    expect(countryVerdict({ product, accessAllowed: true, decisions: [], country: "AT" })).toBe("allowed");
  });

  it("решения по странам разбирает строго и повторы отбрасывает", () => {
    expect(
      parseCountryDecisions([
        { country: "at", status: "APPROVED" },
        { country: "AT", status: "REJECTED" },
        { country: "DE", status: "MAYBE" },
        { country: "XX", status: "APPROVED" },
        "nope",
      ]),
    ).toEqual([{ country: "AT", status: "APPROVED", note: null }]);
    expect(parseCountryDecisions(null)).toEqual([]);
  });
});

describe("жёсткий фильтр предложения", () => {
  const base = { product, accessAllowed: true, decisions: [] as never[], sellerCountry: "AT" };

  it("страна продавца под эмбарго гасит всё", () => {
    expect(exportHoldFor({ ...base, countries: ["AT"], sellerCountry: "SY" })).toEqual({
      hold: true,
      reason: "seller_country_embargo",
    });
  });

  it("одна разрешённая страна из трёх предложение сохраняет", () => {
    const res = exportHoldFor({
      ...base,
      product: { exportBannedCountries: ["DE"], exportReviewCountries: ["TR"] },
      countries: ["AT", "DE", "TR"],
    });
    expect(res.hold).toBe(false);
    const states = countryStates({ ...base, product: { exportBannedCountries: ["DE"], exportReviewCountries: ["TR"] }, countries: ["AT", "DE", "TR"] });
    expect(states.map((s) => s.verdict)).toEqual(["allowed", "banned", "needs_review"]);
  });

  it("ни одной разрешённой страны — гаснет", () => {
    expect(
      exportHoldFor({ ...base, product: { exportBannedCountries: ["AT"], exportReviewCountries: [] }, countries: ["AT"] }),
    ).toEqual({ hold: true, reason: "no_allowed_country" });
  });

  it("стран вывести не удалось — не гасим: это молчание данных, а не запрет", () => {
    expect(exportHoldFor({ ...base, countries: [], sellerCountry: null })).toEqual({ hold: false, reason: null });
  });
});
