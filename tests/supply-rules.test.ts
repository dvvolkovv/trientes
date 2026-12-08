import { describe, expect, it } from "vitest";
import {
  MAX_ORDER_LINES,
  canEditLines,
  canReceive,
  canTransition,
  isFullyReceived,
  isOrderClosed,
  orderTotal,
  parsePrice,
  parseQty,
  remainingQty,
  supplyRights,
  validateOrderLine,
  validateReorderRule,
  validateSupplier,
} from "@/lib/supply/rules";
import {
  approvalCheck,
  reorderPlan,
  resolveResponsible,
  roundUpToPack,
  type ReorderCandidate,
} from "@/lib/supply/reorder";
import { effectiveOption } from "@/lib/supply/select";
import { SUPPLY_SCOPES } from "@/lib/supply/reorder";
import en from "../messages/en.json";

/**
 * Границы слайса BI. Главное, что здесь держится: сторону в сделке путать нельзя
 * (покупатель не подтверждает себе срок, поставщик не пишет в наш остаток), а прогон
 * автозаказа не плодит одинаковые черновики.
 */

describe("переходы заказа", () => {
  it("отправляет только покупатель и только черновик", () => {
    expect(canTransition({ status: "DRAFT", move: "SEND", side: "BUYER", hasPortal: true })).toBe(true);
    expect(canTransition({ status: "DRAFT", move: "SEND", side: "SUPPLIER", hasPortal: true })).toBe(false);
    expect(canTransition({ status: "SENT", move: "SEND", side: "BUYER", hasPortal: true })).toBe(false);
  });

  it("срок подтверждает поставщик, а не покупатель", () => {
    expect(canTransition({ status: "SENT", move: "CONFIRM", side: "SUPPLIER", hasPortal: true })).toBe(true);
    expect(canTransition({ status: "SENT", move: "CONFIRM", side: "BUYER", hasPortal: true })).toBe(false);
  });

  // Поставщика вне платформы на экране нет вовсе: некому нажать «подтверждаю» и
  // «отгружено». Без этого правила заказ внешнему поставщику замирал бы на
  // «отправлено», а товар с него не попадал бы на полку никогда (живой прогон BI).
  it("у поставщика без портала оба конца держит покупатель", () => {
    expect(canTransition({ status: "SENT", move: "CONFIRM", side: "BUYER", hasPortal: false })).toBe(true);
    expect(canTransition({ status: "CONFIRMED", move: "SHIP", side: "BUYER", hasPortal: false })).toBe(true);
    // А отказ остаётся ходом портала: отказ внешнего поставщика покупатель
    // записывает отменой с причиной — двух путей к одному факту не заводим.
    expect(canTransition({ status: "SENT", move: "DECLINE", side: "BUYER", hasPortal: false })).toBe(false);
    expect(canTransition({ status: "SENT", move: "DECLINE", side: "SUPPLIER", hasPortal: true })).toBe(true);
  });

  it("закрывает заказ покупатель: «остального не будет» знает только он", () => {
    expect(canTransition({ status: "SHIPPED", move: "CLOSE", side: "BUYER", hasPortal: true })).toBe(true);
    expect(canTransition({ status: "SHIPPED", move: "CLOSE", side: "SUPPLIER", hasPortal: true })).toBe(false);
  });

  it("отправленное покупатель уже не отменяет — оно едет", () => {
    expect(canTransition({ status: "CONFIRMED", move: "CANCEL", side: "BUYER", hasPortal: true })).toBe(true);
    expect(canTransition({ status: "SHIPPED", move: "CANCEL", side: "BUYER", hasPortal: true })).toBe(false);
  });

  it("у закрытого заказа переходов нет вовсе", () => {
    for (const status of ["RECEIVED", "DECLINED", "CANCELLED"] as const) {
      expect(isOrderClosed(status)).toBe(true);
      for (const side of ["BUYER", "SUPPLIER"] as const) {
        for (const hasPortal of [true, false]) {
          expect(canTransition({ status, move: "SEND", side, hasPortal })).toBe(false);
          expect(canTransition({ status, move: "CLOSE", side, hasPortal })).toBe(false);
        }
      }
    }
  });

  it("принимать можно только отправленное, и строки правит только черновик покупателя", () => {
    expect(canReceive("SHIPPED")).toBe(true);
    expect(canReceive("CONFIRMED")).toBe(false);
    expect(canEditLines("DRAFT", "BUYER")).toBe(true);
    expect(canEditLines("DRAFT", "SUPPLIER")).toBe(false);
    expect(canEditLines("SENT", "BUYER")).toBe(false);
  });
});

describe("разборы и суммы", () => {
  it("количество положительное, цена необязательная", () => {
    expect(parseQty("10")).toBe(10);
    expect(parseQty("1,5")).toBe(1.5);
    expect(parseQty("0")).toBeNull();
    expect(parseQty("-3")).toBeNull();
    expect(parsePrice(null)).toBeNull();
    expect(parsePrice("")).toBeNull();
    expect(parsePrice("12.50")).toBe(12.5);
    expect(parsePrice("abc")).toBe("invalid");
  });

  it("сумма пуста, пока ни у одной строки нет цены", () => {
    expect(orderTotal([{ qty: 2, price: null }])).toBeNull();
    expect(orderTotal([{ qty: 2, price: 3 }, { qty: 1, price: null }])).toBe(6);
  });

  it("остаток строки и полная приёмка", () => {
    expect(remainingQty({ qty: 10, receivedQty: 4 })).toBe(6);
    expect(remainingQty({ qty: 10, receivedQty: 12 })).toBe(0);
    expect(isFullyReceived([{ qty: 5, receivedQty: 5 }])).toBe(true);
    expect(isFullyReceived([{ qty: 5, receivedQty: 4 }])).toBe(false);
    // Пустой заказ полностью принятым не считается: принимать было нечего.
    expect(isFullyReceived([])).toBe(false);
  });
});

describe("поставщик и строки", () => {
  it("своим поставщиком предприятие быть не может", () => {
    const r = validateSupplier(
      { name: "Me", email: null, phone: null, supplierCompanyId: "c1" },
      { count: 0, ownCompanyId: "c1" },
    );
    expect(r).toEqual({ ok: false, reason: "self_supplier" });
  });

  it("имя обязательно, почта проверяется", () => {
    expect(validateSupplier({ name: " ", email: null, phone: null, supplierCompanyId: null }, { count: 0, ownCompanyId: "c" })).toEqual({
      ok: false,
      reason: "name_required",
    });
    expect(
      validateSupplier({ name: "Acme", email: "nope", phone: null, supplierCompanyId: null }, { count: 0, ownCompanyId: "c" }),
    ).toEqual({ ok: false, reason: "email_invalid" });
    expect(validateSupplier({ name: "Acme", email: "a@b.co", phone: null, supplierCompanyId: null }, { count: 0, ownCompanyId: "c" })).toEqual({
      ok: true,
    });
  });

  it("один товар — одна строка", () => {
    expect(validateOrderLine({ qty: 1, productId: "p1" }, { lineCount: 1, productIds: ["p1"] })).toEqual({
      ok: false,
      reason: "duplicate_product",
    });
    expect(validateOrderLine({ qty: 1, productId: "p2" }, { lineCount: MAX_ORDER_LINES, productIds: [] })).toEqual({
      ok: false,
      reason: "too_many_lines",
    });
  });
});

describe("правило автозаказа", () => {
  it("без поставщика правила нет: заявку некому адресовать", () => {
    expect(validateReorderRule({ minQty: 1, targetQty: 5, supplierId: null }, { count: 0 })).toEqual({
      ok: false,
      reason: "supplier_required",
    });
  });

  it("«добирать до» обязано быть больше порога", () => {
    expect(validateReorderRule({ minQty: 5, targetQty: 5, supplierId: "s" }, { count: 0 })).toEqual({
      ok: false,
      reason: "target_not_above_min",
    });
    expect(validateReorderRule({ minQty: 5, targetQty: 20, supplierId: "s" }, { count: 0 })).toEqual({ ok: true });
  });
});

const base: ReorderCandidate = {
  ruleId: "r1",
  companyId: "c1",
  warehouseId: "w1",
  productId: "p1",
  supplierId: "s1",
  minQty: 10,
  targetQty: 50,
  onHand: 4,
  inTransit: 0,
  onOrder: 0,
  hasOpenOrder: false,
};

describe("план автозаказа", () => {
  it("добирает до цели от того, что есть", () => {
    expect(reorderPlan([base])).toEqual([
      {
        companyId: "c1",
        supplierId: "s1",
        warehouseId: "w1",
        assigneeId: null,
        lines: [
          {
            ruleId: "r1",
            productId: "p1",
            qty: 46,
            reasons: [{ code: "below_point", qty: 4 }],
            suggestedQty: null,
            suggestReasons: [],
          },
        ],
      },
    ]);
  });

  it("товар в пути считается наравне с остатком", () => {
    // Иначе прогон каждое утро заказывал бы то, что уже едет.
    expect(reorderPlan([{ ...base, inTransit: 40 }])).toEqual([]);
  });

  it("незакрытый заказ по этой паре молчит целиком", () => {
    expect(reorderPlan([{ ...base, hasOpenOrder: true, onOrder: 100 }])).toEqual([]);
  });

  it("порог не достигнут — заявки нет", () => {
    expect(reorderPlan([{ ...base, onHand: 11 }])).toEqual([]);
    // Ровно на пороге заявка есть: «ниже порога» читается как «не выше».
    expect(reorderPlan([{ ...base, onHand: 10 }])).toHaveLength(1);
  });

  it("одна заявка на поставщика и склад, а не на товар", () => {
    const plans = reorderPlan([
      base,
      { ...base, ruleId: "r2", productId: "p2" },
      { ...base, ruleId: "r3", productId: "p3", supplierId: "s2" },
    ]);
    expect(plans).toHaveLength(2);
    expect(plans[0]?.lines).toHaveLength(2);
    expect(plans[1]?.lines).toHaveLength(1);
  });

  it("разные склады одного поставщика — разные заявки: везти надо туда, где кончилось", () => {
    const plans = reorderPlan([base, { ...base, ruleId: "r2", warehouseId: "w2" }]);
    expect(plans).toHaveLength(2);
  });
});

describe("черновик по сроку поставки, кратности и поправкам (слайс EV)", () => {
  it("срок поставки срабатывает раньше порога, но в количество не входит", () => {
    // Остатка 30 при пороге 10 — порог не достигнут. Но темп 2 в сутки и срок 14 дней
    // означают, что к привозу останется 2: заявка нужна сегодня.
    const plans = reorderPlan([{ ...base, onHand: 30, velocityPerDay: 2, leadTimeDays: 14 }]);
    expect(plans).toHaveLength(1);
    // «Сколько» назвал человек: пополнить до 50 от 30 — это 20, а не 20 плюс расход.
    expect(plans[0]?.lines[0]?.qty).toBe(20);
    expect(plans[0]?.lines[0]?.reasons).toEqual([{ code: "lead_time", days: 14, qty: 28 }]);
  });

  it("без темпа продаж срок поставки молчит: делить нечего", () => {
    expect(reorderPlan([{ ...base, onHand: 30, leadTimeDays: 14 }])).toEqual([]);
    expect(reorderPlan([{ ...base, onHand: 30, velocityPerDay: 0, leadTimeDays: 14 }])).toEqual([]);
  });

  it("кратность упаковки округляет вверх и называет себя причиной", () => {
    const plans = reorderPlan([{ ...base, packSize: 12 }]);
    expect(plans[0]?.lines[0]?.qty).toBe(48);
    expect(plans[0]?.lines[0]?.reasons).toContainEqual({ code: "pack", qty: 12 });
  });

  it("ровное количество кратность причиной не называет", () => {
    const plans = reorderPlan([{ ...base, targetQty: 52, packSize: 12 }]);
    expect(plans[0]?.lines[0]?.qty).toBe(48);
    expect(plans[0]?.lines[0]?.reasons.some((r) => r.code === "pack")).toBe(false);
  });

  it("двоичная дробь не заказывает лишнюю упаковку", () => {
    // 2 / 0.5 в двоичной дроби бывает 4.000000000000001 — честный Math.ceil дал бы 2.5.
    expect(roundUpToPack(2, 0.5)).toBe(2);
    expect(roundUpToPack(2.1, 0.5)).toBe(2.5);
    expect(roundUpToPack(5, null)).toBe(5);
  });

  it("запас в пути и заказанное называются причинами", () => {
    const plans = reorderPlan([{ ...base, onHand: 0, inTransit: 3, onOrder: 2 }]);
    expect(plans[0]?.lines[0]?.qty).toBe(45);
    expect(plans[0]?.lines[0]?.reasons).toEqual([
      { code: "below_point", qty: 5 },
      { code: "in_transit", qty: 3 },
      { code: "on_order", qty: 2 },
    ]);
  });

  it("акция даёт поправку, а не количество", () => {
    const now = new Date("2026-12-08T00:00:00Z");
    const plans = reorderPlan(
      [
        {
          ...base,
          velocityPerDay: 2,
          promo: { startsAt: now, endsAt: new Date("2026-12-18T00:00:00Z"), discountPercent: 15 },
        },
      ],
      now,
    );
    const line = plans[0]?.lines[0];
    // Количество осталось расчётным: поправку применяет человек.
    expect(line?.qty).toBe(46);
    expect(line?.suggestedQty).toBe(66);
    expect(line?.suggestReasons).toEqual([
      { code: "promo", days: 10, qty: 20, pct: 15, date: "2026-12-18" },
    ]);
  });

  it("акция сильнее тренда: факт о будущем сильнее продолжения прошлого", () => {
    const now = new Date("2026-12-08T00:00:00Z");
    const plans = reorderPlan(
      [
        {
          ...base,
          velocityPerDay: 2,
          soldRecent: 100,
          soldPrev: 10,
          promo: { startsAt: now, endsAt: new Date("2026-12-11T00:00:00Z"), discountPercent: null },
        },
      ],
      now,
    );
    expect(plans[0]?.lines[0]?.suggestReasons[0]?.code).toBe("promo");
  });

  it("тренд значим от четверти и ограничен вилкой", () => {
    const grown = reorderPlan([{ ...base, soldRecent: 100, soldPrev: 10 }]);
    // Отношение 10 обрезано до 2: месяц с одной продажей не даёт двадцатикратную заявку.
    expect(grown[0]?.lines[0]?.suggestedQty).toBe(92);
    expect(grown[0]?.lines[0]?.suggestReasons).toEqual([{ code: "trend_up", pct: 900 }]);

    const fell = reorderPlan([{ ...base, soldRecent: 5, soldPrev: 20 }]);
    expect(fell[0]?.lines[0]?.suggestedQty).toBe(23);
    expect(fell[0]?.lines[0]?.suggestReasons).toEqual([{ code: "trend_down", pct: 75 }]);

    // Внутри четверти поправки нет вовсе: это шум месяца.
    expect(reorderPlan([{ ...base, soldRecent: 11, soldPrev: 10 }])[0]?.lines[0]?.suggestedQty).toBe(null);
    // Месяц с нулём отношения не даёт: делить на ноль нечем.
    expect(reorderPlan([{ ...base, soldRecent: 10, soldPrev: 0 }])[0]?.lines[0]?.suggestedQty).toBe(null);
  });

  it("черновики разных ответственных не слипаются", () => {
    const plans = reorderPlan([
      { ...base, assigneeId: "u1" },
      { ...base, ruleId: "r2", productId: "p2", assigneeId: "u2" },
      { ...base, ruleId: "r3", productId: "p3", assigneeId: "u1" },
    ]);
    expect(plans).toHaveLength(2);
    expect(plans.find((p) => p.assigneeId === "u1")?.lines).toHaveLength(2);
    expect(plans.find((p) => p.assigneeId === "u2")?.lines).toHaveLength(1);
  });
});

describe("ответственный товаровед", () => {
  const entries = [
    { scope: "WAREHOUSE" as const, scopeKey: "w1", userId: "warehouse-person" },
    { scope: "CATEGORY" as const, scopeKey: "food", userId: "category-person" },
    { scope: "PRODUCT" as const, scopeKey: "p1", userId: "product-person" },
  ];

  it("побеждает ближайшая к позиции ось", () => {
    expect(resolveResponsible(entries, { productId: "p1", categoryKey: "food", warehouseId: "w1" })).toBe(
      "product-person",
    );
    expect(resolveResponsible(entries, { productId: "p9", categoryKey: "food", warehouseId: "w1" })).toBe(
      "category-person",
    );
    expect(resolveResponsible(entries, { productId: "p9", categoryKey: "drinks", warehouseId: "w1" })).toBe(
      "warehouse-person",
    );
  });

  it("никого не нашлось — черновик общий, а не чей-нибудь", () => {
    expect(resolveResponsible(entries, { productId: "p9", categoryKey: null, warehouseId: "w9" })).toBe(null);
    expect(resolveResponsible([], { productId: "p1", categoryKey: "food", warehouseId: "w1" })).toBe(null);
  });
});

describe("лимит утверждения заявки", () => {
  const over = { total: 1000, currency: "EUR", limit: 500, limitCurrency: "EUR", byOwner: false };

  it("выше лимита — нужно утверждение", () => {
    expect(approvalCheck(over)).toEqual({ required: true, reason: "over_limit" });
    expect(approvalCheck({ ...over, total: 500 })).toEqual({ required: false, reason: null });
  });

  it("владельца лимит не держит: он ставит его сам", () => {
    expect(approvalCheck({ ...over, byOwner: true })).toEqual({ required: false, reason: null });
  });

  it("лимита нет — утверждения нет", () => {
    expect(approvalCheck({ ...over, limit: null })).toEqual({ required: false, reason: null });
  });

  it("чего нельзя сравнить — то утверждается", () => {
    // Иначе лимит обходился бы пустым полем цены.
    expect(approvalCheck({ ...over, total: null })).toEqual({ required: true, reason: "unknown_total" });
    // Валюты мы не складываем и курс сделки не выдумываем.
    expect(approvalCheck({ ...over, total: 10, currency: "USD" })).toEqual({
      required: true,
      reason: "currency_mismatch",
    });
    expect(approvalCheck({ ...over, total: 10, limitCurrency: null })).toEqual({
      required: true,
      reason: "currency_mismatch",
    });
  });
});

describe("права раздела", () => {
  it("нет строки — ничего не видно; EDIT включает VIEW", () => {
    expect(supplyRights({})).toEqual({ see: false, manage: false });
    expect(supplyRights({ supply: "VIEW" })).toEqual({ see: true, manage: false });
    expect(supplyRights({ supply: "EDIT" })).toEqual({ see: true, manage: true });
  });
});

describe("выбор в списке, пришедшем позже формы", () => {
  it("значение, которого в списке нет, подменяется первым", () => {
    // Живой прогон BI: на экране стоял поставщик, а в состоянии была пустота первого
    // рендера — действие отвечало «выберите поставщика», и экран врал.
    expect(effectiveOption(["a", "b"], "")).toBe("a");
    expect(effectiveOption(["a", "b"], "b")).toBe("b");
    expect(effectiveOption(["a"], "gone")).toBe("a");
    expect(effectiveOption([], "a")).toBe("");
  });
});

describe("подписи причин и осей (слайс EV)", () => {
  // Код без слов выходит на экран кодом — дефект `TASK_CREATED` в BF и единиц в DG.
  const supply = (en as Record<string, any>).supply as Record<string, Record<string, string>>;

  it("у каждой причины расчёта есть фраза", () => {
    const codes = ["below_point", "lead_time", "in_transit", "on_order", "pack", "suggest_applied"];
    for (const code of codes) expect(supply.draftReason[code], code).toBeTruthy();
    expect(Object.keys(supply.draftReason).sort()).toEqual([...codes].sort());
  });

  it("у каждой поправки есть фраза", () => {
    const codes = ["promo", "trend_up", "trend_down"];
    for (const code of codes) expect(supply.suggestReason[code], code).toBeTruthy();
    expect(Object.keys(supply.suggestReason).sort()).toEqual([...codes].sort());
  });

  it("у каждой оси ответственного есть название и вопрос", () => {
    for (const scope of SUPPLY_SCOPES) {
      expect(supply.scope[scope], scope).toBeTruthy();
      expect(supply.scopeKey[scope], scope).toBeTruthy();
    }
  });

  it("у каждого отказа слайса есть свои слова", () => {
    for (const reason of [
      "lead_invalid",
      "pack_invalid",
      "scope_invalid",
      "scope_key_required",
      "not_member",
      "no_supply_access",
      "out_of_scope",
      "warehouse_unknown",
      "owner_only",
      "limit_invalid",
      "currency_invalid",
      "not_pending",
      "no_suggestion",
    ]) {
      expect(supply.error[reason], reason).toBeTruthy();
    }
  });
});
