import { describe, expect, it } from "vitest";
import {
  EMAIL_CODE_IDENTIFIER_PREFIX,
  EMAIL_CODE_MAX_ATTEMPTS,
  emailCodeCheckIdentifier,
  emailCodeIdentifier,
  emailCodeMatches,
  emailCodeState,
  evalEmailCodeLimit,
  generateEmailCode,
  hashEmailCode,
  parseEmailCode,
  usernameCandidates,
} from "@/lib/email-code";
import { suggestUsernameFromEmail } from "@/lib/email-code-shared";

describe("код из письма", () => {
  it("шесть цифр, с ведущими нулями", () => {
    for (let i = 0; i < 200; i++) expect(generateEmailCode()).toMatch(/^\d{6}$/);
  });

  it("подпись привязана к ящику и к коду", () => {
    const h = hashEmailCode("a@b.cz", "012345", "s");
    expect(emailCodeMatches("a@b.cz", "012345", h, "s")).toBe(true);
    expect(emailCodeMatches("a@b.cz", "012346", h, "s")).toBe(false);
    expect(emailCodeMatches("c@b.cz", "012345", h, "s")).toBe(false);
    expect(emailCodeMatches("a@b.cz", "012345", h, "other")).toBe(false);
  });

  it("разбор набранного прощает пробелы и дефисы, но не буквы", () => {
    expect(parseEmailCode(" 012 345 ")).toBe("012345");
    expect(parseEmailCode("012-345")).toBe("012345");
    expect(parseEmailCode("01234")).toBeNull();
    expect(parseEmailCode("01234a")).toBeNull();
  });

  it("состояние: использованный старше сгоревшего, сгоревший старше просроченного", () => {
    const now = new Date("2026-12-24T12:00:00Z");
    const live = new Date("2026-12-24T12:05:00Z");
    const past = new Date("2026-12-24T11:55:00Z");
    expect(emailCodeState({ expiresAt: live, attempts: 0 }, now)).toBe("valid");
    expect(emailCodeState({ expiresAt: past, attempts: 0 }, now)).toBe("expired");
    expect(emailCodeState({ expiresAt: past, attempts: EMAIL_CODE_MAX_ATTEMPTS }, now)).toBe("burned");
    expect(emailCodeState({ expiresAt: live, attempts: 9, usedAt: now }, now)).toBe("used");
  });

  it("ограничитель: адрес и ящик считаются порознь", () => {
    expect(evalEmailCodeLimit({ requestsByIp: 0, requestsByMailbox: 0 }).blocked).toBe(false);
    expect(evalEmailCodeLimit({ requestsByIp: 10, requestsByMailbox: 0 }).blocked).toBe(true);
    expect(evalEmailCodeLimit({ requestsByIp: 0, requestsByMailbox: 3 }).blocked).toBe(true);
  });

  it("ник из почты годен как имя входа", () => {
    expect(suggestUsernameFromEmail("anna.petrova@mail.cz")).toBe("anna_petrova");
    expect(suggestUsernameFromEmail("jo@x.cz")).toBe("jo_user");
    expect(suggestUsernameFromEmail("admin@x.cz")).toBe("user");
    expect(suggestUsernameFromEmail("вася@x.cz")).toBe("user");
  });

  it("кандидаты ника: сперва названный, потом с цифрами, не длиннее 32", () => {
    const c = usernameCandidates("a".repeat(32), 3, () => 0.5);
    expect(c[0]).toBe("a".repeat(32));
    expect(c[1].length).toBeLessThanOrEqual(32);
  });

  it("набор кода не ест потолок писем: у него своя строка счёта", () => {
    expect(emailCodeIdentifier("a@b.cz").startsWith(EMAIL_CODE_IDENTIFIER_PREFIX)).toBe(true);
    expect(emailCodeCheckIdentifier("a@b.cz").startsWith(EMAIL_CODE_IDENTIFIER_PREFIX)).toBe(false);
  });
});
