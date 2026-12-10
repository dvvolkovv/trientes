import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canManageMembers } from "@/lib/business";
import { ADMIN_COLUMN, ADMIN_TILE } from "@/lib/admin-ui";
import { isExpertCompany } from "@/lib/products/attestation";
import { readExpertQueue } from "@/lib/products/attestation-read";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { ExpertQueue } from "@/components/product/expert-queue";
import { DirArrow } from "@/components/dir-arrow";

export const dynamic = "force-dynamic";

/**
 * Подтверждения глазами эксперта (ТЗ WPP 5 «Подтверждения», 6 «Эксперт / верификатор»),
 * слайс FD.
 *
 * Страница — **владельцу** предприятия-эксперта: подпись это заявление от имени
 * проверенного лица, а не настройка раздела, и ролями она не делится (как приём платежей
 * CP, ключи API CL и политики ES). Пятнадцатого раздела прав не заводим (правило BE);
 * появится живая лаборатория со штатом — право заведём вместе с ней.
 *
 * Нет живого признака эксперта — страницы нет вовсе: дверь, за которой ничего нет, хуже
 * её отсутствия (правило BI).
 */
export default async function CompanyAttestationsPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("attest");
  const tb = await getTranslations("cabinetProducts.blocks");
  const { userId, company, role } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canManageMembers(role)) notFound();
  if (!isExpertCompany(company)) notFound();

  const rows = await readExpertQueue(company.id);
  const base = `/${locale}/cabinet/companies/${company.id}`;
  const waiting = rows.filter((r) => r.state === "requested").length;

  return (
    <main className={`${ADMIN_COLUMN} space-y-5 overflow-x-clip py-8`}>
      <CabinetBackButton locale={locale} />
      <div>
        <Link href={`${base}/g/household`} className="text-[12px] text-muted underline">
          <DirArrow back /> {company.displayName}
        </Link>
        <h1 className="mt-2 text-[26px] font-bold tracking-[-0.03em]">🔬 {t("title")}</h1>
        <p className="mt-1 text-sm text-muted">
          {t("subtitle", { kind: t(`kind.${company.expertKind}`) })}
        </p>
        {company.expertScope ? (
          <p className="mt-1 text-[12.5px] text-muted">{t("scopeLine", { scope: company.expertScope })}</p>
        ) : null}
        <p className="mt-1 text-[12.5px] text-muted">{t("waiting", { count: waiting })}</p>
        {/* В смарт-контракт подпись не пишется: ни одной транзакции проект не отправлял
            (решение DH). Сказано словами, а не умолчано. */}
        <p className="mt-1 text-[12px] text-muted">{t("chainNote")}</p>
      </div>

      {rows.length === 0 ? (
        <p className={`${ADMIN_TILE} text-sm text-muted`}>{t("empty")}</p>
      ) : (
        <ExpertQueue
          companyId={company.id}
          locale={locale}
          rows={rows.map((r) => ({
            id: r.id,
            state: r.state,
            block: r.block,
            blockLabel: tb(r.block),
            productName: r.product.name,
            productSlug: r.product.slug,
            brand: r.product.brand,
            asker: r.asker,
            note: r.note,
            scope: r.scope,
            docNumber: r.docNumber,
            docUrl: r.docUrl,
            issuedAt: r.issuedAt ? r.issuedAt.toISOString() : null,
            expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
            declineReason: r.declineReason,
            revokeReason: r.revokeReason,
          }))}
        />
      )}
    </main>
  );
}
