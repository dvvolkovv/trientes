import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { getViewerCompanyById, canEditSection, canSeeSection } from "@/lib/business";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { ContractForm } from "@/components/employment/contract-form";
import { readCompanyContracts } from "@/lib/employment/read";
import { minNoticeDaysFor } from "@/lib/employment/write";
import { contractDay } from "@/lib/employment/day";
import { ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

export const dynamic = "force-dynamic";

/**
 * Сотрудники и трудовые договоры (слайс HK, ТЗ «Приём на работу и увольнение по договору»).
 *
 * Смотрит и готовит договоры носитель `hiring` — то же право, которым кадровик зовёт людей
 * (CH) и смотрит досье (DF). Подписывает от имени предприятия только владелец: договор это
 * обязательство платить деньги (правило CN/EL, решение CP).
 */
export default async function CompanyStaffPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("employment");
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "hiring")) notFound();
  const canPrepare = canEditSection(permissions, "hiring");

  const [contracts, roles, minNotice] = await Promise.all([
    readCompanyContracts(company.id),
    prisma.companyTeamRole.findMany({
      where: { companyId: company.id },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true },
    }),
    minNoticeDaysFor(company.countryCode ?? company.country ?? null),
  ]);
  const active = contracts.filter((c) => c.state === "ACTIVE").length;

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

      <h1 className="text-[22px] font-semibold">{t("title")}</h1>
      <p className="text-[13px] text-muted mt-1 mb-6">{t("subtitle")}</p>

      {canPrepare ? (
        <div className="mb-6">
          <ContractForm
            companyId={company.id}
            teamRoles={roles}
            minNoticeDays={minNotice}
            country={company.countryCode ?? company.country ?? null}
          />
        </div>
      ) : null}

      <p className="text-[12.5px] text-muted mb-3">{t("staffCount", { count: active })}</p>

      {contracts.length === 0 ? (
        <p className="text-[13px] text-muted">{t("empty")}</p>
      ) : (
        <ul className="grid gap-3">
          {contracts.map((c) => (
            <li key={c.id} className="rounded-[16px] border border-hairline p-4">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-semibold">{c.person.name ?? (c.person.username ? `@${c.person.username}` : "—")}</span>
                <span className="text-[13px] text-muted">{c.position}</span>
              </div>
              <p className="text-[12.5px] text-muted mt-1">
                {t("number", { number: c.number })} · {t(`state.${c.state}` as "state.ACTIVE")} ·{" "}
                {t(`kind.${c.kind}` as "kind.EMPLOYMENT")}
              </p>
              {c.rate ? (
                <p className="text-[12.5px] mt-1">
                  {c.rate} {c.currency} / {t(`rateUnit.${c.rateUnit}` as "rateUnit.MONTH")}
                </p>
              ) : null}
              {c.lastDay ? <p className="text-[12.5px] text-down mt-1">{t("lastDay", { date: contractDay(locale, c.lastDay) })}</p> : null}
              <div className="mt-3">
                <Link href={`/${locale}/cabinet/contracts/${c.id}`} className={ADMIN_BUTTON_SECONDARY}>
                  {t("open")}
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
