import { describe, expect, it } from "vitest";
import { CODE_ALPHABET, CODE_LENGTH, bindMatches, codeUsable, newPairingCode } from "@/lib/pay-link/code";

describe("код привязки ссылки", () => {
  it("длина и алфавит", () => {
    const code = newPairingCode();
    expect(code).toHaveLength(CODE_LENGTH);
    for (const ch of code) expect(CODE_ALPHABET).toContain(ch);
  });

  it("алфавит без похожих знаков — его диктуют глазами", () => {
    for (const ch of "01IO") expect(CODE_ALPHABET).not.toContain(ch);
  });

  it("байты раскладываются по алфавиту без перекоса", () => {
    // 32 знака = пять бит: длина алфавита делит 256 нацело, значит остаток не врёт.
    expect(256 % CODE_ALPHABET.length).toBe(0);
    expect(newPairingCode(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]))).toBe("ABCDEFGH");
  });

  it("код привязки совпадает с нашим кодом", () => {
    expect(bindMatches("ABCD2345", "ABCD2345")).toBe(true);
  });

  it("без учёта регистра: код из заглавных, владелец набирает строчными", () => {
    expect(bindMatches("abcd2345", "ABCD2345")).toBe(true);
  });

  it("полное равенство, а не «содержит»: лишние знаки — чужое значение", () => {
    expect(bindMatches("shop-ABCD2345", "ABCD2345")).toBe(false);
  });

  it("чужой код, пусто и отсутствие поля не доказывают ничего", () => {
    expect(bindMatches("WXYZ6789", "ABCD2345")).toBe(false);
    expect(bindMatches("", "ABCD2345")).toBe(false);
    expect(bindMatches(null, "ABCD2345")).toBe(false);
    expect(bindMatches("ABCD2345", null)).toBe(false);
  });
});

describe("годность кода", () => {
  const now = new Date("2026-11-27T10:00:00Z");

  it("живой код годен", () => {
    expect(codeUsable({ expiresAt: new Date("2026-11-27T10:10:00Z"), usedAt: null }, now)).toBe(true);
  });

  it("истёкший — нет", () => {
    expect(codeUsable({ expiresAt: new Date("2026-11-27T09:59:00Z"), usedAt: null }, now)).toBe(false);
  });

  it("использованный второй раз не работает", () => {
    expect(codeUsable({ expiresAt: new Date("2026-11-27T10:10:00Z"), usedAt: now }, now)).toBe(false);
  });

  it("нет строки — нет кода", () => {
    expect(codeUsable(null, now)).toBe(false);
  });
});
