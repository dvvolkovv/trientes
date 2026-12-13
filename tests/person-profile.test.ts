import { describe, it, expect } from "vitest";
import {
  PERSON_FIELDS,
  PERSON_FIELD_KEYS,
  defaultLevel,
  levelOf,
  canSee,
  parsePersonProfile,
  visibleProfile,
  type PersonViewer,
} from "@/lib/person/profile";

const full = {
  bio: "Инженер, двадцать лет в электрике.",
  city: "Прага",
  countryCode: "CZ",
  languages: ["ru", "cs", "en"],
  socials: [{ url: "https://t.me/example" }],
  experience: [{ title: "Электрик", org: "ЧЕЗ", from: "2015", to: "2020", note: "" }],
  education: [{ title: "Электротехника", org: "ЧВУТ", from: "2009", to: "2014", note: "" }],
  skills: ["Электрика", "Щиты"],
  certificates: [{ title: "Лицензия ЧНБ", org: "ЧНБ", from: "2021", to: "", note: "" }],
  portfolioUrl: "https://example.org/works",
  visibility: {},
};

describe("реестр полей", () => {
  it("у каждого поля есть умолчание уровня", () => {
    for (const key of PERSON_FIELD_KEYS) {
      expect(PERSON_FIELDS[key].level).toBeDefined();
    }
  });

  it("умолчание закрытое: открывает человек, а не мы", () => {
    // Аватар — исключение: он уже виден везде, где видно имя входа.
    expect(defaultLevel("photo")).toBe("PUBLIC");
    for (const key of PERSON_FIELD_KEYS) {
      if (key === "photo") continue;
      expect(defaultLevel(key)).toBe("PRIVATE");
    }
  });
});

describe("уровни", () => {
  const viewers: PersonViewer[] = ["guest", "company", "self"];

  it("публичное видят все", () => {
    for (const v of viewers) expect(canSee("PUBLIC", v)).toBe(true);
  });

  it("«компании» видит сотрудник общей компании и сам человек, гость — нет", () => {
    expect(canSee("COMPANIES", "guest")).toBe(false);
    expect(canSee("COMPANIES", "company")).toBe(true);
    expect(canSee("COMPANIES", "self")).toBe(true);
  });

  it("«только я» видит один человек", () => {
    expect(canSee("PRIVATE", "guest")).toBe(false);
    expect(canSee("PRIVATE", "company")).toBe(false);
    expect(canSee("PRIVATE", "self")).toBe(true);
  });

  it("запись без ключа читается как умолчание, негодный уровень — тоже", () => {
    expect(levelOf({}, "bio")).toBe(defaultLevel("bio"));
    expect(levelOf({ bio: "НЕЧТО" }, "bio")).toBe(defaultLevel("bio"));
    expect(levelOf({ bio: "PUBLIC" }, "bio")).toBe("PUBLIC");
  });
});

describe("разбор формы", () => {
  it("принимает заполненный профиль", () => {
    const r = parsePersonProfile(full);
    expect(r.ok).toBe(true);
  });

  it("ссылка в рассказе о себе отвергается вслух", () => {
    const r = parsePersonProfile({ ...full, bio: "Пишите на example.org/me" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("bio_has_link");
  });

  it("соцсеть только по https и только разборным адресом", () => {
    expect(parsePersonProfile({ ...full, socials: [{ url: "http://t.me/x" }] }).ok).toBe(false);
    expect(parsePersonProfile({ ...full, socials: [{ url: "javascript:alert(1)" }] }).ok).toBe(false);
    expect(parsePersonProfile({ ...full, socials: [{ url: "https://t.me@evil.example/x" }] }).ok).toBe(true);
  });

  it("язык вне списка не принимается", () => {
    const r = parsePersonProfile({ ...full, languages: ["ru", "эльфийский"] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("language_invalid");
  });

  it("пределы: рассказ, навыки и записи резюме", () => {
    expect(parsePersonProfile({ ...full, bio: "a".repeat(2001) }).ok).toBe(false);
    // Навыки-повторы схлопываются, поэтому предел меряем разными.
    const many = Array.from({ length: 31 }, (_, i) => `Навык ${i}`);
    expect(parsePersonProfile({ ...full, skills: many }).ok).toBe(false);
    expect(parsePersonProfile({ ...full, experience: Array(21).fill(full.experience[0]) }).ok).toBe(false);
  });

  it("запись резюме без названия не заводится, пустая строка пропускается", () => {
    const withEmpty = { ...full, experience: [{ title: "", org: "", from: "", to: "", note: "" }] };
    const r = parsePersonProfile(withEmpty);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.experience).toHaveLength(0);
    const bad = { ...full, experience: [{ title: "", org: "ЧЕЗ", from: "", to: "", note: "" }] };
    expect(parsePersonProfile(bad).ok).toBe(false);
  });

  it("уровень видимости вне списка отвергается: он покрасил бы поле не тем", () => {
    const r = parsePersonProfile({ ...full, visibility: { bio: "МОЖЕТ БЫТЬ" } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("level_invalid");
  });
});

describe("что видно зрителю", () => {
  const profile = {
    ...full,
    visibility: { bio: "PUBLIC", city: "COMPANIES", skills: "PUBLIC", phone: "PRIVATE" },
  };
  const user = { name: "Анна Петрова", username: "anna", image: "/uploads/avatars/a.png", email: "a@b.c", phone: "+420" };

  it("гость видит только публичное", () => {
    const v = visibleProfile(profile, user, "guest");
    expect(v.bio).toBe(profile.bio);
    expect(v.city).toBeNull();
    expect(v.skills).toEqual(profile.skills);
    expect(v.phone).toBeNull();
    expect(v.name).toBeNull();
  });

  it("сотрудник общей компании видит уровень «компании»", () => {
    const v = visibleProfile(profile, user, "company");
    expect(v.city).toBe("Прага");
    expect(v.phone).toBeNull();
  });

  it("сам человек видит всё", () => {
    const v = visibleProfile(profile, user, "self");
    expect(v.phone).toBe("+420");
    expect(v.name).toBe("Анна Петрова");
  });

  it("имя входа и аватар видны всегда: по нику зовут, его и показываем", () => {
    const v = visibleProfile(profile, user, "guest");
    expect(v.username).toBe("anna");
    expect(v.image).toBe("/uploads/avatars/a.png");
  });

  it("пустой профиль не выдумывает полей", () => {
    const v = visibleProfile(null, user, "guest");
    expect(v.bio).toBeNull();
    expect(v.skills).toEqual([]);
    expect(v.username).toBe("anna");
  });
});
