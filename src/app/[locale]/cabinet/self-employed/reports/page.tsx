import Link from "next/link";
import { notFound } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { readSelfEmployedAccount, readSelfEmployedReport, type MoneyByCurrency } from "@/lib/self-employed/read";
import { REPORT_RANGES, resolvePeriod } from "@/lib/reports/period";
import { intlLocale } from "@/lib/locales";
import { ADMIN_BUTTON, ADMIN_PILL, adminChoiceLook } from "@/lib/admin-ui";
import { CARD_PANEL } from "@/lib/company-card-ui";

export const dynamic = "force-dynamic";

/**
 * Доходы и расходы самозанятого за период (слайс HM, ТЗ «Отчёты: доходы и расходы за
 * период, налоги, выгрузка для консультанта»).
 *
 * **Валюты не складываются** (CK, CL, EI): строки идут по валютам раздельно, итога поверх
 * них нет вовсе, а документ в другой валюте учёта назван числом (правило BK).
 *
 * **Сутки — в UTC, и это сказано строкой:** точек у физлица нет, пояса взять неоткуда
 * (прецедент CL о предприятии с точками в разных поясах).
 */
export default async function SelfEmployedReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  const query = await searchParams;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/self-employed/reports");
  const t = await getTranslations("selfEmployed");
  const tc = await getTranslations("cabinet");

  const account = await readSelfEmployedAccount(user.id);
  if (!account || account.disabledAt) notFound();

  const one = (key: string) => (Array.isArray(query[key]) ? query[key]?.[0] : query[key]) ?? null;
  const period = resolvePeriod({ range: one("range"), from: one("from"), to: one("to"), tz: "UTC" });
  const report = await readSelfEmployedReport({
    accountId: account.id,
    currency: account.currency,
    from: period.fromDay,
    to: period.toDay,
  });

  const money = (value: number, currency: string) =>
    new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency }).format(value);

  const base = `/${locale}/cabinet/self-employed/reports`;
  const exportHref = (kind: string) =>
    `/api/self-employed/export?kind=${kind}&range=custom&from=${period.fromDay}&to=${period.toDay}`;

  const moneyList = (rows: MoneyByCurrency[]) =>
    rows.length === 0 ? (
      <span className="text-muted">—</span>
    ) : (
      rows.map((row) => (
        <span key={row.currency} className="num me-3 inline-block">
          {money(row.amount, row.currency)}
        </span>
      ))
    );

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={tc("kicker")}
      title={t("reports.title")}
      backLabel={t("nav.back")}
      backHref={`/${locale}/cabinet/self-employed`}
    >
      <div className="mb-4 flex flex-wrap gap-2">
        {REPORT_RANGES.filter((r) => r !== "custom").map((r) => (
          <Link key={r} href={`${base}?range=${r}`} className={`${ADMIN_PILL} ${adminChoiceLook(null, period.range === r).className}`}>
            {t(`range.${r}`)}
          </Link>
        ))}
      </div>
      <p className="num mb-4 text-[12px] text-muted">
        {period.fromDay} — {period.toDay} · {t("reports.utc")}
      </p>

      <section className={`${CARD_PANEL} mb-4 p-4`}>
        <h2 className="mb-2 text-[16px] font-semibold">{t("reports.income")}</h2>
        <p className="mb-1 text-[12.5px] leading-snug text-muted">{t("reports.incomeHint")}</p>
        <div className="text-[15px] font-semibold">{moneyList(report.income)}</div>
        {report.tax.length > 0 ? (
          <p className="mt-2 text-[13px]">
            {t("reports.tax")}: <span className="num">{moneyList(report.tax)}</span>
          </p>
        ) : null}
        {report.invoicedOpen.length > 0 ? (
          <p className="mt-2 text-[13px] text-muted">
            {t("reports.invoicedOpen")}: <span className="num">{moneyList(report.invoicedOpen)}</span>
          </p>
        ) : null}
        {report.cancelled.length > 0 ? (
          <p className="mt-2 text-[13px] text-muted">
            {t("reports.cancelled")}: <span className="num">{moneyList(report.cancelled)}</span>
          </p>
        ) : null}
      </section>

      <section className={`${CARD_PANEL} mb-4 p-4`}>
        <h2 className="mb-2 text-[16px] font-semibold">{t("reports.expenses")}</h2>
        <div className="text-[15px] font-semibold">{moneyList(report.expenses)}</div>
        {report.byCategory.length > 0 ? (
          <ul className="mt-2 space-y-1">
            {report.byCategory.map((group) => (
              <li key={group.category} className="text-[13px]">
                {t(`category.${group.category}`)}: <span className="num">{moneyList(group.rows)}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {report.otherCurrencyDocs > 0 || report.otherCurrencyExpenses > 0 ? (
        <p className="mb-4 text-[12.5px] leading-snug text-muted">
          {t("reports.otherCurrency", {
            currency: account.currency,
            docs: report.otherCurrencyDocs,
            expenses: report.otherCurrencyExpenses,
          })}
        </p>
      ) : null}
      {report.truncated ? <p className="mb-4 text-[12.5px] text-muted">{t("reports.truncated")}</p> : null}

      <div className="flex flex-wrap gap-2">
        <a href={exportHref("docs")} className={ADMIN_BUTTON}>
          {t("reports.exportDocs")}
        </a>
        <a href={exportHref("expenses")} className={ADMIN_BUTTON}>
          {t("reports.exportExpenses")}
        </a>
      </div>
      <p className="mt-3 text-[12.5px] leading-snug text-muted">{t("reports.consultantHint")}</p>
    </CabinetSectionShell>
  );
}
