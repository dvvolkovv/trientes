import { redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireOwner } from "@/lib/authz/guard";
import { AdminNav } from "@/components/admin/nav";
import { CountryProfiles, type ProfileRow } from "@/components/admin/country-profiles";
import { prisma } from "@/lib/prisma";
import { ADMIN_BUTTON_SECONDARY, ADMIN_COLUMN } from "@/lib/admin-ui";
import Link from "next/link";
import { readTaxRates } from "@/lib/tax/country-tax";

export const dynamic = "force-dynamic";

/**
 * Страновые профили (ТЗ WPP 17, слайс EP). Экран владельца: правка меняет требования к
 * продавцам во всех паспортах сразу — управление системой, а не работа по заявке (AS).
 */
export default async function AdminCountryProfilesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!(await requireOwner()).ok) redirect(`/${locale}/admin`);

  const t = await getTranslations("admin.countryProfiles");
  const tk = await getTranslations("common");
  const tb = await getTranslations("admin.booksPacks");
  const rows = await prisma.countryProfile.findMany({ orderBy: { country: "asc" } });

  const data: ProfileRow[] = rows.map((r) => ({
    country: r.country,
    active: r.active,
    requiredMarks: r.requiredMarks,
    requiredLanguages: r.requiredLanguages,
    requiresHsCode: r.requiresHsCode,
    requiresOrigin: r.requiresOrigin,
    minReturnDays: r.minReturnDays,
    minWarrantyMonths: r.minWarrantyMonths,
    unitSystem: r.unitSystem,
    cryptoRestricted: r.cryptoRestricted,
    note: r.note,
    reviewedOn: r.reviewedOn ? r.reviewedOn.toISOString() : null,
    reviewedNote: r.reviewedNote,
    rulesChangedAt: r.rulesChangedAt ? r.rulesChangedAt.toISOString() : null,
    tasksSweptAt: r.tasksSweptAt ? r.tasksSweptAt.toISOString() : null,
    taxRates: readTaxRates(r.taxRates),
    taxRegimeSuggested: r.taxRegimeSuggested,
    taxCurrency: r.taxCurrency,
    smallBusinessLimit: r.smallBusinessLimit,
    smallBusinessNote: r.smallBusinessNote,
    ossLimit: r.ossLimit,
    cashRegisterLimit: r.cashRegisterLimit,
    bookkeeping: r.bookkeeping,
    bookkeepingLimit: r.bookkeepingLimit,
    vatFiling: r.vatFiling,
    filingNote: r.filingNote,
    receiptFields: r.receiptFields,
    taxReviewedOn: r.taxReviewedOn ? r.taxReviewedOn.toISOString() : null,
    taxReviewedNote: r.taxReviewedNote,
  }));

  return (
    <>
      <AdminNav locale={locale} active="countryProfiles" />
      <div className={ADMIN_COLUMN}>
        <header className="mb-8">
          <div className="num text-[11px] uppercase tracking-[0.3em] text-muted mb-3">{tk("kicker.admin")}</div>
          <h1 className="text-[36px] md:text-[44px] font-bold tracking-[-0.03em] mb-2">{t("title")}</h1>
          <p className="text-muted">{t("subtitle")}</p>
          <p className="mt-4"><Link className={ADMIN_BUTTON_SECONDARY} href={`/${locale}/admin/country-profiles/books`}>{tb("link")}</Link></p>
        </header>
        <CountryProfiles rows={data} locale={locale} />
      </div>
    </>
  );
}
