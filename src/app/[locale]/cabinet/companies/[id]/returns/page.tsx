import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canSeeSection } from "@/lib/business";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { readCompanyReturns } from "@/lib/returns/read";
import { awaitsSeller } from "@/lib/returns/rules";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Заявки покупателей на возврат (слайс HN).
 *
 * Раздел прав — `sales`: решение отменяет чек, то есть это касса, а не переписка с
 * покупателем (`customers` тут был бы правом вслепую). Ждущие ответа идут первыми:
 * у них бежит срок, и счётчик виден обеим сторонам (дословно ТЗ).
 */
export default async function CompanyReturnsPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetReturns");
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "sales")) notFound();

  const rows = await readCompanyReturns(company.id);
  // Потолок выборки назван числом, а не умолчан: обрезанный список читается как «это
  // всё» (правило BK).
  const truncated = rows.length >= 100;
  const fmt = new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "long", timeZone: "UTC" });

  return (
    <main className="max-w-[900px] mx-auto px-4 md:px-12 py-10">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <h1 className="text-[22px] font-semibold">{t("title")}</h1>
      <p className="text-[13px] text-muted mt-1 mb-6">{t("subtitle")}</p>

      {rows.length === 0 ? (
        <p className="text-[13px] text-muted">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((row) => (
            <li key={row.id}>
              <Link href={`/${locale}/cabinet/companies/${company.id}/returns/${row.id}`} className="block rounded-[14px] border border-hairline bg-card p-3 hover:border-accent/60">
                <span className="min-w-0 flex flex-col gap-1">
                  <span className="text-[13.5px] font-semibold">
                    {t("row", { number: row.saleNumber })}
                  </span>
                  <span className="text-[12px] text-muted break-words">
                    {t(`reason.${row.reason}`)} · {t(`state.${row.state}`)}
                  </span>
                  <span className="text-[11.5px] text-muted">
                    {awaitsSeller(row.state)
                      ? t("respondBy", { date: fmt.format(row.respondBy) })
                      : fmt.format(row.requestedAt)}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {truncated ? <p className="mt-3 text-[11.5px] text-muted">{t("truncated", { count: rows.length })}</p> : null}
    </main>
  );
}
