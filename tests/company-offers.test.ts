import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import {
  EMPLOYMENT_KINDS,
  OFFER_KINDS,
  OFFERS_PER_DAY,
  canDecide,
  canReply,
  cvOpen,
  isCvScope,
  isEmploymentKind,
  isOfferKind,
  parseOfferReason,
  parseOfferText,
  parseOpenToOffers,
  parseSearchFilter,
  sendBlocker,
} from "@/lib/specialists/offers";

/**
 * Границы слайса GG (видимость для компаний, предложения, CV).
 *
 * Правила чистые нарочно: их читают серверные действия, оба кабинета, поиск
 * нанимателя и этот тест. Вторая копия правил в проекте уже однажды расходилась
 * (список локалей, уборка AU).
 */

const known = { serviceIds: ["s1", "s2"], isCountry: (c: string) => ["AT", "DE", "CZ"].includes(c) };

describe("переключатель «открыт для предложений»", () => {
  it("включённый требует хотя бы один тип занятости", () => {
    const res = parseOpenToOffers({ openToOffers: true, kinds: [] }, known);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("kind_required");
  });

  it("выключенный тип занятости не требует: это черновик настройки", () => {
    const res = parseOpenToOffers({ openToOffers: false, kinds: [] }, known);
    expect(res.ok).toBe(true);
  });

  it("пустые списки направлений, стран и городов законны — это «все»", () => {
    const res = parseOpenToOffers({ openToOffers: true, kinds: ["gig"] }, known);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.values.serviceIds).toEqual([]);
      expect(res.values.countries).toEqual([]);
      expect(res.values.cities).toEqual([]);
    }
  });

  it("чужое направление отбрасывается, а не отвергает всю форму", () => {
    const res = parseOpenToOffers(
      { openToOffers: true, kinds: ["full"], serviceIds: ["s1", "nope"] },
      known,
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.values.serviceIds).toEqual(["s1"]);
  });

  it("выдуманная страна отвергается вслух", () => {
    const res = parseOpenToOffers({ openToOffers: true, kinds: ["gig"], countries: ["ZZ"] }, known);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("country_invalid");
  });

  it("страна приводится к верхнему регистру и не повторяется", () => {
    const res = parseOpenToOffers(
      { openToOffers: true, kinds: ["gig"], countries: ["at", "AT", "de"] },
      known,
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.values.countries).toEqual(["AT", "DE"]);
  });

  it("ссылка в названии города отвергается (правило BG)", () => {
    const res = parseOpenToOffers(
      { openToOffers: true, kinds: ["gig"], cities: ["https://evil.example"] },
      known,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("city_invalid");
  });

  it("город повторяется без учёта регистра — одна строка", () => {
    const res = parseOpenToOffers(
      { openToOffers: true, kinds: ["gig"], cities: ["Вена", "вена", "Graz"] },
      known,
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.values.cities).toEqual(["Вена", "Graz"]);
  });
});

describe("текст предложения и реплики", () => {
  it("ссылок нет вовсе — одно правило на оба случая", () => {
    const res = parseOfferText("Ждём вас: https://example.com/jobs");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("has_link");
  });

  it("пустое сообщение отвергается", () => {
    expect(parseOfferText("   ").ok).toBe(false);
  });

  it("слишком длинное отвергается", () => {
    const res = parseOfferText("a".repeat(2001));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("too_long");
  });

  it("обычный текст с переводами строк проходит", () => {
    const res = parseOfferText("Здравствуйте!\n\nЕсть работа на три дня.");
    expect(res.ok).toBe(true);
  });

  it("причина короче трёх знаков отвергается", () => {
    expect(parseOfferReason("не").ok).toBe(false);
    expect(parseOfferReason("занят").ok).toBe(true);
  });
});

describe("кто и когда может писать", () => {
  it("порядок силы: согласие человека старше запрета, запрет старше потолков", () => {
    expect(sendBlocker({ personOpen: false, existing: null, sentToday: 0 })).toBe("not_open");
    expect(
      sendBlocker({ personOpen: true, existing: { status: "DECLINED", blocked: true }, sentToday: 0 }),
    ).toBe("blocked_by_person");
    expect(
      sendBlocker({ personOpen: true, existing: { status: "SENT", blocked: false }, sentToday: 0 }),
    ).toBe("already_open");
    expect(sendBlocker({ personOpen: true, existing: null, sentToday: OFFERS_PER_DAY })).toBe(
      "daily_limit",
    );
    expect(sendBlocker({ personOpen: true, existing: null, sentToday: 0 })).toBeNull();
  });

  it("принятое предложение вторым не переписывается: это и есть рабочий чат", () => {
    expect(
      sendBlocker({ personOpen: true, existing: { status: "ACCEPTED", blocked: false }, sentToday: 0 }),
    ).toBe("already_open");
  });

  it("отклонённое пишется заново: повторная заявка разрешена", () => {
    expect(
      sendBlocker({ personOpen: true, existing: { status: "DECLINED", blocked: false }, sentToday: 0 }),
    ).toBeNull();
  });

  it("решает человек только пока предложение ждёт ответа", () => {
    expect(canDecide({ status: "SENT", blocked: false })).toBe(true);
    expect(canDecide({ status: "ACCEPTED", blocked: false })).toBe(false);
    expect(canDecide({ status: "DECLINED", blocked: false })).toBe(false);
  });

  it("в отклонённый и закрытый разговор не пишет никто", () => {
    expect(canReply({ status: "SENT", blocked: false })).toBe(true);
    expect(canReply({ status: "ACCEPTED", blocked: false })).toBe(true);
    expect(canReply({ status: "DECLINED", blocked: false })).toBe(false);
    expect(canReply({ status: "ACCEPTED", blocked: true })).toBe(false);
  });
});

describe("резюме, открытое предприятию", () => {
  const sent = new Date("2026-12-14T10:00:00Z");

  it("без штампа отправки доступа нет", () => {
    expect(cvOpen({ cvScope: "FULL", cvSentAt: null, cvRevokedAt: null })).toBeNull();
  });

  it("отзыв гасит доступ тем же чтением", () => {
    expect(cvOpen({ cvScope: "FULL", cvSentAt: sent, cvRevokedAt: new Date() })).toBeNull();
  });

  it("живой доступ отдаёт свой уровень", () => {
    expect(cvOpen({ cvScope: "NO_CONTACTS", cvSentAt: sent, cvRevokedAt: null })).toBe("NO_CONTACTS");
  });
});

describe("отбор поиска", () => {
  it("выдуманный ключ — это «без отбора», а не пустой список (правило DC)", () => {
    const f = parseSearchFilter({ skill: "wizard", format: "teleport", country: "zzz" });
    expect(f.skill).toBeNull();
    expect(f.format).toBeNull();
    expect(f.country).toBeNull();
  });

  it("страна приводится к верхнему регистру", () => {
    expect(parseSearchFilter({ country: "at" }).country).toBe("AT");
  });
});

describe("реестры и слова", () => {
  const en = JSON.parse(readFileSync("messages/en.json", "utf8")) as Record<string, unknown>;
  const offers = en.companyOffers as {
    kind: Record<string, string>;
    status: Record<string, string>;
    open: { kind: Record<string, string> };
    err: Record<string, string>;
  };

  it("у каждого вида предложения есть подпись", () => {
    expect(OFFER_KINDS.filter((k) => !(k in offers.kind))).toEqual([]);
  });

  it("у каждого типа занятости есть подпись", () => {
    expect(EMPLOYMENT_KINDS.filter((k) => !(k in offers.open.kind))).toEqual([]);
  });

  it("у каждого состояния есть подпись", () => {
    expect(["SENT", "ACCEPTED", "DECLINED"].filter((s) => !(s in offers.status))).toEqual([]);
  });

  it("у каждого кода отказа, который возвращают действия, есть слова", () => {
    const src = readFileSync("src/app/actions/company-offers.ts", "utf8");
    const codes = new Set<string>();
    for (const m of src.matchAll(/reason: "([a-z_]+)"/g)) codes.add(m[1]);
    for (const m of src.matchAll(/reason: ([a-z]+)\.reason/g)) void m;
    const missing = [...codes].filter((c) => !(c in offers.err));
    expect(missing).toEqual([]);
  });

  it("ключи реестров — те же, что в схеме", () => {
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    expect(schema).toContain("enum CompanyOfferKind");
    for (const k of OFFER_KINDS) expect(isOfferKind(k)).toBe(true);
    for (const k of EMPLOYMENT_KINDS) expect(isEmploymentKind(k)).toBe(true);
    expect(isCvScope("FULL")).toBe(true);
    expect(isCvScope("WITH_DOCS")).toBe(false);
  });

  it("слово «offers» не занято двумя смыслами: у предложений компаний своя область", () => {
    // Болезнь BQ: `offers.*` уже принадлежит предложению продавца (BC), и класть
    // туда кадровые строки значило бы звать одним словом две разные вещи.
    expect(en.offers).toBeTruthy();
    expect(en.companyOffers).toBeTruthy();
    expect((en.offers as Record<string, unknown>).personTitle).toBeUndefined();
  });

  it("все локали несут область companyOffers", () => {
    const files = readdirSync("messages").filter((f) => f.endsWith(".json"));
    const missing = files.filter((f) => {
      const data = JSON.parse(readFileSync(`messages/${f}`, "utf8")) as Record<string, unknown>;
      return !data.companyOffers;
    });
    expect(missing).toEqual([]);
  });
});

/**
 * Граница, которую потребовал живой прогон: на экране поиска стояли **ключи**
 * вместо слов (`cabinetSpecialist.services.onsite`), потому что таких строк в
 * словаре нет вовсе — ровно болезнь DG и DJ. Теперь каждый ключ новых экранов
 * сверяется со словарём.
 */
describe("ключи переводов новых экранов существуют", () => {
  const en = JSON.parse(readFileSync("messages/en.json", "utf8")) as Record<string, unknown>;

  const files = [
    "src/app/[locale]/cabinet/offers/page.tsx",
    "src/app/[locale]/cabinet/offers/[id]/page.tsx",
    "src/app/[locale]/cabinet/companies/[id]/specialists/page.tsx",
    "src/app/[locale]/cabinet/companies/[id]/specialists/[offerId]/page.tsx",
  ];

  function resolve(path: string): unknown {
    return path.split(".").reduce<unknown>((node, part) => {
      if (node && typeof node === "object" && part in (node as Record<string, unknown>)) {
        return (node as Record<string, unknown>)[part];
      }
      return undefined;
    }, en);
  }

  it("каждый полный ключ t(\"...\") есть в словаре", () => {
    const missing: string[] = [];
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/\bt\("([a-zA-Z0-9_.]+)"/g)) {
        if (typeof resolve(m[1]) !== "string") missing.push(`${file}: ${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
