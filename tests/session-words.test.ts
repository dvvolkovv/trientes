import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import { SESSION_WORD_KEYS, sessionWord } from "@/lib/classes/session-words";

function get(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);
}

describe("слова сеанса (после JF)", () => {
  it("у занятия ключ прежний, у услуги и аренды — двойник", () => {
    expect(sessionWord("ticket.title", "CLASS")).toBe("ticket.title");
    expect(sessionWord("ticket.title", "SERVICE")).toBe("session.ticket.title");
    expect(sessionWord("ticket.title", "BOOKING")).toBe("session.ticket.title");
    expect(sessionWord("ticket.state.booked", "SERVICE")).toBe("ticket.state.booked");
    expect(sessionWord("ticket.title", null)).toBe("ticket.title");
  });
  it("у каждого двойника есть и строка, и прежний ключ", () => {
    for (const key of SESSION_WORD_KEYS) {
      expect(typeof get(en.classes, key), key).toBe("string");
      expect(typeof get(en.classes, `session.${key}`), `session.${key}`).toBe("string");
    }
  });
});
