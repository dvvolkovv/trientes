/**
 * Гарантия, возврат и перенос записи (ТЗ WPP 12.6), слайс EJ. Спека
 * `docs/superpowers/specs/2026-12-07-wpp-warranty-returns-reschedule-design.md`.
 */
import { describe, expect, it } from "vitest";
import {
  MAX_WARRANTY_MONTHS,
  parseReturns,
  parseWarranty,
  rescheduleAllowed,
  rescheduleTargetAllowed,
  sellerReturns,
  sellerWarranty,
} from "@/lib/products/warranty";

describe("parseWarranty", () => {
  it("принимает срок месяцами и условия словами", () => {
    const r = parseWarranty({ warrantyMonths: "24", warrantyTerms: "  Гарантия на корпус  " });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.warrantyMonths).toBe(24);
      expect(r.value.warrantyTerms).toBe("Гарантия на корпус");
    }
  });

  it("пустое поле — гарантии не названо, а не ноль месяцев", () => {
    const r = parseWarranty({ warrantyMonths: "", warrantyTerms: "" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.warrantyMonths).toBeNull();
      expect(r.value.warrantyTerms).toBeNull();
    }
  });

  it("ноль гарантией не является и отвергается вслух", () => {
    expect(parseWarranty({ warrantyMonths: "0" }).ok).toBe(false);
  });

  it("дробное, отрицательное и запредельное отвергаются", () => {
    expect(parseWarranty({ warrantyMonths: "12.5" }).ok).toBe(false);
    expect(parseWarranty({ warrantyMonths: "-6" }).ok).toBe(false);
    expect(parseWarranty({ warrantyMonths: String(MAX_WARRANTY_MONTHS + 1) }).ok).toBe(false);
  });

  it("условия без срока законны: «пожизненная гарантия» выражается словами", () => {
    const r = parseWarranty({ warrantyTerms: "Пожизненная гарантия на раму" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.warrantyMonths).toBeNull();
  });
});

describe("parseReturns", () => {
  it("срок возврата днями и условия словами", () => {
    const r = parseReturns({ returnDays: "14", returnPolicy: "Без объяснения причин" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.returnDays).toBe(14);
  });

  it("ноль дней возвратом не является", () => {
    expect(parseReturns({ returnDays: "0" }).ok).toBe(false);
  });
});

describe("sellerWarranty — страна сильнее предложения", () => {
  const offer = { months: 24, terms: "общая гарантия" };

  it("страна назвала свои месяцы — берутся её месяцы и её слова как пара", () => {
    const r = sellerWarranty({ offer, country: { months: 72, terms: null } });
    expect(r.months).toBe(72);
    // Слова общего обещания писаны под другой срок: тащить их к чужому числу нельзя.
    expect(r.terms).toBeNull();
    expect(r.fromCountry).toBe(true);
  });

  it("страна молчит — гарантия предложения", () => {
    const r = sellerWarranty({ offer, country: { months: null, terms: null } });
    expect(r.months).toBe(24);
    expect(r.terms).toBe("общая гарантия");
    expect(r.fromCountry).toBe(false);
  });

  it("строки страны нет вовсе — гарантия предложения", () => {
    const r = sellerWarranty({ offer, country: null });
    expect(r.months).toBe(24);
    expect(r.fromCountry).toBe(false);
  });

  it("гарантии не названо ни на одном уровне — её нет", () => {
    const r = sellerWarranty({ offer: { months: null, terms: null }, country: null });
    expect(r.months).toBeNull();
    expect(r.terms).toBeNull();
  });
});

describe("sellerReturns — лестница страна → предложение → предприятие", () => {
  const company = { days: 14, policy: "политика предприятия" };

  it("страна сильнее всех", () => {
    const r = sellerReturns({
      country: { days: 30, policy: null },
      offer: { days: 21, policy: "у предложения" },
      company,
    });
    expect(r.days).toBe(30);
    expect(r.source).toBe("country");
  });

  it("страна молчит — возврат предложения (ступень, которую достроил слайс EJ)", () => {
    const r = sellerReturns({ country: null, offer: { days: 21, policy: null }, company });
    expect(r.days).toBe(21);
    expect(r.source).toBe("offer");
  });

  it("предложение молчит — политика предприятия", () => {
    const r = sellerReturns({ country: null, offer: { days: null, policy: null }, company });
    expect(r.days).toBe(14);
    expect(r.source).toBe("company");
  });

  it("уровень, назвавший только слова, считается названным", () => {
    const r = sellerReturns({
      country: null,
      offer: { days: null, policy: "обмен в магазине" },
      company,
    });
    expect(r.days).toBeNull();
    expect(r.policy).toBe("обмен в магазине");
    expect(r.source).toBe("offer");
  });

  it("не назвал никто — возврата не обещано, и источника нет", () => {
    const r = sellerReturns({
      country: null,
      offer: { days: null, policy: null },
      company: { days: null, policy: null },
    });
    expect(r.source).toBeNull();
  });
});

describe("rescheduleAllowed — перенос записи", () => {
  const now = new Date("2026-12-10T10:00:00Z");
  const from = { id: "s1", startsAt: new Date("2026-12-11T18:00:00Z"), offerId: "o1" };
  const booked = { status: "BOOKED" as const, movedFromSlotId: null };

  it("своевременный перенос живой записи разрешён", () => {
    expect(rescheduleAllowed(booked, from, { now, late: false }).ok).toBe(true);
  });

  it("поздно отменять — поздно и переносить: удержание без денег", () => {
    const r = rescheduleAllowed(booked, from, { now, late: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("too_late");
  });

  it("второй перенос запрещён: место не гуляет по расписанию", () => {
    const r = rescheduleAllowed({ status: "BOOKED", movedFromSlotId: "s0" }, from, { now, late: false });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("already_moved");
  });

  it("снятая запись и начавшееся занятие не переносятся", () => {
    expect(rescheduleAllowed({ status: "CANCELLED", movedFromSlotId: null }, from, { now, late: false }).ok).toBe(false);
    expect(
      rescheduleAllowed(booked, { ...from, startsAt: new Date("2026-12-09T18:00:00Z") }, { now, late: false }).ok,
    ).toBe(false);
  });
});

describe("rescheduleTargetAllowed — куда переносить", () => {
  const now = new Date("2026-12-10T10:00:00Z");
  const from = { id: "s1", offerId: "o1" };
  const target = {
    id: "s2",
    offerId: "o1",
    status: "SCHEDULED" as const,
    startsAt: new Date("2026-12-12T18:00:00Z"),
    capacity: 10,
    bookedSeats: 3,
  };

  it("живое будущее занятие того же предложения со свободным местом", () => {
    expect(rescheduleTargetAllowed(from, target, now).ok).toBe(true);
  });

  it("то же занятие, чужое предложение, отменённое и начавшееся — отказ со своим кодом", () => {
    expect(rescheduleTargetAllowed(from, { ...target, id: "s1" }, now)).toMatchObject({ reason: "same_slot" });
    expect(rescheduleTargetAllowed(from, { ...target, offerId: "o2" }, now)).toMatchObject({ reason: "other_offer" });
    expect(rescheduleTargetAllowed(from, { ...target, status: "CANCELLED" }, now)).toMatchObject({
      reason: "target_cancelled",
    });
    expect(
      rescheduleTargetAllowed(from, { ...target, startsAt: new Date("2026-12-09T18:00:00Z") }, now),
    ).toMatchObject({ reason: "target_started" });
  });

  it("мест не осталось — отказ; безлимит переполнить нельзя", () => {
    expect(rescheduleTargetAllowed(from, { ...target, bookedSeats: 10 }, now)).toMatchObject({
      reason: "target_full",
    });
    expect(rescheduleTargetAllowed(from, { ...target, capacity: null, bookedSeats: 999 }, now).ok).toBe(true);
  });
});
