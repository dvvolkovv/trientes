import { NextResponse } from "next/server";
import { getViewerCompanyById } from "@/lib/business";
import { can } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import {
  readAccountingCurrency,
  readCompanyDatevSettings,
  readCompanyLedgerExportSettings,
  readJournal,
  readSaftCompany,
} from "@/lib/accounting/read";
import {
  buildLedgerExport,
  isLedgerExportTarget,
  ledgerExportBlock,
  ledgerExportFileName,
} from "@/lib/accounting/ledger-export";
import { buildSaft, saftBlock, saftFileName } from "@/lib/accounting/saft";
import { buildDatev, datevBlock, datevFileName, encodeCp1252 } from "@/lib/accounting/datev";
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

  // Формат DATEV (слайс JZ): то же право и тот же журнал, другой файл. Нельзя выгрузить —
  // отказ с той же причиной, которую экран называет до нажатия (одно правило — `datevBlock`).
  if (url.searchParams.get("format") === "datev") {
    const settings = await readCompanyDatevSettings(company.id);
    const block = datevBlock({ settings, accountingCurrency, journal, fromDay: period.fromDay, toDay: period.toDay });
    if (block || !settings) return NextResponse.json({ error: block?.reason ?? "settings_missing", ...block }, { status: 409 });
    const file = buildDatev({
      journal,
      settings,
      tz,
      fromDay: period.fromDay,
      toDay: period.toDay,
      now: new Date(),
      companyName: company.displayName,
    });
    await logCompanyAction({
      companyId: company.id,
      actorUserId: userId,
      action: "ACCOUNTING_EXPORTED",
      subject: `DATEV ${period.fromDay}…${period.toDay}`,
      meta: { format: "datev", from: period.fromDay, to: period.toDay, lines: file.lines, skipped: file.skippedOtherCurrency },
    });
    return new NextResponse(Buffer.from(encodeCp1252(file.body)), {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=windows-1252",
        "content-disposition": `attachment; filename="${datevFileName(company.displayName, period.fromDay, period.toDay)}"`,
        "x-trientes-skipped-other-currency": String(file.skippedOtherCurrency),
        ...(journal.truncated ? { "x-trientes-truncated": "1" } : {}),
        "cache-control": "no-store",
      },
    });
  }

  // SAF-T (слайс KB): план счетов наш, соответствия не нужно — нужны только реквизиты фирмы.
  if (url.searchParams.get("format") === "saft") {
    const saftCompany = await readSaftCompany(company.id);
    const block = saftBlock({ company: saftCompany, accountingCurrency, journal });
    if (block || !accountingCurrency) return NextResponse.json({ error: block?.reason ?? "currency_missing" }, { status: 409 });
    const file = buildSaft({ journal, company: saftCompany, accountingCurrency, tz, fromDay: period.fromDay, toDay: period.toDay, now: new Date() });
    await logCompanyAction({
      companyId: company.id,
      actorUserId: userId,
      action: "ACCOUNTING_EXPORTED",
      subject: `SAF-T ${period.fromDay}…${period.toDay}`,
      meta: { format: "saft", from: period.fromDay, to: period.toDay, transactions: file.transactions, skipped: file.skippedOtherCurrency },
    });
    return new NextResponse(file.body, {
      status: 200,
      headers: {
        "content-type": "application/xml; charset=utf-8",
        "content-disposition": `attachment; filename="${saftFileName(company.displayName, period.fromDay, period.toDay)}"`,
        "x-trientes-skipped-other-currency": String(file.skippedOtherCurrency),
        ...(journal.truncated ? { "x-trientes-truncated": "1" } : {}),
        "cache-control": "no-store",
      },
    });
  }

  // Xero и QuickBooks (слайс KA): то же право, тот же журнал, отказ — правилом экрана.
  const format = url.searchParams.get("format");
  if (isLedgerExportTarget(format)) {
    const settings = (await readCompanyLedgerExportSettings(company.id))[format];
    const block = ledgerExportBlock({ settings, accountingCurrency, journal });
    if (block || !settings || !accountingCurrency) {
      return NextResponse.json({ error: block?.reason ?? "settings_missing", ...block }, { status: 409 });
    }
    const file = buildLedgerExport({ target: format, journal, settings, accountingCurrency, tz });
    await logCompanyAction({
      companyId: company.id,
      actorUserId: userId,
      action: "ACCOUNTING_EXPORTED",
      subject: `${format === "xero" ? "Xero" : "QuickBooks"} ${period.fromDay}…${period.toDay}`,
      meta: { format, from: period.fromDay, to: period.toDay, journals: file.journals, skipped: file.skippedOtherCurrency },
    });
    return new NextResponse(file.body, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${ledgerExportFileName(format, company.displayName, period.fromDay, period.toDay)}"`,
        "x-trientes-skipped-other-currency": String(file.skippedOtherCurrency),
        ...(journal.truncated ? { "x-trientes-truncated": "1" } : {}),
        "cache-control": "no-store",
      },
    });
  }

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
