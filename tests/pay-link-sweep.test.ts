import { describe, expect, it } from "vitest";
import { sweepVerdict } from "@/lib/pay-link/sweep";
import type { LinkOutcome } from "@/lib/pay-link/service";

const ok = (merchantId: string, bind: string | null = null): LinkOutcome => ({
  kind: "ok",
  info: {
    merchantId,
    merchant: "Coffee House",
    title: "Order",
    bind,
    unit: "usd",
    coinSymbol: null,
    amount: "20.00",
  },
});

describe("суточная проверка ссылки", () => {
  it("ссылка жива и магазин тот же — ничего не меняем", () => {
    expect(sweepVerdict(ok("m_aaa"), "m_aaa")).toBe("ok");
  });

  it("404 — кнопку скрыть", () => {
    expect(sweepVerdict({ kind: "missing" }, "m_aaa")).toBe("hidden");
  });

  it("выключена в кабинете — пометка владельцу, кнопку не трогаем", () => {
    expect(sweepVerdict({ kind: "off" }, "m_aaa")).toBe("disabled");
  });

  it("чужой номер магазина — скрыть и поднять тревогу", () => {
    expect(sweepVerdict(ok("m_bbb"), "m_aaa")).toBe("mismatch");
  });

  it("молчание службы — сбой связи, прежние числа остаются", () => {
    // Иначе молчащая служба погасила бы кнопки всех магазинов разом.
    expect(sweepVerdict({ kind: "later" }, "m_aaa")).toBe("later");
  });

  it("код привязки на месте — ничего не меняем (без учёта регистра)", () => {
    expect(sweepVerdict(ok("m_aaa", "abcd2345"), "m_aaa", "ABCD2345")).toBe("ok");
  });

  it("код привязки пропал или стал чужим — снять кнопку (С-8)", () => {
    expect(sweepVerdict(ok("m_aaa", null), "m_aaa", "ABCD2345")).toBe("bind_lost");
    expect(sweepVerdict(ok("m_aaa", "WXYZ6789"), "m_aaa", "ABCD2345")).toBe("bind_lost");
  });

  it("кода не сохраняли — сверять нечего", () => {
    expect(sweepVerdict(ok("m_aaa", null), "m_aaa", null)).toBe("ok");
  });

  it("чужой магазин важнее пропавшего кода: тревога, а не «впишите код»", () => {
    expect(sweepVerdict(ok("m_bbb", null), "m_aaa", "ABCD2345")).toBe("mismatch");
  });
});
