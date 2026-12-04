import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ACTIVATION_DAYS,
  AUTO_REVERT_REASONS,
  DOUBLE_MARK_MINUTES,
  activationAllowed,
  activationExpiry,
  cancelAllowed,
  expiryFromActivation,
  formatPassPeriod,
  holderLabel,
  isUnlimited,
  markAllowed,
  parseOptionalCount,
  passState,
  passUsable,
  validateIssue,
  validateOfferPass,
  visitsLeft,
} from "@/lib/passes/rules";
import {
  activationPrefix,
  generateActivationCode,
  hashActivationCode,
  normalizeActivationCode,
} from "@/lib/passes/code";

const NOW = new Date("2026-12-04T12:00:00.000Z");
const LATER = (days: number) => new Date(NOW.getTime() + days * 86_400_000);

function pass(over: Partial<Parameters<typeof passState>[0]> = {}) {
  return {
    status: "ACTIVE" as const,
    totalVisits: 10,
    usedVisits: 3,
    expiresAt: LATER(30),
    activationExpiresAt: LATER(ACTIVATION_DAYS),
    ...over,
  };
}

describe("состояние абонемента", () => {
  it("выводится, а не хранится: срок и остаток дают EXPIRED и USED_UP", () => {
    expect(passState(pass(), NOW)).toBe("ACTIVE");
    expect(passState(pass({ expiresAt: LATER(-1) }), NOW)).toBe("EXPIRED");
    expect(passState(pass({ usedVisits: 10 }), NOW)).toBe("USED_UP");
    expect(passState(pass({ status: "CANCELLED" }), NOW)).toBe("CANCELLED");
  });

  it("не активированный — ISSUED, а с истёкшим кодом активации — EXPIRED", () => {
    expect(passState(pass({ status: "ISSUED", expiresAt: null }), NOW)).toBe("ISSUED");
    expect(
      passState(pass({ status: "ISSUED", expiresAt: null, activationExpiresAt: LATER(-1) }), NOW),
    ).toBe("EXPIRED");
  });

  it("безлимит — это null, а не ноль: остатка у него нет вовсе", () => {
    const unlimited = pass({ totalVisits: null, usedVisits: 40 });
    expect(isUnlimited(unlimited)).toBe(true);
    expect(visitsLeft(unlimited)).toBeNull();
    expect(passState(unlimited, NOW)).toBe("ACTIVE");
    // А у ограниченного ноль остатка — именно «исчерпан», и в минус он не уходит.
    expect(visitsLeft(pass({ usedVisits: 99 }))).toBe(0);
  });

  it("годен к списанию только ACTIVE", () => {
    expect(passUsable(pass(), NOW)).toBe(true);
    expect(passUsable(pass({ usedVisits: 10 }), NOW)).toBe(false);
  });
});

describe("активация", () => {
  it("срок действия считается от активации, а не от продажи", () => {
    expect(expiryFromActivation(30, NOW)).toEqual(LATER(30));
    expect(expiryFromActivation(null, NOW)).toBeNull();
    expect(activationExpiry(NOW)).toEqual(LATER(ACTIVATION_DAYS));
  });

  it("негодные состояния называются своими словами", () => {
    const base = { now: NOW, holderActive: 0 };
    expect(activationAllowed(pass({ status: "ISSUED", expiresAt: null }), base)).toEqual({ ok: true });
    expect(activationAllowed(pass(), base)).toEqual({ ok: false, reason: "already_activated" });
    expect(activationAllowed(pass({ status: "CANCELLED" }), base)).toEqual({ ok: false, reason: "cancelled" });
    expect(
      activationAllowed(pass({ status: "ISSUED", activationExpiresAt: LATER(-1) }), base),
    ).toEqual({ ok: false, reason: "activation_expired" });
    expect(
      activationAllowed(pass({ status: "ISSUED" }), { now: NOW, holderActive: 999 }),
    ).toEqual({ ok: false, reason: "too_many" });
  });
});

describe("списание посещения", () => {
  const ok = { now: NOW, lastVisitAt: null, appliesToProductId: null };

  it("истёк и исчерпан — разные слова", () => {
    expect(markAllowed(pass(), ok)).toEqual({ ok: true });
    expect(markAllowed(pass({ expiresAt: LATER(-1) }), ok)).toEqual({ ok: false, reason: "expired" });
    expect(markAllowed(pass({ usedVisits: 10 }), ok)).toEqual({ ok: false, reason: "used_up" });
    expect(markAllowed(pass({ status: "ISSUED" }), ok)).toEqual({ ok: false, reason: "not_activated" });
    expect(markAllowed(pass({ status: "CANCELLED" }), ok)).toEqual({ ok: false, reason: "cancelled" });
  });

  it("повтор в окне двойного нажатия отвергается, а за окном проходит", () => {
    const justNow = new Date(NOW.getTime() - (DOUBLE_MARK_MINUTES - 1) * 60_000);
    expect(markAllowed(pass(), { ...ok, lastVisitAt: justNow })).toEqual({ ok: false, reason: "too_soon" });
    const longAgo = new Date(NOW.getTime() - (DOUBLE_MARK_MINUTES + 1) * 60_000);
    expect(markAllowed(pass(), { ...ok, lastVisitAt: longAgo })).toEqual({ ok: true });
  });

  it("сужение до одного занятия: чужое занятие абонементом не покрывается", () => {
    const narrowed = { ...ok, appliesToProductId: "class-a" };
    expect(markAllowed(pass(), { ...narrowed, productId: "class-a" })).toEqual({ ok: true });
    expect(markAllowed(pass(), { ...narrowed, productId: "class-b" })).toEqual({
      ok: false,
      reason: "wrong_product",
    });
    // Списание у входа занятия не называет — и сужение ему не мешает.
    expect(markAllowed(pass(), { ...narrowed, productId: null })).toEqual({ ok: true });
  });
});

describe("разбор полей выпуска", () => {
  it("пустое число — «не ограничено», а не ноль", () => {
    expect(parseOptionalCount("", 100)).toBeNull();
    expect(parseOptionalCount("10", 100)).toBe(10);
    expect(parseOptionalCount("0", 100)).toBe("bad");
    expect(parseOptionalCount("-3", 100)).toBe("bad");
    expect(parseOptionalCount("1e3", 100)).toBe("bad");
    expect(parseOptionalCount("101", 100)).toBe("bad");
  });

  it("негодный адрес, пачка и пределы суток отвергаются своими словами", () => {
    const base = { visits: "10", validDays: "30", email: "", name: "", count: "1" };
    expect(validateIssue(base, { issuedToday: 0 }).ok).toBe(true);
    expect(validateIssue({ ...base, email: "нет-собачки" }, { issuedToday: 0 })).toEqual({
      ok: false,
      reason: "email_invalid",
    });
    expect(validateIssue({ ...base, count: "0" }, { issuedToday: 0 })).toEqual({
      ok: false,
      reason: "count_invalid",
    });
    expect(validateIssue({ ...base, count: "99" }, { issuedToday: 0 })).toEqual({
      ok: false,
      reason: "count_invalid",
    });
    // Пачка считается целиком: половину выпустить и промолчать о второй нельзя.
    expect(validateIssue({ ...base, count: "5" }, { issuedToday: 199 })).toEqual({
      ok: false,
      reason: "daily_limit",
    });
  });

  it("условия предложения читают те же пределы", () => {
    expect(validateOfferPass({ visits: "", validDays: "" })).toEqual({
      ok: true,
      value: { visits: null, validDays: null },
    });
    expect(validateOfferPass({ visits: "10", validDays: "60" })).toEqual({
      ok: true,
      value: { visits: 10, validDays: 60 },
    });
    expect(validateOfferPass({ visits: "0", validDays: "" })).toEqual({ ok: false, reason: "visits_invalid" });
    expect(validateOfferPass({ visits: "", validDays: "99999" })).toEqual({
      ok: false,
      reason: "valid_days_invalid",
    });
  });
});

describe("код активации", () => {
  it("вид TRN-XXXX-XXXX без похожих знаков", () => {
    for (let i = 0; i < 200; i++) {
      const code = generateActivationCode();
      expect(code).toMatch(/^TRN-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      expect(code).not.toMatch(/[01OIL]/);
      expect(activationPrefix(code)).toBe(code.slice(0, 7));
    }
  });

  it("форму набора прощаем, а похожие знаки не подменяем", () => {
    const code = "TRN-AB2C-D3EF";
    expect(normalizeActivationCode(code)).toBe(code);
    expect(normalizeActivationCode(" trn ab2c d3ef ")).toBe(code);
    expect(normalizeActivationCode("ab2cd3ef")).toBe(code);
    expect(normalizeActivationCode("AB2C–D3EF")).toBe(code);
    // Негодный знак — отказ словом, а не догадка «вы имели в виду другую букву».
    expect(normalizeActivationCode("TRN-AB0C-D3EF")).toBeNull();
    expect(normalizeActivationCode("TRN-ABIC-D3EF")).toBeNull();
    expect(normalizeActivationCode("TRN-AB2C-D3E")).toBeNull();
  });

  it("в базу идёт только хеш, и он устойчив", () => {
    const code = "TRN-AB2C-D3EF";
    expect(hashActivationCode(code)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashActivationCode(code)).toBe(hashActivationCode(code));
    expect(hashActivationCode(code)).not.toBe(hashActivationCode("TRN-AB2C-D3EG"));
    expect(hashActivationCode(code)).not.toContain("AB2C");
  });
});

describe("подписи карточки", () => {
  it("имя владельца: своё имя, иначе @логин", () => {
    expect(holderLabel({ firstName: "Анна", lastName: "Петрова" })).toBe("Анна Петрова");
    expect(holderLabel({ firstName: "Анна", lastName: null })).toBe("Анна");
    expect(holderLabel({ username: "anna" })).toBe("@anna");
    expect(holderLabel({ name: "Anna P." })).toBe("Anna P.");
    expect(holderLabel({})).toBeNull();
  });

  it("срок — «с какого по какое»; не активирован — пусто, а не выдуманные даты", () => {
    const period = formatPassPeriod({ activatedAt: NOW, expiresAt: LATER(30) }, "en");
    expect(period.from).toBeTruthy();
    expect(period.to).toBeTruthy();
    const none = formatPassPeriod({ activatedAt: null, expiresAt: null }, "en");
    expect(none).toEqual({ from: null, to: null });
  });

  it("отмена требует причины и не повторяется", () => {
    expect(cancelAllowed({ status: "ACTIVE" }, "уехал")).toEqual({ ok: true });
    expect(cancelAllowed({ status: "ACTIVE" }, "ок")).toEqual({ ok: false, reason: "reason_required" });
    expect(cancelAllowed({ status: "CANCELLED" }, "причина")).toEqual({
      ok: false,
      reason: "already_cancelled",
    });
  });
});

describe("служебные коды отмены посещения", () => {
  it("коды автоматической отмены имеют слова во всех языках", () => {
    // Живой прогон DJ поймал на экране «Причина: booking_cancelled»: коды пишем мы сами,
    // значит слова им положены — незнакомый код читается как есть только у **чужих**
    // строк (правило журнала предприятия).
    const en = JSON.parse(readFileSync("messages/en.json", "utf8")) as {
      passes: { history: { auto: Record<string, string> } };
    };
    for (const code of AUTO_REVERT_REASONS) {
      expect(en.passes.history.auto[code], `passes.history.auto.${code}`).toBeTruthy();
    }
    for (const key of Object.keys(en.passes.history.auto)) {
      expect(AUTO_REVERT_REASONS as readonly string[], `stale ${key}`).toContain(key);
    }
  });
});
