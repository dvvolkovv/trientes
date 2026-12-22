import { notFound, redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { getViewerCompanyById, canManageMembers } from "@/lib/business";
import { companyModules } from "@/lib/modules/company";
import { COMPANY_TILES } from "@/lib/cabinet/company-nav";
import { ADMIN_COLUMN } from "@/lib/admin-ui";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { ModulesForm } from "@/components/business/modules-form";
import type { Locale } from "@/lib/locales";

/**
 * Виды деятельности и модули кабинета (слайс GS, ТЗ «Модули: включаются по выбору»).
 *
 * Отдельная страница, а не раздел в и без того длинной карточке: у неё свой адрес, на
 * который будет вести мастер запуска. Плитки у неё нет — это настройка карточки, а не
 * отдельная работа (правило BE), и дверь к ней стоит ссылкой на самой карточке.
 */
export default async function CompanyModulesPage({
  params,
}: {
  params: Promise<{ locale: Locale; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("business.modules");
  const { userId, company, role } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  // Только владельцу: набор решает, что видит вся команда, то есть это выдача доступа
  // (мотив AS). Экрана без права не показываем вовсе — 404, а не «нет доступа» (DH).
  if (!canManageMembers(role)) notFound();

  const view = companyModules(company);
  // Сколько плиток принесёт модуль — считается по той же карте, что рисует кабинет.
  const tilesPerModule: Record<string, number> = {};
  for (const tile of COMPANY_TILES) {
    tilesPerModule[tile.module] = (tilesPerModule[tile.module] ?? 0) + 1;
  }

  return (
    <main className={`${ADMIN_COLUMN} overflow-x-clip py-8 space-y-6`}>
      <CabinetBackButton locale={locale} />
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>
      <ModulesForm
        locale={locale}
        companyId={company.id}
        activities={view.activities}
        overrides={view.modules}
        unset={view.unset}
        kybApproved={Boolean(view.facts.kybApproved)}
        tilesPerModule={tilesPerModule}
      />
    </main>
  );
}
