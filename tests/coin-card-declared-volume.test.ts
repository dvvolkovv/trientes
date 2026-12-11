import { describe, expect, it } from "vitest";
import {
  DECLARED_VOLUME_MAX,
  DECLARED_VOLUME_MAX_LEGS,
  declaredProviderView,
  declaredVolumeView,
  parseDeclaredLeg,
  parseDeclaredLegs,
  parseDeclaredProvider,
} from "@/lib/coin-card-declared-volume";

describe("разбор одной валютной строки заявленного объёма", () => {
  it("принимает запись, как её диктуют: пробелы, запятая и валюта в конце", () => {
    const want = { ok: true, currency: "EUR", amount: 485778521.58, text: "485778521.58" };
    expect(parseDeclaredLeg("485 778 521,58 EUR")).toEqual(want);
    expect(parseDeclaredLeg("485778521.58 eur")).toEqual(want);
    expect(parseDeclaredLeg("  485 778 521.58   EUR ")).toEqual(want);
    // Слипшуюся запись тоже разбираем: отказ на ней был бы отказом на ровном месте.
    expect(parseDeclaredLeg("485778521,58EUR")).toEqual(want);
  });

  it("в базу идёт набранная запись, а не двоичная дробь", () => {
    // 485778521.58 в double — это 485778521.57999998, и хвост двоичной дроби в
    // базе читался бы как наша ошибка счёта.
    const parsed = parseDeclaredLeg("485 778 521,58 EUR");
    expect(parsed.ok && parsed.text).toBe("485778521.58");
    expect(parsed.ok && parsed.amount.toFixed(8)).toBe("485778521.57999998");
  });

  it("хвост нулей и ведущие нули в записи не хранятся", () => {
    expect(parseDeclaredLeg("007 500,500 USDT")).toMatchObject({ text: "7500.5" });
    expect(parseDeclaredLeg("12,00 USDC")).toMatchObject({ text: "12" });
  });

  it("ноль объёмом не считается: «сделок не было» — утверждение, которое делаем мы сами", () => {
    expect(parseDeclaredLeg("0 EUR")).toEqual({ ok: false, reason: "not_positive" });
  });

  it("число без валюты заявлением не является", () => {
    expect(parseDeclaredLeg("485778521.58")).toEqual({ ok: false, reason: "no_currency" });
    expect(parseDeclaredLeg("")).toEqual({ ok: false, reason: "empty" });
  });

  it("мусор, отрицательное и негодный код валюты отвергаются вслух", () => {
    expect(parseDeclaredLeg("много EUR")).toEqual({ ok: false, reason: "not_a_number" });
    expect(parseDeclaredLeg("-5 EUR")).toEqual({ ok: false, reason: "not_a_number" });
    expect(parseDeclaredLeg("1,2,3 EUR")).toEqual({ ok: false, reason: "not_a_number" });
    expect(parseDeclaredLeg("100 €")).toEqual({ ok: false, reason: "no_currency" });
    expect(parseDeclaredLeg("100 ОЧЕНЬ-ДЛИННЫЙ-КОД")).toEqual({ ok: false, reason: "no_currency" });
  });

  it("сторож от промаха пальца", () => {
    expect(parseDeclaredLeg(`${DECLARED_VOLUME_MAX * 10} EUR`)).toEqual({
      ok: false,
      reason: "too_large",
    });
  });
});

describe("разбор списка валютных строк", () => {
  it("порядок строк — порядок оператора, мы его не переставляем", () => {
    const parsed = parseDeclaredLegs([
      "485 778 521,58 EUR",
      "75 828 124,91 USDC",
      "22 324 187,25 USDT",
    ]);
    expect(parsed).toEqual({
      ok: true,
      legs: [
        { currency: "EUR", amount: 485778521.58, text: "485778521.58" },
        { currency: "USDC", amount: 75828124.91, text: "75828124.91" },
        { currency: "USDT", amount: 22324187.25, text: "22324187.25" },
      ],
    });
  });

  it("две суммы в одной валюте — спор двух чисел, а не заявление", () => {
    expect(parseDeclaredLegs(["10 EUR", "20 eur"])).toEqual({
      ok: false,
      reason: "currency_dup",
      at: 1,
    });
  });

  it("негодная строка называет своё место в списке", () => {
    expect(parseDeclaredLegs(["10 EUR", "много USDT"])).toEqual({
      ok: false,
      reason: "not_a_number",
      at: 1,
    });
  });

  it("пустой список и сторож от промаха", () => {
    expect(parseDeclaredLegs([])).toEqual({ ok: false, reason: "empty", at: 0 });
    const many = Array.from({ length: DECLARED_VOLUME_MAX_LEGS + 1 }, (_, i) => `1 C${i}`);
    expect(parseDeclaredLegs(many)).toEqual({ ok: false, reason: "too_many", at: 0 });
  });
});

describe("вид заявленного объёма", () => {
  const at = new Date("2026-12-11T12:00:00Z");
  const stored = [
    { currency: "EUR", amount: "485778521.58" },
    { currency: "USDC", amount: "75828124.91" },
  ];

  it("читает то, что лежит в базе, сохраняя порядок", () => {
    expect(declaredVolumeView(stored, at)).toEqual({
      legs: [
        { currency: "EUR", amount: 485778521.58 },
        { currency: "USDC", amount: 75828124.91 },
      ],
      at,
    });
    expect(declaredVolumeView(stored, at.toISOString())).toMatchObject({ at });
  });

  it("число без штампа заявлением не является", () => {
    expect(declaredVolumeView(stored, null)).toBeNull();
    expect(declaredVolumeView(null, at)).toBeNull();
    expect(declaredVolumeView([], at)).toBeNull();
    expect(declaredVolumeView(stored, "не дата")).toBeNull();
  });

  it("негодная запись читается как отсутствие целиком, а не как часть правды", () => {
    // Половину списка показать молча нельзя: пропавшая валюта читалась бы как
    // «в ней торгов не было».
    expect(declaredVolumeView([{ currency: "EUR", amount: "мусор" }], at)).toBeNull();
    expect(declaredVolumeView([stored[0], { currency: "", amount: "1" }], at)).toBeNull();
    expect(declaredVolumeView([{ currency: "EUR", amount: "0" }], at)).toBeNull();
    expect(declaredVolumeView("485778521.58", at)).toBeNull();
  });
});

describe("провайдер ликвидности", () => {
  it("имя обязательно, логотип — только наш файл, ссылка — только https", () => {
    expect(parseDeclaredProvider({ name: "  " })).toEqual({ ok: false, reason: "name_required" });
    expect(parseDeclaredProvider({ name: "X".repeat(61) })).toEqual({
      ok: false,
      reason: "name_too_long",
    });
    // Чужой адрес исчезнет в день, когда его уберут, и унесёт с собой строку.
    expect(parseDeclaredProvider({ name: "LP", logoUrl: "https://chужой/logo.png" })).toEqual({
      ok: false,
      reason: "logo_not_ours",
    });
    expect(parseDeclaredProvider({ name: "LP", url: "http://example.org" })).toEqual({
      ok: false,
      reason: "url_invalid",
    });
    // Подложный хост в логине адреса парсер видит, а «начинается на» — нет.
    expect(parseDeclaredProvider({ name: "LP", url: "javascript:alert(1)" })).toEqual({
      ok: false,
      reason: "url_invalid",
    });
  });

  it("принимает своё и нормализует имя", () => {
    expect(
      parseDeclaredProvider({
        name: "  Market   Maker  ",
        logoUrl: "/uploads/coin-cards/abc/provider-1.png",
        url: "https://example.org/lp",
      }),
    ).toEqual({
      ok: true,
      provider: {
        name: "Market Maker",
        logoUrl: "/uploads/coin-cards/abc/provider-1.png",
        url: "https://example.org/lp",
      },
    });
  });

  it("негодная запись читается как отсутствие", () => {
    expect(declaredProviderView(null)).toBeNull();
    expect(declaredProviderView({ name: "" })).toBeNull();
    expect(declaredProviderView({ name: "LP", logoUrl: "https://чужой/l.png" })).toBeNull();
    expect(declaredProviderView({ name: "LP" })).toEqual({ name: "LP", logoUrl: null, url: null });
  });
});
