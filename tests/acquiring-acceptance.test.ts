import { describe, expect, it, vi, beforeEach } from "vitest";

const read = vi.fn();
vi.mock("@/lib/pay-link/terms-cache", () => ({ readAcquiringTerms: read }));

const { acquiringAcceptsSymbol, acquiringSymbols, livePayLink } = await import(
  "@/lib/pay-link/acquiring-acceptance"
);

const terms = (symbols: string[]) => ({
  terms: { coins: symbols.map((s) => ({ coin: 0, symbol: s, network: "x", signs: true })), feePpm: null },
  stale: false,
});

describe("приём монеты доказывает служба оплаты (решение владельца 6 декабря)", () => {
  beforeEach(() => read.mockReset());

  it("живая ссылка — только отсутствие пометки о скрытии", () => {
    expect(livePayLink({ payLink: { hiddenAt: null } })).toBe(true);
    expect(livePayLink({ payLink: { hiddenAt: new Date() } })).toBe(false);
    expect(livePayLink({ payLink: null })).toBe(false);
    expect(livePayLink({})).toBe(false);
  });

  it("тикер сверяется без учёта регистра", async () => {
    read.mockResolvedValue(terms(["BTC", "TAL"]));
    await expect(acquiringAcceptsSymbol("tal")).resolves.toBe(true);
    await expect(acquiringAcceptsSymbol("TAL")).resolves.toBe(true);
    await expect(acquiringAcceptsSymbol("XMR")).resolves.toBe(false);
  });

  it("служба молчит — «нет», а не «да»: обещать приём, не зная списка, нельзя", async () => {
    read.mockResolvedValue(null);
    await expect(acquiringSymbols()).resolves.toBeNull();
    await expect(acquiringAcceptsSymbol("BTC")).resolves.toBe(false);
  });

  it("пустой тикер приёмом не считается", async () => {
    read.mockResolvedValue(terms(["BTC"]));
    await expect(acquiringAcceptsSymbol(null)).resolves.toBe(false);
    await expect(acquiringAcceptsSymbol("")).resolves.toBe(false);
  });
});
