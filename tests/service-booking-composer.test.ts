import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { opensInComposer, servicesComposerOpen } from "@/lib/products/section-kind";
import { BUY_BLOCKED_KINDS } from "@/lib/shop-orders/rules";
import { axisFor } from "@/lib/products/kind-order";

/** Слайс JE: индивидуальная услуга и аренда на экране занятия. */
describe("услуга и аренда на экране занятия", () => {
  it("самостоятельные услуга и аренда открываются в экране", () => {
    expect(opensInComposer({ kind: "SERVICE", parentId: null, variantCount: 0 })).toBe(true);
    expect(opensInComposer({ kind: "BOOKING", parentId: null, variantCount: 0 })).toBe(true);
    expect(opensInComposer({ kind: "SERVICE", parentId: "m", variantCount: 0 })).toBe(false);
    expect(opensInComposer({ kind: "DIGITAL", parentId: null, variantCount: 0 })).toBe(false);
  });

  it("экран зовут виды деятельности услуг, занятий и проживания, а не торговля", () => {
    expect(servicesComposerOpen(["services"])).toBe(true);
    expect(servicesComposerOpen(["lodging"])).toBe(true);
    expect(servicesComposerOpen(["classes"])).toBe(true);
    expect(servicesComposerOpen(["goods"])).toBe(false);
    expect(servicesComposerOpen([])).toBe(false);
    expect(servicesComposerOpen(null)).toBe(false);
  });

  it("ось у них — категория каталога, а не направление", () => {
    expect(axisFor("SERVICE")).toBe("category");
    expect(axisFor("BOOKING")).toBe("category");
  });

  it("продаются кнопкой «Купить»: место не нужно, записи нет", () => {
    expect(BUY_BLOCKED_KINDS).not.toContain("SERVICE");
    expect(BUY_BLOCKED_KINDS).not.toContain("BOOKING");
  });

  it("экран знает все четыре вида и спрашивает категорию у услуги", () => {
    const src = readFileSync("src/components/product/service-composer.tsx", "utf8");
    expect(src).toContain('export type ComposerKind = "CLASS" | "PASS" | "SERVICE" | "BOOKING"');
    expect(src).toMatch(/isService \? \(\s*<CategoryTiles/);
  });

  it("все слова услуги и аренды заведены", () => {
    const sc = JSON.parse(readFileSync("messages/en.json", "utf8")).serviceComposer;
    for (const k of ["price", "hint", "summary", "priceNote", "publishDoneLong", "publishCard"]) {
      expect(sc.service[k], `service.${k}`).toBeTruthy();
      expect(sc.booking[k], `booking.${k}`).toBeTruthy();
    }
    for (const k of ["titleService", "subtitleService", "titleBooking", "subtitleBooking"]) expect(sc[k]).toBeTruthy();
    expect(sc.what.needCategory).toBeTruthy();
  });
});
