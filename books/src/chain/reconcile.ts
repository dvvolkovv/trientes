import type { ChainCheck, MoneyAccount, PrismaClient } from "@prisma/client";
import { audit, type Actor } from "../audit.js";
import { Dec, sum } from "../core/money.js";
import { chainNet, type ChainNet } from "./networks.js";
import { addressError, readChainBalance, type Fetcher } from "./read.js";

// Сверка кошельков с цепью (слайс KL). Остаток адреса в сети сравнивается с книгой кошелька
// (сальдо его счёта в монете по проводкам до сегодняшнего дня включительно). Книгу никто не
// правит: расхождение — повод посмотреть, чего не провели, а не проводка.
//
// Узлы читаются по расписанию (прогон раз в час берёт кошельки, сверенные раньше
// `SWEEP_EVERY_MS`), а не на каждый показ страницы — чтение стоит запросов к чужим узлам.
// Человек может сверить сам не чаще `MANUAL_GAP_MS` на кошелёк.

export const SWEEP_EVERY_MS = 6 * 60 * 60 * 1000;
export const MANUAL_GAP_MS = 10 * 60 * 1000;
export const KEEP_MS = 180 * 24 * 60 * 60 * 1000;
const SWEEP_MAX = 200;

/** Почему кошелёк нельзя сверить — без запроса к сети. */
export type Skip = "exchange_account" | "asset_missing" | "no_address" | "network_unknown" | "address_invalid" | "token_unsupported";

export type WalletTarget =
  | { ok: true; net: ChainNet; address: string; contract: string | null; decimals: number }
  | { ok: false; skip: Skip };

type Asset = { code: string; network: string; contract: string | null; decimals: number };

/** Что и где читать: сеть — у кошелька, иначе у монеты; контракт и знаки — у монеты. */
export function walletTarget(w: Pick<MoneyAccount, "kind" | "network" | "address">, asset: Asset | null, env: NodeJS.ProcessEnv = process.env): WalletTarget {
  if (w.kind !== "CRYPTO_WALLET") return { ok: false, skip: "exchange_account" };
  if (!asset) return { ok: false, skip: "asset_missing" };
  const address = (w.address ?? "").trim();
  if (!address) return { ok: false, skip: "no_address" };
  const net = chainNet(w.network || asset.network, env);
  if (!net) return { ok: false, skip: "network_unknown" };
  if (addressError(net, address)) return { ok: false, skip: "address_invalid" };
  const contract = asset.contract?.trim() || null;
  if (contract && (net.family === "bitcoin" || net.family === "substrate")) return { ok: false, skip: "token_unsupported" };
  return { ok: true, net, address, contract, decimals: asset.decimals };
}

/** Целое в наименьших единицах → монеты. */
export const fromRaw = (raw: bigint, decimals: number): Dec => new Dec(raw.toString()).div(new Dec(10).pow(decimals));

/** Книга кошелька: дебет минус кредит его счёта в монете по сегодняшний день. */
export async function walletBook(db: PrismaClient, w: Pick<MoneyAccount, "tenantId" | "accountId" | "unit">, today: Date = new Date()): Promise<Dec> {
  const day = new Date(today.toISOString().slice(0, 10));
  const lines = await db.line.findMany({
    where: { tenantId: w.tenantId, accountId: w.accountId, unit: w.unit, date: { lte: day } },
    select: { side: true, amount: true },
  });
  return sum(lines.map((l) => (l.side === "D" ? l.amount : l.amount.neg())));
}

/** Сравнение с точностью монеты: хвост книги глубже знаков монеты сетью не наблюдаем. */
export function compare(chain: Dec, book: Dec, decimals: number): { match: boolean; diff: Dec } {
  const diff = chain.minus(book.toDecimalPlaces(decimals, Dec.ROUND_HALF_UP));
  return { match: diff.isZero(), diff };
}

export type CheckResult = { ok: true; check: ChainCheck } | { ok: false; status: number; code: string };

/** Одна сверка кошелька: читает сеть и пишет факт чтения. */
export async function checkWallet(db: PrismaClient, walletId: string, opts: { tenantId: string; manual?: boolean; actor?: Actor; byName?: string; fetcher?: Fetcher; env?: NodeJS.ProcessEnv; now?: Date }): Promise<CheckResult> {
  const now = opts.now ?? new Date();
  const w = await db.moneyAccount.findFirst({ where: { id: walletId, tenantId: opts.tenantId } });
  if (!w) return { ok: false, status: 404, code: "not_found" };
  const asset = await db.cryptoAsset.findUnique({ where: { tenantId_code: { tenantId: w.tenantId, code: w.unit } } });
  const target = walletTarget(w, asset, opts.env);
  if (!target.ok) return { ok: false, status: 409, code: target.skip };
  if (opts.manual) {
    const last = await db.chainCheck.findFirst({ where: { moneyAccountId: w.id }, orderBy: { checkedAt: "desc" }, select: { checkedAt: true } });
    if (last && now.getTime() - last.checkedAt.getTime() < MANUAL_GAP_MS) return { ok: false, status: 429, code: "too_soon" };
  }
  const read = await readChainBalance(target.net, { address: target.address, contract: target.contract }, opts.fetcher);
  const book = await walletBook(db, w, now);
  const base = { tenantId: w.tenantId, moneyAccountId: w.id, checkedAt: now, network: target.net.key, address: target.address, bookAmount: book, manual: !!opts.manual };
  let check: ChainCheck;
  if (read.ok) {
    const chain = fromRaw(read.raw, target.decimals);
    const c = compare(chain, book, target.decimals);
    check = await db.chainCheck.create({ data: { ...base, status: c.match ? "MATCH" : "DIFF", chainAmount: chain, diff: c.diff, height: read.ref } });
  } else {
    check = await db.chainCheck.create({ data: { ...base, status: "ERROR", reason: read.code } });
  }
  if (opts.manual && opts.actor) {
    await audit(db, opts.actor, "CHAIN_CHECKED", w.tenantId, { ...(opts.byName ? { name: opts.byName } : {}), wallet: w.name, status: check.status, ...(check.reason ? { reason: check.reason } : {}) });
  }
  return { ok: true, check };
}

/** Адрес и сеть кошелька для сверки. Пустой адрес снимает сверку. */
export async function setWalletChain(db: PrismaClient, tenantId: string, actor: Actor, walletId: string, b: { network: string; address: string; byName?: string }, env: NodeJS.ProcessEnv = process.env) {
  const w = await db.moneyAccount.findFirst({ where: { id: walletId, tenantId } });
  if (!w) return { ok: false as const, status: 404, code: "not_found" };
  if (w.kind !== "CRYPTO_WALLET") return { ok: false as const, status: 409, code: "exchange_account" };
  const address = b.address.trim();
  const network = b.network.trim();
  if (address.length > 120 || network.length > 40) return { ok: false as const, status: 400, code: "address_invalid" };
  if (address) {
    const asset = await db.cryptoAsset.findUnique({ where: { tenantId_code: { tenantId, code: w.unit } } });
    const net = chainNet(network || asset?.network, env);
    if (!net) return { ok: false as const, status: 400, code: "network_unknown" };
    if (addressError(net, address)) return { ok: false as const, status: 400, code: "address_invalid" };
  }
  await db.moneyAccount.update({ where: { id: w.id }, data: { network: network || null, address: address || null } });
  await audit(db, actor, "WALLET_CHAIN_SET", tenantId, { ...(b.byName ? { name: b.byName } : {}), wallet: w.name, network: network || null, address: address || null });
  return { ok: true as const };
}

/** Последняя сверка каждого кошелька организации. */
export async function latestChecks(db: PrismaClient, tenantId: string): Promise<Map<string, ChainCheck>> {
  const rows = await db.chainCheck.findMany({
    where: { tenantId },
    orderBy: { checkedAt: "desc" },
    distinct: ["moneyAccountId"],
  });
  return new Map(rows.map((r) => [r.moneyAccountId, r]));
}

/** Прогон: кошельки с адресом, сверенные раньше `SWEEP_EVERY_MS`. Узлы по очереди, без залпа. */
export async function runChainSweep(db: PrismaClient, opts: { fetcher?: Fetcher; env?: NodeJS.ProcessEnv; now?: Date; pauseMs?: number } = {}) {
  const now = opts.now ?? new Date();
  const wallets = await db.moneyAccount.findMany({
    where: { kind: "CRYPTO_WALLET", archivedAt: null, address: { not: null }, tenant: { status: "ACTIVE" } },
    select: { id: true, tenantId: true, chainChecks: { orderBy: { checkedAt: "desc" }, take: 1, select: { checkedAt: true } } },
  });
  const due = wallets
    .filter((w) => !w.chainChecks[0] || now.getTime() - w.chainChecks[0].checkedAt.getTime() >= SWEEP_EVERY_MS)
    .sort((a, b) => (a.chainChecks[0]?.checkedAt.getTime() ?? 0) - (b.chainChecks[0]?.checkedAt.getTime() ?? 0))
    .slice(0, SWEEP_MAX);
  const tally = { due: due.length, match: 0, diff: 0, error: 0, skipped: 0 };
  for (const w of due) {
    const r = await checkWallet(db, w.id, { tenantId: w.tenantId, fetcher: opts.fetcher, env: opts.env, now });
    if (!r.ok) tally.skipped++;
    else if (r.check.status === "MATCH") tally.match++;
    else if (r.check.status === "DIFF") tally.diff++;
    else tally.error++;
    if (opts.pauseMs) await new Promise((res) => setTimeout(res, opts.pauseMs));
  }
  const pruned = await db.chainCheck.deleteMany({ where: { checkedAt: { lt: new Date(now.getTime() - KEEP_MS) } } });
  return { ...tally, pruned: pruned.count };
}
