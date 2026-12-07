/**
 * Границы слайса DH: черновик паспорта, подпись публикации и проверка похожих дублей
 * (ТЗ WPP, раздел 9.1).
 *
 * Тест на слова обязателен по той же причине, что в DG: перечень «уходит в облако /
 * остаётся в кабинете» читает продавец перед подписью, и ключ без перевода вышел бы на
 * сайт английским словом — болезнь, которую уборка AU чинила по всему интерфейсу.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SUPPORTED_LOCALES } from "@/lib/locales";
import {
  CLOUD_FIELD_KEYS,
  KEPT_FIELD_KEYS,
  PUBLISH_CONSENT_VERSION,
  isDraft,
  publishReadiness,
} from "@/lib/products/publish";
import { nameSimilarity, nameTokens, normalizeName, pickSimilar, SIMILAR_THRESHOLD } from "@/lib/products/similar";
import { levelInputOf } from "@/lib/products/level-input";
import { offerVisible } from "@/lib/products/offers-rules";
import type { PassportNotifyKind } from "@/lib/products/notify";
import { stewardCompanyId } from "@/lib/products/notify";

function messages(locale: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8"));
}

function at(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, key) => (acc as Record<string, unknown> | undefined)?.[key], obj);
}

const row = {
  kind: "GOODS",
  category: "food",
  name: "Green tea",
  description: null,
  usage: null,
  manufacturerName: null,
  ownerCompanyId: null,
  attributes: null,
  photos: [{ url: "/uploads/products/a.jpg" }],
  documents: null,
};

describe("черновик и публикация", () => {
  it("пустой штамп публикации — черновик", () => {
    expect(isDraft({ publishedAt: null })).toBe(true);
    expect(isDraft({ publishedAt: new Date() })).toBe(false);
  });

  it("публиковать можно на L1: имя, категория, кадр — и ничего больше", () => {
    // Описания и документа нет, и это не мешает: ТЗ прямо разрешает публиковать с
    // минимумом и показывать, что дальше (решение DH).
    expect(publishReadiness(levelInputOf(row)).ready).toBe(true);
  });

  it("без кадра не публикуется, и недостающее названо полем", () => {
    const r = publishReadiness(levelInputOf({ ...row, photos: [] }));
    expect(r.ready).toBe(false);
    expect(r.missing).toContain("photo");
  });

  it("чужая картинка кадром не считается: фото берутся только из нашей загрузки", () => {
    const r = publishReadiness(levelInputOf({ ...row, photos: [{ url: "https://example.org/a.jpg" }] }));
    expect(r.ready).toBe(false);
    expect(r.missing).toContain("photo");
  });

  it("без имени и категории не публикуется", () => {
    const r = publishReadiness(levelInputOf({ ...row, name: " ", category: "" }));
    expect(r.missing).toEqual(expect.arrayContaining(["name", "category"]));
  });

  it("версия согласия записывается — будущая страница правил должна знать, с чем согласились", () => {
    expect(PUBLISH_CONSENT_VERSION).toBeTruthy();
  });

  it("стюард паспорта — хозяин, если он есть, иначе завёдший", () => {
    expect(stewardCompanyId({ ownerCompanyId: "own", createdByCompanyId: "made" })).toBe("own");
    expect(stewardCompanyId({ ownerCompanyId: null, createdByCompanyId: "made" })).toBe("made");
    expect(stewardCompanyId({ ownerCompanyId: null, createdByCompanyId: null })).toBeNull();
  });
});

describe("предложение не светит черновиком", () => {
  const live = { status: "ACTIVE" as const, recallHoldAt: null, accessRevokedAt: null, exportHoldAt: null, licenseHoldAt: null };
  const company = { status: "APPROVED" as const, suspendedAt: null, deletedAt: null };
  const base = { suspendedAt: null, deletedAt: null, mergedIntoId: null };

  it("опубликованный паспорт показывает цену, черновик — нет", () => {
    expect(offerVisible(live, company, { ...base, publishedAt: new Date() })).toBe(true);
    expect(offerVisible(live, company, { ...base, publishedAt: null })).toBe(false);
  });
});

describe("похожие паспорта", () => {
  it("регистр, диакритика и знаки к одному виду, цифры остаются", () => {
    expect(normalizeName("Käse-Platte!")).toBe("kase platte");
    expect(normalizeName("iPhone  15")).toBe("iphone 15");
  });

  it("односимвольные остатки знаков словами не считаются", () => {
    // Диакритика снимается и в кириллице: «чай» → «чаи», «зелёный» → «зеленыи». Это
    // нарочно — «зеленый» и «зелёный» должны считаться одним именем.
    expect(nameTokens("Чай «М» зелёный")).toEqual(["чаи", "зеленыи"]);
  });

  it("буква ё дубль не разъезжает", () => {
    expect(nameSimilarity("Зелёный чай", "Зеленый чай")).toBe(1);
  });

  it("порядок слов не меняет дела", () => {
    expect(nameSimilarity("Зелёный чай", "Чай зелёный")).toBe(1);
  });

  it("точное совпадение одного слова — тоже подозрение", () => {
    expect(nameSimilarity("Чай", "чай")).toBe(1);
  });

  it("разные вещи не похожи", () => {
    expect(nameSimilarity("Зелёный чай", "Молоток слесарный")).toBe(0);
  });

  it("цифры различают модели", () => {
    expect(nameSimilarity("iPhone 15", "iPhone 16")).toBeLessThan(SIMILAR_THRESHOLD);
  });

  const candidates = [
    { id: "a", slug: "green-tea", name: "Green tea", brand: "Lipton", kind: "GOODS" },
    { id: "b", slug: "hammer", name: "Hammer", brand: null, kind: "GOODS" },
    { id: "self", slug: "me", name: "Green tea", brand: null, kind: "GOODS" },
  ];

  it("себя в похожие не кладём", () => {
    const out = pickSimilar(candidates, { name: "Green tea", excludeId: "self" });
    expect(out.map((r) => r.id)).toEqual(["a"]);
  });

  it("совпавший бренд поднимает счёт, а несвязанное не попадает вовсе", () => {
    const out = pickSimilar(candidates, { name: "Green tea 100g", brand: "Lipton", excludeId: null });
    expect(out[0].id).toBe("a");
    expect(out[0].sameBrand).toBe(true);
    expect(out.some((r) => r.id === "b")).toBe(false);
  });

  it("потолок списка соблюдается", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      id: `x${i}`,
      slug: `x${i}`,
      name: "Green tea",
      brand: null,
      kind: "GOODS",
    }));
    expect(pickSimilar(many, { name: "Green tea" }, 5)).toHaveLength(5);
  });
});

describe("слова", () => {
  const KINDS: PassportNotifyKind[] = ["published", "seller_joined", "revision_proposed", "claim_requested"];

  for (const locale of SUPPORTED_LOCALES) {
    it(`${locale}: у каждого поля перечня и у каждого отказа есть слова`, () => {
      const m = messages(locale);
      for (const key of CLOUD_FIELD_KEYS) {
        expect(at(m, `cabinetProducts.publish.cloudField.${key}`), key).toBeTruthy();
      }
      for (const key of KEPT_FIELD_KEYS) {
        expect(at(m, `cabinetProducts.publish.keptField.${key}`), key).toBeTruthy();
      }
      for (const key of ["noRight", "incomplete", "consent"]) {
        expect(at(m, `cabinetProducts.publish.blocked.${key}`), key).toBeTruthy();
      }
      for (const key of ["warning", "consent", "noUndo", "sign", "number", "similarHint"]) {
        expect(at(m, `cabinetProducts.publish.${key}`), key).toBeTruthy();
      }
      expect(at(m, "cabinetProducts.error.gtin_taken_draft")).toBeTruthy();
      expect(at(m, "products.draftNotice")).toBeTruthy();
      for (const kind of KINDS) {
        expect(at(m, `notify.passport.${kind}.subject`), kind).toBeTruthy();
        expect(at(m, `notify.passport.${kind}.body`), kind).toBeTruthy();
      }
    });
  }

  it("слов для исчезнувших полей перечня нет", () => {
    const m = messages("en");
    const cloud = Object.keys((at(m, "cabinetProducts.publish.cloudField") ?? {}) as object);
    const kept = Object.keys((at(m, "cabinetProducts.publish.keptField") ?? {}) as object);
    expect(cloud.sort()).toEqual([...CLOUD_FIELD_KEYS].sort());
    expect(kept.sort()).toEqual([...KEPT_FIELD_KEYS].sort());
  });
});
