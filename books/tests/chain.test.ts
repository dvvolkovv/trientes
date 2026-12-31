import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { blake2b } from "@noble/hashes/blake2.js";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { Dec } from "../src/core/money.js";
import { chainNet } from "../src/chain/networks.js";
import { readChainBalance, type Fetcher } from "../src/chain/read.js";
import { compare, fromRaw, walletTarget } from "../src/chain/reconcile.js";
import { decodeAccountBalance, systemAccountKey } from "../src/chain/substrate-codec.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function b58(bytes: Uint8Array): string {
  let n = BigInt(0);
  for (const b of bytes) n = n * BigInt(256) + BigInt(b);
  let s = "";
  while (n > BigInt(0)) { s = B58[Number(n % BigInt(58))] + s; n /= BigInt(58); }
  for (const b of bytes) { if (b !== 0) break; s = "1" + s; }
  return s;
}
/** SS58 в тесте — обратная сторона разбора кодека: адрес любой сети из открытого ключа. */
function ss58(prefix: number, pub: Uint8Array): string {
  const pre = prefix < 64 ? Uint8Array.of(prefix) : Uint8Array.of(((prefix & 0xfc) >> 2) | 0x40, (prefix >> 8) | ((prefix & 0x03) << 6));
  const body = new Uint8Array(pre.length + 32); body.set(pre); body.set(pub, pre.length);
  const msg = new Uint8Array(7 + body.length); msg.set(new TextEncoder().encode("SS58PRE")); msg.set(body, 7);
  const sum = blake2b(msg, { dkLen: 64 });
  const out = new Uint8Array(body.length + 2); out.set(body); out.set(sum.slice(0, 2), body.length);
  return b58(out);
}
const PUB = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const TAL_ADDR = ss58(10960, PUB);
const DOT_ADDR = ss58(0, PUB);
const EVM_ADDR = "0x1111111111111111111111111111111111111111";
const USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7";

type Rule = (url: string, body: { method?: string; params?: unknown[] } | null) => { status?: number; json: unknown } | null;
function fakeFetch(rules: Rule[], log: string[] = []): Fetcher {
  return async (u, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    log.push(body?.method ? `${u} ${body.method}` : u);
    for (const r of rules) {
      const out = r(u, body);
      if (out) return new Response(JSON.stringify(out.json), { status: out.status ?? 200, headers: { "content-type": "application/json" } });
    }
    return new Response("{}", { status: 404 });
  };
}
const rpcOk = (method: string, result: unknown): Rule => (_u, b) => (b?.method === method ? { json: { jsonrpc: "2.0", id: 1, result } } : null);

/** AccountInfo: nonce, consumers, providers, sufficients (4×u32) и free, reserved, frozen, flags (4×u128). */
function accountInfo(free: bigint, reserved: bigint): string {
  const b = new Uint8Array(80);
  const put = (off: number, v: bigint) => { for (let i = 0; i < 16; i++) b[off + i] = Number((v >> BigInt(8 * i)) & BigInt(0xff)); };
  put(16, free); put(32, reserved);
  return `0x${Buffer.from(b).toString("hex")}`;
}

describe("читатели сетей", () => {
  it("Bitcoin (Esplora): поступило минус потрачено", async () => {
    const r = await readChainBalance(chainNet("bitcoin")!, { address: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq" },
      fakeFetch([(u) => (u.includes("/address/") ? { json: { chain_stats: { funded_txo_sum: 150_000_000, spent_txo_sum: 50_000_000 } } } : null)]));
    expect(r).toEqual({ ok: true, raw: BigInt(100_000_000), ref: null });
  });

  it("Litecoin (BlockCypher): подтверждённый остаток", async () => {
    const r = await readChainBalance(chainNet("LTC")!, { address: "ltc1qg82tcqtmxcw6c2pxyd3gqyh8k47mkcfeds8e27" },
      fakeFetch([(u) => (u.endsWith("/balance") ? { json: { balance: 12345, final_balance: 99999 } } : null)]));
    expect(r.ok && r.raw).toBe(BigInt(12345));
  });

  it("EVM: монета сети и токен по контракту, номер блока назван", async () => {
    const log: string[] = [];
    const f = fakeFetch([rpcOk("eth_chainId", "0x1"), rpcOk("eth_blockNumber", "0x10"), rpcOk("eth_getBalance", "0xde0b6b3a7640000"),
      (_u, b) => (b?.method === "eth_call" ? { json: { result: "0x" + (5_000_000).toString(16).padStart(64, "0") } } : null)], log);
    const native = await readChainBalance(chainNet("ethereum")!, { address: EVM_ADDR }, f);
    expect(native).toEqual({ ok: true, raw: BigInt("1000000000000000000"), ref: "16" });
    const token = await readChainBalance(chainNet("eth")!, { address: EVM_ADDR, contract: USDT }, f);
    expect(token.ok && token.raw).toBe(BigInt(5_000_000));
    expect(log.some((l) => l.endsWith("eth_getBalance"))).toBe(true);
  });

  it("EVM: узел другой сети — не остаток, а отказ", async () => {
    const r = await readChainBalance(chainNet("polygon")!, { address: EVM_ADDR }, fakeFetch([rpcOk("eth_chainId", "0x1")]));
    expect(r).toMatchObject({ ok: false, code: "chain_mismatch" });
  });

  it("Cosmos: остаток деноминации сети", async () => {
    const log: string[] = [];
    const r = await readChainBalance(chainNet("cosmos")!, { address: "cosmos1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu" },
      fakeFetch([(u) => (u.includes("/by_denom?denom=uatom") ? { json: { balance: { denom: "uatom", amount: "2500000" } } } : null)], log));
    expect(r.ok && r.raw).toBe(BigInt(2_500_000));
  });

  it("Substrate: ключ System.Account, free + reserved на финализированном блоке", async () => {
    const hash = "0x" + "ab".repeat(32);
    let askedKey = "";
    const f = fakeFetch([rpcOk("chain_getFinalizedHead", hash), rpcOk("chain_getHeader", { number: "0x2a" }),
      (_u, b) => { if (b?.method !== "state_getStorage") return null; askedKey = String(b.params?.[0]); return { json: { result: accountInfo(BigInt(7_000), BigInt(500)) } }; }]);
    const r = await readChainBalance(chainNet("taler")!, { address: TAL_ADDR }, f);
    expect(r).toEqual({ ok: true, raw: BigInt(7_500), ref: "42" });
    expect(askedKey).toBe(systemAccountKey(PUB));
  });

  it("Substrate: адрес чужой сети отвергается до запроса", async () => {
    const log: string[] = [];
    const r = await readChainBalance(chainNet("taler")!, { address: DOT_ADDR }, fakeFetch([], log));
    expect(r).toMatchObject({ ok: false, code: "address_invalid" });
    expect(log).toHaveLength(0);
    expect(decodeAccountBalance(null)?.toString()).toBe("0");
  });

  it("сбои: нет связи и 429 — узел не ответил, 400 — адрес, мусор — неожиданная форма", async () => {
    const net = chainNet("bitcoin")!;
    const a = { address: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq" };
    expect(await readChainBalance(net, a, async () => { throw new TypeError("fetch failed"); })).toMatchObject({ ok: false, code: "rpc_unreachable" });
    expect(await readChainBalance(net, a, fakeFetch([() => ({ status: 429, json: {} })]))).toMatchObject({ ok: false, code: "rpc_unreachable" });
    expect(await readChainBalance(net, a, fakeFetch([() => ({ status: 400, json: {} })]))).toMatchObject({ ok: false, code: "address_invalid" });
    expect(await readChainBalance(net, a, fakeFetch([() => ({ json: { nope: 1 } })]))).toMatchObject({ ok: false, code: "bad_response" });
  });

  it("сеть по привычному имени и переопределение узла", () => {
    expect(chainNet("BTC")?.key).toBe("bitcoin");
    expect(chainNet("BNB Chain")?.key).toBe("bsc");
    expect(chainNet("unspecified")).toBeNull();
    expect(chainNet("ethereum", { BOOKS_CHAIN_ETHEREUM: "https://my.node/" })?.url).toBe("https://my.node");
  });

  it("что сверять: нет адреса, сеть неизвестна, токен там, где не читаем", () => {
    const w = (over: object) => ({ kind: "CRYPTO_WALLET", network: null, address: EVM_ADDR, ...over }) as never;
    const btc = { code: "BTC", network: "bitcoin", contract: null, decimals: 8 };
    expect(walletTarget(w({ address: null }), btc)).toEqual({ ok: false, skip: "no_address" });
    expect(walletTarget(w({ kind: "EXCHANGE" }), btc)).toEqual({ ok: false, skip: "exchange_account" });
    expect(walletTarget(w({}), { ...btc, network: "unspecified" })).toEqual({ ok: false, skip: "network_unknown" });
    expect(walletTarget(w({}), btc)).toEqual({ ok: false, skip: "address_invalid" });
    expect(walletTarget(w({ network: "ethereum" }), { ...btc, network: "unspecified" })).toMatchObject({ ok: true });
    expect(walletTarget(w({ address: TAL_ADDR }), { code: "X", network: "taler", contract: "1984", decimals: 12 })).toEqual({ ok: false, skip: "token_unsupported" });
  });

  it("сравнение с точностью монеты", () => {
    expect(fromRaw(BigInt(12345), 8).toString()).toBe("0.00012345");
    expect(compare(new Dec("0.5"), new Dec("0.500000000000000001"), 8).match).toBe(true);
    expect(compare(new Dec("0.5"), new Dec("0.4"), 8).diff.toString()).toBe("0.1");
  });
});

describe("сверка с цепью через API и панель", () => {
  const db = makeDb(url);
  const ADMIN = "k".repeat(48);
  let chainBalance = BigInt(49_900_000); // 0,499 BTC
  let down = false;
  const chainFetch: Fetcher = async (u) => {
    if (down) throw new TypeError("fetch failed");
    if (u.includes("/address/")) return new Response(JSON.stringify({ chain_stats: { funded_txo_sum: Number(chainBalance), spent_txo_sum: 0 } }), { status: 200 });
    return new Response("{}", { status: 404 });
  };
  const app = buildApp({ db, adminKey: ADMIN, chainFetch });
  let h: Record<string, string>;
  let tenantId = "";
  const call = (method: string, path: string, payload?: unknown) => app.inject({ method: method as "GET", url: path, headers: h, payload: payload as object });
  let a: string, bank: string, ex: string;
  const ADDR = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";

  beforeAll(async () => {
    await purgeTenants(db, { source: "chain-test" });
    const pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "chain-test" } })).json().key;
    const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: "k1", name: "Кошельки", country: "AT", baseCurrency: "EUR", profiles: ["trade"], locale: "ru" } })).json().tenant;
    tenantId = t.id;
    const k = (await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
    h = { authorization: `Bearer ${k}` };
    await call("POST", "/v1/assets", { code: "BTC", name: "Bitcoin", network: "bitcoin", decimals: 8 });
    a = (await call("POST", "/v1/money-accounts", { kind: "CRYPTO_WALLET", name: "Горячий", unit: "BTC" })).json().money_account.id;
    ex = (await call("POST", "/v1/money-accounts", { kind: "EXCHANGE", name: "Биржа", unit: "BTC" })).json().money_account.id;
    bank = (await call("POST", "/v1/money-accounts", { kind: "BANK", name: "Банк", unit: "EUR" })).json().money_account.id;
    expect((await call("POST", "/v1/entries", { date: "2026-12-01", lines: [{ moneyAccount: a, side: "D", amount: "0.5", baseAmount: "40000" }, { moneyAccount: bank, side: "C", amount: "40000" }] })).statusCode).toBe(201);
  });
  afterAll(async () => { await purgeTenants(db, { source: "chain-test" }); await app.close(); await db.$disconnect(); });

  it("без адреса — нечего сверять, причина названа", async () => {
    const r = (await call("GET", "/v1/crypto/chain")).json();
    expect(r.wallets.find((w: { id: string }) => w.id === a)).toMatchObject({ checkable: false, skip: "no_address" });
    expect(r.wallets.find((w: { id: string }) => w.id === ex)).toMatchObject({ skip: "exchange_account" });
    expect((await call("POST", `/v1/crypto/wallets/${a}/check`)).json().code).toBe("no_address");
  });

  it("адрес: чужая форма отвергается, своя сохраняется", async () => {
    expect((await call("PUT", `/v1/crypto/wallets/${a}/chain`, { address: "0xnot-bitcoin" })).json().code).toBe("address_invalid");
    expect((await call("PUT", `/v1/crypto/wallets/${a}/chain`, { network: "dogechain", address: ADDR })).json().code).toBe("network_unknown");
    expect((await call("PUT", `/v1/crypto/wallets/${ex}/chain`, { address: ADDR })).json().code).toBe("exchange_account");
    expect((await call("PUT", `/v1/crypto/wallets/${a}/chain`, { address: ADDR, by: "Анна" })).statusCode).toBe(200);
  });

  it("расхождение: в сети меньше, чем в книге", async () => {
    const r = await call("POST", `/v1/crypto/wallets/${a}/check`, { by: "Анна" });
    expect(r.statusCode).toBe(201);
    expect(r.json().check).toMatchObject({ status: "DIFF", chain: "0.499", book: "0.5", diff: "-0.001", manual: true });
    expect((await call("POST", `/v1/crypto/wallets/${a}/check`)).json().code).toBe("too_soon");
  });

  it("прогон: сверяет только просроченные, сходится после проведённой комиссии", async () => {
    const { runChainSweep, SWEEP_EVERY_MS } = await import("../src/chain/reconcile.js");
    expect((await runChainSweep(db, { fetcher: chainFetch })).due).toBe(0);
    await call("POST", "/v1/entries", { date: "2026-12-02", lines: [{ moneyAccount: a, side: "C", amount: "0.001", baseAmount: "80" }, { accountKey: "network_fees", side: "D", amount: "80" }] });
    const later = new Date(Date.now() + SWEEP_EVERY_MS + 1000);
    const r = await runChainSweep(db, { fetcher: chainFetch, now: later });
    expect(r).toMatchObject({ due: 1, match: 1 });
    const last = (await call("GET", "/v1/crypto/chain")).json().wallets.find((w: { id: string }) => w.id === a).last_check;
    expect(last).toMatchObject({ status: "MATCH", diff: "0", manual: false });
  });

  it("узел молчит — сбой записан, книга не тронута", async () => {
    down = true;
    const { checkWallet } = await import("../src/chain/reconcile.js");
    const r = await checkWallet(db, a, { tenantId, fetcher: chainFetch, now: new Date(Date.now() + 2 * 60 * 60 * 1000 * 24) });
    down = false;
    expect(r.ok && r.check.status).toBe("ERROR");
    expect(r.ok && r.check.reason).toBe("rpc_unreachable");
  });
});
