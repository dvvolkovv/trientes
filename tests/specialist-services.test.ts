import { describe, expect, it } from "vitest";
import {
  isServiceStatus,
  orderServices,
  parseServiceInput,
  pinKey,
  publishBlocker,
  serviceOpen,
  servicePublic,
  serviceVisibleOnMap,
  SERVICE_STATUSES,
  TITLE_MAX,
} from "../src/lib/specialists/services";
import { defaultAvailability, parseAvailability } from "../src/lib/specialists/availability";
import { pinsFromServices, type ServiceCard } from "../src/lib/specialists/service-read";
import { RADIUS_MAX } from "../src/lib/specialists/profile";
import en from "../messages/en.json";

const WEEK = defaultAvailability();
const EMPTY_WEEK = parseAvailability({});

const base = {
  skill: "electrician",
  title: "Электрика в квартире",
  onsite: true,
  zoneLat: 50.08,
  zoneLon: 14.42,
  radiusKm: 6,
  availability: WEEK,
  asSelf: true,
};

describe("разбор направления", () => {
  it("выдуманная профессия не проходит — по ключу идёт отбор каталога и карты", () => {
    const res = parseServiceInput({ ...base, skill: "nosuch" }, []);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("skill_invalid");
  });

  it("ссылка в тексте отвергается вслух: страница публичная, регистрация открытая", () => {
    for (const field of ["title", "about", "priceText", "zoneLabel"] as const) {
      const res = parseServiceInput({ ...base, [field]: "пишите на example.com" }, []);
      expect(res.ok, field).toBe(false);
      if (!res.ok) expect(res.reason).toBe("text_has_link");
    }
  });

  it("(0,0) местом не считается, и половина координаты тоже", () => {
    expect(parseServiceInput({ ...base, zoneLat: 0, zoneLon: 0 }, []).ok).toBe(false);
    expect(parseServiceInput({ ...base, zoneLon: undefined }, []).ok).toBe(false);
  });

  it("радиус держится в пределах, запятая в числе читается", () => {
    expect(parseServiceInput({ ...base, radiusKm: 0 }, []).ok).toBe(false);
    expect(parseServiceInput({ ...base, radiusKm: RADIUS_MAX + 1 }, []).ok).toBe(false);
    const ok = parseServiceInput({ ...base, radiusKm: "7,5" }, []);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.values.radiusKm).toBe(8);
  });

  it("чужое предприятие отвергается вслух, а не выбрасывается молча", () => {
    const res = parseServiceInput({ ...base, companyIds: ["c-alien"] }, ["c-mine"]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("company_not_allowed");
    const ok = parseServiceInput({ ...base, companyIds: ["c-mine", "c-mine"] }, ["c-mine"]);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.values.companyIds).toEqual(["c-mine"]);
  });

  it("черновик пишется неполным: пустые поля — пустые поля, а не отказ", () => {
    const res = parseServiceInput({ skill: "plumber" }, []);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.values.title).toBe("");
      expect(res.values.zoneLat).toBeNull();
      expect(res.values.priceText).toBeNull();
    }
  });

  it("длинный заголовок отвергается своим кодом", () => {
    const res = parseServiceInput({ ...base, title: "я".repeat(TITLE_MAX + 1) }, []);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("title_too_long");
  });
});

describe("почему направление нельзя опубликовать", () => {
  const full = {
    title: "Электрика",
    onsite: true,
    atPlace: false,
    online: false,
    zoneLat: 50.08,
    zoneLon: 14.42,
    availability: WEEK,
    asSelf: true,
    companyIds: [] as string[],
  };

  it("полное направление публикуется", () => {
    expect(publishBlocker(full)).toBeNull();
  });

  it("каждая нехватка названа своим кодом", () => {
    expect(publishBlocker({ ...full, title: "  " })).toBe("title_required");
    expect(publishBlocker({ ...full, onsite: false })).toBe("format_required");
    expect(publishBlocker({ ...full, zoneLat: null })).toBe("zone_required");
    expect(publishBlocker({ ...full, availability: EMPTY_WEEK })).toBe("hours_empty");
    expect(publishBlocker({ ...full, asSelf: false })).toBe("acting_required");
  });

  it("онлайн места не требует: координата у урока по видеосвязи — выдумка", () => {
    const online = { ...full, onsite: false, atPlace: false, online: true, zoneLat: null, zoneLon: null };
    expect(publishBlocker(online)).toBeNull();
  });

  it("от имени предприятия без «как физлицо» — законный режим", () => {
    expect(publishBlocker({ ...full, asSelf: false, companyIds: ["c-1"] })).toBeNull();
  });
});

describe("статус направления", () => {
  it("три состояния, и они разные: пауза видна, черновика снаружи нет", () => {
    expect(SERVICE_STATUSES).toEqual(["ACTIVE", "PAUSED", "HIDDEN"]);
    expect(servicePublic("ACTIVE")).toBe(true);
    expect(servicePublic("PAUSED")).toBe(true);
    expect(servicePublic("HIDDEN")).toBe(false);
    expect(serviceOpen("PAUSED")).toBe(false);
    expect(isServiceStatus("NOPE")).toBe(false);
  });

  it("порядок: свободные, остальные открытые, пауза, черновики — устойчиво", () => {
    const rows = [
      { id: "hidden", status: "HIDDEN" as const, duty: "free" as const },
      { id: "paused", status: "PAUSED" as const, duty: "free" as const },
      { id: "busy", status: "ACTIVE" as const, duty: "busy" as const },
      { id: "free", status: "ACTIVE" as const, duty: "free" as const },
      { id: "free2", status: "ACTIVE" as const, duty: "free" as const },
    ];
    expect(orderServices(rows).map((r) => r.id)).toEqual(["free", "free2", "busy", "paused", "hidden"]);
  });
});

describe("видимость направления на карте", () => {
  const live = {
    profileEnabled: true,
    status: "ACTIVE" as const,
    onsite: true,
    zoneLat: 50.08,
    zoneLon: 14.42,
    duty: "free" as const,
  };

  it("четыре условия разом, и выключатель профиля старше статуса", () => {
    expect(serviceVisibleOnMap(live)).toBe(true);
    expect(serviceVisibleOnMap({ ...live, profileEnabled: false })).toBe(false);
    expect(serviceVisibleOnMap({ ...live, status: "PAUSED" })).toBe(false);
    expect(serviceVisibleOnMap({ ...live, zoneLat: null })).toBe(false);
    expect(serviceVisibleOnMap({ ...live, duty: "off_schedule" })).toBe(false);
  });

  it("онлайн без выезда на карту не идёт: соседу там нечего показывать", () => {
    expect(serviceVisibleOnMap({ ...live, onsite: false })).toBe(false);
  });
});

describe("булавки карты", () => {
  const card = (over: Partial<ServiceCard>): ServiceCard =>
    ({
      id: "s1",
      owner: {
        userId: "u1",
        username: "pro",
        displayName: "Мастер",
        avatarUrl: null,
        profileEnabled: true,
        timezone: "Europe/Prague",
        companies: [],
      },
      skill: "electrician",
      title: "Электрика",
      about: null,
      priceText: null,
      onsite: true,
      atPlace: false,
      online: false,
      zoneLat: 50.08,
      zoneLon: 14.42,
      zoneLabel: null,
      radiusKm: 5,
      availability: WEEK,
      availableNow: true,
      status: "ACTIVE",
      duty: "free",
      asSelf: true,
      companies: [],
      onMap: true,
      ...over,
    }) as ServiceCard;

  it("два направления с одного места дают одну булавку, радиус — наибольший", () => {
    const pins = pinsFromServices([
      card({ id: "a", radiusKm: 5 }),
      card({ id: "b", skill: "plumber", radiusKm: 12 }),
    ]);
    expect(pins).toHaveLength(1);
    expect(pins[0]!.services.map((s) => s.id)).toEqual(["a", "b"]);
    expect(pins[0]!.radiusKm).toBe(12);
  });

  it("разные места — разные булавки, а невидимое на карту не идёт", () => {
    const pins = pinsFromServices([
      card({ id: "a" }),
      card({ id: "b", zoneLat: 48.2, zoneLon: 16.37 }),
      card({ id: "c", onMap: false }),
    ]);
    expect(pins).toHaveLength(2);
  });

  it("ключ булавки — человек и место, а не одни координаты", () => {
    expect(pinKey("pro", 50.08, 14.42)).not.toBe(pinKey("other", 50.08, 14.42));
  });
});

/**
 * Граница слов (приём `specialist-labels.test.ts`): у каждого кода отказа есть
 * фраза, иначе человек увидит на экране ключ — это в проекте ловили живые
 * прогоны дважды (`TASK_CREATED` в BF, причина отмены в DJ).
 */
describe("слова направления", () => {
  const err = (en as unknown as { cabinetSpecialist: { err: Record<string, string> } }).cabinetSpecialist
    .err;
  const service = (en as unknown as { specialist: { service: Record<string, string> } }).specialist
    .service;

  it("у каждого отказа разбора и публикации есть подпись", () => {
    const codes = [
      "skill_invalid",
      "title_required",
      "title_too_long",
      "about_too_long",
      "price_too_long",
      "zone_label_too_long",
      "text_has_link",
      "bad_chars",
      "zone_invalid",
      "radius_invalid",
      "format_required",
      "acting_required",
      "company_not_allowed",
      "too_many",
      "hours_empty",
      "not_found",
      "unauth",
      "timezone_required",
    ];
    for (const code of codes) expect(typeof err[code], code).toBe("string");
  });

  it("у состояний направления и режимов работы есть свои слова", () => {
    for (const key of ["paused", "hidden", "format", "price", "acting", "asSelf", "asCompany", "actingUnset"]) {
      expect(typeof service[key], key).toBe("string");
    }
  });
});

/**
 * Граница переезда (слайс GF): прежние колонки профиля — `skills`, зона, радиус,
 * прайс, расписание, «свободен сейчас» — остались следом миграции и больше не
 * читаются. Забытое чтение дало бы двух авторов одного факта: человек правит
 * направление, а экран показывал бы прежнее значение профиля.
 *
 * Тест читает исходники, потому что дефект виден только в соседстве: сами по
 * себе `skills` и `zoneLat` законны (они есть у направления и у объявления
 * частного лица), и запрещено их сочетание именно с `specialistProfile`.
 */
describe("граница переезда полей профиля", () => {
  const MOVED = ["skills", "zoneLat", "zoneLon", "zoneLabel", "radiusKm", "priceText", "availableNow"];

  it("ни один модуль не читает переехавшие колонки у профиля", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join, resolve } = await import("node:path");
    const SRC = resolve(__dirname, "..", "src");
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full, out);
        else if (/\.tsx?$/.test(full)) out.push(full);
      }
      return out;
    };
    const found: string[] = [];
    for (const file of walk(SRC)) {
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (!line.includes("specialistProfile")) return;
          // Заведение черновика профиля — единственное место, где пустой набор и
          // умолчание радиуса ещё пишутся: колонки `NOT NULL` без значения по
          // умолчанию, и снять их можно только сносом данных.
          if (file.endsWith("app/actions/specialist.ts")) return;
          for (const field of MOVED) {
            if (new RegExp(`\\b${field}\\b`).test(line)) {
              found.push(`${file.slice(SRC.length + 1)}:${i + 1} — ${field}`);
            }
          }
        });
    }
    expect(found, `переехавшая колонка читается у профиля:\n${found.join("\n")}`).toEqual([]);
  });
});
