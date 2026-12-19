import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canEditSection, canSeeSection } from "@/lib/business";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { BrandQrManager } from "@/components/brand-qr/manager";
import { brandQrOf } from "@/lib/brand-qr";

export const dynamic = "force-dynamic";

/**
 * Фирменный QR предприятия (слайс HD, ТЗ «Фирменный QR-код с логотипом»).
 *
 * Смотрит тот, кому открыт раздел маркетинга; правит — у кого `promos: EDIT`:
 * наклейки и плакаты делает маркетолог, и своего раздела прав слайс не заводит.
 */
export default async function BrandQrPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetBrandQr");
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "promos")) notFound();
  const editable = canEditSection(permissions, "promos");
  const brand = brandQrOf(company);

  return (
    <main className="max-w-[900px] mx-auto px-4 md:px-12 py-10">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <h1 className="text-[22px] font-semibold">{t("title")}</h1>
      <p className="text-[13px] text-muted mt-1 mb-6">{t("subtitle")}</p>

      <BrandQrManager
        companyId={company.id}
        locale={locale}
        editable={editable}
        brand={brand}
        companyLogoUrl={company.logoUrl ?? null}
        ownLogoUrl={company.qrLogoUrl ?? null}
        displayName={company.displayName}
        sample={`${(process.env.PUBLIC_ORIGIN ?? "https://trientes.org").replace(/\/+$/, "")}/${locale}/companies/${company.id}`}
      />
    </main>
  );
}
