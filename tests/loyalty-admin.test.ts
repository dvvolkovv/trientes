import { describe, expect, it } from "vitest";
import fs from "node:fs";
import {
  ladderStartsAtZero,
  parseBonus,
  parseLevel,
  parseLevelKey,
  parseProgram,
  parseThreshold,
} from "@/lib/loyalty/admin-rules";
import { DEFAULT_LEVELS, levelFor, isNativeLevelKey, sortTiers } from "@/lib/loyalty/levels";
import { TURNOVER_DAYS_MAX, TURNOVER_DAYS_MIN } from "@/lib/loyalty/program";
import { turnoverSince } from "@/lib/loyalty/turnover";
import { countByLevel, type ClientRow } from "@/lib/loyalty/admin-read";
import { ADMIN_TABS } from "@/lib/admin-tabs";

const en = JSON.parse(fs.readFileSync("messages/en.json", "utf8")) as Record<string, any>;

describe("правила программы лояльности (слайс IE)", () => {
  it("валюта берётся из общего списка, своего второго нет", () => {
    expect(parseProgram({ currency: "EUR", days: "365" })).toEqual({
      ok: true,
      value: { currency: "EUR", turnoverDays: 365 },
    });
    // Крипто-валюты в список цен не входят, значит и валютой программы быть не могут.
    expect(parseProgram({ currency: "BTC", days: "365" })).toEqual({ ok: false, reason: "currency_invalid" });
    expect(parseProgram({ currency: "ZZZ", days: "365" })).toEqual({ ok: false, reason: "currency_invalid" });
  });

  it("окно оборота — целые сутки в своих границах", () => {
    expect(parseProgram({ currency: "EUR", days: String(TURNOVER_DAYS_MIN) }).ok).toBe(true);
    expect(parseProgram({ currency: "EUR", days: String(TURNOVER_DAYS_MAX) }).ok).toBe(true);
    for (const bad of ["0", "-1", "30.5", "много", "", String(TURNOVER_DAYS_MAX + 1)]) {
      expect(parseProgram({ currency: "EUR", days: bad }), bad).toEqual({ ok: false, reason: "days_invalid" });
    }
  });
});

describe("ступени лестницы", () => {
  it("ключ — латиница, цифры и дефис", () => {
    expect(parseLevelKey(" Gold ")).toBe("gold");
    expect(parseLevelKey("vip-2")).toBe("vip-2");
    for (const bad of ["", "g", "золото", "gold!", "-gold", "a".repeat(25)]) {
      expect(parseLevelKey(bad), bad).toBeNull();
    }
  });

  it("ноль — законный порог и законная надбавка, пустое поле — нет", () => {
    expect(parseThreshold("0")).toBe(0);
    expect(parseThreshold("500")).toBe(500);
    expect(parseThreshold("")).toBeNull();
    expect(parseThreshold("-5")).toBeNull();
    expect(parseBonus("0")).toBe(0);
    expect(parseBonus("0.25")).toBe(0.25);
    expect(parseBonus("")).toBeNull();
    expect(parseBonus("101")).toBeNull();
  });

  it("два порога на одно число не разрешены: между такими ступенями не выбрать", () => {
    const others = [
      { key: "base", minTurnover: 0, bonusPercent: 0 },
      { key: "gold", minTurnover: 5000, bonusPercent: 0.5 },
    ];
    const clash = parseLevel({ key: "vip", title: "", min: "5000", bonus: "1" }, others);
    expect(clash).toEqual({ ok: false, reason: "min_taken" });
    // Своя же ступень порога себе не занимает.
    const same = parseLevel({ key: "gold", title: "", min: "5000", bonus: "0.75" }, others);
    expect(same.ok).toBe(true);
  });

  it("название обрезается, пустое становится null (слова родных ступеней — из переводов)", () => {
    const res = parseLevel({ key: "base", title: "   ", min: "0", bonus: "0" }, []);
    expect(res.ok && res.value.title).toBeNull();
    const long = parseLevel({ key: "vip", title: "я".repeat(90), min: "10", bonus: "0" }, []);
    expect(long.ok && long.value.title?.length).toBe(60);
  });

  it("лестница обязана начинаться с нуля", () => {
    expect(ladderStartsAtZero([])).toBe(false);
    expect(ladderStartsAtZero([{ key: "silver", minTurnover: 500, bonusPercent: 0.25 }])).toBe(false);
    expect(ladderStartsAtZero(DEFAULT_LEVELS)).toBe(true);
  });

  it("порядок ступеней — по порогу, а пустой набор читается как запасной (fail-open)", () => {
    const shuffled = [
      { key: "gold", minTurnover: 5000, bonusPercent: 0.5 },
      { key: "base", minTurnover: 0, bonusPercent: 0 },
    ];
    expect(sortTiers(shuffled).map((t) => t.key)).toEqual(["base", "gold"]);
    expect(sortTiers([]).map((t) => t.key)).toEqual(DEFAULT_LEVELS.map((t) => t.key));
  });

  it("уровень считается по набору из базы, а «не измерено» остаётся не нулём", () => {
    const tiers = [
      { key: "base", minTurnover: 0, bonusPercent: 0 },
      { key: "vip", title: "Свой", minTurnover: 100, bonusPercent: 2 },
    ];
    expect(levelFor(150, tiers).level.key).toBe("vip");
    expect(levelFor(99, tiers).level.key).toBe("base");
    expect(levelFor(null, tiers).measured).toBe(false);
    expect(levelFor(0, tiers).measured).toBe(true);
    expect(isNativeLevelKey("vip")).toBe(false);
    expect(isNativeLevelKey("gold")).toBe(true);
  });
});

describe("окно оборота и счёт по ступеням", () => {
  it("окно отсчитывается назад от «сейчас»", () => {
    const now = new Date("2026-12-22T10:00:00.000Z");
    expect(turnoverSince({ currency: "EUR", turnoverDays: 30 }, now).toISOString()).toBe(
      "2026-11-22T10:00:00.000Z",
    );
  });

  it("клиенты считаются по своей ступени", () => {
    const rows: ClientRow[] = [
      { userId: "1", username: "a", turnover: 10, receipts: 1, otherCurrencyReceipts: 0, levelKey: "base", levelTitle: null, measured: true },
      { userId: "2", username: "b", turnover: 900, receipts: 2, otherCurrencyReceipts: 1, levelKey: "silver", levelTitle: null, measured: true },
      { userId: "3", username: "c", turnover: null, receipts: 0, otherCurrencyReceipts: 3, levelKey: "base", levelTitle: null, measured: false },
    ];
    expect(countByLevel(rows)).toEqual({ base: 2, silver: 1 });
  });
});

describe("границы раздела", () => {
  it("у каждого кода отказа есть слова", () => {
    const words = en.admin.loyalty.error as Record<string, string>;
    const reasons = [
      "forbidden",
      "currency_invalid",
      "days_invalid",
      "key_invalid",
      "key_taken",
      "min_invalid",
      "bonus_invalid",
      "min_taken",
      "not_found",
      "last_level",
      "base_required",
    ];
    for (const r of reasons) expect(typeof words[r], r).toBe("string");
    // И лишних слов нет: отказ, которого не бывает, читался бы как забытая ветка.
    expect(Object.keys(words).sort()).toEqual([...reasons].sort());
  });

  it("раздел стоит в группе «Деньги» и только у владельца", () => {
    const tab = ADMIN_TABS.find((t) => t.key === "loyalty");
    expect(tab?.group).toBe("money");
    expect(tab?.owner).toBe(true);
  });

  it("начисления не обещаем: о них сказано словами и в админке, и в кабинете", () => {
    expect(en.admin.loyalty.notCredited).toMatch(/wallet/i);
    expect(en.loyalty.levels.note).toMatch(/Nothing is credited/i);
  });
});
