import type { Prisma, PrismaClient, Tenant } from "@prisma/client";
import { audit, type Actor } from "../audit.js";
import { bookOf, movesOf, runLots, toPost, unrealized, type CoinBook, type CostMethod, type RawLine } from "./crypto-lots.js";
import { Dec, sum } from "./money.js";
import { PostError, dateGuard, postEntry, rateOn } from "./post.js";
import { applyChart } from "./routes.js";
import { parseDate } from "./journal.js";
import { fiatDecimals } from "./units.js";

// Криптоучёт (шаг 6, слайс KK): партии монет, реализованный результат проводкой,
// нереализованная разница отчётом. Партии считаются из журнала (`crypto-lots.ts`), в
// базе хранится только метод организации и сами проводки поправки.
//
// Поправка ложится на счёт «Криптоактивы — поправка до себестоимости» (`crypto_valuation`)
// против реализованного дохода или убытка. Пометка строки поправки — код монеты: по ней
// поправки собираются обратно, и сторно поправки (оно копирует пометку) гасит её само.

type Tx = Prisma.TransactionClient;
export type CryptoFail = { ok: false; status: number; code: string; detail?: string };

export const WALLET_KINDS = ["CRYPTO_WALLET", "EXCHANGE"] as const;
const iso = (d: Date) => d.toISOString().slice(0, 10);

export type WalletView = { id: string; name: string; kind: string; qty: Dec; book: Dec };
export type CoinView = CoinBook & {
  unit: string;
  name: string;
  wallets: WalletView[];
  walletBook: Dec;
  adjustments: Dec;
  /** Книжная стоимость монеты: кошельки плюс проведённые поправки. */
  book: Dec;
  toPost: Dec;
  realizedTotal: Dec;
  rate: Dec | null;
  market: Dec | null;
  unrealizedDiff: Dec | null;
};
export type CryptoBook = { date: string; base: string; method: CostMethod; locked: boolean; coins: CoinView[] };

async function valuationLines(db: PrismaClient | Tx, tenantId: string) {
  const acc = await db.account.findUnique({ where: { tenantId_systemKey: { tenantId, systemKey: "crypto_valuation" } }, select: { id: true } });
  if (!acc) return [];
  return db.line.findMany({ where: { tenantId, accountId: acc.id }, select: { date: true, side: true, baseAmount: true, memo: true } });
}

/** Метод запирается, как только есть хоть одна строка поправки — проведённой или сторнированной. */
export async function methodLocked(db: PrismaClient | Tx, tenantId: string): Promise<boolean> {
  return (await valuationLines(db, tenantId)).length > 0;
}

/** Книга монет на дату: партии, выбытия, кошельки, что провести и нереализованная разница. */
export async function readCryptoBook(db: PrismaClient | Tx, tenant: Tenant, date: string): Promise<CryptoBook | null> {
  const base = tenant.baseCurrency;
  if (!base) return null;
  const dp = fiatDecimals(base);
  const method = tenant.cryptoMethod as CostMethod;
  const [assets, wallets, valuation] = await Promise.all([
    db.cryptoAsset.findMany({ where: { tenantId: tenant.id }, orderBy: { code: "asc" } }),
    db.moneyAccount.findMany({ where: { tenantId: tenant.id, kind: { in: [...WALLET_KINDS] } }, orderBy: { createdAt: "asc" } }),
    valuationLines(db, tenant.id),
  ]);
  const codes = new Set(assets.map((a) => a.code));
  const coinWallets = wallets.filter((w) => codes.has(w.unit));
  const lines = coinWallets.length
    ? await db.line.findMany({
      where: { tenantId: tenant.id, accountId: { in: coinWallets.map((w) => w.accountId) }, date: { lte: new Date(date) } },
      select: {
        accountId: true, side: true, amount: true, baseAmount: true, date: true,
        entry: { select: { id: true, number: true, reversesId: true, reversedBy: { select: { date: true } } } },
      },
    })
    : [];
  const coins: CoinView[] = [];
  for (const a of assets) {
    const mine = coinWallets.filter((w) => w.unit === a.code);
    if (!mine.length) continue;
    const accIds = new Set(mine.map((w) => w.accountId));
    const raw: (RawLine & { accountId: string })[] = lines.filter((l) => accIds.has(l.accountId)).map((l) => ({
      accountId: l.accountId, entryId: l.entry.id, number: l.entry.number, date: iso(l.date), side: l.side,
      amount: l.amount, baseAmount: l.baseAmount, reversedOn: l.entry.reversedBy ? iso(l.entry.reversedBy.date) : null,
      isReversal: !!l.entry.reversesId,
    }));
    const book = runLots(movesOf(raw, date), method, dp);
    const walletBook = bookOf(raw, date);
    const adjustments = bookOf(valuation.filter((v) => v.memo === a.code).map((v) => ({ date: iso(v.date), side: v.side, baseAmount: v.baseAmount })), date);
    const rate = await rateOn(db, tenant.id, a.code, base, date);
    const un = unrealized(book.held, book.lotCost, rate, dp);
    coins.push({
      ...book, unit: a.code, name: a.name,
      wallets: mine.map((w) => {
        const ls = raw.filter((l) => l.accountId === w.accountId);
        return { id: w.id, name: w.name, kind: w.kind, qty: sum(ls.map((l) => (l.side === "D" ? l.amount : l.amount.neg()))), book: bookOf(ls, date) };
      }),
      walletBook, adjustments, book: walletBook.plus(adjustments),
      toPost: toPost(book.lotCost, walletBook, adjustments),
      realizedTotal: sum(book.disposals.map((d) => d.result)),
      rate, market: un?.market ?? null, unrealizedDiff: un?.diff ?? null,
    });
  }
  return { date, base, method, locked: valuation.length > 0, coins };
}

export type ResultPosted = { unit: string; amount: Dec; entryId: string; number: number };

/**
 * Провести реализованный результат на дату: по каждой монете поправка до себестоимости
 * партий против дохода или убытка. Монета, проданная сверх купленного, не проводится —
 * её результат был бы выдуман (`lots_short`, остальные монеты проводятся).
 */
export async function postCryptoResult(db: PrismaClient, tenant: Tenant, actor: Actor, b: { date: string; byName?: string }): Promise<{ ok: true; posted: ResultPosted[]; short: string[] } | CryptoFail> {
  const date = parseDate(b.date);
  if (!date) return { ok: false, status: 400, code: "date_invalid" };
  const dg = dateGuard(date); if (dg) return { ok: false, status: 400, code: dg };
  if (!tenant.baseCurrency) return { ok: false, status: 409, code: "base_currency_required" };
  try {
    return await db.$transaction(async (tx) => {
      // Два нажатия разом: второе ждёт первого и видит, что проводить уже нечего.
      await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenant.id} FOR UPDATE`;
      await applyChart(tx, tenant.id, tenant.locale);
      const t = await tx.tenant.findUniqueOrThrow({ where: { id: tenant.id } });
      const book = await readCryptoBook(tx, t, date);
      const posted: ResultPosted[] = [];
      const short: string[] = [];
      for (const c of book?.coins ?? []) {
        if (c.short.gt(0)) { short.push(c.unit); continue; }
        if (c.toPost.isZero()) continue;
        const gain = c.toPost.gt(0);
        const v = c.toPost.abs().toString();
        const r = await postEntry(db, t, actor, {
          date, memo: t.locale === "ru" ? `Реализованный результат по ${c.unit}` : `Realised result on ${c.unit}`,
          docRef: { kind: "crypto_result", id: `${c.unit}:${date}` },
          lines: [
            { accountKey: "crypto_valuation", side: gain ? "D" : "C", amount: v, memo: c.unit },
            { accountKey: gain ? "crypto_gain" : "crypto_loss", side: gain ? "C" : "D", amount: v, memo: c.unit },
          ],
        }, tx);
        if (!r.ok) throw new PostError(r);
        posted.push({ unit: c.unit, amount: c.toPost, entryId: r.entry.id, number: r.entry.number });
      }
      if (posted.length) {
        await audit(tx, actor, "CRYPTO_RESULT_POSTED", tenant.id, {
          ...(b.byName ? { name: b.byName } : {}), date, coins: posted.map((p) => ({ unit: p.unit, amount: p.amount.toString(), entry: p.number })),
        });
      }
      return { ok: true as const, posted, short };
    });
  } catch (err) {
    if (err instanceof PostError) return { ok: false, status: err.fail.status, code: err.fail.code, detail: err.fail.detail };
    throw err;
  }
}

/** Сменить метод можно, пока не проведено ни одной поправки. */
export async function setCryptoMethod(db: PrismaClient, tenant: Tenant, actor: Actor, b: { method: string; byName?: string }): Promise<{ ok: true } | CryptoFail> {
  if (b.method !== "FIFO" && b.method !== "AVERAGE") return { ok: false, status: 400, code: "method_invalid" };
  if (b.method === tenant.cryptoMethod) return { ok: true };
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenant.id} FOR UPDATE`;
    if (await methodLocked(tx, tenant.id)) return { ok: false as const, status: 409, code: "method_locked" };
    await tx.tenant.update({ where: { id: tenant.id }, data: { cryptoMethod: b.method as CostMethod } });
    await audit(tx, actor, "CRYPTO_METHOD_SET", tenant.id, { ...(b.byName ? { name: b.byName } : {}), method: b.method, was: tenant.cryptoMethod });
    return { ok: true as const };
  });
}

export function coinJson(c: CoinView) {
  const s = (d: Dec | null) => (d == null ? null : d.toString());
  return {
    unit: c.unit, name: c.name, held: s(c.held), lot_cost: s(c.lotCost), wallet_book: s(c.walletBook), adjustments: s(c.adjustments),
    book: s(c.book), to_post: s(c.toPost), realized: s(c.realizedTotal), short: s(c.short),
    rate: s(c.rate), market: s(c.market), unrealized: s(c.unrealizedDiff),
    wallets: c.wallets.map((w) => ({ id: w.id, name: w.name, kind: w.kind, qty: s(w.qty), book: s(w.book) })),
    lots: c.lots.map((l) => ({ date: l.date, entry: l.number, qty: s(l.qty), cost: s(l.cost) })),
    disposals: c.disposals.map((d) => ({ date: d.date, entry: d.number, qty: s(d.qty), proceeds: s(d.proceeds), cost: s(d.cost), result: s(d.result), short: d.short.isZero() ? null : s(d.short) })),
  };
}
