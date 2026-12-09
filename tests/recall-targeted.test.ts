import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  availableQty,
  availableStockWhere,
  lotState,
  pickFefo,
  recalledQty,
} from "../src/lib/warehouse/lots";
import {
  MAX_RECALL_CODES,
  lotCodeRecalled,
  parseBatchCodes,
  parseRecall,
  sellerRecallHold,
} from "../src/lib/products/lifecycle";

const base = { mode: "WITHDRAW", scope: "BATCHES", reason: "дефект крышки", instruction: "вернуть в магазин" };

describe("перечень партий — источник, строка производная", () => {
  it("разбирает запятые, точки с запятой и переносы", () => {
    expect(parseBatchCodes("L-11, L-12; L-13\nL-14")).toEqual(["L-11", "L-12", "L-13", "L-14"]);
  });

  it("повтор снимается без учёта регистра — как при приёмке партии (EY)", () => {
    expect(parseBatchCodes("L-11, l-11, L-12")).toEqual(["L-11", "L-12"]);
  });

  it("пустое и мусорное не даёт кодов", () => {
    expect(parseBatchCodes(null)).toEqual([]);
    expect(parseBatchCodes("  ,  ;\n")).toEqual([]);
  });

  it("сторож потолка", () => {
    const many = Array.from({ length: MAX_RECALL_CODES + 20 }, (_, i) => `L-${i}`).join(",");
    expect(parseBatchCodes(many)).toHaveLength(MAX_RECALL_CODES);
  });

  it("строка для печати собирается из кодов, а не вводится вторым полем", () => {
    const parsed = parseRecall({ ...base, batches: "l-11 , L-11;L-12" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.codes).toEqual(["l-11", "L-12"]);
    expect(parsed.value.batches).toBe("l-11, L-12");
  });

  it("адресный отзыв без кодов отвергается: сверять покупателю нечего", () => {
    const parsed = parseRecall({ ...base, batches: " , ; " });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.reason).toBe("batches_required");
  });

  it("при «всех выпусках» кодов нет и строки нет", () => {
    const parsed = parseRecall({ ...base, scope: "ALL", batches: "L-11" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.codes).toEqual([]);
    expect(parsed.value.batches).toBeNull();
  });

  it("код сопоставляется без учёта регистра и пробелов", () => {
    expect(lotCodeRecalled(" l-11 ", ["L-11"])).toBe(true);
    expect(lotCodeRecalled("L-110", ["L-11"])).toBe(false);
    expect(lotCodeRecalled(null, ["L-11"])).toBe(false);
  });
});

describe("адресно гасим, когда знаем; не знаем — гасим целиком", () => {
  const tracked = { lotTracking: true };
  const untracked = { lotTracking: false };
  const rows = [{ lotId: "a", qty: 5 }];

  it("все выпуски — весь hold", () => {
    expect(sellerRecallHold("ALL", tracked, rows)).toBe("offer");
  });

  it("продавец партий не ведёт — весь hold: мы не знаем, что у него на полке", () => {
    expect(sellerRecallHold("BATCHES", untracked, rows)).toBe("offer");
  });

  it("есть остаток без партии — весь hold по тому же основанию", () => {
    expect(sellerRecallHold("BATCHES", tracked, [...rows, { lotId: null, qty: 2 }])).toBe("offer");
  });

  it("нулевой остаток без партии основанием не является", () => {
    expect(sellerRecallHold("BATCHES", tracked, [...rows, { lotId: null, qty: 0 }])).toBe("lots");
  });

  it("весь остаток разложен по партиям — гасим только их", () => {
    expect(sellerRecallHold("BATCHES", tracked, rows)).toBe("lots");
  });
});

describe("отозванная партия наличием не является", () => {
  const now = new Date("2026-12-09T10:00:00Z");
  const live = { lotId: "a", code: "L-11", expiresAt: new Date("2027-06-01T00:00:00Z"), qty: 4 };
  const recalled = { ...live, lotId: "b", code: "L-12", recallId: "r1" };

  it("отзыв старше срока: партию списывают по инструкции, а не «по просрочке»", () => {
    expect(lotState(recalled, now)).toBe("recalled");
    expect(lotState({ expiresAt: new Date("2020-01-01T00:00:00Z"), recallId: "r1" }, now)).toBe("recalled");
  });

  it("в наличие не идёт, но своим числом видна продавцу", () => {
    expect(availableQty([live, recalled], now)).toBe(4);
    expect(recalledQty([live, recalled], now)).toBe(4);
  });

  it("FEFO её не подставляет", () => {
    const near = { ...recalled, expiresAt: new Date("2026-12-10T00:00:00Z") };
    expect(pickFefo([live, near], now)?.lotId).toBe("a");
    expect(pickFefo([near], now)).toBeNull();
  });

  it("условие запроса решает и про срок, и про отзыв — без OR", () => {
    const where = availableStockWhere(now);
    expect(where.recalledAt).toBeNull();
    expect(where.expiresAt).toEqual({ gt: now });
  });
});

describe("граница: слова у каждого отказа и у каждой вести", () => {
  const raw = JSON.parse(readFileSync("messages/en.json", "utf8")) as Record<string, any>;

  it("отказ кассы по отозванной партии назван своими словами", () => {
    expect(raw.cabinetSales?.error?.lot_recalled).toBeTruthy();
    expect(raw.cabinetSales?.lotRecalled).toBeTruthy();
    expect(raw.warehouses?.lotRecalled).toBeTruthy();
  });

  it("у каждого вида вести об отзыве есть тема и текст", () => {
    for (const kind of [
      "recall_seller_withdraw",
      "recall_seller_block",
      "recall_seller_lots",
      "recall_seller_untouched",
      "buyer",
      "buyer_lot",
      "buyer_unknown_lot",
      "lifted",
    ]) {
      expect(raw.notify?.recall?.[kind]?.subject, kind).toBeTruthy();
      expect(raw.notify?.recall?.[kind]?.body, kind).toBeTruthy();
    }
  });

  it("перечень своих партий и счёт кодов подписаны", () => {
    for (const key of ["ownLotsHint", "ownLotQty", "codesCount", "codesNone"]) {
      expect(raw.cabinetProducts?.lifecycle?.[key], key).toBeTruthy();
    }
    expect(raw.cabinetProducts?.recallNotice?.lotsHeld).toBeTruthy();
    expect(raw.cabinetProducts?.recallNotice?.lotQty).toBeTruthy();
  });
});
