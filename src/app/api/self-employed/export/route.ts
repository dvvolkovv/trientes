import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { resolvePeriod } from "@/lib/reports/period";
import { readSelfEmployedExpenses, readSelfEmployedAccount } from "@/lib/self-employed/read";
import { selfEmployedDocsCsv, selfEmployedExpensesCsv, selfEmployedFileName, type DocCsvRow } from "@/lib/self-employed/csv";
import { parseQuoteLines } from "@/lib/orders/rules";
import type { SelfEmployedDocKind } from "@/lib/self-employed/rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Выгрузка для налогового консультанта (слайс HM, ТЗ «выгрузка для консультанта и годовой
 * декларации»).
 *
 * Права тут нет и быть не может — это его собственные бумаги, и единственная калитка сеанс
 * (приём остальных дверей слайса). Сутки считаются в **UTC**: точек у физлица нет, пояса
 * взять неоткуда (прецедент CL).
 */
export async function GET(req: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const account = await readSelfEmployedAccount(userId);
  if (!account || account.disabledAt) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const url = new URL(req.url);
  const kind = url.searchParams.get("kind") === "expenses" ? "expenses" : "docs";
  const period = resolvePeriod({
    range: url.searchParams.get("range"),
    from: url.searchParams.get("from"),
    to: url.searchParams.get("to"),
    tz: "UTC",
  });

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { username: true } });
  const name = selfEmployedFileName(user?.username ?? "self-employed", kind, period.fromDay, period.toDay);

  let body: string;
  if (kind === "expenses") {
    const rows = await readSelfEmployedExpenses({
      accountId: account.id,
      from: period.fromDay,
      to: period.toDay,
      limit: 5000,
    });
    body = selfEmployedExpensesCsv(rows);
  } else {
    const docs = await prisma.selfEmployedDoc.findMany({
      where: { accountId: account.id, issuedAt: { gte: period.from, lte: period.to } },
      orderBy: { issuedAt: "asc" },
      take: 5000,
      select: {
        id: true,
        kind: true,
        number: true,
        currency: true,
        lines: true,
        total: true,
        taxPercent: true,
        taxTotal: true,
        note: true,
        payMethod: true,
        payCoin: true,
        payAmount: true,
        payRate: true,
        payTxHash: true,
        issuedAt: true,
        cancelledAt: true,
        cancelReason: true,
        order: { select: { number: true, customer: { select: { username: true } } } },
      },
    });
    const rows: DocCsvRow[] = docs.map((d) => ({
      id: d.id,
      kind: d.kind as SelfEmployedDocKind,
      number: d.number,
      currency: d.currency,
      lines: parseQuoteLines(d.lines),
      total: Number(d.total),
      taxPercent: d.taxPercent === null ? null : Number(d.taxPercent),
      taxTotal: d.taxTotal === null ? null : Number(d.taxTotal),
      note: d.note,
      payMethod: d.payMethod,
      payCoin: d.payCoin,
      payAmount: d.payAmount === null ? null : Number(d.payAmount),
      payRate: d.payRate === null ? null : Number(d.payRate),
      payTxHash: d.payTxHash,
      issuedAt: d.issuedAt,
      cancelledAt: d.cancelledAt,
      cancelReason: d.cancelReason,
      orderNumber: d.order.number,
      // Наружу человек виден `@именем-входа` (решение BT): чужого имени в файле не пишем.
      customer: d.order.customer.username ? `@${d.order.customer.username}` : "",
    }));
    body = selfEmployedDocsCsv(rows);
  }

  return new NextResponse(body, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
    },
  });
}
