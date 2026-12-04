import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canEditSection, canSeeSection } from "@/lib/business";
import { prisma } from "@/lib/prisma";
import { readCompanyPasses, type PassFilter } from "@/lib/passes/read";
import { visitsValue } from "@/components/passes/pass-card-block";
import { IssuePassForm, type PassOfferOption } from "@/components/passes/issue-form";
import { CabinetBackButton } from "@/components/cabinet/back-button";

export const dynamic = "force-dynamic";

const FILTERS: PassFilter[] = ["all", "issued", "active", "closed"];

/**
 * Абонементы предприятия (слайс DJ). Право — `classes` (DI): абонемент на занятия это та
 * же операционная работа, что расписание, и пятнадцатого раздела прав мы не заводим.
 */
export default async function CompanyPassesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ filter?: string }>;
}) {
  const { locale, id } = await params;
  const { filter: filterRaw } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetPasses");
  const tp = await getTranslations("passes");
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "classes")) notFound();
  const canEdit = canEditSection(permissions, "classes");

  const filter: PassFilter = FILTERS.includes(filterRaw as PassFilter) ? (filterRaw as PassFilter) : "all";
  const [passes, offerRows] = await Promise.all([
    readCompanyPasses(company.id, filter),
    canEdit
      ? prisma.productOffer.findMany({
          where: { companyId: company.id, status: "ACTIVE", product: { kind: "PASS", deletedAt: null } },
          select: { productId: true, passVisits: true, passValidDays: true, product: { select: { name: true } } },
          orderBy: { updatedAt: "desc" },
          take: 100,
        })
      : [],
  ]);

  const offers: PassOfferOption[] = offerRows.map((o) => ({
    productId: o.productId,
    name: o.product.name,
    visits: o.passVisits,
    validDays: o.passValidDays,
  }));
  const base = `/${locale}/cabinet/companies/${company.id}`;
  const listed = company.status === "APPROVED" && !company.suspendedAt;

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

      {!listed ? (
        <p className="mb-6 rounded-md border border-hairline p-3 text-sm text-muted">{t("notListed")}</p>
      ) : null}

      <nav className="mb-6 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f}
            href={`${base}/passes?filter=${f}`}
            className={`rounded-full border px-3 py-2 text-[13px] ${
              f === filter ? "border-accent text-accent" : "border-hairline text-muted"
            }`}
          >
            {t(`filter.${f}`)}
          </Link>
        ))}
      </nav>

      {passes.length === 0 ? (
        <p className="mb-8 text-sm text-muted">{t("empty")}</p>
      ) : (
        <ul className="mb-8 flex flex-col gap-2">
          {passes.map((pass) => (
            <li key={pass.id} className="rounded-[18px] border border-hairline bg-card p-3">
              <Link href={`${base}/passes/${pass.id}`} className="block">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="num text-sm font-semibold">#{pass.number}</span>
                  <span className="num text-[13px]">
                    {tp(`state.${pass.state}`)} · {visitsValue(pass, tp)}
                  </span>
                </div>
                <div className="mt-1 truncate text-[13px]">{pass.productName}</div>
                <div className="truncate text-[11px] text-muted">
                  {pass.holderName ?? pass.issuedToName ?? t("noHolder")}
                  {pass.issuedToEmail ? ` · ${pass.issuedToEmail}` : ""}
                  {pass.status === "ISSUED" ? ` · ${pass.activationPrefix}…` : ""}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {canEdit ? (
        <section className="rounded-[18px] border border-hairline bg-card p-4">
          <h2 className="mb-1 text-xs uppercase tracking-[0.2em] text-muted">{t("issue.heading")}</h2>
          <p className="mb-3 text-[12px] text-muted">{t("issue.tillHint")}</p>
          <IssuePassForm companyId={company.id} locale={locale} offers={offers} />
        </section>
      ) : null}
    </main>
  );
}
