import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { getViewerCompanyById, canEditSection, canManageMembers, canSeeSection } from "@/lib/business";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { ContractActions } from "@/components/employment/contract-actions";
import { readContract } from "@/lib/employment/read";
import { contractDay } from "@/lib/employment/day";
import { timesheetEnabled } from "@/lib/hr/gate";
import { readCompanyTimesheet } from "@/lib/hr/read";
import { resolveMonth, shiftMonth, splitMinutes } from "@/lib/hr/timesheet";
import { reportTimezone } from "@/lib/reports/read";
import { zonedDayKey } from "@/lib/reports/period";
import { intlLocale } from "@/lib/locales";
import { DirArrow } from "@/components/dir-arrow";

export const dynamic = "force-dynamic";

/**
 * Сам договор — **один документ, один адрес** (правило CV). Открыт обеим сторонам: самому
 * человеку и носителю `hiring: VIEW` его предприятия. PDF нет (решение HC): страница
 * свёрстана под печать, и об этом сказано словами.
 */
export default async function ContractPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, id } = await params;
  const query = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("employment");
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) redirect(`/${locale}/login?next=/${locale}/cabinet/contracts/${id}`);

  const contract = await readContract(id);
  if (!contract) notFound();

  const isPerson = contract.person.id === userId;
  const { company, role, permissions } = await getViewerCompanyById(contract.company.id);
  const inCompany = Boolean(company) && canSeeSection(permissions, "hiring");
  // Чужой договор читается как несуществующий: знать, кого ещё нанимает предприятие,
  // посторонний не должен (правило DH).
  if (!isPerson && !inCompany) notFound();

  const side: "PERSON" | "COMPANY" = isPerson ? "PERSON" : "COMPANY";

  /**
   * Свой табель за месяц (слайс HL) — здесь, а не на отдельной странице: это дверь, которую
   * человек уже знает, и ставка стоит в этом же документе. Своё начисление он видит: это
   * его деньги. Чужие табели ему не видны ничем.
   */
  const monthView =
    company && timesheetEnabled(company)
      ? await (async () => {
          const { tz } = await reportTimezone(contract.company.id);
          const raw = Array.isArray(query.m) ? query.m[0] : query.m;
          const month = resolveMonth(raw ?? null, zonedDayKey(new Date(), tz));
          const view = await readCompanyTimesheet({
            companyId: contract.company.id,
            month,
            tz,
            mixedTz: false,
            userId: contract.person.id,
          });
          return { month, person: view.people[0] ?? null, tz };
        })()
      : null;
  const monthLabel = monthView
    ? new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric", timeZone: "UTC" }).format(
        new Date(`${monthView.month}-01T00:00:00Z`),
      )
    : "";
  const pending = contract.terminations.find((x) => x.state === "SUBMITTED") ?? null;
  // Принятое заявление ждёт последнего рабочего дня: второго расставания не бывает, и
  // кнопка о нём не рисуется (живой прогон HK).
  const underway = contract.terminations.some((x) => x.state === "ACCEPTED");

  return (
    <main className="max-w-[760px] mx-auto px-4 md:px-12 py-10">
      <div className="mb-4 print:hidden">
        <CabinetBackButton locale={locale} />
      </div>

      <h1 className="text-[22px] font-semibold">{t("number", { number: contract.number })}</h1>
      <p className="text-[13px] text-muted mt-1">
        {contract.company.name} · {t(`kind.${contract.kind}` as "kind.EMPLOYMENT")} ·{" "}
        {t(`state.${contract.state}` as "state.ACTIVE")}
      </p>

      <section className="mt-6 rounded-[16px] border border-hairline p-4">
        <h2 className="text-[15px] font-semibold mb-3">{t("conditions")}</h2>
        <dl className="grid gap-2 text-[13px]">
          <div className="flex flex-col gap-0.5 min-w-0 md:flex-row md:justify-between md:gap-3">
            <dt className="text-muted">{t("positionLabel")}</dt>
            <dd className="font-semibold min-w-0 [overflow-wrap:anywhere] md:text-end">{contract.position}</dd>
          </div>
          <div className="flex flex-col gap-0.5 min-w-0 md:flex-row md:justify-between md:gap-3">
            <dt className="text-muted">{t("personRow")}</dt>
            <dd className="min-w-0 [overflow-wrap:anywhere] md:text-end">
              {contract.person.name
                ? `${contract.person.name}${contract.person.username ? ` · @${contract.person.username}` : ""}`
                : contract.person.username
                  ? `@${contract.person.username}`
                  : "—"}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5 min-w-0 md:flex-row md:justify-between md:gap-3">
            <dt className="text-muted">{t("roleLabel")}</dt>
            <dd className="min-w-0 [overflow-wrap:anywhere] md:text-end">{contract.roleName ?? contract.role}</dd>
          </div>
          {contract.rate ? (
            <div className="flex flex-col gap-0.5 min-w-0 md:flex-row md:justify-between md:gap-3">
              <dt className="text-muted">{t("rateLabel")}</dt>
              <dd className="num min-w-0 [overflow-wrap:anywhere] md:text-end">
                {contract.rate} {contract.currency} / {t(`rateUnit.${contract.rateUnit}` as "rateUnit.MONTH")}
              </dd>
            </div>
          ) : null}
          {contract.hoursPerWeek ? (
            <div className="flex flex-col gap-0.5 min-w-0 md:flex-row md:justify-between md:gap-3">
              <dt className="text-muted">{t("hoursLabel")}</dt>
              <dd className="num min-w-0 [overflow-wrap:anywhere] md:text-end">{contract.hoursPerWeek}</dd>
            </div>
          ) : null}
          {contract.scheduleNote ? (
            <div className="flex flex-col gap-0.5 min-w-0 md:flex-row md:justify-between md:gap-3">
              <dt className="text-muted">{t("scheduleLabel")}</dt>
              <dd className="min-w-0 [overflow-wrap:anywhere] md:text-end">{contract.scheduleNote}</dd>
            </div>
          ) : null}
          <div className="flex flex-col gap-0.5 min-w-0 md:flex-row md:justify-between md:gap-3">
            <dt className="text-muted">{t("startLabel")}</dt>
            <dd className="min-w-0 [overflow-wrap:anywhere] md:text-end">{contractDay(locale, contract.startDate)}</dd>
          </div>
          {contract.probationUntil ? (
            <div className="flex flex-col gap-0.5 min-w-0 md:flex-row md:justify-between md:gap-3">
              <dt className="text-muted">{t("probationLabel")}</dt>
              <dd className="min-w-0 [overflow-wrap:anywhere] md:text-end">{contractDay(locale, contract.probationUntil)}</dd>
            </div>
          ) : null}
          <div className="flex flex-col gap-0.5 min-w-0 md:flex-row md:justify-between md:gap-3">
            <dt className="text-muted">{t("noticeLabel")}</dt>
            <dd className="num min-w-0 [overflow-wrap:anywhere] md:text-end">{contract.noticeDays}</dd>
          </div>
        </dl>
        {contract.terms ? <p className="text-[13px] mt-4 whitespace-pre-wrap">{contract.terms}</p> : null}
      </section>

      <section className="mt-4 rounded-[16px] border border-hairline p-4">
        <h2 className="text-[15px] font-semibold mb-2">{t("signatures")}</h2>
        <p className="text-[13px]">
          {contract.signedByPersonAt ? t("signedPerson", { date: contractDay(locale, contract.signedByPersonAt) }) : t("notSignedPerson")}
        </p>
        <p className="text-[13px] mt-1">
          {contract.signedByCompanyAt
            ? t("signedCompany", { date: contractDay(locale, contract.signedByCompanyAt), who: contract.signedByCompany ?? "—" })
            : t("notSignedCompany")}
        </p>
        <p className="text-[12px] text-muted mt-2">{t("noPdf")}</p>
      </section>

      {contract.terminations.length > 0 ? (
        <section className="mt-4 rounded-[16px] border border-hairline p-4">
          <h2 className="text-[15px] font-semibold mb-2">{t("terminationTitle")}</h2>
          <ul className="grid gap-3">
            {contract.terminations.map((x) => (
              <li key={x.id} className="text-[13px]">
                <p className="font-semibold">
                  {x.initiator === "PERSON" ? t("terminationByPerson") : t("terminationByCompany")} ·{" "}
                  {t(`terminationState.${x.state}` as "terminationState.SUBMITTED")}
                </p>
                <p className="text-muted mt-1">
                  {t("submittedAt", { date: contractDay(locale, x.submittedAt) })} ·{" "}
                  {x.reasonKey === "other" ? t("reasonOther") : t(`reason.${x.reasonKey}` as "reason.own_wish")}
                </p>
                <p className="text-muted">{t("requestedLastDay", { date: contractDay(locale, x.requestedLastDay) })}</p>
                {x.agreedLastDay ? <p className="text-muted">{t("agreedLastDay", { date: contractDay(locale, x.agreedLastDay) })}</p> : null}
                {x.comment ? <p className="mt-1 whitespace-pre-wrap">{x.comment}</p> : null}
              </li>
            ))}
          </ul>
          <p className="text-[12px] text-muted mt-3">{t("accessNote")}</p>
        </section>
      ) : null}

      {monthView?.person ? (
        <section className="mt-4 rounded-[16px] border border-hairline p-4">
          <h2 className="text-[15px] font-semibold mb-2">{t("timesheet.heading", { month: monthLabel })}</h2>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
            <span>{t("timesheet.days", { count: monthView.person.totals.workDays })}</span>
            <span className="num">
              {t("timesheet.hours", {
                hours: splitMinutes(monthView.person.totals.minutes).hours,
                minutes: splitMinutes(monthView.person.totals.minutes).minutes,
              })}
            </span>
            {monthView.person.accrual.amount !== null && monthView.person.accrual.currency ? (
              <span className="font-semibold num">
                {t("timesheet.accrual", {
                  value: new Intl.NumberFormat(intlLocale(locale), {
                    style: "currency",
                    currency: monthView.person.accrual.currency,
                  }).format(monthView.person.accrual.amount),
                })}
              </span>
            ) : null}
          </div>
          {/* Чего табель не считает — сказано словами, а не умолчано (правило BN). */}
          <p className="text-[12px] text-muted mt-2">{t("timesheet.note")}</p>
          {/* Месяц переключается ссылками, как в табеле предприятия: строка про прошлый
              месяц без двери к нему была бы обещанием (правило BI). */}
          <div className="mt-2 flex flex-wrap gap-2 print:hidden">
            <Link
              href={`/${locale}/cabinet/contracts/${contract.id}?m=${shiftMonth(monthView.month, -1)}`}
              className="text-[12px] underline hover:text-accent"
            >
              <DirArrow back /> {t("timesheet.prevMonth")}
            </Link>
            <Link
              href={`/${locale}/cabinet/contracts/${contract.id}?m=${shiftMonth(monthView.month, 1)}`}
              className="text-[12px] underline hover:text-accent"
            >
              {t("timesheet.nextMonth")} <DirArrow />
            </Link>
          </div>
        </section>
      ) : null}

      <div className="print:hidden">
        <ContractActions
          contractId={contract.id}
          companyId={contract.company.id}
          state={contract.state}
          side={side}
          isOwner={!isPerson && canManageMembers(role)}
          canPrepare={!isPerson && canEditSection(permissions, "hiring")}
          companySigned={Boolean(contract.signedByCompanyAt)}
          pendingTermination={
            pending ? { id: pending.id, initiator: pending.initiator, requestedLastDay: pending.requestedLastDay } : null
          }
          terminationUnderway={underway}
          noticeDays={contract.noticeDays}
        />
      </div>

      {!isPerson ? (
        <p className="mt-6 text-sm print:hidden">
          <Link
            href={`/${locale}/cabinet/companies/${contract.company.id}/staff`}
            className="underline hover:text-accent"
          >
            {t("title")}
          </Link>
        </p>
      ) : null}
    </main>
  );
}
