import { NextResponse } from "next/server";
import { getViewerCompanyById } from "@/lib/business";
import { can } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { readAccountingCurrency, readJournal } from "@/lib/accounting/read";
import { accountingEnabled } from "@/lib/accounting/gate";
import { journalCsv, journalFileName } from "@/lib/accounting/csv";
import { reportTimezone } from "@/lib/reports/read";
import { resolvePeriod } from "@/lib/reports/period";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Выгрузка журнала проводок (слайс HJ, ТЗ «выгрузка для консультанта: журнал проводок за
 * период»).
 *
 * Право — `reports: EDIT`, дословно правило CL: взгляд на экран и вынос данных за
 * пределы платформы — разные действия, и каждая выгрузка ложится в журнал предприятия.
 * Участок сотрудника сужает чеки и движения тем же правилом, что экран.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(req.url);

  const { userId, company, permissions, pointScope } = await getViewerCompanyById(id);
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });
  if (!company) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!can(permissions, "reports", "EDIT")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  // Модуль выключен — раздела нет вовсе, значит и выносить нечего (находка живого прогона).
  if (!accountingEnabled(company)) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const { tz } = await reportTimezone(company.id);
  const period = resolvePeriod({
    range: url.searchParams.get("range"),
    from: url.searchParams.get("from"),
    to: url.searchParams.get("to"),
    tz,
  });

  const accountingCurrency = await readAccountingCurrency(company.id);
  const journal = await readJournal(company.id, {
    from: period.from,
    to: period.to,
    scope: pointScope,
    accountingCurrency,
  });

  const body = journalCsv(journal, tz);
  const name = journalFileName(company.displayName, period.fromDay, period.toDay);

  await logCompanyAction({
    companyId: company.id,
    actorUserId: userId,
    action: "ACCOUNTING_EXPORTED",
    subject: `${period.fromDay}…${period.toDay}`,
    meta: {
      from: period.fromDay,
      to: period.toDay,
      docs: journal.docs.length,
      truncated: journal.truncated,
    },
  });

  return new NextResponse(body, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      ...(journal.truncated ? { "x-trientes-truncated": "1" } : {}),
      "cache-control": "no-store",
    },
  });
}
