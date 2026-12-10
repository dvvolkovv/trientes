import { describe, it, expect } from "vitest";
import {
  INSTRUCTOR_CHAT_DAYS_AFTER,
  instructorChatAllowed,
} from "../src/lib/classes/instructor-chat";
import { instructorNamed, companyMarkVisible } from "../src/lib/specialists/company-link";
import en from "../messages/en.json";

const SLOT = { startsAt: new Date("2026-12-10T18:00:00.000Z"), status: "SCHEDULED" };
const NOW = new Date("2026-12-09T10:00:00.000Z");

describe("дверь «написать преподавателю» (слайс FK)", () => {
  it("живая запись на названное занятие дверь открывает", () => {
    expect(instructorChatAllowed({ status: "BOOKED" }, SLOT, { named: true, now: NOW }).ok).toBe(true);
  });

  it("прошедшее занятие дверь держит открытой 30 дней и закрывает потом", () => {
    const day = 24 * 3600_000;
    const inside = new Date(SLOT.startsAt.getTime() + (INSTRUCTOR_CHAT_DAYS_AFTER - 1) * day);
    const outside = new Date(SLOT.startsAt.getTime() + (INSTRUCTOR_CHAT_DAYS_AFTER + 1) * day);
    expect(instructorChatAllowed({ status: "ATTENDED" }, SLOT, { named: true, now: inside }).ok).toBe(true);
    expect(instructorChatAllowed({ status: "ATTENDED" }, SLOT, { named: true, now: outside })).toEqual({
      ok: false,
      reason: "window_closed",
    });
  });

  it("неявка двери не отнимает: вопрос «почему не смог» законен", () => {
    expect(instructorChatAllowed({ status: "NO_SHOW" }, SLOT, { named: true, now: NOW }).ok).toBe(true);
  });

  it("отменённая запись и отменённое занятие отказывают каждое своими словами", () => {
    expect(instructorChatAllowed({ status: "CANCELLED" }, SLOT, { named: true, now: NOW })).toEqual({
      ok: false,
      reason: "booking_cancelled",
    });
    expect(
      instructorChatAllowed({ status: "BOOKED" }, { ...SLOT, status: "CANCELLED" }, { named: true, now: NOW }),
    ).toEqual({ ok: false, reason: "slot_cancelled" });
  });

  it("безымянному преподавателю не пишут: «преподаватель занятия» — должность", () => {
    expect(instructorChatAllowed({ status: "BOOKED" }, SLOT, { named: false, now: NOW })).toEqual({
      ok: false,
      reason: "not_named",
    });
  });

  it("у отменённого занятия причина — отмена, а не отсутствие имени", () => {
    // Порядок проверок — порядок слов на экране: «преподаватель не назван» у снятого
    // занятия сбивало бы с толку.
    expect(
      instructorChatAllowed({ status: "BOOKED" }, { ...SLOT, status: "CANCELLED" }, { named: false, now: NOW }),
    ).toEqual({ ok: false, reason: "slot_cancelled" });
  });
});

describe("имя преподавателя названо — один автор правила", () => {
  it("нужны оба согласия и публичное предприятие", () => {
    expect(instructorNamed({ profileEnabled: true, canActForCompany: true, companyPublic: true })).toBe(true);
    expect(instructorNamed({ profileEnabled: false, canActForCompany: true, companyPublic: true })).toBe(false);
    expect(instructorNamed({ profileEnabled: true, canActForCompany: false, companyPublic: true })).toBe(false);
    expect(instructorNamed({ profileEnabled: true, canActForCompany: true, companyPublic: false })).toBe(false);
  });

  it("правило надстроено над отметкой компании, а не написано рядом", () => {
    for (const canActForCompany of [true, false]) {
      for (const companyPublic of [true, false]) {
        expect(instructorNamed({ profileEnabled: true, canActForCompany, companyPublic })).toBe(
          companyMarkVisible({ canActForCompany, companyPublic }),
        );
      }
    }
  });
});

describe("слова у каждого отказа", () => {
  it("у каждой причины двери есть свои слова", () => {
    const err = (en.classes as Record<string, any>).writeTeacher.err as Record<string, string>;
    const reasons = [
      "booking_cancelled",
      "slot_cancelled",
      "window_closed",
      "not_named",
      "self_thread",
      "blocked",
      "profile_off",
      "body_required",
      "body_too_long",
      "daily_limit",
      "unanswered_limit",
      "unauth",
      "not_found",
      "reason_required",
      "not_specialist",
    ];
    for (const reason of reasons) expect(err[reason], reason).toBeTruthy();
  });

  it("пометка «по занятию» подписана в нитке с преподавателем", () => {
    expect((en.proChats as Record<string, unknown>).aboutClass as string).toContain("{name}");
  });
});
