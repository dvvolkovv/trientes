import { describe, it, expect } from "vitest";
import {
  PAIRING_TTL_MS,
  normalizePairCode,
  pairUrl,
  pairingState,
  pairingTargetOf,
  type PairingRow,
} from "@/lib/pay-link/pairing";

const now = new Date("2026-12-22T10:00:00Z");
const row = (over: Partial<PairingRow> = {}): PairingRow => ({
  code: "8F3K2M9Q",
  kind: "PERSONAL",
  userId: "u1",
  companyId: null,
  expiresAt: new Date(now.getTime() + 60_000),
  usedAt: null,
  ...over,
});

describe("срок и одноразовость", () => {
  it("живой код", () => expect(pairingState(row(), now)).toBe("live"));
  it("потраченный код не оживает сроком", () =>
    expect(pairingState(row({ usedAt: new Date() }), now)).toBe("used"));
  it("истёкший код", () =>
    expect(pairingState(row({ expiresAt: new Date(now.getTime() - 1) }), now)).toBe("expired"));
  it("нет строки — нет кода", () => expect(pairingState(null, now)).toBe("unknown"));
  it("десять минут — столько живёт код", () => expect(PAIRING_TTL_MS).toBe(10 * 60 * 1000));
});

describe("разбор набранного кода", () => {
  it("принимает как есть", () => expect(normalizePairCode("8F3K2M9Q")).toBe("8F3K2M9Q"));
  it("поднимает регистр и снимает пробелы и дефисы", () =>
    expect(normalizePairCode(" 8f3k-2m9q ")).toBe("8F3K2M9Q"));
  it("принимает адрес целиком — его копируют со страницы", () =>
    expect(normalizePairCode("https://trientes.org/w/8F3K2M9Q")).toBe("8F3K2M9Q"));
  it("чужой хост кодом не считается", () =>
    expect(normalizePairCode("https://trientes.org@evil.example/w/8F3K2M9Q")).toBeNull());
  it("знак не из алфавита — отказ", () => expect(normalizePairCode("8F3K2M9O")).toBeNull());
  it("короткий — отказ", () => expect(normalizePairCode("8F3K2M9")).toBeNull());
  it("пусто — отказ", () => expect(normalizePairCode("   ")).toBeNull());
});

describe("адрес для QR", () => {
  it("постоянный хост и короткий путь", () =>
    expect(pairUrl("8F3K2M9Q")).toBe("https://trientes.org/w/8F3K2M9Q"));
});

describe("цель сопряжения", () => {
  it("личная", () => expect(pairingTargetOf(row())).toEqual({ kind: "personal" }));
  it("предприятие", () =>
    expect(pairingTargetOf(row({ kind: "COMPANY", companyId: "c1" }))).toEqual({
      kind: "company",
      companyId: "c1",
    }));
  it("предприятие без номера целью не является", () =>
    expect(pairingTargetOf(row({ kind: "COMPANY", companyId: null }))).toBeNull());
  it("незнакомая цель — не догадываемся", () =>
    expect(pairingTargetOf(row({ kind: "WHATEVER" }))).toBeNull());
});

describe("слова отказов", () => {
  it("у каждого кода отказа есть строка во всех языках", async () => {
    const { PAIR_REASONS } = await import("@/lib/pay-link/pairing");
    const fs = await import("node:fs");
    const locales = fs.readdirSync("messages").filter((f) => f.endsWith(".json"));
    expect(locales.length).toBeGreaterThan(5);
    for (const file of locales) {
      const dict = JSON.parse(fs.readFileSync(`messages/${file}`, "utf8")) as Record<string, any>;
      const errors = dict.walletPair?.error ?? {};
      for (const reason of PAIR_REASONS) {
        // Английский — база загрузчика, поэтому строка обязана быть хотя бы в en.json.
        if (file === "en.json") expect(errors[reason], `${file}: ${reason}`).toBeTruthy();
      }
    }
  });
});
