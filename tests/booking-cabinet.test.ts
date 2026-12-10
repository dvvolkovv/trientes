import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import { bookingIcsFilename, bookingsIcs, type BookingIcsRow } from "../src/lib/classes/booking-ics";
import { bringWithOf } from "../src/lib/classes/read";
import { COMPANY_TILES, tileVisible } from "../src/lib/cabinet/company-nav";
import { attrValueOf, pickAttributes } from "../src/lib/products/variants";
import type { TeamPermissions } from "../src/lib/company-team/permissions";

const WORDS = {
  calendarName: "My classes — Trientes",
  online: "Online",
  bringWith: (value: string) => `What to bring: ${value}`,
};

const NOW = new Date("2026-12-10T12:00:00.000Z");

const row = (over: Partial<BookingIcsRow> = {}): BookingIcsRow => ({
  bookingId: "b1",
  name: "Хатха-йога",
  startsAt: new Date("2026-12-12T18:00:00.000Z"),
  endsAt: new Date("2026-12-12T19:00:00.000Z"),
  timezone: "Europe/Prague",
  place: "Студия, Praha",
  online: false,
  bringWith: "Коврик и полотенце",
  userId: "u1",
  ...over,
});

describe("календарь моих занятий (слайс FI)", () => {
  it("время стоит в поясе занятия, а не в UTC", () => {
    const text = bookingsIcs([row()], WORDS, NOW, "https://trientes.org/ru/cabinet/classes") ?? "";
    // 18:00 UTC в Праге зимой — 19:00 «настенных».
    expect(text).toContain("DTSTART;TZID=Europe/Prague:20261212T190000");
    expect(text).toContain("DTEND;TZID=Europe/Prague:20261212T200000");
  });

  it("в файле нет ни ссылки на билет, ни ссылки на трансляцию", () => {
    const text = bookingsIcs([row()], WORDS, NOW, "https://trientes.org/ru/cabinet/classes") ?? "";
    expect(text).not.toContain("/ticket/");
    expect(text).not.toContain("zoom");
    expect(text).toContain("https://trientes.org/ru/cabinet/classes");
  });

  it("«что взять с собой» попадает в описание, место — в LOCATION", () => {
    const text = bookingsIcs([row()], WORDS, NOW, "https://trientes.org/ru/cabinet/classes") ?? "";
    expect(text).toContain("What to bring: Коврик и полотенце");
    expect(text).toContain("LOCATION:Студия\\, Praha");
  });

  it("у онлайн-занятия вместо адреса стоит слово «онлайн»", () => {
    const text = bookingsIcs([row({ online: true, place: null })], WORDS, NOW, "https://trientes.org/ru/cabinet/classes") ?? "";
    expect(text).toContain("LOCATION:Online");
  });

  it("будильника в файле нет: напоминание у нас своё (DZ)", () => {
    const text = bookingsIcs([row()], WORDS, NOW, "https://trientes.org/ru/cabinet/classes") ?? "";
    expect(text).not.toContain("VALARM");
  });

  it("ни одного события — это null, а не пустой файл", () => {
    expect(bookingsIcs([], WORDS, NOW, "https://trientes.org/ru/cabinet/classes")).toBeNull();
  });

  it("негодный пояс события не даёт: время без пояса уехало бы на часы", () => {
    expect(bookingsIcs([row({ timezone: "Mars/Olympus" })], WORDS, NOW, "https://trientes.org/ru/cabinet/classes")).toBeNull();
  });

  it("имя файла различает одну запись и все", () => {
    expect(bookingIcsFilename("b1")).toBe("trientes-class-b1.ics");
    expect(bookingIcsFilename(null)).toBe("trientes-my-classes.ics");
  });

  it("у каждой записи свой UID: два человека не слипаются в одном календаре", () => {
    const text =
      bookingsIcs([row(), row({ bookingId: "b2", userId: "u1" })], WORDS, NOW, "https://trientes.org/ru/cabinet/classes") ?? "";
    expect(text).toContain("UID:booking-b1-u1@trientes.org");
    expect(text).toContain("UID:booking-b2-u1@trientes.org");
  });
});

describe("«что взять с собой» (слайс FI)", () => {
  const attrs = (value: string) => [{ key: "bringWith", value }];

  it("своё поле вида сильнее модели", () => {
    expect(bringWithOf({ attributes: attrs("Своё"), parent: { attributes: attrs("Модели") } })).toBe("Своё");
  });

  it("пустой список вида берёт характеристики модели целиком — правило наследования DT", () => {
    expect(bringWithOf({ attributes: [], parent: { attributes: attrs("Модели") } })).toBe("Модели");
    expect(pickAttributes([], attrs("Модели"))).toEqual(attrs("Модели"));
  });

  it("нет поля или оно пустое — `null`, а не пустая строка", () => {
    expect(bringWithOf({ attributes: [{ key: "level", value: "beginner" }], parent: null })).toBeNull();
    expect(bringWithOf({ attributes: attrs("   "), parent: null })).toBeNull();
    expect(attrValueOf(null, "bringWith")).toBeNull();
  });
});

describe("дверь преподавателя (слайс FI)", () => {
  const none: TeamPermissions = {};
  const tile = (key: string) => COMPANY_TILES.find((t) => t.key === key)!;

  it("назначенный инструктор видит расписание без права на раздел", () => {
    expect(tileVisible(tile("classes"), { permissions: none, isOwner: false, selfWork: ["classes"] })).toBe(true);
  });

  it("без своей работы и без права плитки нет: она вела бы в пустой список", () => {
    expect(tileVisible(tile("classes"), { permissions: none, isOwner: false, selfWork: [] })).toBe(false);
    expect(tileVisible(tile("classes"), { permissions: none, isOwner: false })).toBe(false);
  });

  it("абонементы своей работой не открываются: инструктор ведёт занятие, а не выдаёт пропуска", () => {
    expect(tileVisible(tile("passes"), { permissions: none, isOwner: false, selfWork: ["classes"] })).toBe(false);
  });

  it("право на раздел по-прежнему открывает плитку", () => {
    expect(
      tileVisible(tile("classes"), { permissions: { classes: "VIEW" }, isOwner: false, selfWork: [] }),
    ).toBe(true);
  });

  it("признак своей работы стоит только у расписания", () => {
    expect(COMPANY_TILES.filter((t) => t.selfWork).map((t) => t.key)).toEqual(["classes"]);
  });
});

describe("слова слайса FI", () => {
  it("у новых строк кабинета есть подписи", () => {
    expect(typeof en.classes.bringWith).toBe("string");
    expect(typeof en.classes.askStudio).toBe("string");
    expect(typeof en.classes.ics.one).toBe("string");
    expect(typeof en.classes.ics.all).toBe("string");
    expect(typeof en.classes.ics.calendarName).toBe("string");
  });

  it("пометка «по занятию» и её отказ названы словами", () => {
    expect(en.customerMessages.aboutClass).toContain("{name}");
    expect(en.customerMessages.aboutClass).toContain("{when}");
    expect(typeof en.customerMessages.errors.slot_unknown).toBe("string");
  });
});
