import { describe, expect, it } from "vitest";
import {
  dutyState,
  enableBlocker,
  parseProfileInput,
  visibleOnMap,
  RADIUS_MAX,
} from "../src/lib/specialists/profile";
import {
  availabilityEmpty,
  defaultAvailability,
  localDayHour,
  onDutyNow,
  parseAvailability,
  activeSlots,
} from "../src/lib/specialists/availability";
import { normalizeSkills, MAX_SKILLS, SPECIALIST_SKILLS } from "../src/lib/specialists/skills";
import { allTimezones } from "../src/lib/timezones";
import { circlePolygon, zoneBounds } from "../src/lib/specialists/zone-geo";
import {
  sideOf,
  unreadFor,
  validateCustomerPost,
  validateSpecialistReply,
  validateBlockReason,
  PRO_BODY_CHARS,
} from "../src/lib/specialists/messages";

const WEEK = defaultAvailability();
/** Пятница, 14:00 в Праге (UTC+1 зимой). */
const FRI_DAY = new Date("2026-12-04T13:00:00Z");
/** Пятница, 04:00 в Праге — вне любой части суток. */
const FRI_NIGHT = new Date("2026-12-04T03:00:00Z");

describe("профессии специалиста", () => {
  it("выдуманный ключ не проходит, повторы схлопываются, порядок — реестра", () => {
    expect(normalizeSkills(["tiler", "plumber", "plumber", "nosuch"])).toEqual(["plumber", "tiler"]);
  });

  it("больше пяти профессий не берём", () => {
    expect(normalizeSkills([...SPECIALIST_SKILLS]).length).toBe(MAX_SKILLS);
  });

  it("чужая форма читается как пусто, а не падает", () => {
    expect(normalizeSkills("plumber")).toEqual([]);
    expect(normalizeSkills(null)).toEqual([]);
  });
});

describe("разбор формы профиля", () => {
  const base = { skills: ["plumber"], radiusKm: 6, timezone: "Europe/Prague" };

  it("ссылка в тексте отвергается вслух — страница публичная, а регистрация открытая", () => {
    for (const field of ["headline", "about", "priceText", "zoneLabel"] as const) {
      const res = parseProfileInput({ ...base, [field]: "пишите на example.com" });
      expect(res.ok, field).toBe(false);
      if (!res.ok) expect(res.reason).toBe("text_has_link");
    }
  });

  it("(0,0) местом не считается, и половина координаты тоже", () => {
    expect(parseProfileInput({ ...base, zoneLat: 0, zoneLon: 0 }).ok).toBe(false);
    expect(parseProfileInput({ ...base, zoneLat: 50.08 }).ok).toBe(false);
  });

  it("радиус держится в пределах", () => {
    expect(parseProfileInput({ ...base, radiusKm: 0 }).ok).toBe(false);
    expect(parseProfileInput({ ...base, radiusKm: RADIUS_MAX + 1 }).ok).toBe(false);
    const ok = parseProfileInput({ ...base, radiusKm: "7,5" });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.values.radiusKm).toBe(8);
  });

  it("имя пояса приводится к тому, которое знает платформа", () => {
    // У зоны бывает два имени (`Europe/Kyiv` и `Europe/Kiev`), а в списке
    // платформы лежит ровно одно: подставленное второе не нашлось бы в
    // выпадающем списке — человек увидел бы пустой выбор вместо своего пояса.
    const res = parseProfileInput({ ...base, timezone: "Europe/Kiev" });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.values.timezone).not.toBeNull();
      expect(allTimezones()).toContain(res.values.timezone);
    }
    expect(parseProfileInput({ ...base, timezone: "Mars/Olympus" }).ok).toBe(false);
  });

  it("пустые поля остаются пустыми, а не нулями", () => {
    const res = parseProfileInput({ skills: [] });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.values.headline).toBeNull();
      expect(res.values.zoneLat).toBeNull();
      expect(res.values.skills).toEqual([]);
    }
  });

  it("перевод строки в рассказе о себе разрешён, управляющий знак — нет", () => {
    const ok = parseProfileInput({ ...base, about: "Первая строка\nвторая строка" });
    expect(ok.ok).toBe(true);
    const bad = parseProfileInput({ ...base, about: "строказвонок" });
    expect(bad.ok).toBe(false);
  });
});

describe("почему профиль нельзя включить", () => {
  const full = {
    skills: ["plumber"],
    zoneLat: 50.08,
    zoneLon: 14.42,
    timezone: "Europe/Prague",
    availability: WEEK,
  };

  it("полный профиль включается", () => {
    expect(enableBlocker(full)).toBeNull();
  });

  it("каждая нехватка названа своим кодом", () => {
    expect(enableBlocker({ ...full, skills: [] })).toBe("skills_required");
    expect(enableBlocker({ ...full, zoneLat: null })).toBe("zone_required");
    expect(enableBlocker({ ...full, timezone: null })).toBe("timezone_required");
    expect(enableBlocker({ ...full, availability: parseAvailability({}) })).toBe("hours_empty");
  });
});

describe("график и состояние", () => {
  it("местный день и час считаются в поясе специалиста, а не сервера", () => {
    expect(localDayHour(FRI_DAY, "Europe/Prague")).toEqual({ day: "fri", hour: 14 });
    expect(localDayHour(FRI_DAY, "Australia/Sydney")).toEqual({ day: "sat", hour: 0 });
  });

  it("негодный пояс не превращается в догадку", () => {
    expect(localDayHour(FRI_DAY, "Nowhere/Nothing")).toBeNull();
    expect(onDutyNow(WEEK, "Nowhere/Nothing", FRI_DAY)).toBeNull();
    expect(onDutyNow(WEEK, null, FRI_DAY)).toBeNull();
  });

  it("час попадает в часть суток только внутри её границ", () => {
    expect(onDutyNow(WEEK, "Europe/Prague", FRI_DAY)).toBe(true);
    expect(onDutyNow(WEEK, "Europe/Prague", FRI_NIGHT)).toBe(false);
  });

  it("пустой график — это «не задан», а не «работаю всегда»", () => {
    expect(availabilityEmpty(parseAvailability({}))).toBe(true);
    expect(availabilityEmpty(WEEK)).toBe(false);
  });

  it("чужая форма графика читается как пустая неделя", () => {
    const week = parseAvailability({ mon: "yes", tue: [1, 0] });
    expect(week.mon).toEqual([false, false, false]);
    expect(week.tue).toEqual([true, false, false]);
  });

  it("сводка графика перечисляет только занятые части суток", () => {
    expect(activeSlots(WEEK)).toEqual([
      { day: "mon", slots: ["day", "evening"] },
      { day: "tue", slots: ["day", "evening"] },
      { day: "wed", slots: ["day", "evening"] },
      { day: "thu", slots: ["day", "evening"] },
      { day: "fri", slots: ["day", "evening"] },
    ]);
  });

  it("«занят» и «вне графика» — разные состояния, без пояса — «не знаю»", () => {
    const p = { availableNow: true, timezone: "Europe/Prague", availability: WEEK };
    expect(dutyState(p, FRI_DAY)).toBe("free");
    expect(dutyState(p, FRI_NIGHT)).toBe("off_schedule");
    expect(dutyState({ ...p, availableNow: false }, FRI_DAY)).toBe("busy");
    expect(dutyState({ ...p, timezone: null }, FRI_DAY)).toBe("unknown");
  });
});

describe("видимость на карте", () => {
  const live = {
    enabled: true,
    zoneLat: 50.08,
    zoneLon: 14.42,
    availableNow: true,
    timezone: "Europe/Prague",
    availability: WEEK,
  };

  it("три условия разом: включён, зона задана, свободен сейчас", () => {
    expect(visibleOnMap(live, FRI_DAY)).toBe(true);
    expect(visibleOnMap({ ...live, enabled: false }, FRI_DAY)).toBe(false);
    expect(visibleOnMap({ ...live, zoneLat: null }, FRI_DAY)).toBe(false);
    expect(visibleOnMap({ ...live, availableNow: false }, FRI_DAY)).toBe(false);
    expect(visibleOnMap(live, FRI_NIGHT)).toBe(false);
  });
});

describe("зона кругом", () => {
  it("радиус круга равен заявленному по земле, а не в пикселях", () => {
    const ring = circlePolygon(50, 14, 10);
    const dists = ring.map(([lon, lat]) => {
      const dLat = ((lat - 50) * Math.PI) / 180;
      const dLon = (((lon - 14) * Math.PI) / 180) * Math.cos((50 * Math.PI) / 180);
      return 6371 * Math.sqrt(dLat * dLat + dLon * dLon);
    });
    for (const d of dists) expect(Math.abs(d - 10)).toBeLessThan(0.2);
  });

  it("круг замкнут, прямоугольник его накрывает", () => {
    const ring = circlePolygon(50, 14, 5);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    const b = zoneBounds(50, 14, 5);
    expect(b.minLat).toBeLessThan(50);
    expect(b.maxLat).toBeGreaterThan(50);
    expect(b.maxLon - b.minLon).toBeGreaterThan(b.maxLat - b.minLat);
  });
});

describe("переписка со специалистом", () => {
  const ctx = {
    blocked: false,
    profileEnabled: true,
    threadExists: false,
    self: false,
    todayCount: 0,
    unansweredCount: 0,
  };

  it("порядок проверок — порядок их силы", () => {
    expect(validateCustomerPost("", { ...ctx, self: true })).toEqual({
      ok: false,
      reason: "self_thread",
    });
    expect(validateCustomerPost("", { ...ctx, blocked: true })).toEqual({ ok: false, reason: "blocked" });
    expect(validateCustomerPost("", { ...ctx, profileEnabled: false })).toEqual({
      ok: false,
      reason: "profile_off",
    });
    expect(validateCustomerPost("", ctx)).toEqual({ ok: false, reason: "body_required" });
  });

  it("выключенный профиль начатую нитку не закрывает", () => {
    expect(validateCustomerPost("есть вопрос", { ...ctx, profileEnabled: false, threadExists: true })).toEqual({
      ok: true,
    });
  });

  it("потолки считаются до записи", () => {
    expect(validateCustomerPost("вопрос", { ...ctx, todayCount: 30 })).toEqual({
      ok: false,
      reason: "daily_limit",
    });
    expect(validateCustomerPost("вопрос", { ...ctx, unansweredCount: 10 })).toEqual({
      ok: false,
      reason: "unanswered_limit",
    });
  });

  it("ответ специалиста потолками заказчика не связан, но пустым не бывает", () => {
    expect(validateSpecialistReply("   ")).toEqual({ ok: false, reason: "body_required" });
    expect(validateSpecialistReply("буду через час")).toEqual({ ok: true });
    expect(validateSpecialistReply("x".repeat(PRO_BODY_CHARS + 1))).toEqual({
      ok: false,
      reason: "body_too_long",
    });
  });

  it("причина блокировки короче трёх знаков не принимается", () => {
    expect(validateBlockReason("ок").ok).toBe(false);
    expect(validateBlockReason("спам").ok).toBe(true);
  });

  it("непрочитанное считается на человека, а не на сторону смены", () => {
    const base = { lastMessageAt: new Date("2026-12-03T10:00:00Z") };
    const thread = {
      ...base,
      specialistReadAt: new Date("2026-12-03T09:00:00Z"),
      customerReadAt: new Date("2026-12-03T10:00:01Z"),
    };
    expect(unreadFor(thread, "SPECIALIST")).toBe(true);
    expect(unreadFor(thread, "CUSTOMER")).toBe(false);
    expect(unreadFor({ ...base, specialistReadAt: null, customerReadAt: null }, "SPECIALIST")).toBe(true);
  });

  it("третьей стороны у нитки нет", () => {
    const t = { specialistUserId: "pro", customerUserId: "cust" };
    expect(sideOf(t, "pro")).toBe("SPECIALIST");
    expect(sideOf(t, "cust")).toBe("CUSTOMER");
    expect(sideOf(t, "stranger")).toBeNull();
  });
});
