import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  MINI_HANDOVER,
  MINI_LIVE_MAX,
  MINI_TERM_DAYS,
  MINI_UNITS,
  expiryFrom,
  isMiniTerm,
  isOwnMediaUrl,
  miniState,
  miniVisible,
  needsHomeFoodNotice,
  normalizeHandover,
  parseMiniInput,
  publishBlocker,
} from "@/lib/mini/rules";
import { parseAssistPayload } from "@/lib/mini/assist";
import { mergeOutcomes, readModerationPayload } from "@/lib/mini/moderate";
import { OFFER_UNITS } from "@/lib/products/offers-rules";
import { SUPPORTED_LOCALES } from "@/lib/locales";

/** Форма объявления, которая проходит разбор целиком. */
function good(patch: Record<string, unknown> = {}) {
  return {
    title: "Домашние помидоры",
    description: "Со своего огорода, без химии.",
    categoryKey: "food",
    unit: "kg",
    quantity: "5",
    price: "3.50",
    currency: "EUR",
    negotiable: false,
    handover: ["pickup"],
    zoneLat: 50.087,
    zoneLon: 14.42,
    zoneLabel: "Жижков",
    radiusKm: 5,
    termDays: 14,
    photos: ["/uploads/products/mp-abc.jpg"],
    videoUrl: null,
    homeFoodAck: true,
    ...patch,
  };
}

describe("разбор формы мини-паспорта", () => {
  it("принимает заполненную форму", () => {
    const res = parseMiniInput(good());
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.values.price).toBe(3.5);
      expect(res.values.quantity).toBe(5);
      expect(res.values.termDays).toBe(14);
    }
  });

  it("имя обязательно и не бывает пустым", () => {
    const res = parseMiniInput(good({ title: " " }));
    expect(res).toEqual({ ok: false, reason: "title_required" });
  });

  it("ссылок в тексте нет вовсе — объявление их не носит (правило BG)", () => {
    const res = parseMiniInput(good({ description: "пишите на example.org/order" }));
    expect(res).toEqual({ ok: false, reason: "text_has_link" });
  });

  it("договорная цена — отсутствие числа, а не ноль", () => {
    const res = parseMiniInput(good({ negotiable: true, price: "3.50" }));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.values.negotiable).toBe(true);
      expect(res.values.price).toBeNull();
    }
  });

  it("половина координаты местом не считается", () => {
    expect(parseMiniInput(good({ zoneLon: null }))).toEqual({ ok: false, reason: "zone_invalid" });
  });

  it("(0,0) — незаполненная форма, а не Атлантика", () => {
    expect(parseMiniInput(good({ zoneLat: 0, zoneLon: 0 }))).toEqual({
      ok: false,
      reason: "zone_invalid",
    });
  });

  it("чужой адрес медиа не принимается (правило BY)", () => {
    expect(parseMiniInput(good({ photos: ["https://evil.example/a.jpg"] }))).toEqual({
      ok: false,
      reason: "media_not_ours",
    });
    expect(isOwnMediaUrl("/uploads/products/mp-1.jpg")).toBe(true);
    expect(isOwnMediaUrl("/uploads/ads/x/mp-1.jpg")).toBe(false);
  });

  it("срок — только из названного набора", () => {
    expect(isMiniTerm(14)).toBe(true);
    expect(isMiniTerm(21)).toBe(false);
    expect(parseMiniInput(good({ termDays: 21 }))).toEqual({ ok: false, reason: "term_invalid" });
  });

  it("радиус шире зоны выезда мастера не бывает", () => {
    expect(parseMiniInput(good({ radiusKm: 99 }))).toEqual({ ok: false, reason: "radius_invalid" });
  });

  it("способы получения не плодятся повторами и не принимают выдумку", () => {
    expect(normalizeHandover(["pickup", "pickup", "fly", "meet"])).toEqual(["pickup", "meet"]);
  });
});

describe("что требуется для публикации", () => {
  const base = {
    photos: ["/uploads/products/mp-a.jpg"],
    zoneLat: 50,
    zoneLon: 14,
    handover: ["pickup"],
    price: 3,
    negotiable: false,
    categoryKey: "home",
    homeFoodAck: false,
    liveCount: 0,
  };

  it("полная форма публикуется", () => {
    expect(publishBlocker(base)).toBeNull();
  });

  it("без кадра — нет (покупатель смотрит на фото)", () => {
    expect(publishBlocker({ ...base, photos: [] })).toBe("photo_required");
  });

  it("без зоны — нет: объявление негде показать", () => {
    expect(publishBlocker({ ...base, zoneLat: null })).toBe("zone_required");
  });

  it("без цены и без отметки «договорная» — нет", () => {
    expect(publishBlocker({ ...base, price: null })).toBe("price_required");
    expect(publishBlocker({ ...base, price: null, negotiable: true })).toBeNull();
  });

  it("домашняя еда требует отметки о местных правилах (ТЗ 20.3)", () => {
    expect(needsHomeFoodNotice("food")).toBe(true);
    expect(needsHomeFoodNotice("home")).toBe(false);
    expect(publishBlocker({ ...base, categoryKey: "food" })).toBe("home_food_ack");
    expect(publishBlocker({ ...base, categoryKey: "food", homeFoodAck: true })).toBeNull();
  });

  it("потолок живых объявлений считается до работы", () => {
    expect(publishBlocker({ ...base, liveCount: MINI_LIVE_MAX })).toBe("live_limit");
  });
});

describe("состояние выводится из штампов, а не хранится", () => {
  const now = new Date("2026-12-05T10:00:00Z");
  const live = {
    publishedAt: new Date("2026-12-01T10:00:00Z"),
    expiresAt: new Date("2026-12-15T10:00:00Z"),
    soldOutAt: null,
    suspendedAt: null,
    movedToProductId: null,
  };

  it("живое объявление видно", () => {
    expect(miniState(live, now)).toBe("LIVE");
    expect(miniVisible(live, now)).toBe(true);
  });

  it("истёкший срок гасит объявление сам — без всякого прогона (правило AS)", () => {
    const expired = { ...live, expiresAt: new Date("2026-12-04T10:00:00Z") };
    expect(miniState(expired, now)).toBe("EXPIRED");
    expect(miniVisible(expired, now)).toBe(false);
  });

  it("неопубликованное — черновик", () => {
    expect(miniState({ ...live, publishedAt: null }, now)).toBe("DRAFT");
  });

  it("надзор и перенос старше срока", () => {
    const suspended = { ...live, suspendedAt: now, expiresAt: new Date("2026-01-01T00:00:00Z") };
    expect(miniState(suspended, now)).toBe("SUSPENDED");
    expect(miniState({ ...suspended, movedToProductId: "p1" }, now)).toBe("MOVED");
  });

  it("«продано» снимает с карты", () => {
    expect(miniState({ ...live, soldOutAt: now }, now)).toBe("SOLD_OUT");
    expect(miniVisible({ ...live, soldOutAt: now }, now)).toBe(false);
  });

  it("продление считает срок от сегодня, а не прибавляет к прошедшему", () => {
    const end = expiryFrom(now, 7);
    expect(end.toISOString()).toBe("2026-12-12T10:00:00.000Z");
  });
});

describe("ответ ИИ-помощника", () => {
  it("разбирается и чистится", () => {
    const res = parseAssistPayload(
      '{"title":"  Помидоры  ","description":"Свои, вкусные.","category":"food","unit":"kg"}',
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.draft.title).toBe("Помидоры");
      expect(res.draft.categoryKey).toBe("food");
      expect(res.draft.unit).toBe("kg");
    }
  });

  it("выдуманная категория и единица просто не подставляются — это не отказ целиком", () => {
    const res = parseAssistPayload('{"title":"Вещь","description":"Описание","category":"zzz","unit":"ton"}');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.draft.categoryKey).toBe("");
      expect(res.draft.unit).toBe("");
    }
  });

  it("не-JSON и пустой ответ ответом не считаются", () => {
    expect(parseAssistPayload("ну вот такое")).toEqual({ ok: false, reason: "unreadable" });
    expect(parseAssistPayload('{"title":"","description":""}')).toEqual({
      ok: false,
      reason: "unreadable",
    });
  });
});

describe("исходы модерации", () => {
  it("чистый ответ — публикуем", () => {
    expect(readModerationPayload({ results: [{ flagged: false, categories: {} }] })).toEqual({
      verdict: "clean",
      note: null,
    });
  });

  it("помеченное — отказ с названными категориями", () => {
    const out = readModerationPayload({
      results: [{ flagged: true, categories: { illicit: true, violence: false } }],
    });
    expect(out.verdict).toBe("flagged");
    expect(out.note).toBe("illicit");
  });

  it("пустой список результатов ответом не считается (приём BO)", () => {
    expect(readModerationPayload({ results: [] }).verdict).toBe("unchecked");
    expect(readModerationPayload(null).verdict).toBe("unchecked");
  });
});

describe("слова слайса", () => {
  const en = JSON.parse(readFileSync("messages/en.json", "utf8")) as Record<string, unknown>;

  function at(obj: unknown, path: string): unknown {
    return path.split(".").reduce<unknown>((acc, key) => {
      if (!acc || typeof acc !== "object") return undefined;
      return (acc as Record<string, unknown>)[key];
    }, obj);
  }

  it("у каждого срока, способа получения и состояния есть слова", () => {
    for (const d of MINI_TERM_DAYS) expect(typeof d).toBe("number");
    for (const h of MINI_HANDOVER) {
      expect(at(en, `cabinetMini.handover.${h}`), `handover.${h}`).toBeTypeOf("string");
    }
    for (const state of ["DRAFT", "LIVE", "EXPIRED", "SOLD_OUT", "SUSPENDED", "MOVED"]) {
      expect(at(en, `cabinetMini.state.${state}`), `state.${state}`).toBeTypeOf("string");
    }
  });

  it("единицы мини-паспорта — подмножество единиц предложения, и у каждой есть слова", () => {
    for (const u of MINI_UNITS) {
      expect(OFFER_UNITS as readonly string[], `unit ${u}`).toContain(u);
      expect(at(en, `offers.units.${u}`), `units.${u}`).toBeTypeOf("string");
    }
  });

  it("у каждого отказа формы есть слова: отказ без слов — это «ничего не произошло»", () => {
    const reasons = [
      "title_required",
      "title_too_long",
      "description_too_long",
      "category_invalid",
      "unit_invalid",
      "quantity_invalid",
      "price_invalid",
      "currency_invalid",
      "zone_invalid",
      "zone_label_too_long",
      "radius_invalid",
      "term_invalid",
      "photos_too_many",
      "media_not_ours",
      "text_has_link",
      "bad_chars",
      "photo_required",
      "zone_required",
      "handover_required",
      "price_required",
      "home_food_ack",
      "live_limit",
      "moderation_flagged",
      "daily_limit",
      "not_found",
      "forbidden",
      "already_moved",
      "company_invalid",
      "unauth",
    ];
    for (const r of reasons) {
      expect(at(en, `cabinetMini.err.${r}`), `err.${r}`).toBeTypeOf("string");
    }
  });

  it("подписи зоны есть во всех языках: поле одно на мастера и на профиль специалиста", () => {
    const keys = [
      "searchPlaceholder",
      "search",
      "here",
      "statusSearching",
      "statusPinned",
      "statusNone",
      "statusEmpty",
      "noMap",
      "radius",
      "radiusValue",
      "label",
      "labelPlaceholder",
      "hint",
    ];
    for (const locale of SUPPORTED_LOCALES) {
      const m = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")) as unknown;
      for (const k of keys) {
        expect(at(m, `cabinetMini.zone.${k}`), `${locale}: zone.${k}`).toBeTypeOf("string");
      }
    }
  });
});

describe("сведение вердиктов модерации (находка живого прогона DN)", () => {
  it("помеченное старше непроверенного и чистого", () => {
    const out = mergeOutcomes([
      { verdict: "clean", note: null },
      { verdict: "unchecked", note: "http 500" },
      { verdict: "flagged", note: "illicit" },
    ]);
    expect(out.verdict).toBe("flagged");
    expect(out.note).toContain("illicit");
  });

  it("сорвавшийся запрос делает объявление непроверенным: «половину посмотрели» — не «посмотрели»", () => {
    expect(
      mergeOutcomes([
        { verdict: "clean", note: null },
        { verdict: "unchecked", note: "upstream" },
      ]).verdict,
    ).toBe("unchecked");
  });

  it("все чистые — чисто; пустой список ответом не считается", () => {
    expect(mergeOutcomes([{ verdict: "clean", note: null }]).verdict).toBe("clean");
    expect(mergeOutcomes([]).verdict).toBe("unchecked");
  });
});
