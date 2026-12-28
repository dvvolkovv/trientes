import { describe, expect, it } from "vitest";
import { proposalView } from "@/lib/pay-link/proposal-view";
import type { PayLinkInfo } from "@/lib/pay-link/service";

const info: PayLinkInfo = {
  merchantId: "m_abc123",
  merchant: "Лавка",
  title: "Чай",
  bind: "KKKCUGKC",
  unit: "usd",
  coinSymbol: null,
  amount: null,
};

describe("proposalView (С-1′)", () => {
  it("shop and number come from the service answer", () => {
    expect(proposalView({ kind: "ok", info }, "kkkcugkc")).toEqual({
      kind: "ok",
      merchant: "Лавка",
      merchantId: "m_abc123",
      title: "Чай",
      unit: "USD",
    });
  });
  it("no code in bind — nothing to confirm", () => {
    expect(proposalView({ kind: "ok", info: { ...info, bind: null } }, "KKKCUGKC").kind).toBe("no_code");
    expect(proposalView({ kind: "ok", info: { ...info, bind: "OTHER" } }, "KKKCUGKC").kind).toBe("no_code");
  });
  it("service states pass through", () => {
    expect(proposalView({ kind: "missing" }, "X").kind).toBe("missing");
    expect(proposalView({ kind: "off" }, "X").kind).toBe("off");
    expect(proposalView({ kind: "later" }, "X").kind).toBe("later");
  });
});
