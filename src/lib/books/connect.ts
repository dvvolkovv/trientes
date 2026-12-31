/**
 * Подключение Trientes Books к предприятию (слайс KG).
 *
 * Сервис учёта — отдельный продукт, и включает его предприятие само: из раздела
 * бухгалтерии или шагом мастера запуска. Подключение заводит организацию в сервисе тем же
 * `ensureTenant`, которым ходит перенос (KF), — второй двери к одной записи нет (правило
 * BI), — и запоминает её номер у предприятия. Повтор безопасен: сервис узнаёт предприятие
 * по его номеру у нас и отдаёт ту же организацию.
 */
import { prisma } from "@/lib/prisma";
import { booksConfigured } from "@/lib/books/client";
import { ensureTenant } from "@/lib/books/sync";

export type BooksConnectResult =
  | { ok: true; tenantId: string; created: boolean }
  | { ok: false; reason: "not_configured" | "not_found" | "service_error"; detail?: string };

export async function connectCompanyToBooks(companyId: string, locale: string): Promise<BooksConnectResult> {
  if (!booksConfigured()) return { ok: false, reason: "not_configured" };
  const c = await prisma.company.findUnique({
    where: { id: companyId },
    select: {
      id: true, displayName: true, countryCode: true, accountingCurrency: true, activities: true,
      moduleOverrides: true, kybStatus: true, booksTenantId: true,
    },
  });
  if (!c) return { ok: false, reason: "not_found" };
  const t = await ensureTenant(c, locale === "ru" ? "ru" : "en");
  if ("error" in t) return { ok: false, reason: "service_error", detail: t.error };
  if (c.booksTenantId === t.id) return { ok: true, tenantId: t.id, created: false };
  await prisma.company.update({
    where: { id: c.id },
    data: { booksTenantId: t.id, booksConnectedAt: new Date() },
  });
  return { ok: true, tenantId: t.id, created: true };
}

/** Право в панели по ролям предприятия: выгрузка — это `reports: EDIT` (решение CL). */
export function panelRoleFor(canExport: boolean): "VIEW" | "EDIT" {
  return canExport ? "EDIT" : "VIEW";
}
