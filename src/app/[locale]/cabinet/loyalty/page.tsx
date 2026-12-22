import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { LoyaltySection } from "@/components/cabinet/loyalty-section";

export const dynamic = "force-dynamic";

export default async function CabinetSectionPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const viewer = await requireCabinetUser(locale, "/cabinet/loyalty");
  const t = await getTranslations();

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("cabinet.kicker")}
      title={t("loyalty.levels.title")}
      backLabel={t("cabinet.hub.back")}
    >
      <LoyaltySection userId={viewer.id} />
    </CabinetSectionShell>
  );
}
