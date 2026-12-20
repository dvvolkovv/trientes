import { NextResponse } from "next/server";
import { getViewerCompanyById } from "@/lib/business";
import { can } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { reportTimezone } from "@/lib/reports/read";
import { zonedDayKey } from "@/lib/reports/period";
import { timesheetEnabled } from "@/lib/hr/gate";
import { readCompanyTimesheet } from "@/lib/hr/read";
import { resolveMonth } from "@/lib/hr/timesheet";
import { timesheetCsv, timesheetFileName } from "@/lib/hr/csv";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Выгрузка табеля (слайс HL).
 *
 * Право — `reports: EDIT`, дословно правило CL: взгляд на экран и вынос данных за пределы
 * платформы — разные действия, и каждая выгрузка ложится в журнал предприятия. Калитка
 * модуля та же, что у экрана и у отметки времени: выключен модуль — выносить нечего.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(req.url);

  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });
  if (!company) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!can(permissions, "reports", "EDIT")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (!timesheetEnabled(company)) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const { tz, mixed } = await reportTimezone(company.id);
  const month = resolveMonth(url.searchParams.get("m"), zonedDayKey(new Date(), tz));
  const view = await readCompanyTimesheet({ companyId: company.id, month, tz, mixedTz: mixed });

  const body = timesheetCsv(view);
  const name = timesheetFileName(company.displayName, month);
  const truncated = view.people.some((p) => p.truncated);

  await logCompanyAction({
    companyId: company.id,
    actorUserId: userId,
    action: "TIMESHEET_EXPORTED",
    subject: month,
    meta: { month, people: view.people.length, truncated },
  });

  return new NextResponse(body, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      ...(truncated ? { "x-trientes-truncated": "1" } : {}),
      "cache-control": "no-store",
    },
  });
}
