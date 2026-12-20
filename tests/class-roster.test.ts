import { describe, expect, it } from "vitest";
import {
  CONTACT_REQUEST_GAP_MS,
  contactRequestAllowed,
  contactState,
  contactsShareable,
  visibleContacts,
} from "@/lib/classes/contacts";
import {
  BULK_MAX,
  GROUP_MESSAGE_GAP_MS,
  groupSendAllowed,
  splitRemindable,
  validateBulkSelection,
} from "@/lib/classes/roster-actions";
import { avatarInitial, avatarHue, avatarGradient } from "@/lib/ui/avatar";
import { buildRosterRows, liveRows } from "@/lib/classes/roster-view";

const NOW = new Date("2026-12-18T12:00:00Z");

describe("согласие на контакты (слайс GZ)", () => {
  it("нет строки — нет согласия", () => {
    expect(contactState(null)).toBe("none");
  });

  it("просьба и согласие — разные состояния", () => {
    expect(contactState({ sharedAt: null, requestedAt: NOW })).toBe("asked");
    expect(contactState({ sharedAt: NOW, requestedAt: NOW })).toBe("shared");
  });

  it("отзыв позже просьбы отвечает на неё: «ждём ответа» перестаёт быть правдой", () => {
    const asked = new Date(NOW.getTime() - 2 * 3600_000);
    // Человек открыл и закрыл доступ после просьбы — просьба отвечена.
    expect(contactState({ sharedAt: null, requestedAt: asked, revokedAt: NOW })).toBe("none");
    // Отзыв **до** просьбы её не отменяет: студия спросила уже после него.
    expect(contactState({ sharedAt: null, requestedAt: NOW, revokedAt: asked })).toBe("asked");
    // Просьба без отзыва — по-прежнему ожидание ответа.
    expect(contactState({ sharedAt: null, requestedAt: asked, revokedAt: null })).toBe("asked");
  });

  it("контакты отдаются только при живом согласии", () => {
    const user = { email: "a@example.org", phone: "+43 1" };
    expect(visibleContacts("shared", user)).toEqual({ email: "a@example.org", phone: "+43 1" });
    // Забытая проверка должна давать пустоту, а не утечку.
    expect(visibleContacts("asked", user)).toEqual({ email: null, phone: null });
    expect(visibleContacts("none", user)).toEqual({ email: null, phone: null });
  });

  it("нечего открывать — согласие бессмысленно", () => {
    expect(contactsShareable({ email: null, phone: null })).toBe(false);
    expect(contactsShareable({ email: null, phone: "+43" })).toBe(true);
  });

  it("повтор просьбы не раньше суток, а у открытых контактов её нет вовсе", () => {
    expect(contactRequestAllowed(null, NOW).ok).toBe(true);
    const fresh = { sharedAt: null, requestedAt: new Date(NOW.getTime() - 3600_000) };
    const res = contactRequestAllowed(fresh, NOW);
    expect(res).toEqual({ ok: false, reason: "too_soon" });
    const old = { sharedAt: null, requestedAt: new Date(NOW.getTime() - CONTACT_REQUEST_GAP_MS - 1) };
    expect(contactRequestAllowed(old, NOW).ok).toBe(true);
    expect(contactRequestAllowed({ sharedAt: NOW, requestedAt: null }, NOW)).toEqual({
      ok: false,
      reason: "already_shared",
    });
  });
});

describe("работа пачкой (слайс GZ)", () => {
  it("пустой выбор — отказ со словами, повторы схлопываются", () => {
    expect(validateBulkSelection([])).toEqual({ ok: false, reason: "empty" });
    expect(validateBulkSelection(["a", "a", " ", "b"])).toEqual({ ok: true, ids: ["a", "b"] });
  });

  it("слишком большой выбор отвергается", () => {
    const many = Array.from({ length: BULK_MAX + 1 }, (_, i) => `id${i}`);
    expect(validateBulkSelection(many)).toEqual({ ok: false, reason: "too_many" });
  });

  it("одному писать можно всегда — рассылкой это не считается", () => {
    const slot = { groupMessageAt: new Date(NOW.getTime() - 1000) };
    expect(groupSendAllowed(slot, 1, NOW)).toEqual({ ok: true, counts: false });
  });

  it("группе — одна рассылка в сутки", () => {
    const fresh = { groupMessageAt: new Date(NOW.getTime() - 3600_000) };
    expect(groupSendAllowed(fresh, 5, NOW)).toEqual({ ok: false, reason: "too_soon" });
    const old = { groupMessageAt: new Date(NOW.getTime() - GROUP_MESSAGE_GAP_MS - 1) };
    expect(groupSendAllowed(old, 5, NOW)).toEqual({ ok: true, counts: true });
    expect(groupSendAllowed({ groupMessageAt: null }, 2, NOW)).toEqual({ ok: true, counts: true });
  });

  it("напоминание: отменённые и сегодня напомненные пропускаются и считаются", () => {
    const rows = [
      { id: "a", status: "BOOKED", manualRemindedAt: null },
      { id: "b", status: "CANCELLED", manualRemindedAt: null },
      { id: "c", status: "BOOKED", manualRemindedAt: new Date(NOW.getTime() - 3600_000) },
      { id: "d", status: "ATTENDED", manualRemindedAt: new Date(NOW.getTime() - 48 * 3600_000) },
    ];
    expect(splitRemindable(rows, NOW)).toEqual({ send: ["a", "d"], skipped: 2 });
  });
});

describe("аватар (слайс GZ)", () => {
  it("буква берётся из имени, иначе из логина", () => {
    expect(avatarInitial("Анна Петрова", "anna_p")).toBe("А");
    expect(avatarInitial(null, "@anna_p")).toBe("A");
    expect(avatarInitial(null, null)).toBe("?");
  });

  it("цвет один и тот же при каждой отрисовке", () => {
    expect(avatarHue("anna_p")).toBe(avatarHue("anna_p"));
    expect(avatarGradient("anna_p")).toBe(avatarGradient("anna_p"));
    expect(avatarHue("anna_p")).not.toBe(avatarHue("petr88"));
  });
});

describe("строки рабочего листа (слайс GZ)", () => {
  const user = {
    id: "u1",
    username: "anna_p",
    name: null,
    firstName: "Анна",
    lastName: "Петрова",
    image: null,
    email: "anna@example.org",
    phone: "+43 660 1",
  };
  const booking = {
    id: "b1",
    status: "BOOKED" as const,
    cancelledBySeller: false,
    lateCancel: false,
    nameSharedAt: null,
    manualRemindedAt: null,
    payMethod: "CASH" as const,
    payAmount: 25,
    payCurrency: "EUR",
    paidAt: null,
    praisedAt: null,
    praiseNote: null,
    passVisit: [],
    user,
  };
  const can = () => ({ mark: true, cash: true, write: true });

  it("без согласия — имя входа и ни одного контакта", () => {
    const [row] = buildRosterRows({
      bookings: [booking],
      extras: { visits: new Map(), notes: new Map(), contacts: new Map(), lastVisit: new Map() },
      can,
      now: NOW,
    });
    expect(row.title).toBe("@anna_p");
    expect(row.named).toBe(false);
    expect(row.contacts).toMatchObject({ state: "none", phone: null, email: null, canAsk: true });
    expect(row.pay).toBe("awaiting_cash");
    expect(row.payAmount).toBe("25 EUR");
  });

  it("с согласием на имя и контакты видно и то, и другое", () => {
    const [row] = buildRosterRows({
      bookings: [{ ...booking, nameSharedAt: NOW }],
      extras: {
        visits: new Map([["u1", 12]]),
        notes: new Map([["u1", { body: "колено" }]]),
        contacts: new Map([["u1", { sharedAt: NOW, requestedAt: null }]]),
        lastVisit: new Map([["u1", new Date("2026-12-11T18:00:00Z")]]),
      },
      can,
      now: NOW,
    });
    expect(row.title).toBe("Анна Петрова");
    expect(row.visits).toBe(12);
    expect(row.note).toBe("колено");
    expect(row.contacts).toMatchObject({ state: "shared", phone: "+43 660 1", email: "anna@example.org" });
    // Открытые контакты просить незачем — кнопки нет вовсе (правило BI).
    expect(row.contacts.canAsk).toBe(false);
    expect(row.lastVisitAt).toBe("2026-12-11T18:00:00.000Z");
  });

  it("сегодняшнее напоминание помечено, а отменённые не считаются группой", () => {
    const rows = buildRosterRows({
      bookings: [
        { ...booking, manualRemindedAt: new Date(NOW.getTime() - 3600_000) },
        { ...booking, id: "b2", status: "CANCELLED" as const },
      ],
      extras: { visits: new Map(), notes: new Map(), contacts: new Map(), lastVisit: new Map() },
      can,
      now: NOW,
    });
    expect(rows[0].remindedToday).toBe(true);
    expect(liveRows(rows)).toHaveLength(1);
  });

  it("человек без телефона и почты: просить нечего, и это сказано полем", () => {
    const [row] = buildRosterRows({
      bookings: [{ ...booking, user: { ...user, email: null, phone: null } }],
      extras: { visits: new Map(), notes: new Map(), contacts: new Map(), lastVisit: new Map() },
      can,
      now: NOW,
    });
    expect(row.contacts.nothingToShare).toBe(true);
    expect(row.contacts.canAsk).toBe(false);
  });
});
