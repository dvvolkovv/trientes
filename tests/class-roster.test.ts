import { describe, expect, it } from "vitest";
import {
  STUDENT_NOTE_CHARS,
  nameShareable,
  realNameOf,
  rosterIdentity,
  validateStudentNote,
} from "@/lib/classes/roster";
import { instructorToStudentAllowed } from "@/lib/classes/instructor-chat";
import { postBlockedFor, validateInstructorPost } from "@/lib/specialists/messages";

/**
 * Рабочий лист преподавателя (слайс FL, решение B2).
 */

const user = (over: Partial<{ firstName: string | null; lastName: string | null; name: string | null; username: string | null }> = {}) => ({
  firstName: null,
  lastName: null,
  name: null,
  username: "anna_p",
  ...over,
});

describe("имя по согласию", () => {
  it("имя из профиля без подстановки имени входа", () => {
    expect(realNameOf(user({ firstName: "Анна", lastName: "Петрова" }))).toBe("Анна Петрова");
    expect(realNameOf(user({ name: "Анна П." }))).toBe("Анна П.");
    // Имени нет — пусто, а не `anna_p`: иначе согласие «показать имя» показывало бы логин.
    expect(realNameOf(user())).toBe("");
    expect(nameShareable(user())).toBe(false);
    expect(nameShareable(user({ firstName: "Анна" }))).toBe(true);
  });

  it("согласие читается на момент показа, снимка имени нет", () => {
    const u = user({ firstName: "Анна", lastName: "Петрова" });
    expect(rosterIdentity({ nameSharedAt: new Date(), user: u })).toEqual({ named: true, label: "Анна Петрова" });
    // Отозвал — имя исчезло тем же запросом (правило FJ).
    expect(rosterIdentity({ nameSharedAt: null, user: u })).toEqual({ named: false, label: "@anna_p" });
  });

  it("согласие без имени в профиле имени не создаёт", () => {
    expect(rosterIdentity({ nameSharedAt: new Date(), user: user() })).toEqual({ named: false, label: "@anna_p" });
  });
});

describe("заметка о ученике", () => {
  it("пустая — отказ, а не удаление (правило BW)", () => {
    expect(validateStudentNote("   ")).toEqual({ ok: false, reason: "note_required" });
  });
  it("длинная отвергается, обычная обрезается по краям", () => {
    expect(validateStudentNote("x".repeat(STUDENT_NOTE_CHARS + 1))).toEqual({
      ok: false,
      reason: "note_too_long",
    });
    expect(validateStudentNote("  колено  ")).toEqual({ ok: true, body: "колено" });
  });
});

describe("дверь «преподаватель → ученик»", () => {
  const slot = (over: Partial<{ startsAt: Date; status: string; instructorUserId: string | null }> = {}) => ({
    startsAt: new Date("2026-12-10T10:00:00Z"),
    status: "SCHEDULED",
    instructorUserId: "pro",
    ...over,
  });
  const now = new Date("2026-12-10T12:00:00Z");

  it("пишет только назначенный инструктор", () => {
    expect(instructorToStudentAllowed({ status: "BOOKED" }, slot(), { userId: "pro", now })).toEqual({ ok: true });
    expect(instructorToStudentAllowed({ status: "BOOKED" }, slot(), { userId: "boss", now })).toEqual({
      ok: false,
      reason: "not_instructor",
    });
    expect(
      instructorToStudentAllowed({ status: "BOOKED" }, slot({ instructorUserId: null }), { userId: "pro", now }),
    ).toEqual({ ok: false, reason: "not_instructor" });
  });

  it("отменённая запись и снятое занятие двери не открывают", () => {
    expect(instructorToStudentAllowed({ status: "CANCELLED" }, slot(), { userId: "pro", now })).toEqual({
      ok: false,
      reason: "booking_cancelled",
    });
    expect(instructorToStudentAllowed({ status: "BOOKED" }, slot({ status: "CANCELLED" }), { userId: "pro", now })).toEqual(
      { ok: false, reason: "slot_cancelled" },
    );
  });

  it("окно — то же, что у двери ученика: 30 дней", () => {
    const late = new Date("2026-12-10T10:00:00Z");
    late.setDate(late.getDate() + 31);
    expect(instructorToStudentAllowed({ status: "BOOKED" }, slot(), { userId: "pro", now: late })).toEqual({
      ok: false,
      reason: "window_closed",
    });
  });
});

describe("блокировка любой стороной", () => {
  it("живая нитка открыта обеим", () => {
    const open = { blockedAt: null, blockedBySide: null } as const;
    expect(postBlockedFor("CUSTOMER", open)).toBe(false);
    expect(postBlockedFor("SPECIALIST", open)).toBe(false);
  });

  it("нельзя писать в нитку, закрытую собеседником", () => {
    const byPro = { blockedAt: new Date(), blockedBySide: "SPECIALIST" } as const;
    expect(postBlockedFor("CUSTOMER", byPro)).toBe(true);
    // Объяснить свою блокировку словами вправе тот, кто закрыл (решение BQ).
    expect(postBlockedFor("SPECIALIST", byPro)).toBe(false);

    const byStudent = { blockedAt: new Date(), blockedBySide: "CUSTOMER" } as const;
    expect(postBlockedFor("SPECIALIST", byStudent)).toBe(true);
    expect(postBlockedFor("CUSTOMER", byStudent)).toBe(false);
  });

  it("пустая сторона у прежних строк читается как «закрыл специалист»", () => {
    const old = { blockedAt: new Date(), blockedBySide: null } as const;
    expect(postBlockedFor("CUSTOMER", old)).toBe(true);
    expect(postBlockedFor("SPECIALIST", old)).toBe(false);
  });
});

describe("первое сообщение преподавателя идёт под потолками заказчика", () => {
  const ctx = { blocked: false, self: false, todayCount: 0, unansweredCount: 0 };
  it("обычное проходит", () => {
    expect(validateInstructorPost("как ваше колено?", ctx)).toEqual({ ok: true });
  });
  it("суточный потолок и поток в тишину держат и его", () => {
    expect(validateInstructorPost("ещё", { ...ctx, todayCount: 30 })).toEqual({ ok: false, reason: "daily_limit" });
    expect(validateInstructorPost("ещё", { ...ctx, unansweredCount: 10 })).toEqual({
      ok: false,
      reason: "unanswered_limit",
    });
  });
  it("закрытая собеседником нитка не принимает первой фразы", () => {
    expect(validateInstructorPost("привет", { ...ctx, blocked: true })).toEqual({ ok: false, reason: "blocked" });
  });
});
