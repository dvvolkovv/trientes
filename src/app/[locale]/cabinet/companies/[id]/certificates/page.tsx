import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canEditSection, canSeeSection } from "@/lib/business";
import { readCompanyCertificates } from "@/lib/certificates/read";
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";
import { IssueCertificateForm } from "@/components/certificates/issue-form";
import { CancelCertificateButton } from "@/components/certificates/cancel-button";
import { CertificateRowView } from "@/components/certificates/cert-row";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Подарочные сертификаты предприятия (слайс IU). Право — касса (`sales`): продать
 * сертификат и погасить его — работа кассира, своего раздела прав не заводим (BE).
 */
export default async function CompanyCertificatesPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetCertificates");
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "sales")) notFound();
  const canEdit = canEditSection(permissions, "sales");

  const certs = await readCompanyCertificates(company.id);
  const base = `/${locale}/cabinet/companies/${company.id}`;
  const liability = new Map<string, number>();
  for (const c of certs) {
    if (c.state !== "active") continue;
    liability.set(c.currency, Math.round(((liability.get(c.currency) ?? 0) + c.balance) * 100) / 100);
  }
  const fmt = (v: number, cur: string) =>
    new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency: cur }).format(v);

  return (
    <main className="mx-auto max-w-[900px] px-4 py-10 md:px-12">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="mb-6 text-xs text-muted">
        <Link href={base} className="hover:text-foreground">
          {company.displayName}
        </Link>
        <span className="mx-2">/</span>
        <span>{t("title")}</span>
      </nav>
      <header className="mb-6">
        <h1 className="mb-1 text-[28px] font-bold tracking-[-0.02em]">{t("title")}</h1>
        <p className="text-sm text-muted">{t("subtitle")}</p>
      </header>

      {liability.size > 0 ? (
        <p className="mb-6 rounded-[14px] border border-hairline bg-card p-4 text-[13px] leading-snug">
          {t("liability", { amounts: [...liability.entries()].map(([cur, v]) => fmt(v, cur)).join(" · ") })}
        </p>
      ) : null}

      {canEdit ? (
        <div className="mb-8">
          <IssueCertificateForm
            companyId={company.id}
            locale={locale}
            currencies={OFFER_CURRENCIES}
            defaultCurrency="EUR"
          />
        </div>
      ) : (
        <p className="mb-6 text-[12.5px] text-muted">{t("viewOnly")}</p>
      )}

      {certs.length === 0 ? (
        <p className="text-sm text-muted">{t("empty")}</p>
      ) : (
        <ul className="space-y-3">
          {certs.map((c) => (
            <CertificateRowView key={c.id} cert={c} locale={locale} title={t("row.title", { number: c.number })} showIssuedTo>
              {canEdit && c.state === "active" ? (
                <CancelCertificateButton companyId={company.id} certificateId={c.id} />
              ) : null}
            </CertificateRowView>
          ))}
        </ul>
      )}
      <p className="mt-6 text-[11.5px] leading-snug text-muted">{t("accountingNote")}</p>
    </main>
  );
}
