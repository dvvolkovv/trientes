import fs from "node:fs";
import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import {
  GIFT_DAYS,
  acceptAllowed,
  giftExpiry,
  giftState,
  giftableBooking,
  giftablePass,
  parseGiftMessage,
} from "../src/lib/gifts/rules";

const NOW = new Date("2026-12-21T10:00:00Z");
const SOON = new Date("2026-12-22T18:00:00Z");

function booking(over: Partial<Parameters<typeof giftableBooking>[0]> = {}) {
  return {
    status: "BOOKED" as const,
    slotStartsAt: SOON,
    slotCancelled: false,
    markedAt: null,
    coveredByPass: false,
    ...over,
  };
}

function pass(over: Partial<Parameters<typeof giftablePass>[0]> = {}) {
  return {
    status: "ACTIVE" as const,
    holderUserId: "u1",
    usedVisits: 0,
    expiresAt: new Date("2027-03-01T00:00:00Z"),
    transferable: true,
    ...over,
  };
}

describe("что можно дарить: билет", () => {
  it("живой билет будущего занятия — можно", () => {
    expect(giftableBooking(booking(), NOW)).toEqual({ ok: true });
  });

  it("отменённая запись, снятое занятие и начавшееся — каждое своим словом", () => {
    expect(giftableBooking(booking({ status: "CANCELLED" }), NOW)).toEqual({
      ok: false,
      reason: "not_booked",
    });
    expect(giftableBooking(booking({ slotCancelled: true }), NOW)).toEqual({
      ok: false,
      reason: "slot_cancelled",
    });
    expect(giftableBooking(booking({ slotStartsAt: new Date("2026-12-21T09:59:00Z") }), NOW)).toEqual({
      ok: false,
      reason: "slot_started",
    });
  });

  it("отмеченный приход — «уже были», а не «нет записи»", () => {
    expect(giftableBooking(booking({ status: "ATTENDED", markedAt: NOW }), NOW)).toEqual({
      ok: false,
      reason: "already_marked",
    });
  });

  it("покрытый абонементом не дарится: иначе получатель ходит по чужому абонементу", () => {
    expect(giftableBooking(booking({ coveredByPass: true }), NOW)).toEqual({
      ok: false,
      reason: "covered_by_pass",
    });
  });
});

describe("что можно дарить: абонемент", () => {
  it("активированный и нетронутый — можно", () => {
    expect(giftablePass(pass(), NOW)).toEqual({ ok: true });
  });

  it("неактивированный — свой код: владельца у него нет, передавать нечего", () => {
    expect(giftablePass(pass({ status: "ISSUED", holderUserId: null }), NOW)).toEqual({
      ok: false,
      reason: "not_activated",
    });
  });

  it("одно использованное посещение закрывает подарок: ТЗ говорит «неиспользованного»", () => {
    expect(giftablePass(pass({ usedVisits: 1 }), NOW)).toEqual({ ok: false, reason: "used" });
  });

  it("просроченный и отменённый — своими словами", () => {
    expect(giftablePass(pass({ expiresAt: new Date("2026-12-01T00:00:00Z") }), NOW)).toEqual({
      ok: false,
      reason: "expired",
    });
    expect(giftablePass(pass({ status: "CANCELLED" }), NOW)).toEqual({ ok: false, reason: "cancelled" });
  });

  it("заявление продавца «не передаётся» уважаем", () => {
    expect(giftablePass(pass({ transferable: false }), NOW)).toEqual({
      ok: false,
      reason: "not_transferable",
    });
  });

  it("безлимитный без срока тоже дарится", () => {
    expect(giftablePass(pass({ expiresAt: null }), NOW)).toEqual({ ok: true });
  });
});

describe("срок подарка", () => {
  it("без занятия — ровно четырнадцать суток", () => {
    const at = giftExpiry(NOW, null);
    expect(at.getTime() - NOW.getTime()).toBe(GIFT_DAYS * 24 * 60 * 60 * 1000);
  });

  it("билет не переживает начала занятия: принять его потом бессмысленно", () => {
    expect(giftExpiry(NOW, SOON)).toEqual(SOON);
  });

  it("далёкое занятие срок не растягивает", () => {
    const far = new Date("2027-06-01T00:00:00Z");
    expect(giftExpiry(NOW, far).getTime()).toBe(NOW.getTime() + GIFT_DAYS * 24 * 60 * 60 * 1000);
  });
});

describe("кто вправе принять", () => {
  const open = {
    giverUserId: "giver",
    recipientUserId: null as string | null,
    expiresAt: new Date("2026-12-30T00:00:00Z"),
    acceptedAt: null as Date | null,
    cancelledAt: null as Date | null,
  };

  it("предъявитель принимает, когда адресат не назван", () => {
    expect(acceptAllowed(open, "anyone", NOW)).toEqual({ ok: true });
  });

  it("названный ник закрепляет подарок: чужой не примет", () => {
    const named = { ...open, recipientUserId: "friend" };
    expect(acceptAllowed(named, "friend", NOW)).toEqual({ ok: true });
    expect(acceptAllowed(named, "stranger", NOW)).toEqual({ ok: false, reason: "not_for_you" });
  });

  it("свой же подарок не принимают", () => {
    expect(acceptAllowed(open, "giver", NOW)).toEqual({ ok: false, reason: "own_gift" });
  });

  it("принятый, отозванный и истёкший — каждое своим словом", () => {
    expect(acceptAllowed({ ...open, acceptedAt: NOW }, "x", NOW)).toEqual({ ok: false, reason: "accepted" });
    expect(acceptAllowed({ ...open, cancelledAt: NOW }, "x", NOW)).toEqual({ ok: false, reason: "cancelled" });
    expect(acceptAllowed({ ...open, expiresAt: new Date("2026-12-01T00:00:00Z") }, "x", NOW)).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("состояние выводится из штампов, а не хранится", () => {
    expect(giftState(open, NOW)).toBe("OPEN");
    expect(giftState({ ...open, acceptedAt: NOW }, NOW)).toBe("ACCEPTED");
    expect(giftState({ ...open, cancelledAt: NOW }, NOW)).toBe("CANCELLED");
    expect(giftState({ ...open, expiresAt: new Date("2026-12-01T00:00:00Z") }, NOW)).toBe("EXPIRED");
  });
});

describe("пожелание", () => {
  it("пустое законно: подарок говорит сам за себя", () => {
    expect(parseGiftMessage("   ")).toEqual({ ok: true, value: null });
  });

  it("ссылку отвергаем вслух: текст уходит письмом с нашего домена", () => {
    for (const bad of ["см. https://evil.example", "пиши на www.site.ru", "a@b.com", "зайди на shop.com"]) {
      expect(parseGiftMessage(bad)).toEqual({ ok: false, reason: "message_has_link" });
    }
  });

  it("длинный текст — свой отказ", () => {
    expect(parseGiftMessage("я".repeat(501))).toEqual({ ok: false, reason: "message_long" });
  });

  it("управляющие знаки вырезаются, а не отвергаются", () => {
    expect(parseGiftMessage("с\u0000 праздником")).toEqual({ ok: true, value: "с праздником" });
  });
});

describe("границы слайса", () => {
  it("у каждого кода отказа есть слова", () => {
    const dict = en.gift as unknown as Record<string, Record<string, string> | undefined>;
    const blocked = [
      "not_booked",
      "slot_cancelled",
      "slot_started",
      "already_marked",
      "covered_by_pass",
      "not_activated",
      "cancelled",
      "expired",
      "used",
      "not_transferable",
    ];
    for (const code of blocked) expect(dict.blocked?.[code], code).toBeTruthy();

    const errors = [
      "unauth",
      "not_found",
      "already_gifted",
      "recipient_unknown",
      "self_gift",
      "too_many_today",
      "message_long",
      "message_has_link",
      "accepted",
      "taken",
      "already_booked",
      "too_many",
      "not_for_you",
      "own_gift",
      "cancelled",
      "expired",
    ];
    for (const code of errors) expect(dict.error?.[code], code).toBeTruthy();

    // Второго словаря о тех же отказах нет: страница принятия читает те же `error.*`
    // (болезнь BQ — одна вещь двумя именами).
    expect(dict.reject).toBeUndefined();
  });

  it("владельца меняет только дверь передачи: второго автора у этого значения нет", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of fs.readdirSync(dir)) {
        const full = `${dir}/${name}`;
        if (fs.statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(full)) files.push(full);
      }
    };
    walk("src");

    const offenders: string[] = [];
    for (const file of files) {
      if (file.endsWith("src/lib/gifts/transfer.ts")) continue;
      const code = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      // Присвоение нового владельца билету или абонементу вне двери передачи.
      if (/holderUserId:\s*(toUserId|newOwner)/.test(code)) offenders.push(file);
      if (/classBooking\.update(Many)?\([^]*?userId:\s*to/.test(code)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  it("поколение токена обязательно в выводе: забытый аргумент должен падать на сборке", () => {
    const code = fs.readFileSync("src/lib/passes/code.ts", "utf8");
    expect(code).toMatch(/passTokenFor\(passId: string, tokenGen: number\)/);
  });
});
