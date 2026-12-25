import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OFFER_SELECT } from "@/lib/products/offer-select";

const actions = readFileSync("src/app/actions/products-bulk.ts", "utf8");

describe("массовые действия пишут только дверями карточки (слайс IS, правило BI)", () => {
  it("цена и кэшбэк — writeOffer, склад — writeMovement", () => {
    expect(actions).toMatch(/writeOffer\(/);
    expect(actions).toMatch(/writeMovement\(/);
  });
  it("своей записи предложения и остатка в действиях нет", () => {
    expect(actions).not.toMatch(/productOffer\.(update|upsert|create|updateMany)/);
    expect(actions).not.toMatch(/stockBalance\.|stockMovement\.(create|update)/);
  });
  it("каждое действие спрашивает право", () => {
    expect(actions.match(/canWrite\(gate, "pricing"\)/g)?.length).toBe(1);
    expect(actions.match(/stockGate\(companyId, userId\)/g)?.length).toBe(2);
  });
});

describe("набор полей предложения перед частичной записью", () => {
  it("выбирает ставку рекомендации — иначе частичный PUT стирал бы её", () => {
    expect(OFFER_SELECT.referralPercent).toBe(true);
  });
  it("маршрут API берёт набор из общего модуля, а не свою копию", () => {
    const route = readFileSync("src/app/api/merchant/v1/offers/[ref]/route.ts", "utf8");
    expect(route).toMatch(/from "@\/lib\/products\/offer-select"/);
    expect(route).not.toMatch(/const OFFER_SELECT = \{/);
  });
});
