import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById } from "@/lib/business";
import { countPolicyPassports, readPolicyRows } from "@/lib/policies/read";
import { PolicyManager, type PolicyListRow } from "@/components/policies/manager";
import { CabinetBackButton } from "@/components/cabinet/back-button";

export const dynamic = "force-dynamic";

/**
 * Шаблоны политик паспорта (ТЗ WPP 19.2–19.3, слайс ES).
 *
 * Только владельцу: политика ставит пределы носителю `pricing: EDIT`, и правь её он сам
 * — поднял бы себе потолок (запрет `self_grant`, слайс AS). Это то же правило, которым
 * владельцу оставлены команда, KYB, ключи API (CL) и приём платежей (CP).
 */
export default async function CompanyPoliciesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ new?: string }>;
}) {
  const { locale, id } = await params;
  const sp = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetPolicies");
  const { userId, company, role } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (role !== "OWNER") notFound();

  const [rows, counts] = await Promise.all([readPolicyRows(company.id), countPolicyPassports(company.id)]);
  const list: PolicyListRow[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    settings: r.settings,
    version: r.version,
    isDefault: r.isDefault,
    categories: r.categories,
    archived: r.archivedAt !== null,
    passports: counts[r.id] ?? 0,
  }));

  return (
    <main className="max-w-[900px] mx-auto px-4 md:px-12 py-10">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="text-xs text-muted mb-6">
        <Link href={`/${locale}/cabinet/companies/${company.id}`} className="hover:text-foreground">
          {company.displayName}
        </Link>
        <span className="mx-2">/</span>
        <span>{t("title")}</span>
      </nav>

      <header className="mb-6">
        <h1 className="text-[28px] font-bold tracking-[-0.02em] mb-1">{t("title")}</h1>
        <p className="text-muted text-sm">{t("subtitle")}</p>
      </header>

      {/* Что политика делает и чего она не делает — словами, а не умолчанием: пустой
          перечень настроек читался бы как «мы это умеем» (правило BI). */}
      <p className="mb-4 rounded-md border border-hairline p-3 text-[13px]">{t("whatItDoes")}</p>
      <p className="mb-8 text-[12px] text-muted">{t("whatItDoesNot")}</p>

      <PolicyManager companyId={company.id} rows={list} openNew={sp.new === "1"} />

      <p className="mt-10 text-[11px] text-muted">{t("journalNote")}</p>
    </main>
  );
}
