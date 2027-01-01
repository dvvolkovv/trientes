import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getViewerCompanyById } from "@/lib/business";
import { can } from "@/lib/company-team/permissions";
import { accountingEnabled } from "@/lib/accounting/gate";
import { booksCall, booksConfigured } from "@/lib/books/client";
import { panelRoleFor } from "@/lib/books/connect";
import { pickLocale } from "@/lib/locales";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ORIGIN = (process.env.PUBLIC_ORIGIN ?? "https://trientes.org").replace(/\/+$/, "");

/**
 * Вход в панель Trientes Books (слайс KG). Второго пароля нет: человека опознаёт сайт своим
 * сеансом, права называет по ролям предприятия (`reports`/`tax` — смотреть, `reports: EDIT`
 * — ещё и выгружать, решение CL), а сервис выдаёт одноразовую ссылку на две минуты и сам
 * заводит свой сеанс. Ссылка нигде не показывается: человек уходит по ней сразу.
 *
 * Отказ — возврат в раздел бухгалтерии с причиной словами, а не голый код JSON: сюда
 * приходят нажатием кнопки, а не запросом программы.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(req.url);
  const locale = pickLocale(url.searchParams.get("lang"));
  const back = (reason: string) =>
    NextResponse.redirect(`${ORIGIN}/${locale}/cabinet/companies/${id}/accounting?books=${reason}#books`, 303);

  const { userId, company, permissions, role } = await getViewerCompanyById(id);
  if (!userId) return NextResponse.redirect(`${ORIGIN}/${locale}/login?next=/${locale}/cabinet/companies/${id}/accounting`, 303);
  if (!company) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!can(permissions, "reports", "VIEW") && !can(permissions, "tax", "VIEW")) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  if (!accountingEnabled(company)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!company.booksTenantId) return back("not_connected");
  if (!booksConfigured()) return back("service_error");

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, username: true } });
  const userName = (user?.username ? `@${user.username}` : user?.name ?? "").slice(0, 120) || "Trientes";
  const r = await booksCall("POST", `/v1/tenants/${company.booksTenantId}/panel-links`, {
    body: {
      userRef: userId,
      userName,
      role: panelRoleFor(can(permissions, "reports", "EDIT")),
      // Управлять доступом других в панели может владелец предприятия — тот же, кто выдаёт
      // права команде здесь (BE). Панель права только сужает и поднять их не может (KQ).
      manager: role === "OWNER",
      // Консультант (слайс LB) — то же правило, что список клиентов HO: право на налоги в
      // чужом предприятии. Панель покажет ему список всех его клиентов.
      advisor: role !== "OWNER" && can(permissions, "tax", "VIEW"),
      // Языки панели — английский и русский (как у плана счетов); прочим — английский.
      locale: locale === "ru" ? "ru" : "en",
    },
  });
  const path = typeof r.body.path === "string" && r.body.path.startsWith("/") ? r.body.path : null;
  if (r.status !== 201 || !path) {
    console.error("[books] panel link failed", company.id, r.status, r.body.code);
    const code = r.body.code;
    return back(code === "tenant_suspended" ? "suspended" : code === "user_blocked" ? "blocked" : code === "users_limit" ? "users_limit" : "service_error");
  }
  return NextResponse.redirect(`${ORIGIN}${path}`, 303);
}
