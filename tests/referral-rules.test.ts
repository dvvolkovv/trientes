import { describe, expect, it } from "vitest";
import {
  REFERRAL_HOLD_DAYS,
  claimVerdict,
  effectiveReferral,
  holdUntilFor,
  linkExpiry,
  parseReferralRate,
  referralLive,
  referralState,
  rewardAmount,
} from "@/lib/referrals/rules";

const at = (iso: string) => new Date(iso);
const stamps = (over: Partial<Parameters<typeof referralState>[0]> = {}) => ({
  expiresAt: at("2026-12-15T10:00:00Z"),
  claimedAt: null,
  purchasedAt: null,
  holdUntil: null,
  cancelledAt: null,
  ...over,
});

describe("ставка рекомендателю", () => {
  it("пустая строка снимает обещание, а ноль обещанием не является", () => {
    expect(parseReferralRate("")).toEqual({ ok: true, value: null });
    expect(parseReferralRate("  ")).toEqual({ ok: true, value: null });
    expect(parseReferralRate("0")).toEqual({ ok: false, reason: "referral_invalid" });
  });

  it("пределы те же, что у кэшбэка", () => {
    expect(parseReferralRate("0.1")).toEqual({ ok: true, value: 0.1 });
    expect(parseReferralRate("50")).toEqual({ ok: true, value: 50 });
    expect(parseReferralRate("50.01")).toEqual({ ok: false, reason: "referral_invalid" });
    expect(parseReferralRate("500")).toEqual({ ok: false, reason: "referral_invalid" });
    expect(parseReferralRate("пять")).toEqual({ ok: false, reason: "referral_invalid" });
  });

  it("запятая и точка значат одно и то же", () => {
    expect(parseReferralRate("5,5")).toEqual({ ok: true, value: 5.5 });
  });

  it("ближайшая к продавцу побеждает, в том числе меньшая", () => {
    expect(effectiveReferral({ offer: 2, passport: 10 })).toEqual({ percent: 2, source: "offer" });
    expect(effectiveReferral({ offer: null, passport: 10 })).toEqual({ percent: 10, source: "passport" });
    expect(effectiveReferral({ offer: null, passport: null })).toBeNull();
  });
});

describe("состояние ссылки выводится из штампов", () => {
  it("живая, пока сутки идут и никто не закрепил", () => {
    const now = at("2026-12-14T12:00:00Z");
    expect(referralState(stamps(), now)).toBe("active");
    expect(referralLive(stamps(), now)).toBe(true);
  });

  it("сутки вышли без покупки — сгорела", () => {
    const now = at("2026-12-15T10:00:01Z");
    expect(referralState(stamps(), now)).toBe("expired");
    expect(referralState(stamps({ claimedAt: at("2026-12-14T12:00:00Z") }), now)).toBe("expired");
    expect(referralLive(stamps(), now)).toBe(false);
  });

  it("закреплена — но ещё живая", () => {
    const now = at("2026-12-14T12:00:00Z");
    expect(referralState(stamps({ claimedAt: now }), now)).toBe("claimed");
  });

  it("покупка внутри срока возврата ждёт, после него готова", () => {
    const purchased = at("2026-12-14T12:00:00Z");
    const hold = holdUntilFor(purchased, 14);
    expect(referralState(stamps({ claimedAt: purchased, purchasedAt: purchased, holdUntil: hold }), purchased)).toBe(
      "hold",
    );
    expect(
      referralState(
        stamps({ claimedAt: purchased, purchasedAt: purchased, holdUntil: hold }),
        new Date(hold.getTime() + 1),
      ),
    ).toBe("ready");
  });

  it("отмена покупки гасит обещание и сильнее всего прочего", () => {
    const now = at("2026-12-14T12:00:00Z");
    expect(
      referralState(stamps({ purchasedAt: now, holdUntil: now, cancelledAt: now }), now),
    ).toBe("cancelled");
  });
});

describe("сроки", () => {
  it("ссылка живёт сутки", () => {
    expect(linkExpiry(at("2026-12-14T10:00:00Z")).toISOString()).toBe("2026-12-15T10:00:00.000Z");
  });

  it("срок возврата продавца решает, когда обещание готово; не назван — правило платформы", () => {
    const bought = at("2026-12-14T10:00:00Z");
    expect(holdUntilFor(bought, 30).toISOString()).toBe("2027-01-13T10:00:00.000Z");
    const fallback = new Date(bought.getTime() + REFERRAL_HOLD_DAYS * 86_400_000);
    expect(holdUntilFor(bought, null).toISOString()).toBe(fallback.toISOString());
    // Ноль днями возврата не является: «не указано» и «ноль» — разные вещи (BD).
    expect(holdUntilFor(bought, 0).toISOString()).toBe(fallback.toISOString());
  });
});

describe("закрепление", () => {
  const base = {
    recommenderUserId: "u-rec",
    claimedByUserId: null as string | null,
    ...stamps(),
  };
  const now = at("2026-12-14T12:00:00Z");

  it("своя же ссылка не закрепляется", () => {
    expect(claimVerdict({ link: base, viewerId: "u-rec", boundElsewhere: false, now })).toEqual({
      ok: false,
      reason: "self_referral",
    });
  });

  it("чужая закреплённая отвечает словами, а не перезакрепляется", () => {
    expect(
      claimVerdict({
        link: { ...base, claimedByUserId: "u-other", claimedAt: now },
        viewerId: "u-me",
        boundElsewhere: false,
        now,
      }),
    ).toEqual({ ok: false, reason: "already_taken" });
  });

  it("своя же закреплённая — не отказ: человек открыл её второй раз", () => {
    expect(
      claimVerdict({
        link: { ...base, claimedByUserId: "u-me", claimedAt: now },
        viewerId: "u-me",
        boundElsewhere: false,
        now,
      }),
    ).toEqual({ ok: true, already: true });
  });

  it("вторая рекомендация той же вещи не срабатывает — побеждает первая", () => {
    expect(claimVerdict({ link: base, viewerId: "u-me", boundElsewhere: true, now })).toEqual({
      ok: false,
      reason: "already_bound",
    });
  });

  it("сгоревшую не закрепить", () => {
    expect(
      claimVerdict({ link: base, viewerId: "u-me", boundElsewhere: false, now: at("2026-12-16T00:00:00Z") }),
    ).toEqual({ ok: false, reason: "link_expired" });
  });

  it("живую свободную ссылку закрепляет первый нажавший", () => {
    expect(claimVerdict({ link: base, viewerId: "u-me", boundElsewhere: false, now })).toEqual({
      ok: true,
      already: false,
    });
  });
});

describe("обещанное вознаграждение", () => {
  it("считается от суммы покупки и округляется до копейки", () => {
    expect(rewardAmount(100, 5)).toBe(5);
    expect(rewardAmount(19.9, 7.5)).toBe(1.49);
  });

  it("суммы нет — числа нет вовсе, а не ноль", () => {
    expect(rewardAmount(null, 5)).toBeNull();
    expect(rewardAmount(0, 5)).toBeNull();
  });
});

describe("слова на экране", () => {
  it("у каждого отказа есть строка, и лишних строк нет", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const en = JSON.parse(readFileSync(join(process.cwd(), "messages/en.json"), "utf8"));
    // Коды, которыми отвечают дверь создания ссылки и дверь закрепления. Забытая строка
    // вышла бы на экран путём ключа — ровно болезнь DG и DJ.
    const codes = [
      "unauth",
      "not_found",
      "no_program",
      "too_many",
      "own_company",
      "link_expired",
      "already_taken",
      "self_referral",
      "already_bound",
      "failed",
    ];
    const words = en.referrals?.error ?? {};
    expect(codes.filter((c) => !(c in words))).toEqual([]);
    expect(Object.keys(words).filter((k) => !codes.includes(k))).toEqual([]);
  });

  it("у каждого состояния ссылки есть слова в обоих местах показа", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const en = JSON.parse(readFileSync(join(process.cwd(), "messages/en.json"), "utf8"));
    const states = ["active", "claimed", "hold", "ready", "cancelled", "expired"];
    for (const s of states) {
      expect(en.referrals.landing.state[s], `landing.${s}`).toBeTruthy();
      expect(en.referrals.mine.state[s], `mine.${s}`).toBeTruthy();
    }
  });
});
