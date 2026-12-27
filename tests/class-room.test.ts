import { describe, expect, it } from "vitest";
import { parseRoom, roomClash, roomKey, ROOM_MAX } from "@/lib/classes/room";

const at = (h: number, m = 0) => new Date(Date.UTC(2027, 0, 4, h, m));

describe("комната внутри точки (JK)", () => {
  it("разбирает слово продавца", () => {
    expect(parseRoom("  Большой   зал ")).toEqual({ ok: true, value: "Большой зал" });
    expect(parseRoom("")).toEqual({ ok: true, value: null });
    expect(parseRoom(null)).toEqual({ ok: true, value: null });
    expect(parseRoom("x".repeat(ROOM_MAX + 1)).ok).toBe(false);
    expect(parseRoom("зал\u0007").ok).toBe(false);
  });
  it("регистр и пробелы — одна комната", () => {
    expect(roomKey("Большой  ЗАЛ")).toBe(roomKey("большой зал"));
  });
  it("пересечение в той же комнате — бронь, встык и в другой комнате — нет", () => {
    const planned = [{ startsAt: at(10), endsAt: at(11) }];
    expect(roomClash(planned, "Зал 1", [{ startsAt: at(10, 30), endsAt: at(11, 30), room: "зал 1" }])).toBe(true);
    expect(roomClash(planned, "Зал 1", [{ startsAt: at(11), endsAt: at(12), room: "Зал 1" }])).toBe(false);
    expect(roomClash(planned, "Зал 1", [{ startsAt: at(10), endsAt: at(11), room: "Зал 2" }])).toBe(false);
    expect(roomClash(planned, "Зал 1", [{ startsAt: at(10), endsAt: at(11), room: null }])).toBe(false);
  });
});
