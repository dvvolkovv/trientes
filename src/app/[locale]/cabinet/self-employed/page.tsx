import Link from "next/link";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { SelfEmployedAccountForm } from "@/components/self-employed/account-form";
import { SelfEmployedWorks, type WorkRow } from "@/components/self-employed/works-list";
import { readSelfEmployedAccount, readSelfEmployedWorks } from "@/lib/self-employed/read";
import { prisma } from "@/lib/prisma";
import { intlLocale } from "@/lib/locales";
import { ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { CARD_PANEL } from "@/lib/company-card-ui";

export const dynamic = "force-dynamic";

/**
 * Личная бухгалтерия самозанятого (слайс HM, ТЗ «Бухгалтерия для самозанятых без
 * компании»).
 *
 * Один экран на настройку, работы и бумаги: своей страницы «документы» не заводим —
 * документ принадлежит заказу, и второй список тех же бумаг разошёлся бы с первым
 * (правило BW). Расходы и отчёт живут соседними страницами: там свои формы и свой период.
 *
 * **Заказ от имени предприятия в список не идёт вовсе** (ТЗ дословно): по нему бумаги
 * выписывает предприятие своей кассой.
 */
export default async function SelfEmployedPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/self-employed");
  const t = await getTranslations("selfEmployed");
  const tc = await getTranslations("cabinet");

  const account = await readSelfEmployedAccount(user.id);
  const active = Boolean(account && !account.disabledAt);

  // Страну подсказываем из личного профиля (GD), а не выдумываем: это его же заявление.
  const profile = await prisma.personProfile.findUnique({
    where: { userId: user.id },
    select: { countryCode: true },
  });

  const dateFmt = new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeZone: "UTC" });
  const money = (value: number, currency: string) =>
    new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency }).format(value);

  let works: WorkRow[] = [];
  if (account && active) {
    const rows = await readSelfEmployedWorks({ accountId: account.id, userId: user.id });
    works = rows.map((row) => ({
      orderId: row.orderId,
      number: row.number,
      title: row.title,
      customerUsername: row.customerUsername,
      totalLabel: row.signedTotal !== null && row.currency ? money(row.signedTotal, row.currency) : null,
      docs: row.docs.map((doc) => ({
        id: doc.id,
        kind: doc.kind,
        number: doc.number,
        currency: doc.currency,
        total: doc.total,
        taxPercent: doc.taxPercent,
        taxTotal: doc.taxTotal,
        payMethod: doc.payMethod,
        payCoin: doc.payCoin,
        payAmount: doc.payAmount,
        payRate: doc.payRate,
        payTxHash: doc.payTxHash,
        issuedAt: dateFmt.format(doc.issuedAt),
        cancelledAt: doc.cancelledAt ? dateFmt.format(doc.cancelledAt) : null,
        cancelReason: doc.cancelReason,
      })),
      invoiceBlocker: row.invoiceBlocker,
      receiptBlocker: row.receiptBlocker,
    }));
  }

  return (
    <CabinetSectionShell locale={locale} kicker={tc("kicker")} title={t("title")} backLabel={tc("hub.back")}>
      <p className="mb-4 text-[13px] leading-snug text-muted">{t("intro")}</p>

      <section className={`${CARD_PANEL} mb-6 p-4`}>
        <h2 className="mb-1 text-[16px] font-semibold">{t("setup.title")}</h2>
        <p className="mb-3 text-[12.5px] leading-snug text-muted">{t("setup.kycHint")}</p>
        <SelfEmployedAccountForm
          current={account && !account.disabledAt ? account : null}
          suggestedCurrency="EUR"
          suggestedCountry={profile?.countryCode ?? null}
        />
      </section>

      {active ? (
        <>
          <div className="mb-6 flex flex-wrap gap-2">
            <Link href={`/${locale}/cabinet/self-employed/expenses`} className={ADMIN_BUTTON_SECONDARY}>
              {t("nav.expenses")}
            </Link>
            <Link href={`/${locale}/cabinet/self-employed/reports`} className={ADMIN_BUTTON_SECONDARY}>
              {t("nav.reports")}
            </Link>
          </div>

          <section className={`${CARD_PANEL} p-4`}>
            <h2 className="mb-1 text-[16px] font-semibold">{t("works.title")}</h2>
            <p className="mb-3 text-[12.5px] leading-snug text-muted">{t("works.hint")}</p>
            <SelfEmployedWorks locale={locale} rows={works} />
          </section>
        </>
      ) : (
        <p className="text-[13px] leading-snug text-muted">{t("setup.offHint")}</p>
      )}
    </CabinetSectionShell>
  );
}
