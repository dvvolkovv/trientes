import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canEditSection, canSeeSection } from "@/lib/business";
import { reportTimezone } from "@/lib/reports/read";
import { REPORT_RANGES, resolvePeriod, type ReportRange } from "@/lib/reports/period";
import {
  readAccountingCurrency,
  readCompanyDatevSettings,
  readCompanyLedgerExportSettings,
  readJournal,
  readSaftCompany,
} from "@/lib/accounting/read";
import { saftBlock } from "@/lib/accounting/saft";
import { SaftPanel } from "@/components/accounting/saft-panel";
import { LEDGER_EXPORT_TARGETS, ledgerExportBlock, usedAccountsIn } from "@/lib/accounting/ledger-export";
import { LedgerExportPanel } from "@/components/accounting/ledger-export-panel";
import { datevBlock, usedAccounts } from "@/lib/accounting/datev";
import { DatevPanel } from "@/components/accounting/datev-panel";
import { readCountryTaxView } from "@/lib/tax/company-tax-read";
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";
import { accountingEnabled } from "@/lib/accounting/gate";
import { ReportPeriodForm } from "@/components/reports/period-form";
import { AccountingCurrencyPanel } from "@/components/accounting/currency-panel";
import { BooksPanel } from "@/components/accounting/books-panel";
import { AccountingPeriodPanel } from "@/components/accounting/period-panel";
import { readPeriods } from "@/lib/accounting/periods-read";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { DirArrow } from "@/components/dir-arrow";
import { ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Бухгалтерия предприятия (слайс HJ, ТЗ «Админка „Бухгалтерия“»): первичные документы и
 * журнал проводок за период, валюта учёта и выгрузка для налогового консультанта.
 *
 * **Проводки — производная от фактов, а не таблица** (разбор спеки, раздел 2): у каждого
 * числа один автор, и своя таблица проводок разошлась бы с чеком в день его отмены.
 * Отсюда и то, чего тут нет: закрытия периода и ручной проводки — обе требуют хранимой
 * строки, которую нельзя пересчитать.
 *
 * «Отчёты», «Криптоучёт» и налоговый раздел карточки остаются на местах: раздел **ведёт**
 * в них строками-указателями, а не повторяет (правило BW, приём BM и GT).
 */
export default async function CompanyAccountingPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, id } = await params;
  const query = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetAccounting");
  const { userId, company, permissions, pointScope } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  // Смотрит журнал тот, у кого есть `reports` (HJ) **или** `tax` (HO): у налогового
  // консультанта по ТЗ «вся бухгалтерия — просмотр и выгрузка», и шаблон его роли несёт
  // оба права; но держать экран на одном `reports` значило бы, что носитель только
  // налоговых настроек не видит того, что он закрывает.
  if (!canSeeSection(permissions, "reports") && !canSeeSection(permissions, "tax")) notFound();

  // Модуль выключен — раздела нет вовсе (слайс GS, критерий приёмки 1 ТЗ).
  if (!accountingEnabled(company)) notFound();

  const canExport = canEditSection(permissions, "reports");
  // Валюта учёта и закрытие периода — право `tax` (слайс HO), выгрузка — `reports` (CL).
  const canTax = canEditSection(permissions, "tax");
  const one = (key: string) => (Array.isArray(query[key]) ? query[key]?.[0] : query[key]) ?? null;

  const { tz, mixed } = await reportTimezone(company.id);
  const period = resolvePeriod({ range: one("range"), from: one("from"), to: one("to"), tz });
  const accountingCurrency = await readAccountingCurrency(company.id);
  const [journal, taxView, periods, datevSettings, ledgerExport, saftCompany] = await Promise.all([
    readJournal(company.id, {
      from: period.from,
      to: period.to,
      scope: pointScope,
      accountingCurrency,
    }),
    readCountryTaxView(company.countryCode, company.activities),
    readPeriods(company.id, tz),
    readCompanyDatevSettings(company.id),
    readCompanyLedgerExportSettings(company.id),
    readSaftCompany(company.id),
  ]);
  const datev = datevBlock({
    settings: datevSettings,
    accountingCurrency,
    journal,
    fromDay: period.fromDay,
    toDay: period.toDay,
  });

  const money = (value: number, currency: string) =>
    new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency }).format(value);
  const when = (at: Date) =>
    new Intl.DateTimeFormat(intlLocale(locale), {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: tz,
    }).format(at);

  // Месяц словом на языке страницы: короткая запись `11.2026` читается по-разному в
  // разных языках, а месяц словом — одинаково (решение GK о датах).
  const monthLabel = (month: string) =>
    new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric", timeZone: "UTC" }).format(
      new Date(`${month}-01T00:00:00Z`),
    );

  const base = `/${locale}/cabinet/companies/${company.id}`;
  const exportHref = `/api/company-accounting/${company.id}/export?range=custom&from=${period.fromDay}&to=${period.toDay}`;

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

      <ReportPeriodForm
        basePath={`${base}/accounting`}
        range={period.range}
        fromDay={period.fromDay}
        toDay={period.toDay}
        labels={{
          ranges: Object.fromEntries(REPORT_RANGES.map((r) => [r, t(`range.${r}` as never)])) as Record<
            ReportRange,
            string
          >,
          from: t("fromLabel"),
          to: t("toLabel"),
          apply: t("apply"),
        }}
      />

      <p className="mt-3 text-[12px] leading-snug text-muted">
        {t("timezoneNote", { tz })}
        {mixed ? ` ${t("timezoneMixed")}` : ""}
      </p>

      {journal.truncated ? (
        <p className="mt-3 rounded-[12px] border border-down/40 bg-card p-3 text-[12.5px] leading-snug text-down">
          {t("truncated")}
        </p>
      ) : null}

      <BooksPanel
        companyId={company.id}
        locale={locale}
        connectedAt={company.booksConnectedAt ? when(company.booksConnectedAt) : null}
        canConnect={canTax}
        canEnter
        hasCurrency={!!accountingCurrency}
        reason={one("books")}
      />

      <AccountingCurrencyPanel
        companyId={company.id}
        current={accountingCurrency}
        currencies={OFFER_CURRENCIES}
        suggestion={taxView?.currency ?? null}
        canWrite={canTax}
      />

      <AccountingPeriodPanel
        companyId={company.id}
        rows={periods.rows}
        closable={periods.closable}
        currentMonth={periods.currentMonth}
        canWrite={canTax}
        monthLabels={Object.fromEntries(
          [...periods.closable, periods.currentMonth, ...periods.rows.map((r) => r.month)].map((m) => [
            m,
            monthLabel(m),
          ]),
        )}
        closedAtText={Object.fromEntries(periods.rows.map((r) => [r.month, when(r.closedAt)]))}
        reopenedAtText={Object.fromEntries(
          periods.rows.filter((r) => r.reopenedAt).map((r) => [r.month, when(r.reopenedAt as Date)]),
        )}
        snapshotText={Object.fromEntries(
          periods.rows
            .filter((r) => r.snapshot && r.snapshot.accounts.length > 0)
            .map((r) => [
              r.month,
              t("period.snapshot", {
                docs: r.snapshot?.docs ?? 0,
                sum: money(
                  (r.snapshot?.accounts ?? []).reduce((acc, a) => acc + a.debit, 0),
                  r.snapshot?.currency ?? "EUR",
                ),
              }),
            ]),
        )}
      />

      <section className="mt-7">
        <h2 className="mb-2 text-[12px] uppercase tracking-[0.2em] text-muted">{t("totals.heading")}</h2>
        {journal.totals === null ? (
          <p className="rounded-[12px] border border-hairline bg-card p-3 text-[12.5px] leading-snug text-muted">
            {t("totals.noCurrency")}
          </p>
        ) : journal.totals.length === 0 ? (
          <p className="rounded-[12px] border border-hairline bg-card p-3 text-[12.5px] leading-snug text-muted">
            {t("totals.empty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {journal.totals.map((row) => (
              <li
                key={row.account}
                className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 rounded-[10px] border border-hairline bg-card px-3 py-2"
              >
                <span className="min-w-0 flex-1 text-[12.5px]">{t(`account.${row.account}` as never)}</span>
                {/* Нулевую сторону не печатаем: «кредит 0,00 €» читался бы как измеренный
                    ноль, а это просто счёт, по которому кредита не было (правило BD). */}
                {row.debit !== 0 ? (
                  <span className="shrink-0 text-[12.5px] num">
                    {t("totals.debit", { value: money(row.debit, journal.currency as string) })}
                  </span>
                ) : null}
                {row.credit !== 0 ? (
                  <span className="shrink-0 text-[12.5px] num text-muted">
                    {t("totals.credit", { value: money(row.credit, journal.currency as string) })}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {/* Покрытие названо числами: журнал по части документов — не журнал по всем,
            и молчание читалось бы как полная картина (правило BK). */}
        <ul className="mt-2 space-y-1 text-[11.5px] leading-snug text-muted">
          {journal.otherCurrencyDocs > 0 ? <li>{t("gap.otherCurrency", { count: journal.otherCurrencyDocs })}</li> : null}
          {journal.costUnknownDocs > 0 ? <li>{t("gap.costUnknown", { count: journal.costUnknownDocs })}</li> : null}
          {journal.fiatUnknownOps > 0 ? <li>{t("gap.fiatUnknown", { count: journal.fiatUnknownOps })}</li> : null}
          {journal.transferDocs > 0 ? <li>{t("gap.transfers", { count: journal.transferDocs })}</li> : null}
          <li>{t("gap.cashback")}</li>
        </ul>
      </section>

      <section className="mt-9">
        <h2 className="mb-2 text-[12px] uppercase tracking-[0.2em] text-muted">{t("docs.heading")}</h2>
        <p className="mb-3 text-[12.5px] leading-snug text-muted">{t("docs.hint")}</p>
        {journal.docs.length === 0 ? (
          <p className="text-[13px] text-muted">{t("docs.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {journal.docs.map((doc) => (
              <li key={doc.id} className="rounded-[12px] border border-hairline bg-card p-3">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="text-[12.5px] font-semibold">{t(`docKind.${doc.kind}` as never)}</span>
                  <span className="text-[11.5px] text-muted num">{doc.number}</span>
                  <span className="text-[11.5px] text-muted num">{when(doc.at)}</span>
                  {doc.amount !== null && doc.currency ? (
                    <span className="ms-auto text-[13px] font-semibold num">{money(doc.amount, doc.currency)}</span>
                  ) : null}
                </div>

                {doc.party || doc.ref.productName ? (
                  <p className="mt-1 break-words text-[12px] text-muted">
                    {[doc.party, doc.ref.productName].filter(Boolean).join(" · ")}
                  </p>
                ) : null}

                {doc.postings.length > 0 ? (
                  <ul className="mt-2 space-y-1">
                    {doc.postings.map((posting, index) => (
                      <li key={index} className="flex flex-wrap items-baseline gap-x-2 text-[12px]">
                        <span className="num">
                          {t("posting.line", {
                            debit: t(`account.${posting.debit}` as never),
                            credit: t(`account.${posting.credit}` as never),
                          })}
                        </span>
                        <span className="num font-medium">{money(posting.amount, posting.currency)}</span>
                        <span className="text-[11.5px] text-muted">{t(`reason.${posting.reason}` as never)}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}

                {doc.gaps.length > 0 ? (
                  <ul className="mt-2 space-y-1 text-[11.5px] leading-snug text-muted">
                    {doc.gaps.map((gap) => (
                      <li key={gap}>{t(`gapDoc.${gap}` as never)}</li>
                    ))}
                  </ul>
                ) : null}

                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px]">
                  {doc.ref.saleId ? (
                    <Link className="text-accent hover:underline" href={`${base}/sales/${doc.ref.saleId}`}>
                      {t("link.sale", { number: doc.ref.saleNumber ?? "" })}
                    </Link>
                  ) : null}
                  {doc.ref.movementId ? (
                    <Link className="text-accent hover:underline" href={`${base}/warehouses`}>
                      {t("link.warehouses")}
                    </Link>
                  ) : null}
                  {doc.ref.cryptoOpId ? (
                    <Link className="text-accent hover:underline" href={`${base}/crypto`}>
                      {t("link.crypto")}
                    </Link>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-9">
        <h2 className="mb-2 text-[12px] uppercase tracking-[0.2em] text-muted">{t("export.heading")}</h2>
        <p className="mb-3 text-[12.5px] leading-snug text-muted">{t("export.hint")}</p>
        {canExport ? (
          <a className={ADMIN_BUTTON_SECONDARY} href={exportHref}>
            {t("export.journal")}
          </a>
        ) : (
          <p className="rounded-[12px] border border-hairline bg-card p-3 text-[12.5px] leading-snug text-muted">
            {t("export.forbidden")}
          </p>
        )}
        <DatevPanel
          companyId={company.id}
          settings={datevSettings}
          canWrite={canTax}
          canExport={canExport}
          block={datev}
          used={usedAccounts(journal)}
          exportHref={`${exportHref}&format=datev`}
        />
        {LEDGER_EXPORT_TARGETS.map((target) => (
          <LedgerExportPanel
            key={target}
            companyId={company.id}
            target={target}
            settings={ledgerExport[target] ?? null}
            canWrite={canTax}
            canExport={canExport}
            block={ledgerExportBlock({ settings: ledgerExport[target], accountingCurrency, journal })}
            used={usedAccountsIn(journal, accountingCurrency)}
            exportHref={`${exportHref}&format=${target}`}
          />
        ))}
        <SaftPanel
          block={saftBlock({ company: saftCompany, accountingCurrency, journal })}
          canExport={canExport}
          exportHref={`${exportHref}&format=saft`}
          editHref={`${base}?edit=1`}
        />
      </section>

      <section className="mt-9">
        <h2 className="mb-2 text-[12px] uppercase tracking-[0.2em] text-muted">{t("elsewhere.heading")}</h2>
        <ul className="flex flex-col gap-2">
          {[
            { href: `${base}/reports`, key: "reports" },
            { href: `${base}/crypto`, key: "crypto" },
            { href: `${base}?edit=1#tax`, key: "tax" },
            { href: `${base}/warehouses`, key: "warehouses" },
          ].map((row) => (
            <li key={row.key}>
              <Link
                href={row.href}
                className="flex min-h-11 items-center justify-between gap-3 rounded-[12px] border border-hairline bg-card px-3 py-2 text-[12.5px] hover:border-accent"
              >
                <span>{t(`elsewhere.${row.key}` as never)}</span>
                <DirArrow className="text-muted" />
              </Link>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[11.5px] leading-snug text-muted">{t("elsewhere.note")}</p>
      </section>
    </main>
  );
}
