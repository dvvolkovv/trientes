/**
 * Ночной прогон AML (слайс IV): собирает факты платежей за две недели, находит сигналы
 * чистыми правилами (`detect.ts`) и заводит по каждому новому сигналу дело в очереди
 * `aml`. Один сигнал на (вид, предприятие, окно): повторный прогон того же окна молчит
 * (`@@unique`, повтор ловится по P2002).
 *
 * Платежи двух видов, и оба — наши же факты: чек кассы (сумму назвал кассир, CK) и
 * оплаченный заказ по позиции (платёж наблюдала служба оплаты, FU). Заказ в монете в счёт
 * не идёт: суммы в монете с фиатом не складываются.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ensureCase } from "@/lib/cases/ensure";
import { readSanctionHits } from "@/lib/crypto-ledger/read";
import { linkUnit } from "@/lib/shop-orders/rules";
import {
  detectStructuring,
  detectTurnoverSpikes,
  type AmlFinding,
  type Payment,
} from "@/lib/aml/detect";

const DAY = 86_400_000;

export type AmlSweepStats = { payments: number; findings: number; created: number };

export function amlCaseTitle(f: AmlFinding, companyName: string): string {
  if (f.kind === "TURNOVER_SPIKE") return `Turnover spike: ${companyName} · ${f.facts.week} ${f.facts.currency}`;
  if (f.kind === "STRUCTURING") return `Structuring: ${companyName} · ${f.facts.payments}× ${f.facts.currency}`;
  return `Sanctioned address: ${companyName} · ${f.facts.address.slice(0, 16)}`;
}

export async function runAmlSweep(now: Date = new Date()): Promise<AmlSweepStats> {
  const since = new Date(now.getTime() - 14 * DAY);
  const [sales, orders] = await Promise.all([
    prisma.sale.findMany({
      where: { status: "COMPLETED", createdAt: { gte: since, lte: now } },
      select: { companyId: true, createdAt: true, currency: true, total: true, buyerUserId: true },
      take: 200_000,
    }),
    prisma.shopOrder.findMany({
      where: { status: "PAID", paidAt: { gte: since, lte: now } },
      select: { companyId: true, paidAt: true, unit: true, coinSymbol: true, amount: true, createdByUserId: true },
      take: 200_000,
    }),
  ]);

  const payments: Payment[] = [
    ...sales.map((s) => ({
      companyId: s.companyId,
      at: s.createdAt,
      currency: s.currency,
      amount: Number(s.total),
      buyerKey: s.buyerUserId,
    })),
    ...orders.flatMap((o) => {
      const unit = linkUnit({ unit: o.unit, coinSymbol: o.coinSymbol });
      if (!unit || unit.kind === "coin" || !o.paidAt) return [];
      return [
        {
          companyId: o.companyId,
          at: o.paidAt,
          currency: unit.kind === "usd" ? "USD" : unit.currency,
          amount: Number(o.amount),
          buyerKey: o.createdByUserId,
        },
      ];
    }),
  ];

  const companyIds = [...new Set(payments.map((p) => p.companyId))];
  const companies = await prisma.company.findMany({
    where: { id: { in: companyIds } },
    select: { id: true, createdAt: true, displayName: true },
  });
  const byId = new Map(companies.map((c) => [c.id, c]));

  const findings: AmlFinding[] = [
    ...detectTurnoverSpikes(payments, byId, now),
    ...detectStructuring(payments),
    ...(await sanctionedAddressFindings()),
  ];

  // Покупатель в сигнале — `@имя-входа`, а не номер записи: его читает проверяющий.
  const buyerIds = [
    ...new Set(findings.flatMap((f) => (f.kind === "STRUCTURING" ? [f.facts.buyer] : []))),
  ];
  const buyers = buyerIds.length
    ? await prisma.user.findMany({ where: { id: { in: buyerIds } }, select: { id: true, username: true } })
    : [];
  const nameOf = new Map(buyers.map((b) => [b.id, b.username ? `@${b.username}` : b.id]));

  let created = 0;
  for (const f of findings) {
    const facts =
      f.kind === "STRUCTURING" ? { ...f.facts, buyer: nameOf.get(f.facts.buyer) ?? f.facts.buyer } : f.facts;
    let signalId: string | null = null;
    try {
      const row = await prisma.amlSignal.create({
        data: {
          kind: f.kind,
          companyId: f.companyId,
          windowKey: f.windowKey,
          facts: facts as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      signalId = row.id;
    } catch (e) {
      // Тот же сигнал того же окна уже заведён — повтор молчит.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") continue;
      throw e;
    }
    const company = byId.get(f.companyId) ??
      (await prisma.company.findUnique({ where: { id: f.companyId }, select: { id: true, createdAt: true, displayName: true } }));
    await ensureCase({
      subjectType: "AML_SIGNAL",
      subjectId: signalId,
      title: amlCaseTitle({ ...f, facts } as AmlFinding, company?.displayName ?? f.companyId),
      applicantUserId: null,
      risk: "HIGH",
    });
    created += 1;
  }
  return { payments: payments.length, findings: findings.length, created };
}

/**
 * Адрес получения предприятия в санкционном списке (CR): живые адреса книги криптоучёта
 * и адреса, которые кассир записал в чеки за две недели.
 */
async function sanctionedAddressFindings(): Promise<AmlFinding[]> {
  const rows = await prisma.companyCryptoAddress.findMany({
    where: { archivedAt: null },
    select: { companyId: true, address: true },
    take: 50_000,
  });
  if (rows.length === 0) return [];
  const hits = await readSanctionHits(rows.map((r) => r.address));
  const out: AmlFinding[] = [];
  for (const r of rows) {
    const hit = hits.get(r.address);
    if (!hit) continue;
    out.push({
      kind: "SANCTIONED_ADDRESS",
      companyId: r.companyId,
      windowKey: r.address,
      facts: { address: r.address, asset: hit.asset, listedName: hit.listedName, programs: hit.programs },
    });
  }
  return out;
}
