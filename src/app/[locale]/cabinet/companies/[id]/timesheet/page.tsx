import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canEditSection, canSeeSection } from "@/lib/business";
import { reportTimezone } from "@/lib/reports/read";
import { zonedDayKey } from "@/lib/reports/period";
import { timesheetEnabled } from "@/lib/hr/gate";
import { readCompanyTimesheet } from "@/lib/hr/read";
import { monthDays, resolveMonth, shiftMonth, splitMinutes } from "@/lib/hr/timesheet";
import { WorkEntryForm } from "@/components/hr/work-entry-form";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { ADMIN_BUTTON_SECONDARY, ADMIN_PILL, adminChoiceLook } from "@/lib/admin-ui";
import { intlLocale } from "@/lib/locales";
import { DirArrow } from "@/components/dir-arrow";

export const dynamic = "force-dynamic";

/**
 * Табель и начисления (слайс HL, ТЗ «Сотрудники и рабочее время»).
 *
 * **Табель считается по уже записанным фактам** — занятия (DI), задачи (BF), акты (DE),
 * чеки (CK), — и своей таблицы часов у него нет: вторая копия тех же чисел завела бы
 * второго автора (правило BI, приём журнала проводок HJ). Ручная отметка `WorkEntry` —
 * единственная своя строка: она держит то, чего в фактах нет вовсе.
 *
 * Период — календарный месяц: табель ведут помесячно, и месячный оклад осмыслен только на
 * нём. Деления оклада по дням нет (решение спеки): у каждой страны свои правила про
 * неполные месяцы, и выдать своё деление за расчёт значило бы придумать число.
 */
export default async function CompanyTimesheetPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, id } = await params;
  const query = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetTimesheet");
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "reports")) notFound();
  // Модуль выключен — раздела нет вовсе (слайс GS, критерий приёмки 1 ТЗ).
  if (!timesheetEnabled(company)) notFound();

  const canWrite = canEditSection(permissions, "reports");
  const one = (key: string) => (Array.isArray(query[key]) ? query[key]?.[0] : query[key]) ?? null;

  const { tz, mixed } = await reportTimezone(company.id);
  const month = resolveMonth(one("m"), zonedDayKey(new Date(), tz));
  const view = await readCompanyTimesheet({ companyId: company.id, month, tz, mixedTz: mixed });
  const { fromDay, days: monthLength } = monthDays(month);
  const dayList = Array.from({ length: monthLength }, (_, i) => `${fromDay.slice(0, 8)}${String(i + 1).padStart(2, "0")}`);

  const base = `/${locale}/cabinet/companies/${company.id}`;
  const monthLabel = new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );
  const money = (value: number, currency: string) =>
    new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency }).format(value);
  const hoursOf = (minutes: number) => {
    const split = splitMinutes(minutes);
    return t("hoursValue", { hours: split.hours, minutes: split.minutes });
  };

  return (
    <main className="mx-auto w-full max-w-[900px] overflow-x-clip px-4 py-8 md:px-6">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="mb-5 text-[12px] text-muted">
        <Link href={base} className="hover:text-foreground">
          {company.displayName}
        </Link>
        <span className="mx-2">/</span>
        <span>{t("title")}</span>
      </nav>

      <header className="mb-5">
        <h1 className="text-[26px] font-bold tracking-[-0.02em]">{t("title")}</h1>
        <p className="mt-1 text-[13px] leading-snug text-muted">{t("subtitle")}</p>
      </header>

      {/* Месяц переключается ссылками: адрес пересылаемый, а состояние браузера — нет.
          Стрелки — пилюли, а не кнопки во всю ширину: три кнопки подряд съедали бы
          пол-экрана телефона ещё до первой строки табеля (разбор ADMIN_FILTER_TILE). */}
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={`${base}/timesheet?m=${shiftMonth(month, -1)}`}
          className={`${ADMIN_PILL} ${adminChoiceLook(null, false).className}`}
          aria-label={t("prevMonth")}
        >
          <DirArrow back />
        </Link>
        <span className="min-w-0 flex-1 text-center text-[14px] font-semibold">{monthLabel}</span>
        <Link
          href={`${base}/timesheet?m=${shiftMonth(month, 1)}`}
          className={`${ADMIN_PILL} ${adminChoiceLook(null, false).className}`}
          aria-label={t("nextMonth")}
        >
          <DirArrow />
        </Link>
      </div>

      {canWrite ? (
        <a href={`/api/company-timesheet/${company.id}/export?m=${month}`} className={`${ADMIN_BUTTON_SECONDARY} mt-3`}>
          {t("exportCsv")}
        </a>
      ) : null}

      <p className="mt-3 text-[12px] leading-snug text-muted">
        {t("timezoneNote", { tz })}
        {mixed ? ` ${t("timezoneMixed")}` : ""}
      </p>

      {/* Чего табель не делает — сказано словами, а не умолчано (правило BN). */}
      <p className="mt-2 text-[12px] leading-snug text-muted">{t("payrollNote")}</p>

      {view.people.length === 0 ? (
        <p className="mt-6 rounded-[12px] border border-hairline bg-card p-3 text-[13px] leading-snug text-muted">
          {t("empty")}
        </p>
      ) : (
        <ul className="mt-6 flex flex-col gap-3">
          {view.people.map((person) => {
            const existing: Record<string, { minutes: number; note: string | null }> = {};
            for (const fact of person.facts) {
              if (fact.source === "manual") existing[fact.day] = { minutes: fact.minutes ?? 0, note: fact.note ?? null };
            }
            const who = person.name ?? (person.username ? `@${person.username}` : t("unnamed"));
            return (
              <li key={person.userId} className="rounded-[14px] border border-hairline bg-card p-4">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="text-[14px] font-semibold">{who}</span>
                  {person.username && person.name ? (
                    <span className="text-[11.5px] text-muted num">@{person.username}</span>
                  ) : null}
                  {person.position ? <span className="text-[11.5px] text-muted">{person.position}</span> : null}
                  {person.contractNumber !== null ? (
                    <Link
                      href={`/${locale}/cabinet/contracts/${person.contractId}`}
                      className="ms-auto text-[11.5px] text-muted underline-offset-2 hover:underline num"
                    >
                      {t("contractNo", { no: person.contractNumber })}
                    </Link>
                  ) : null}
                </div>

                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]">
                  <span>{t("workDays", { count: person.totals.workDays })}</span>
                  <span className="num">{t("workHours", { value: hoursOf(person.totals.minutes) })}</span>
                  {person.accrual.amount !== null && person.accrual.currency ? (
                    <span className="font-semibold num">
                      {t("accrual", { value: money(person.accrual.amount, person.accrual.currency) })}
                    </span>
                  ) : (
                    <span className="text-muted">{t(`accrualNone.${person.accrual.blocker}` as never)}</span>
                  )}
                </div>

                {/* Оклад не зависит от числа отметок — иначе «0 дней · 2 500 €» читается как
                    ошибка счёта (класс BG). */}
                {person.rateUnit === "MONTH" && person.accrual.amount !== null ? (
                  <p className="mt-1 text-[11.5px] leading-snug text-muted">{t("salaryNote")}</p>
                ) : null}

                {/* Договор действовал не весь месяц — названо числом дней: месячный оклад
                    на дни не делим (решение спеки). */}
                {!person.fullMonth ? (
                  <p className="mt-1 text-[11.5px] leading-snug text-muted">
                    {t("partialMonth", { days: person.contractDays })}
                  </p>
                ) : null}

                {/* Что пришло без длительности — число, а не молчание (правило BK). */}
                {person.totals.factsWithoutDuration > 0 ? (
                  <p className="mt-1 text-[11.5px] leading-snug text-muted">
                    {t("noDuration", { count: person.totals.factsWithoutDuration })}
                  </p>
                ) : null}
                {person.truncated ? <p className="mt-1 text-[11.5px] leading-snug text-down">{t("truncated")}</p> : null}

                {person.facts.length > 0 ? (
                  <details className="mt-3">
                    <summary className="cursor-pointer list-none text-[12px] uppercase tracking-[0.14em] text-muted">
                      {t("facts.heading", { count: person.facts.length })}
                    </summary>
                    <ul className="mt-2 flex flex-col gap-1">
                      {person.facts.map((fact, index) => (
                        <li
                          key={`${fact.source}-${fact.day}-${index}`}
                          className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 rounded-[10px] border border-hairline bg-bg px-3 py-1.5"
                        >
                          <span className="shrink-0 text-[11.5px] text-muted num">{fact.day}</span>
                          <span className="shrink-0 text-[11.5px] text-muted">{t(`source.${fact.source}` as never)}</span>
                          <span className="min-w-0 flex-1 break-words text-[12px]">
                            {fact.source === "manual" ? (fact.note ?? "") : fact.label}
                          </span>
                          {fact.minutes !== null ? (
                            <span className="shrink-0 text-[12px] num">{hoursOf(fact.minutes)}</span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}

                {/* Форма отметки — под раскрытием: у предприятия с десятью договорами десять
                    раскрытых форм съели бы экран телефона целиком. */}
                {canWrite ? (
                  <details className="mt-3">
                    <summary className="cursor-pointer list-none text-[12px] uppercase tracking-[0.14em] text-muted">
                      {t("entry.heading")}
                    </summary>
                    <WorkEntryForm
                      companyId={company.id}
                      userId={person.userId}
                      month={month}
                      days={dayList}
                      existing={existing}
                    />
                  </details>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
