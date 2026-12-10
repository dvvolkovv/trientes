import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById } from "@/lib/business";
import { ADMIN_COLUMN, ADMIN_TILE } from "@/lib/admin-ui";
import { can } from "@/lib/company-team/permissions";
import { readSellerPriceRequests, retailMoves } from "@/lib/products/retail-price";
import { replyOverdue } from "@/lib/products/price-modes";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { PriceRequestTools } from "@/components/product/price-request-tools";
import { DirArrow } from "@/components/dir-arrow";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Заявки о цене глазами продавца (ТЗ WPP 19.1, слайс ER).
 *
 * Право — `pricing`: это цена, а не переписка с покупателем (BQ), и своего раздела прав
 * под торг не заводим (правило BE). `VIEW` смотрит, `EDIT` отвечает: ход — это обещание
 * продать по названной цене.
 */
export default async function CompanyPriceRequestsPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("priceRequests");
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!can(permissions, "pricing", "VIEW")) notFound();
  const mayMove = can(permissions, "pricing", "EDIT");

  const rows = await readSellerPriceRequests(company.id);
  const base = `/${locale}/cabinet/companies/${company.id}`;
  const now = new Date();

  const money = (value: number, currency: string) => {
    try {
      return new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency }).format(value);
    } catch {
      return `${value} ${currency}`;
    }
  };
  const stamp = (at: Date) =>
    new Intl.DateTimeFormat(intlLocale(locale), {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(at);
  const day = (at: Date) =>
    new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", year: "numeric" }).format(at);

  return (
    <main className={`${ADMIN_COLUMN} space-y-5 overflow-x-clip py-8`}>
      <CabinetBackButton locale={locale} />
      <div>
        <Link href={`${base}/g/household`} className="text-[12px] text-muted underline">
          <DirArrow back /> {company.displayName}
        </Link>
        <h1 className="mt-2 text-[26px] font-bold tracking-[-0.03em]">🤝 {t("sellerTitle")}</h1>
        <p className="mt-1 text-sm text-muted">{t("sellerSubtitle")}</p>
        {/* Смотреть можно, отвечать нельзя — говорим это словами, а не гасим кнопки
            молча (правило BG о погасшей кнопке без объяснения). */}
        {!mayMove ? <p className="mt-1 text-[12.5px] text-muted">{t("viewOnly")}</p> : null}
      </div>

      {rows.length === 0 ? (
        <p className={`${ADMIN_TILE} text-sm text-muted`}>{t("sellerEmpty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => {
            const moves = retailMoves(r, "OWNER");
            return (
              <li key={r.id} className="rounded-lg border border-hairline p-4">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <Link href={`/${locale}/product/${r.productSlug}`} className="text-sm font-medium hover:text-accent">
                    {r.productName}
                  </Link>
                  <span className="text-[12.5px] text-muted">
                    {r.buyerLabel} · {t(`status.${r.status}`)}
                  </span>
                </div>
                {r.qty !== null ? (
                  <p className="num mt-0.5 text-[12.5px] text-muted">{t("qtyShort", { qty: r.qty })}</p>
                ) : null}
                {r.agreedPrice !== null && r.agreedCurrency ? (
                  <p className="num mt-1 text-[13px] text-accent">
                    {t("agreed", { price: money(r.agreedPrice, r.agreedCurrency) })}
                    {r.agreedUntil ? ` · ${t("agreedUntil", { date: day(r.agreedUntil) })}` : null}
                  </p>
                ) : null}
                {r.status === "OPEN" && replyOverdue(r.replyBy, now) ? (
                  <p className="mt-1 text-[12px] text-muted">{t("overdueSeller")}</p>
                ) : null}

                <ul className="mt-2 flex flex-col gap-1.5">
                  {r.rounds.map((round) => (
                    <li key={round.id} className="rounded-md bg-card-alt p-2">
                      <p className="text-[11.5px] text-muted">
                        {round.side === "BUYER" ? t("sideBuyer") : t("sideSeller")} ·{" "}
                        <span className="num">{stamp(round.createdAt)}</span>
                      </p>
                      {round.price !== null && round.currency ? (
                        <p className="num text-[13.5px] font-medium">{money(round.price, round.currency)}</p>
                      ) : null}
                      {round.qty !== null ? (
                        <p className="num text-[12px] text-muted">{t("qtyShort", { qty: round.qty })}</p>
                      ) : null}
                      {round.note ? <p className="whitespace-pre-line text-[12.5px]">{round.note}</p> : null}
                    </li>
                  ))}
                </ul>

                {mayMove ? (
                  <PriceRequestTools
                    requestId={r.id}
                    side="OWNER"
                    companyId={company.id}
                    currency={r.rounds.find((x) => x.currency)?.currency ?? "EUR"}
                    moves={moves}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
