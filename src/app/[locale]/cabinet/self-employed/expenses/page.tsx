import { notFound } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { SelfEmployedExpenses, ExportLink, type ExpenseRow } from "@/components/self-employed/expenses";
import { readSelfEmployedAccount, readSelfEmployedExpenses } from "@/lib/self-employed/read";
import { prisma } from "@/lib/prisma";
import { intlLocale } from "@/lib/locales";
import { CARD_PANEL } from "@/lib/company-card-ui";

export const dynamic = "force-dynamic";

/**
 * Расходы самозанятого (слайс HM). Раздела нет вовсе, пока бухгалтерия не включена: экран
 * без строки показал бы форму, которую дверь всё равно отвергает (правило BI).
 */
export default async function SelfEmployedExpensesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/self-employed/expenses");
  const t = await getTranslations("selfEmployed");
  const tc = await getTranslations("cabinet");

  const account = await readSelfEmployedAccount(user.id);
  if (!account || account.disabledAt) notFound();

  const [rows, orders] = await Promise.all([
    readSelfEmployedExpenses({ accountId: account.id }),
    prisma.serviceOrder.findMany({
      where: { specialistUserId: user.id, companyId: null },
      orderBy: { createdAt: "desc" },
      take: 40,
      select: { id: true, number: true, title: true },
    }),
  ]);

  const money = (value: number, currency: string) =>
    new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency }).format(value);

  const view: ExpenseRow[] = rows.map((row) => ({
    id: row.id,
    day: row.day,
    category: row.category,
    amountLabel: money(row.amount, row.currency),
    note: row.note,
    orderNumber: row.orderNumber,
    photoUrl: row.photoUrl,
  }));

  const today = new Date().toISOString().slice(0, 10);

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={tc("kicker")}
      title={t("expenses.title")}
      backLabel={t("nav.back")}
      backHref={`/${locale}/cabinet/self-employed`}
    >
      <section className={`${CARD_PANEL} p-4`}>
        <SelfEmployedExpenses rows={view} orders={orders} defaultCurrency={account.currency} today={today} />
        <div className="mt-4">
          <ExportLink href="/api/self-employed/export?kind=expenses&range=month" label={t("expenses.export")} />
        </div>
      </section>
    </CabinetSectionShell>
  );
}
