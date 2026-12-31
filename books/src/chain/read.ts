import type { ChainNet } from "./networks.js";
import { decodeAccountBalance, ss58Decode, systemAccountKey } from "./substrate-codec.js";

// Остаток адреса в сети (слайс KL): одно число в наименьших единицах монеты и, где сеть его
// называет, номер блока, на котором оно прочитано. Читатель ничего не знает о книге — он
// отвечает только на вопрос «сколько сейчас на этом адресе».
//
// Сбой делится, как у читателей сайта (Y, BO): нет связи, 429 и 5xx — `rpc_unreachable`
// (прочитаем следующим заходом), прочие 4xx и ошибка JSON-RPC — `rpc_error`, ответ не той
// формы — `bad_response`. Узел не той сети (chainId) — `chain_mismatch`: такой ответ хуже
// молчания, потому что выглядит как настоящий остаток.

export type ReadFail =
  | "address_invalid" | "token_unsupported" | "contract_invalid"
  | "rpc_unreachable" | "rpc_error" | "bad_response" | "chain_mismatch";
export type ChainRead = { ok: true; raw: bigint; ref: string | null } | { ok: false; code: ReadFail; detail?: string };
export type ReadInput = { address: string; contract?: string | null };
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 10_000;
class Fail extends Error { constructor(readonly code: ReadFail, readonly detail?: string) { super(code); } }

async function http(f: Fetcher, url: string, init?: RequestInit, badRequest: ReadFail = "rpc_error"): Promise<unknown> {
  let res: Response;
  try {
    res = await f(url, { ...init, headers: { accept: "application/json", "user-agent": "trientes-books/1.0", ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    throw new Fail("rpc_unreachable", e instanceof Error ? e.name : "fetch");
  }
  if (res.status === 429 || res.status >= 500) throw new Fail("rpc_unreachable", `http ${res.status}`);
  if (res.status === 400) throw new Fail(badRequest, "http 400");
  if (!res.ok) throw new Fail("rpc_error", `http ${res.status}`);
  try { return await res.json(); } catch { throw new Fail("bad_response", "not json"); }
}

async function rpc(f: Fetcher, url: string, method: string, params: unknown[]): Promise<unknown> {
  const j = await http(f, url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  if (!j || typeof j !== "object") throw new Fail("bad_response");
  const o = j as { result?: unknown; error?: { message?: string } };
  if (o.error) throw new Fail("rpc_error", String(o.error.message ?? "").slice(0, 120));
  if (!("result" in o)) throw new Fail("bad_response");
  return o.result;
}

const uint = (v: unknown): bigint => {
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) return BigInt(v);
  if (typeof v === "string" && /^\d{1,78}$/.test(v)) return BigInt(v);
  throw new Fail("bad_response", "not an integer");
};
const hexUint = (v: unknown): bigint => {
  if (typeof v !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(v)) throw new Fail("bad_response", "not hex");
  return BigInt(v);
};

export const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
// Base58 (1…, 3…, L…, D…, X…) или bech32 (bc1…, ltc1…) — без проверки суммы: её проверит сеть.
const BTC_ADDRESS = /^(?:[1-9A-HJ-NP-Za-km-z]{25,35}|[a-z]{2,4}1[02-9ac-hj-np-z]{8,87})$/;
const BECH32 = /^[a-z]{1,20}1[02-9ac-hj-np-z]{20,90}$/;

/** Проверка формы адреса до сети: опечатка не должна стоить запроса к узлу. */
export function addressError(net: ChainNet, address: string): ReadFail | null {
  const a = address.trim();
  switch (net.family) {
    case "bitcoin": return BTC_ADDRESS.test(a) ? null : "address_invalid";
    case "evm": return EVM_ADDRESS.test(a) ? null : "address_invalid";
    case "cosmos": return BECH32.test(a) ? null : "address_invalid";
    case "substrate": {
      const p = ss58Decode(a);
      return p && p.prefix === net.ss58 ? null : "address_invalid";
    }
  }
}

async function readBitcoin(net: Extract<ChainNet, { family: "bitcoin" }>, a: string, f: Fetcher): Promise<ChainRead> {
  if (net.transport === "esplora") {
    const j = await http(f, `${net.url}/address/${encodeURIComponent(a)}`, undefined, "address_invalid") as { chain_stats?: { funded_txo_sum?: unknown; spent_txo_sum?: unknown } };
    const cs = j?.chain_stats;
    if (!cs) throw new Fail("bad_response");
    return { ok: true, raw: uint(cs.funded_txo_sum) - uint(cs.spent_txo_sum), ref: null };
  }
  const j = await http(f, `${net.url}/addrs/${encodeURIComponent(a)}/balance`, undefined, "address_invalid") as { balance?: unknown };
  if (!j || !("balance" in j)) throw new Fail("bad_response");
  return { ok: true, raw: uint(j.balance), ref: null };
}

async function readEvm(net: Extract<ChainNet, { family: "evm" }>, a: string, contract: string | null, f: Fetcher): Promise<ChainRead> {
  if (contract && !EVM_ADDRESS.test(contract)) return { ok: false, code: "contract_invalid" };
  const chainId = hexUint(await rpc(f, net.url, "eth_chainId", []));
  if (chainId !== BigInt(net.chainId)) return { ok: false, code: "chain_mismatch", detail: `chainId ${chainId}` };
  const block = hexUint(await rpc(f, net.url, "eth_blockNumber", []));
  const tag = `0x${block.toString(16)}`;
  if (!contract) return { ok: true, raw: hexUint(await rpc(f, net.url, "eth_getBalance", [a, tag])), ref: block.toString() };
  // balanceOf(address): селектор 0x70a08231 и адрес, добитый нулями до 32 байт.
  const data = `0x70a08231${a.slice(2).toLowerCase().padStart(64, "0")}`;
  const out = await rpc(f, net.url, "eth_call", [{ to: contract, data }, tag]);
  if (out === "0x") return { ok: false, code: "contract_invalid", detail: "empty" };
  return { ok: true, raw: hexUint(out), ref: block.toString() };
}

async function readCosmos(net: Extract<ChainNet, { family: "cosmos" }>, a: string, contract: string | null, f: Fetcher): Promise<ChainRead> {
  const denom = contract?.trim() || net.denom;
  const j = await http(f, `${net.url}/cosmos/bank/v1beta1/balances/${encodeURIComponent(a)}/by_denom?denom=${encodeURIComponent(denom)}`, undefined, "address_invalid") as { balance?: { amount?: unknown } };
  if (!j?.balance) throw new Fail("bad_response");
  return { ok: true, raw: uint(j.balance.amount ?? "0"), ref: null };
}

async function readSubstrate(net: Extract<ChainNet, { family: "substrate" }>, a: string, contract: string | null, f: Fetcher): Promise<ChainRead> {
  if (contract) return { ok: false, code: "token_unsupported" };
  const p = ss58Decode(a);
  if (!p || p.prefix !== net.ss58) return { ok: false, code: "address_invalid" };
  // Финализированный блок: на нём остаток уже не откатится.
  const hash = await rpc(f, net.url, "chain_getFinalizedHead", []);
  if (typeof hash !== "string" || !/^0x[0-9a-f]{64}$/.test(hash)) throw new Fail("bad_response");
  const header = await rpc(f, net.url, "chain_getHeader", [hash]) as { number?: unknown };
  const height = header && typeof header === "object" ? hexUint(header.number) : null;
  const value = await rpc(f, net.url, "state_getStorage", [systemAccountKey(p.pubkey), hash]);
  if (value !== null && typeof value !== "string") throw new Fail("bad_response");
  const raw = decodeAccountBalance(value);
  if (raw == null) throw new Fail("bad_response", "account info");
  return { ok: true, raw, ref: height == null ? null : height.toString() };
}

export async function readChainBalance(net: ChainNet, input: ReadInput, f: Fetcher = fetch): Promise<ChainRead> {
  const address = input.address.trim();
  const bad = addressError(net, address);
  if (bad) return { ok: false, code: bad };
  const contract = input.contract?.trim() || null;
  if (contract && net.family === "bitcoin") return { ok: false, code: "token_unsupported" };
  try {
    switch (net.family) {
      case "bitcoin": return await readBitcoin(net, address, f);
      case "evm": return await readEvm(net, address, contract, f);
      case "cosmos": return await readCosmos(net, address, contract, f);
      case "substrate": return await readSubstrate(net, address, contract, f);
    }
  } catch (e) {
    if (e instanceof Fail) return { ok: false, code: e.code, ...(e.detail ? { detail: e.detail } : {}) };
    return { ok: false, code: "bad_response" };
  }
}
