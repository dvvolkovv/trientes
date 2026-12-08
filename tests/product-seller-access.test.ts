/**
 * Разрешение производителя на продажу (слайс EF, ТЗ WPP 9.2) — чистые правила и границы.
 *
 * Главное, что здесь проверяется: умолчание осталось открытым (политика каталога BB не
 * сменилась молча), у опубликованного бесхозного паспорта режимом не управляет никто, и
 * у каждого состояния доступа есть свой код отказа со словами.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MAX_REQUEST_NOTE,
  SELLER_ACCESS_MODES,
  canAskAccess,
  cleanRequestConditions,
  isSellerAccessMode,
  reasonOk,
  sellerAccessActor,
  sellerAccessAllows,
  sellerAccessApplies,
  sellerAccessDecision,
  sellerAccessFailCode,
  type AccessProduct,
  type AccessRequestRow,
} from "@/lib/products/seller-access";

const owned = (mode: AccessProduct["sellerAccess"]): AccessProduct => ({
  ownerCompanyId: "owner",
  createdByCompanyId: "creator",
  publishedAt: new Date("2026-12-01"),
  sellerAccess: mode,
});

const req = (over: Partial<AccessRequestRow>): AccessRequestRow => ({
  status: "PENDING",
  decisionReason: null,
  conditions: null,
  revokedAt: null,
  revokeReason: null,
  ...over,
});

describe("кто распоряжается доступом", () => {
  it("паспортом с хозяином — хозяин", () => {
    expect(sellerAccessActor(owned("ON_REQUEST"))).toBe("owner");
  });

  it("черновиком — завёдшее предприятие", () => {
    expect(
      sellerAccessActor({
        ownerCompanyId: null,
        createdByCompanyId: "creator",
        publishedAt: null,
        sellerAccess: "ON_REQUEST",
      }),
    ).toBe("creator");
  });

  it("опубликованным бесхозным — никто, и режим не применяется", () => {
    const p: AccessProduct = {
      ownerCompanyId: null,
      createdByCompanyId: "creator",
      publishedAt: new Date("2026-12-01"),
      sellerAccess: "AUTHORIZED",
    };
    expect(sellerAccessActor(p)).toBeNull();
    expect(sellerAccessApplies(p)).toBe(false);
    // Даже «только авторизованные» никого не держит: закрыть общую карточку мира нечем.
    expect(sellerAccessDecision({ product: p, companyId: "seller", isDealer: false, request: null })).toBe("allow");
  });
});

describe("состояние доступа продавца", () => {
  it("открытый режим пускает сразу", () => {
    expect(sellerAccessDecision({ product: owned("OPEN"), companyId: "seller", isDealer: false, request: null })).toBe(
      "allow",
    );
  });

  it("сам распоряжающийся разрешения не просит", () => {
    expect(
      sellerAccessDecision({ product: owned("AUTHORIZED"), companyId: "owner", isDealer: false, request: null }),
    ).toBe("allow");
  });

  it("по заявке: нет заявки — можно просить, есть — ждём, отказ — можно снова", () => {
    const p = owned("ON_REQUEST");
    expect(sellerAccessDecision({ product: p, companyId: "s", isDealer: false, request: null })).toBe("request");
    expect(sellerAccessDecision({ product: p, companyId: "s", isDealer: false, request: req({}) })).toBe("pending");
    expect(
      sellerAccessDecision({ product: p, companyId: "s", isDealer: false, request: req({ status: "REJECTED" }) }),
    ).toBe("rejected");
    expect(
      sellerAccessDecision({ product: p, companyId: "s", isDealer: false, request: req({ status: "APPROVED" }) }),
    ).toBe("allow");
  });

  it("только авторизованные: дилер сразу, прочим автоотказ", () => {
    const p = owned("AUTHORIZED");
    expect(sellerAccessDecision({ product: p, companyId: "s", isDealer: true, request: null })).toBe("allow");
    expect(sellerAccessDecision({ product: p, companyId: "s", isDealer: false, request: null })).toBe("deny");
  });

  it("отзыв сильнее одобрения, и это свежее решение хозяина", () => {
    const p = owned("OPEN");
    const revoked = req({ status: "APPROVED", revokedAt: new Date("2026-12-07"), revokeReason: "сменили дилера" });
    // Даже в открытом режиме отозванное разрешение держит продавца.
    expect(sellerAccessDecision({ product: p, companyId: "s", isDealer: true, request: revoked })).toBe("revoked");
  });

  it("записать предложение можно только в состоянии allow", () => {
    expect(sellerAccessAllows("allow")).toBe(true);
    for (const state of ["request", "pending", "rejected", "revoked", "deny"] as const) {
      expect(sellerAccessAllows(state)).toBe(false);
    }
  });

  it("просить разрешение имеет смысл только когда дверь открыта", () => {
    expect(canAskAccess("request")).toBe(true);
    expect(canAskAccess("rejected")).toBe(true);
    expect(canAskAccess("revoked")).toBe(true);
    expect(canAskAccess("pending")).toBe(false);
    expect(canAskAccess("deny")).toBe(false);
    expect(canAskAccess("allow")).toBe(false);
  });
});

describe("границы", () => {
  it("у каждого состояния отказа свой код и свои слова в переводах", () => {
    const en = JSON.parse(readFileSync(join(process.cwd(), "messages", "en.json"), "utf8")) as Record<string, any>;
    const words = en.cabinetProducts?.access?.error ?? {};
    const offerWords = en.offers?.error ?? {};
    for (const state of ["request", "pending", "rejected", "revoked", "deny"] as const) {
      const code = sellerAccessFailCode(state);
      expect(code, `код состояния ${state}`).not.toBe("forbidden");
      expect(typeof words[code], `слова для ${code}`).toBe("string");
      // Тот же код показывает форма цены — её словарь свой (правило BG о погасшей кнопке).
      expect(typeof offerWords[code], `слова формы цены для ${code}`).toBe("string");
    }
  });

  it("у каждого режима есть название и пояснение", () => {
    const en = JSON.parse(readFileSync(join(process.cwd(), "messages", "en.json"), "utf8")) as Record<string, any>;
    const modes = en.cabinetProducts?.access?.mode ?? {};
    for (const mode of SELLER_ACCESS_MODES) {
      expect(typeof modes[mode]?.label, `название ${mode}`).toBe("string");
      expect(typeof modes[mode]?.hint, `пояснение ${mode}`).toBe("string");
    }
  });

  it("умолчание схемы — открытый режим: политика каталога не сменилась молча", () => {
    const schema = readFileSync(join(process.cwd(), "prisma", "schema.prisma"), "utf8");
    expect(schema).toMatch(/sellerAccess\s+SellerAccessMode\s+@default\(OPEN\)/);
    expect(schema).toMatch(/sellerAccessDefault\s+SellerAccessMode\s+@default\(OPEN\)/);
  });

  it("режим уважают все двери к записи предложения", () => {
    // Дверей три: единственная дверь записи (`offer-write`, слайс EN) — ею пишут форма
    // цены, шаг мастера и `PUT /api/merchant/v1/offers/<ref>`, — и применение массовой
    // загрузки. Забытая калитка означала бы, что режим обходится файлом или ключом —
    // дословно дефект DV, где отзыв партии обходился новой строкой цены.
    for (const file of ["src/lib/products/offer-write.ts", "src/app/actions/product-import.ts"]) {
      const src = readFileSync(join(process.cwd(), file), "utf8");
      expect(src.includes("sellerAccessAllows"), file).toBe(true);
      expect(src.includes("readSellerAccess"), file).toBe(true);
    }
    // А действие кабинета и маршрут API обязаны звать именно её, а не писать сами: у
    // предложения один автор (правило BI).
    for (const file of [
      "src/app/actions/offers.ts",
      "src/app/api/merchant/v1/offers/[ref]/route.ts",
    ]) {
      const src = readFileSync(join(process.cwd(), file), "utf8");
      expect(src.includes("writeOffer"), file).toBe(true);
      expect(src.includes("productOffer.upsert"), file).toBe(false);
    }
  });

  it("негодный режим режимом не считается", () => {
    expect(isSellerAccessMode("OPEN")).toBe(true);
    expect(isSellerAccessMode("open")).toBe(false);
    expect(isSellerAccessMode("WHATEVER")).toBe(false);
    expect(isSellerAccessMode(null)).toBe(false);
  });

  it("причина короче трёх знаков причиной не является", () => {
    expect(reasonOk("нет")).toBe(true);
    expect(reasonOk(" д ")).toBe(false);
    expect(reasonOk(null)).toBe(false);
  });

  it("условия заявки: мусор отбрасывается, приписка обрезается", () => {
    const c = cleanRequestConditions({
      price: "12,50",
      currency: " EUR ",
      unit: "pcs",
      cashbackPercent: "0",
      note: "x".repeat(MAX_REQUEST_NOTE + 50),
    });
    expect(c.price).toBe(12.5);
    expect(c.currency).toBe("EUR");
    expect(c.cashbackPercent).toBeNull();
    expect(c.note?.length).toBe(MAX_REQUEST_NOTE);
  });
});
