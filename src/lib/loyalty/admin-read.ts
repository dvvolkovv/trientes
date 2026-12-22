/**
 * Выборки админки лояльности (слайс IE). Правила — в `levels.ts` и `admin-rules.ts`,
 * здесь только чтение живых данных: чеки кассы (CK), ставки продавцов (BD), покупатели,
 * привязавшие чек (CK).
 *
 * Суммы считаются **только в валюте программы**: разные валюты не складываются (CK, CL,
 * EI), а пересчёта по нашему курсу нет (BC, AV). Чеки в других валютах не пропадают
 * молча — они названы числом (правило BK).
 */
import { prisma } from "@/lib/prisma";
import { levelFor, type LoyaltyTier } from "@/lib/loyalty/levels";
import type { LoyaltyProgramSettings } from "@/lib/loyalty/program";
import { turnoverSince } from "@/lib/loyalty/turnover";

export const RECEIPTS_LIMIT = 100;
export const CLIENTS_LIMIT = 100;

export type LoyaltySummary = {
  receipts: number;
  turnover: number;
  cashback: number;
  otherCurrencyReceipts: number;
  buyers: number;
  sellersWithRate: number;
};

export async function readLoyaltySummary(
  program: LoyaltyProgramSettings,
  now: Date = new Date(),
): Promise<LoyaltySummary> {
  const since = turnoverSince(program, now);
  const where = { status: "COMPLETED" as const, createdAt: { gte: since } };
  const [byCurrency, buyers, sellers] = await Promise.all([
    prisma.sale.groupBy({
      by: ["currency"],
      where,
      _sum: { total: true, cashbackTotal: true },
      _count: { _all: true },
    }),
    prisma.sale.findMany({
      where: { ...where, buyerUserId: { not: null } },
      select: { buyerUserId: true },
      distinct: ["buyerUserId"],
    }),
    countSellersWithRate(),
  ]);

  let receipts = 0;
  let turnover = 0;
  let cashback = 0;
  let other = 0;
  for (const row of byCurrency) {
    if (row.currency === program.currency) {
      receipts = row._count._all;
      turnover = Number(row._sum.total ?? 0);
      cashback = Number(row._sum.cashbackTotal ?? 0);
    } else {
      other += row._count._all;
    }
  }
  return {
    receipts,
    turnover,
    cashback,
    otherCurrencyReceipts: other,
    buyers: buyers.length,
    sellersWithRate: sellers,
  };
}

/** Продавец мог задать и общую ставку, и категорийную — считаем лица, а не строки. */
async function countSellersWithRate(): Promise<number> {
  const [base, rules] = await Promise.all([
    prisma.company.findMany({ where: { cashbackBasePercent: { not: null } }, select: { id: true } }),
    prisma.cashbackRule.findMany({ select: { companyId: true }, distinct: ["companyId"] }),
  ]);
  const all = new Set<string>(rules.map((r) => r.companyId));
  for (const c of base) all.add(c.id);
  return all.size;
}

export type SellerRow = {
  id: string;
  name: string;
  status: string;
  suspended: boolean;
  base: number | null;
  categories: number;
  best: number | null;
};

export async function readLoyaltySellers(): Promise<SellerRow[]> {
  const rules = await prisma.cashbackRule.findMany({ select: { companyId: true, percent: true } });
  const byCompany = new Map<string, number[]>();
  for (const r of rules) {
    const list = byCompany.get(r.companyId) ?? [];
    list.push(Number(r.percent));
    byCompany.set(r.companyId, list);
  }
  const ids = new Set<string>(byCompany.keys());
  const base = await prisma.company.findMany({
    where: { cashbackBasePercent: { not: null } },
    select: { id: true },
  });
  for (const c of base) ids.add(c.id);
  if (ids.size === 0) return [];

  const companies = await prisma.company.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, legalName: true, displayName: true, status: true, suspendedAt: true, cashbackBasePercent: true },
    orderBy: { displayName: "asc" },
  });
  return companies.map((c) => {
    const cats = byCompany.get(c.id) ?? [];
    const baseRate = c.cashbackBasePercent === null ? null : Number(c.cashbackBasePercent);
    const candidates = [...cats, ...(baseRate === null ? [] : [baseRate])];
    return {
      id: c.id,
      name: c.displayName.trim() || c.legalName,
      status: c.status,
      suspended: c.suspendedAt !== null,
      base: baseRate,
      categories: cats.length,
      best: candidates.length > 0 ? Math.max(...candidates) : null,
    };
  });
}

export type ReceiptRow = {
  id: string;
  number: number;
  createdAt: string;
  company: string;
  companyId: string;
  buyer: string | null;
  currency: string;
  total: number;
  cashback: number;
  cancelled: boolean;
};

export async function readNetworkReceipts(limit = RECEIPTS_LIMIT): Promise<ReceiptRow[]> {
  const rows = await prisma.sale.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      number: true,
      createdAt: true,
      currency: true,
      total: true,
      cashbackTotal: true,
      status: true,
      companyId: true,
      company: { select: { legalName: true, displayName: true } },
      buyerUser: { select: { username: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    createdAt: r.createdAt.toISOString(),
    company: r.company.displayName.trim() || r.company.legalName,
    companyId: r.companyId,
    buyer: r.buyerUser?.username ?? null,
    currency: r.currency,
    total: Number(r.total),
    cashback: Number(r.cashbackTotal),
    cancelled: r.status !== "COMPLETED",
  }));
}

export type ClientRow = {
  userId: string;
  username: string;
  turnover: number | null;
  receipts: number;
  otherCurrencyReceipts: number;
  levelKey: string;
  levelTitle: string | null;
  measured: boolean;
};

/**
 * Покупатель попадает сюда, **привязав чек** (CK): продавец чужой логин не набирает, и
 * списка «всех людей сети» у программы нет по построению.
 */
export async function readLoyaltyClients(
  program: LoyaltyProgramSettings,
  tiers: readonly LoyaltyTier[],
  now: Date = new Date(),
  limit = CLIENTS_LIMIT,
): Promise<ClientRow[]> {
  const since = turnoverSince(program, now);
  const rows = await prisma.sale.groupBy({
    by: ["buyerUserId", "currency"],
    where: { status: "COMPLETED", buyerUserId: { not: null }, createdAt: { gte: since } },
    _sum: { total: true },
    _count: { _all: true },
  });
  const byUser = new Map<string, { amount: number | null; receipts: number; other: number }>();
  for (const row of rows) {
    const id = row.buyerUserId;
    if (!id) continue;
    const acc = byUser.get(id) ?? { amount: null, receipts: 0, other: 0 };
    if (row.currency === program.currency) {
      acc.amount = (acc.amount ?? 0) + Number(row._sum.total ?? 0);
      acc.receipts += row._count._all;
    } else {
      acc.other += row._count._all;
    }
    byUser.set(id, acc);
  }
  if (byUser.size === 0) return [];

  const users = await prisma.user.findMany({
    where: { id: { in: [...byUser.keys()] } },
    select: { id: true, username: true },
  });
  const names = new Map(users.map((u) => [u.id, u.username ?? u.id]));

  const list: ClientRow[] = [...byUser.entries()].map(([userId, acc]) => {
    const standing = levelFor(acc.amount, tiers);
    return {
      userId,
      username: names.get(userId) ?? userId,
      turnover: acc.amount,
      receipts: acc.receipts,
      otherCurrencyReceipts: acc.other,
      levelKey: standing.level.key,
      levelTitle: standing.level.title ?? null,
      measured: standing.measured,
    };
  });
  list.sort((a, b) => (b.turnover ?? -1) - (a.turnover ?? -1));
  return list.slice(0, limit);
}

/** Сколько клиентов стоит на каждой ступени — для таблицы уровней. */
export function countByLevel(clients: readonly ClientRow[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const c of clients) counts[c.levelKey] = (counts[c.levelKey] ?? 0) + 1;
  return counts;
}
