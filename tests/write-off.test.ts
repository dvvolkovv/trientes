import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  WRITE_OFF_REASONS,
  decisionAllowed,
  holdReasonFor,
  parseWriteOff,
  writeOffLedger,
  writeOffValue,
} from "@/lib/warehouse/write-off";
import { placeActions, type PultPlace } from "@/lib/warehouse/pult";

describe("разбор акта", () => {
  const base = { note: "", qtyRaw: "3", supplierId: null };
  it("причина только из списка", () => {
    expect(parseWriteOff({ ...base, reason: "whatever" })).toEqual({ ok: false, reason: "reason_invalid" });
  });
  it("«прочее» и недостача требуют слов", () => {
    expect(parseWriteOff({ ...base, reason: "other" })).toEqual({ ok: false, reason: "note_required" });
    expect(parseWriteOff({ ...base, reason: "shortage", note: "ok" })).toEqual({ ok: false, reason: "note_required" });
    expect(parseWriteOff({ ...base, reason: "other", note: "упала коробка" }).ok).toBe(true);
  });
  it("количество — положительное число, запятая годится", () => {
    expect(parseWriteOff({ ...base, reason: "damaged", qtyRaw: "0" })).toEqual({ ok: false, reason: "qty_invalid" });
    expect(parseWriteOff({ ...base, reason: "damaged", qtyRaw: "-1" })).toEqual({ ok: false, reason: "qty_invalid" });
    expect(parseWriteOff({ ...base, reason: "damaged", qtyRaw: "1,5" })).toMatchObject({ ok: true, qty: 1.5 });
  });
  it("возврат поставщику требует поставщика", () => {
    expect(parseWriteOff({ ...base, reason: "return_supplier" })).toEqual({ ok: false, reason: "supplier_required" });
    expect(parseWriteOff({ ...base, reason: "return_supplier", supplierId: "s1" }).ok).toBe(true);
  });
});

describe("когда нужен второй человек", () => {
  it("недостача — всегда", () => {
    expect(holdReasonFor({ reason: "shortage", qty: 1, unitCost: 1, costCurrency: "EUR" })).toBe("shortage");
  });
  it("до 50 € включительно — сразу, выше — на утверждение", () => {
    expect(holdReasonFor({ reason: "damaged", qty: 10, unitCost: 5, costCurrency: "EUR" })).toBeNull();
    expect(holdReasonFor({ reason: "damaged", qty: 11, unitCost: 5, costCurrency: "EUR" })).toBe("over_limit");
  });
  it("неизмеримую сумму считаем выше порога", () => {
    expect(holdReasonFor({ reason: "damaged", qty: 1, unitCost: null, costCurrency: null })).toBe("cost_unknown");
    expect(holdReasonFor({ reason: "damaged", qty: 1, unitCost: 1, costCurrency: "USD" })).toBe("currency");
  });
  it("возврат поставщику не держится: у него есть вторая сторона", () => {
    expect(holdReasonFor({ reason: "return_supplier", qty: 100, unitCost: 100, costCurrency: "EUR" })).toBeNull();
  });
  it("сумма — по себестоимости до цента", () => {
    expect(writeOffValue(3, 1.25, "EUR")).toBe(3.75);
    expect(writeOffValue(3, null, "EUR")).toBeNull();
  });
});

describe("кто решает", () => {
  const base = { deciderCanEdit: true, deciderIsOwner: false, otherEligible: 1 };
  it("автор не утверждает свой акт, пока есть другой", () => {
    expect(decisionAllowed({ ...base, deciderId: "a", authorId: "a" })).toEqual({ ok: false, reason: "own_write_off" });
    expect(decisionAllowed({ ...base, deciderId: "b", authorId: "a" })).toEqual({ ok: true, sole: false });
  });
  it("владелец один — утверждает сам, и это записано", () => {
    expect(
      decisionAllowed({ deciderId: "a", authorId: "a", deciderCanEdit: true, deciderIsOwner: true, otherEligible: 0 }),
    ).toEqual({ ok: true, sole: true });
  });
  it("сотрудник без второго — не утверждает сам", () => {
    expect(decisionAllowed({ ...base, deciderId: "a", authorId: "a", otherEligible: 0 })).toEqual({
      ok: false,
      reason: "own_write_off",
    });
  });
  it("без права на склады — никак", () => {
    expect(decisionAllowed({ ...base, deciderId: "b", authorId: "a", deciderCanEdit: false })).toEqual({
      ok: false,
      reason: "forbidden",
    });
  });
});

describe("учёт акта", () => {
  it("ждущий — карантин, отклонённый — без проводки, утверждённый — потеря или долг поставщика", () => {
    expect(writeOffLedger({ status: "PENDING", reason: "damaged" }).kind).toBe("pending");
    expect(writeOffLedger({ status: "REJECTED", reason: "damaged" }).kind).toBe("returned");
    expect(writeOffLedger({ status: "DONE", reason: "damaged" }).kind).toBe("loss");
    expect(writeOffLedger({ status: "DONE", reason: "return_supplier" }).kind).toBe("supplier");
  });
});

describe("пульт", () => {
  const place = (qty: number, state: "live" | "expired"): PultPlace => ({
    warehouseId: "w",
    name: "W",
    kind: "WHOLESALE",
    online: false,
    pointName: null,
    lots: [{ lotId: null, code: null, expiresAt: null, qty, state }],
  });
  it("списать можно и просроченное, но не пустое место", () => {
    expect(placeActions(place(2, "expired"), { shelfCount: 0 })).toContain("writeoff");
    expect(placeActions(place(0, "live"), { shelfCount: 0 })).not.toContain("writeoff");
  });
});

describe("слова", () => {
  const en = JSON.parse(readFileSync("messages/en.json", "utf8"));
  it("у каждой причины есть подпись", () => {
    for (const r of WRITE_OFF_REASONS) expect(en.warehouses.writeOff.reason[r], r).toBeTruthy();
  });
  it("недостача при пересчёте идёт актом, а не поправкой", () => {
    const src = readFileSync("src/app/actions/warehouses.ts", "utf8");
    const body = src.slice(src.indexOf("export async function recountStock"));
    expect(body.includes('reason: "shortage"')).toBe(true);
  });
});
