import { describe, expect, it } from "vitest";
import { fetchInvoice, parseInvoicePayload } from "@/lib/shop-orders/service";

const body = (over: Record<string, unknown> = {}) => ({
  invoice: "inv_abcdefghijklmnopqrstuv",
  status: "new",
  amount_usd: "10.00",
  link: { id: "pl_abcdefghijk", site: "trientes.org" },
  version: 3,
  expires_at: 1765400000000,
  ...over,
});

const answer = (payload: unknown, status = 200) =>
  (async () =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;

describe("разбор ответа о счёте", () => {
  it("читает номер, статус, ссылку, сумму и версию", () => {
    const facts = parseInvoicePayload(body());
    expect(facts).not.toBeNull();
    expect(facts?.invoice).toBe("inv_abcdefghijklmnopqrstuv");
    expect(facts?.linkId).toBe("pl_abcdefghijk");
    expect(facts?.amountUsd).toBe("10.00");
    expect(facts?.version).toBe(3);
    expect(facts?.expiresAt?.toISOString()).toBe(new Date(1765400000000).toISOString());
  });

  it("сумму держит строкой, даже если служба прислала число", () => {
    const facts = parseInvoicePayload(body({ amount_usd: 10.5 }));
    expect(facts?.amountUsd).toBe("10.5");
    // Длинная дробь не должна потерять знаки по дороге.
    const long = parseInvoicePayload(body({ amount_usd: null, amount: "0.000000015", coin: { symbol: "BTC" } }));
    expect(long?.amount).toBe("0.000000015");
  });

  it("ответ не той формы — не ответ", () => {
    expect(parseInvoicePayload(null)).toBeNull();
    expect(parseInvoicePayload("paid")).toBeNull();
    expect(parseInvoicePayload(body({ invoice: "nope" }))).toBeNull();
    expect(parseInvoicePayload(body({ status: 7 }))).toBeNull();
    expect(parseInvoicePayload([body()])).toBeNull();
  });

  it("ссылки в ответе нет — поле пустое, а не выдуманное", () => {
    expect(parseInvoicePayload(body({ link: undefined }))?.linkId).toBeNull();
    expect(parseInvoicePayload(body({ link: { site: "trientes.org" } }))?.linkId).toBeNull();
  });

  it("тикер монеты читается из `coin.symbol` и из плоского поля", () => {
    expect(parseInvoicePayload(body({ coin: { symbol: "ETH" } }))?.coinSymbol).toBe("ETH");
    expect(parseInvoicePayload(body({ coin_symbol: "BTC" }))?.coinSymbol).toBe("BTC");
  });
});

describe("запрос о счёте", () => {
  it("негодный номер наружу не уходит вовсе", async () => {
    let called = 0;
    const spy = (async () => {
      called += 1;
      return new Response("{}");
    }) as unknown as typeof fetch;
    const r = await fetchInvoice("inv_bad", { fetchImpl: spy });
    expect(r.kind).toBe("later");
    expect(called).toBe(0);
  });

  it("404 — счёта нет; 5xx и мусор — «позже»", async () => {
    expect((await fetchInvoice("inv_abcdefghijklmnopqrstuv", { fetchImpl: answer({}, 404) })).kind).toBe("missing");
    expect((await fetchInvoice("inv_abcdefghijklmnopqrstuv", { fetchImpl: answer({}, 502) })).kind).toBe("later");
    expect(
      (
        await fetchInvoice("inv_abcdefghijklmnopqrstuv", {
          fetchImpl: (async () => new Response("не json")) as unknown as typeof fetch,
        })
      ).kind,
    ).toBe("later");
  });

  it("счёт под другим номером ответом о нашем счёте не считается", async () => {
    const r = await fetchInvoice("inv_abcdefghijklmnopqrstuv", {
      fetchImpl: answer(body({ invoice: "inv_zzzzzzzzzzzzzzzzzzzzzz" })),
    });
    expect(r.kind).toBe("later");
  });

  it("долгий опрос просит у службы ожидание и версию", async () => {
    let seen = "";
    const spy = (async (url: string) => {
      seen = String(url);
      return new Response(JSON.stringify(body()), { headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    await fetchInvoice("inv_abcdefghijklmnopqrstuv", { wait: true, version: 5, fetchImpl: spy });
    expect(seen).toContain("/pay/inv_abcdefghijklmnopqrstuv?wait=25&version=5");
    await fetchInvoice("inv_abcdefghijklmnopqrstuv", { fetchImpl: spy });
    expect(seen).toBe("https://pay.trientes.com/pay/inv_abcdefghijklmnopqrstuv");
  });
});
