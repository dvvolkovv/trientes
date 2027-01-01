/**
 * Клиентские компании налогового консультанта (слайс HO; ТЗ, таблица ролей: «в его
 * кабинете — список клиентских компаний со сроками отчётности по каждой, и он ведёт их
 * всех из одного места»).
 *
 * **Своей связи у консультанта нет.** Доступ к предприятию в проекте один —
 * `CompanyMember` с набором прав (BE), и список считается по праву `tax`, а не по новой
 * таблице (правило BI). Владелец в список не идёт: свою компанию консультантом себе не
 * ведут, и она у него уже стоит в «Мои компании» (вторая строка о том же — правило CV).
 *
 * **Ни одного выдуманного числа.** Сроки отчётности и вид учёта берутся из профиля
 * страны (HA); нет профиля — честная строка «правил этой страны мы не ведём» (fail-open
 * EP). Сумм выручки и налога тут нет: это тринадцать запросов на отрисовку списка
 * (дефект производительности AD), а цифры стоят внутри самой компании.
 */
import { prisma } from "@/lib/prisma";
import { NOT_DELETED } from "@/lib/soft-delete";
import { permissionsFor, parsePermissions, can } from "@/lib/company-team/permissions";
import { companyModules } from "@/lib/modules/company";
import { readCountryTaxView } from "@/lib/tax/company-tax-read";
import { regimeNeedsReview } from "@/lib/tax/country-tax";
import { reportTimezone } from "@/lib/reports/read";
import { closableMonths, monthKey } from "@/lib/accounting/period";

export type AdvisorClientRow = {
  companyId: string;
  name: string;
  logoUrl: string | null;
  country: string | null;
  /** Включён ли модуль бухгалтерии: выключен — работать не с чем, и это сказано словами. */
  accountingOn: boolean;
  /** Валюта учёта; `null` — итогов журнала нет (HJ), закрыть период нельзя. */
  accountingCurrency: string | null;
  /** Подключён ли Trientes Books (KG): номер организации в сервисе. */
  booksTenantId: string | null;
  /** Правит ли консультант настройки этой компании (`tax: EDIT`) или только смотрит. */
  canEdit: boolean;
  /** Срок подачи по НДС и вид учёта из профиля страны; `null` — профиля нет. */
  vatFiling: string | null;
  bookkeeping: string | null;
  filingNote: string | null;
  /** Режим предприятия расходится со ставками страны — то самое «требует проверки» ТЗ. */
  needsReview: boolean;
  /** Последний закрытый и не открытый обратно месяц. */
  lastClosed: string | null;
  /** Сколько завершившихся месяцев ждут закрытия. */
  openMonths: number;
};

export async function readAdvisorClients(userId: string, now = new Date()): Promise<AdvisorClientRow[]> {
  const memberships = await prisma.companyMember.findMany({
    where: { userId, role: { not: "OWNER" }, company: { ...NOT_DELETED } },
    select: {
      role: true,
      teamRole: { select: { permissions: true } },
      company: {
        select: {
          id: true,
          displayName: true,
          logoUrl: true,
          countryCode: true,
          country: true,
          taxRegime: true,
          accountingCurrency: true,
          booksTenantId: true,
          activities: true,
          createdAt: true,
          moduleOverrides: true,
          kybStatus: true,
          suspendedAt: true,
        },
      },
    },
    take: 100,
  });

  const mine = memberships
    .map((m) => ({
      company: m.company,
      permissions: permissionsFor({
        role: m.role,
        rolePermissions: m.teamRole ? parsePermissions(m.teamRole.permissions) : null,
      }),
    }))
    .filter((m) => can(m.permissions, "tax", "VIEW"));

  const rows = await Promise.all(
    mine.map(async ({ company, permissions }) => {
      const [{ tz }, closes, taxView] = await Promise.all([
        reportTimezone(company.id),
        prisma.accountingPeriodClose.findMany({
          where: { companyId: company.id, reopenedAt: null },
          select: { month: true },
          orderBy: { month: "desc" },
        }),
        readCountryTaxView(company.countryCode, company.activities),
      ]);
      const closed = closes.map((c) => c.month);
      const currentMonth = monthKey(now, tz);
      return {
        companyId: company.id,
        name: company.displayName,
        logoUrl: company.logoUrl,
        country: company.countryCode ?? company.country ?? null,
        accountingOn: companyModules(company).modules.includes("accounting"),
        accountingCurrency: company.accountingCurrency,
        booksTenantId: company.booksTenantId,
        canEdit: can(permissions, "tax", "EDIT"),
        vatFiling: taxView?.vatFiling ?? null,
        bookkeeping: taxView?.bookkeeping ?? null,
        filingNote: taxView?.filingNote ?? null,
        needsReview: taxView ? regimeNeedsReview(company.taxRegime, taxView.regime) : false,
        lastClosed: closed[0] ?? null,
        // Сколько завершившихся месяцев не закрыто. Считаем **от месяца, когда появилось
        // предприятие**: живой прогон дал «ожидают закрытия: 23» у фирмы, заведённой
        // вчера — число формально верное и читается как нелепость (правило BD о числе,
        // которого не измеряли).
        openMonths: closableMonths(now, tz, closed).filter(
          (m) => m !== currentMonth && m >= monthKey(company.createdAt, tz),
        ).length,
      } satisfies AdvisorClientRow;
    }),
  );

  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Сколько у человека клиентских компаний — число на плитке кабинета. Считается **без**
 * профилей стран и закрытых месяцев: плитка рисуется на каждом показе хаба, и запрос на
 * компанию ради одной цифры был бы тем же дефектом, что `snapshots: { take: 1 }` в AD.
 */
export async function countAdvisorClients(userId: string): Promise<number> {
  const memberships = await prisma.companyMember.findMany({
    where: { userId, role: { not: "OWNER" }, company: { ...NOT_DELETED } },
    select: { role: true, teamRole: { select: { permissions: true } } },
    take: 100,
  });
  return memberships.filter((m) =>
    can(
      permissionsFor({
        role: m.role,
        rolePermissions: m.teamRole ? parsePermissions(m.teamRole.permissions) : null,
      }),
      "tax",
      "VIEW",
    ),
  ).length;
}
