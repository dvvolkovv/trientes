import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canEditSection, canSeeSection } from "@/lib/business";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { TermsManager } from "@/components/terms/manager";
import {
  draftDiffers,
  draftFromCompany,
  readCurrentTerms,
  readLegalMinimum,
  readTermsHistory,
} from "@/lib/terms/read";

export const dynamic = "force-dynamic";

/**
 * Правила продажи предприятия (слайс HC, ТЗ «Правила продажи»).
 *
 * Смотрит тот, кому открыт раздел карточки; правит — у кого `card: EDIT`: это не
 * получатель денег (CP), а свойство документа предприятия (решение DR).
 */
export default async function CompanyTermsPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetTerms");
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "card")) notFound();
  const editable = canEditSection(permissions, "card");

  const [current, history, minimum] = await Promise.all([
    readCurrentTerms(company.id),
    readTermsHistory(company.id),
    readLegalMinimum(company.countryCode ?? company.country ?? null),
  ]);
  const draft = draftFromCompany(company);
  const dirty = draftDiffers(draft, current?.snapshot ?? null);

  return (
    <main className="max-w-[900px] mx-auto px-4 md:px-12 py-10">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <h1 className="text-[22px] font-semibold">{t("title")}</h1>
      <p className="text-[13px] text-muted mt-1 mb-6">{t("subtitle")}</p>

      {editable ? (
        <TermsManager
          companyId={company.id}
          draft={draft}
          publishedVersion={current?.version ?? null}
          dirty={dirty}
          activities={company.activities ?? []}
          minimum={minimum}
          history={history.map((row) => ({
            version: row.version,
            language: row.language,
            publishedAt: row.publishedAt.toISOString().slice(0, 10),
            publishedBy: row.publishedBy?.username ? `@${row.publishedBy.username}` : null,
          }))}
        />
      ) : (
        <p className="text-[13px] text-muted">{t("readOnly")}</p>
      )}
    </main>
  );
}
