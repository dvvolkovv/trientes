import { describe, it, expect } from "vitest";
import {
  PRAISE_NOTE_CHARS,
  THANKS_DELAY_MIN,
  parsePraiseNote,
  praiseAllowed,
  praiseNoticeDue,
  praiseView,
  thanksDue,
} from "@/lib/classes/praise";

const END = new Date("2026-12-20T10:00:00Z");
const slot = { endsAt: END, status: "SCHEDULED" };

describe("похвала ученику (слайс HQ)", () => {
  it("хвалить можно только за посещённое занятие", () => {
    expect(praiseAllowed({ status: "ATTENDED" })).toBe(true);
    for (const status of ["BOOKED", "NO_SHOW", "CANCELLED"]) {
      expect(praiseAllowed({ status })).toBe(false);
    }
  });

  it("фраза необязательна, но длиннее предела не принимается", () => {
    expect(parsePraiseNote(null)).toEqual({ ok: true, note: null });
    expect(parsePraiseNote("   ")).toEqual({ ok: true, note: null });
    expect(parsePraiseNote("  молодец  ")).toEqual({ ok: true, note: "молодец" });
    expect(parsePraiseNote("x".repeat(PRAISE_NOTE_CHARS))).toEqual({
      ok: true,
      note: "x".repeat(PRAISE_NOTE_CHARS),
    });
    expect(parsePraiseNote("x".repeat(PRAISE_NOTE_CHARS + 1))).toEqual({ ok: false, reason: "note_too_long" });
  });

  it("снятая похвала не видна: снимка не делаем", () => {
    expect(praiseView({ praisedAt: null, praiseNote: "молодец" })).toBeNull();
    expect(praiseView({ praisedAt: END, praiseNote: null })).toEqual({ on: true, note: null });
    expect(praiseView({ praisedAt: END, praiseNote: "молодец" })).toEqual({ on: true, note: "молодец" });
  });
});

describe("благодарность после занятия (слайс HQ)", () => {
  const after = (min: number) => new Date(END.getTime() + min * 60_000);

  it("ждёт час после конца занятия", () => {
    const booking = { status: "ATTENDED", thanksSentAt: null, slot };
    expect(thanksDue(booking, after(THANKS_DELAY_MIN - 1))).toBe(false);
    expect(thanksDue(booking, after(THANKS_DELAY_MIN))).toBe(true);
  });

  it("шлём только тому, чей приход отмечен", () => {
    for (const status of ["BOOKED", "NO_SHOW", "CANCELLED"]) {
      expect(thanksDue({ status, thanksSentAt: null, slot }, after(120))).toBe(false);
    }
  });

  it("второй раз не шлём и у снятого занятия не шлём вовсе", () => {
    expect(thanksDue({ status: "ATTENDED", thanksSentAt: after(70), slot }, after(120))).toBe(false);
    expect(
      thanksDue({ status: "ATTENDED", thanksSentAt: null, slot: { endsAt: END, status: "CANCELLED" } }, after(120)),
    ).toBe(false);
  });
});

describe("весть о похвале (слайс HQ)", () => {
  it("поставленная до благодарности своей вести не получает", () => {
    // Благодарности ещё не было: похвала уйдёт внутри неё, и штамп поставит тот же прогон.
    expect(praiseNoticeDue({ praisedAt: END, praiseNotifiedAt: null, thanksSentAt: null })).toBe(false);
  });

  it("поздняя похвала шлёт свою весть ровно один раз", () => {
    expect(praiseNoticeDue({ praisedAt: END, praiseNotifiedAt: null, thanksSentAt: END })).toBe(true);
    expect(praiseNoticeDue({ praisedAt: END, praiseNotifiedAt: END, thanksSentAt: END })).toBe(false);
  });

  it("без похвалы вести нет", () => {
    expect(praiseNoticeDue({ praisedAt: null, praiseNotifiedAt: null, thanksSentAt: END })).toBe(false);
  });
});
