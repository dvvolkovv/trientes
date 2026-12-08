import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import { producerTarget, supplyChannelActor } from "@/lib/supply/passport";
import { SUPPLY_NOTIFY_KINDS } from "@/lib/supply/notify";
import {
  MAX_ORDER_MESSAGES,
  applyProposal,
  canAcceptChanges,
  canPostMessage,
  canProposeChanges,
  parseProposedQty,
  unreadForSide,
  validateMessage,
  validateProposal,
  validateReorderRule,
} from "@/lib/supply/rules";

/**
 * Слайс EW (ТЗ WPP 15.5 п. 4): паспорт как канал закупки. Проверяем правила, а не экраны:
 * кто видит вкладку, кому адресуется заявка, что значит предложение производителя и что
 * делает его принятие.
 */

const passport = { ownerCompanyId: "owner", createdByCompanyId: "creator", publishedAt: new Date() };

describe("кто видит вкладку «Закупки» паспорта", () => {
  it("стюард — производитель", () => {
    expect(
      supplyChannelActor(passport, { companyId: "owner", canSeeSupply: true, hasBuyingGround: false, hasOrders: false }),
    ).toBe("PRODUCER");
  });

  it("у черновика производитель — завёдшее предприятие", () => {
    expect(
      supplyChannelActor(
        { ownerCompanyId: null, createdByCompanyId: "creator", publishedAt: null },
        { companyId: "creator", canSeeSupply: true, hasBuyingGround: false, hasOrders: false },
      ),
    ).toBe("PRODUCER");
  });

  /**
   * Дефект, который поймал живой прогон: у **опубликованного бесхозного** паспорта
   * производителя нет вовсе — он принадлежит миру (BB), и завёдшее его предприятие
   * производителем не является. Прогон автозаказа адресовал ему заявку.
   */
  it("у опубликованного бесхозного паспорта производителя нет вовсе", () => {
    const orphan = { ownerCompanyId: null, createdByCompanyId: "creator", publishedAt: new Date() };
    expect(
      supplyChannelActor(orphan, {
        companyId: "creator",
        canSeeSupply: true,
        hasBuyingGround: false,
        hasOrders: false,
      }),
    ).toBeNull();
    expect(producerTarget(orphan, { buyerCompanyId: "shop", producerLive: true })).toEqual({
      ok: false,
      reason: "no_producer",
    });
  });

  it("основание покупать делает покупателем", () => {
    expect(
      supplyChannelActor(passport, { companyId: "shop", canSeeSupply: true, hasBuyingGround: true, hasOrders: false }),
    ).toBe("BUYER");
  });

  it("заказ — основание сам по себе", () => {
    expect(
      supplyChannelActor(passport, { companyId: "shop", canSeeSupply: true, hasBuyingGround: false, hasOrders: true }),
    ).toBe("BUYER");
  });

  it("посторонний не видит ничего", () => {
    expect(
      supplyChannelActor(passport, { companyId: "shop", canSeeSupply: true, hasBuyingGround: false, hasOrders: false }),
    ).toBeNull();
  });

  it("без права на раздел не видит и производитель", () => {
    expect(
      supplyChannelActor(passport, { companyId: "owner", canSeeSupply: false, hasBuyingGround: true, hasOrders: true }),
    ).toBeNull();
  });
});

describe("адресат заявки", () => {
  it("живой производитель", () => {
    const got = producerTarget(passport, { buyerCompanyId: "shop", producerLive: true });
    expect(got).toEqual({ ok: true, producerCompanyId: "owner" });
  });

  it("производителя нет вовсе", () => {
    const got = producerTarget(
      { ownerCompanyId: null, createdByCompanyId: null, publishedAt: null },
      { buyerCompanyId: "shop", producerLive: true },
    );
    expect(got).toEqual({ ok: false, reason: "no_producer" });
  });

  it("производитель — мы сами", () => {
    const got = producerTarget(passport, { buyerCompanyId: "owner", producerLive: true });
    expect(got).toEqual({ ok: false, reason: "self_producer" });
  });

  it("производитель не залистован или снят надзором", () => {
    const got = producerTarget(passport, { buyerCompanyId: "shop", producerLive: false });
    expect(got).toEqual({ ok: false, reason: "producer_unavailable" });
  });
});

describe("предложение производителя по позициям", () => {
  it("ноль допустим и значит «позиции не будет», пустое — «ничего не сказано»", () => {
    expect(parseProposedQty("0")).toBe(0);
    expect(parseProposedQty("")).toBeNull();
    expect(parseProposedQty(null)).toBeNull();
    expect(parseProposedQty("8.5")).toBe(8.5);
    expect(parseProposedQty("-1")).toBe("invalid");
    expect(parseProposedQty("много")).toBe("invalid");
  });

  it("предложение без единого названного количества отвергается", () => {
    expect(validateProposal([{ lineId: "a", qty: null }], { lineCount: 2 })).toEqual({
      ok: false,
      reason: "nothing_proposed",
    });
  });

  it("ноль по всем строкам — это отказ, а не изменение", () => {
    expect(
      validateProposal(
        [
          { lineId: "a", qty: 0 },
          { lineId: "b", qty: 0 },
        ],
        { lineCount: 2 },
      ),
    ).toEqual({ ok: false, reason: "all_zero" });
  });

  it("ноль по одной строке из двух — законное предложение", () => {
    expect(
      validateProposal(
        [
          { lineId: "a", qty: 0 },
          { lineId: "b", qty: 8 },
        ],
        { lineCount: 2 },
      ),
    ).toEqual({ ok: true });
  });

  it("принятие меняет количество, удаляет нулевые строки и не трогает остальные", () => {
    const plan = applyProposal([
      { id: "a", qty: 20, supplierQty: 8 },
      { id: "b", qty: 5, supplierQty: 0 },
      { id: "c", qty: 3, supplierQty: null },
    ]);
    expect(plan.keep).toEqual([
      { id: "a", qty: 8 },
      { id: "c", qty: 3 },
    ]);
    expect(plan.drop).toEqual(["b"]);
  });

  it("предлагает только поставщик с порталом и только до закрытия", () => {
    expect(canProposeChanges({ status: "SENT", side: "SUPPLIER", hasPortal: true })).toBe(true);
    expect(canProposeChanges({ status: "CONFIRMED", side: "SUPPLIER", hasPortal: true })).toBe(true);
    expect(canProposeChanges({ status: "SENT", side: "BUYER", hasPortal: true })).toBe(false);
    // Без портала второй стороны не существует: ходы ведёт сам покупатель (правило BI).
    expect(canProposeChanges({ status: "SENT", side: "SUPPLIER", hasPortal: false })).toBe(false);
    expect(canProposeChanges({ status: "DRAFT", side: "SUPPLIER", hasPortal: true })).toBe(false);
    expect(canProposeChanges({ status: "RECEIVED", side: "SUPPLIER", hasPortal: true })).toBe(false);
  });

  it("принимает только покупатель и только когда предложение есть", () => {
    expect(canAcceptChanges({ status: "SENT", side: "BUYER", changesProposed: true })).toBe(true);
    expect(canAcceptChanges({ status: "SENT", side: "BUYER", changesProposed: false })).toBe(false);
    expect(canAcceptChanges({ status: "SENT", side: "SUPPLIER", changesProposed: true })).toBe(false);
    expect(canAcceptChanges({ status: "DRAFT", side: "BUYER", changesProposed: true })).toBe(false);
  });
});

describe("переписка по заказу", () => {
  it("у внешнего поставщика переписки нет вовсе", () => {
    expect(canPostMessage({ status: "SENT", hasPortal: false, count: 0 })).toBe(false);
    expect(validateMessage("привезёте?", { status: "SENT", hasPortal: false, count: 0 })).toEqual({
      ok: false,
      reason: "not_allowed",
    });
  });

  it("закрытый заказ — только чтение", () => {
    expect(canPostMessage({ status: "RECEIVED", hasPortal: true, count: 0 })).toBe(false);
    expect(canPostMessage({ status: "CANCELLED", hasPortal: true, count: 0 })).toBe(false);
    expect(canPostMessage({ status: "SENT", hasPortal: true, count: 0 })).toBe(true);
  });

  it("пустая реплика и потолок отвергаются своими словами", () => {
    expect(validateMessage("   ", { status: "SENT", hasPortal: true, count: 0 })).toEqual({
      ok: false,
      reason: "body_required",
    });
    expect(validateMessage("ок", { status: "SENT", hasPortal: true, count: MAX_ORDER_MESSAGES })).toEqual({
      ok: false,
      reason: "too_many",
    });
  });

  it("непрочитанное считается по стороне, а не по человеку", () => {
    const messages = [
      { side: "BUYER" as const, readByBuyerAt: new Date(), readBySupplierAt: null },
      { side: "SUPPLIER" as const, readByBuyerAt: null, readBySupplierAt: new Date() },
      { side: "SUPPLIER" as const, readByBuyerAt: null, readBySupplierAt: new Date() },
    ];
    expect(unreadForSide(messages, "BUYER")).toBe(2);
    expect(unreadForSide(messages, "SUPPLIER")).toBe(1);
  });
});

describe("правило автозаказа", () => {
  it("адресат обязателен, но «производитель паспорта» — тоже адресат", () => {
    expect(validateReorderRule({ minQty: 10, targetQty: 50, supplierId: null }, { count: 0 })).toEqual({
      ok: false,
      reason: "supplier_required",
    });
    expect(
      validateReorderRule({ minQty: 10, targetQty: 50, supplierId: null, toProducer: true }, { count: 0 }),
    ).toEqual({ ok: true });
  });
});

describe("слова", () => {
  it("у каждого вида вести о заказе есть тема и текст", () => {
    const tree = (en as Record<string, any>).notify.supply as Record<string, { subject?: string; body?: string }>;
    for (const kind of SUPPLY_NOTIFY_KINDS) {
      expect(tree[kind]?.subject, kind).toBeTruthy();
      expect(tree[kind]?.body, kind).toBeTruthy();
    }
  });

  it("в переводах нет вестей для видов, которых в коде больше нет", () => {
    const tree = (en as Record<string, any>).notify.supply as Record<string, unknown>;
    expect(Object.keys(tree).filter((k) => !(SUPPLY_NOTIFY_KINDS as readonly string[]).includes(k))).toEqual([]);
  });

  it("у каждого отказа вкладки «Закупки» есть фраза", () => {
    const errors = (en as Record<string, any>).cabinetProductSupply.error as Record<string, string>;
    for (const reason of [
      "qty_invalid",
      "no_producer",
      "self_producer",
      "producer_unavailable",
      "supplier_failed",
      "duplicate_product",
      "warehouse_out_of_scope",
    ]) {
      expect(errors[reason], reason).toBeTruthy();
    }
  });

  it("у каждого отказа предложения и переписки есть фраза", () => {
    const errors = (en as Record<string, any>).supply.error as Record<string, string>;
    for (const reason of ["nothing_proposed", "all_zero", "line_unknown", "body_required", "not_allowed", "too_many"]) {
      expect(errors[reason], reason).toBeTruthy();
    }
  });

  it("у строки «производитель паспорта» в правиле автозаказа есть подпись", () => {
    expect((en as Record<string, any>).supply.ruleToProducer).toBeTruthy();
  });
});
