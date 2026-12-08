import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { getViewerCompanyById, canEditSection, canSeeSection } from "@/lib/business";
import { prisma } from "@/lib/prisma";
import { pointScopeAllows } from "@/lib/company-team/permissions";
import { companySendState, countFollowers, quotaLeft, readCabinetPromos } from "@/lib/promos/read";
import { PROMO_RECEIVES_PER_DAY, PROMO_SENDS_PER_DAY } from "@/lib/promos/antispam";
import { promoWindow } from "@/lib/promos/rules";
import { PromoList } from "@/components/promos/promo-list";
import { PromoForm } from "@/components/promos/promo-form";
import { readCompanySales, readStaleOffers } from "@/lib/promos/offer-sale-read";
import { SALE_STALE_DAYS } from "@/lib/promos/offer-sale";
import { CabinetBackButton } from "@/components/cabinet/back-button";

export const dynamic = "force-dynamic";

/**
 * Акции предприятия и рассылка подписчикам (слайс BG, ТЗ 6.5). Своей модерации у акции
 * нет — её объявляет уже залистованное предприятие, тем же правом, которым правит цену.
 * Потолки рассылок — наши, и названы на экране прямо: магазин, настраивающий себе
 * потолок, потолка не имеет.
 */
export default async function CompanyPromosPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetPromos");
  const tSales = await getTranslations("cabinetPromos.sales");
  const format = await getFormatter();
  const { userId, company, permissions, pointScope } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "promos")) notFound();
  const editable = canEditSection(permissions, "promos");

  const [promos, followers, sendState, points, offers, sales, stale] = await Promise.all([
    readCabinetPromos(company.id),
    countFollowers(company.id),
    companySendState(company.id),
    prisma.companyPoint.findMany({
      where: { companyId: company.id, status: "APPROVED", deletedAt: null },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, city: true },
    }),
    prisma.productOffer.findMany({
      where: { companyId: company.id },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { productId: true, product: { select: { name: true } } },
    }),
    // Акции по предложениям (ТЗ WPP 25, слайс EU): сводка живых и прошедших. Запускаются
    // они на странице паспорта, рядом с ценой — здесь обзор, а не вторая дверь.
    readCompanySales(company.id),
    readStaleOffers(company.id),
  ]);

  // Привязывать можно только то, что человек видит: точка вне участка в списке не
  // появляется (правило BE), иначе он завёл бы акцию-невидимку.
  const scopedPoints = points.filter((p) => pointScopeAllows(pointScope, p.id));
  const listed = company.status === "APPROVED" && !company.suspendedAt;
  const left = quotaLeft(sendState);
  const now = new Date();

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

      <header className="mb-6">
        <h1 className="text-[28px] font-bold tracking-[-0.02em] mb-1">{t("title")}</h1>
        <p className="text-muted text-sm">{t("subtitle")}</p>
      </header>

      {!listed ? (
        <p className="text-sm text-muted border border-hairline rounded-md p-3 mb-6">{t("notListed")}</p>
      ) : null}

      <section className="border border-hairline rounded-md p-3 mb-6 text-sm">
        <p>{t("followers", { count: followers })}</p>
        <p className="text-muted mt-1">
          {t("quota", { left, perDay: PROMO_SENDS_PER_DAY, perUser: PROMO_RECEIVES_PER_DAY })}
        </p>
      </section>

      {editable ? (
        <PromoForm
          companyId={company.id}
          points={scopedPoints.map((p) => ({ id: p.id, label: [p.name, p.city].filter(Boolean).join(" · ") }))}
          products={offers.map((o) => ({ id: o.productId, label: o.product.name }))}
        />
      ) : null}

      {/* Акции по предложениям (слайс EU): свой блок, а не строки рассылок — это два
          разных объекта, и смешать их значило бы смешать уценку с сообщением. */}
      <section className="mb-8">
        <h2 className="text-lg font-semibold mb-1">{tSales("heading")}</h2>
        <p className="text-sm text-muted mb-3">{tSales("intro")}</p>
        {sales.length === 0 ? (
          <p className="text-sm text-muted">{tSales("empty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {sales.map((s) => (
              <li key={s.id} className="border border-hairline rounded-md p-3 text-sm">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <Link
                    href={`/${locale}/cabinet/companies/${company.id}/products/${s.productId}`}
                    className="font-medium hover:text-accent"
                  >
                    {s.productName}
                  </Link>
                  <span className="text-muted">{tSales(`state.${s.state}`)}</span>
                  <span className="text-muted">
                    {tSales("until", { date: format.dateTime(s.endsAt, { day: "numeric", month: "short" }) })}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 text-[13px] text-muted">
                  {s.discountPercent !== null ? (
                    <span className="num text-accent">{tSales("discount", { percent: s.discountPercent })}</span>
                  ) : null}
                  {s.cashbackPercent !== null ? (
                    <span className="num">{tSales("cashback", { percent: s.cashbackPercent })}</span>
                  ) : null}
                  {s.placeName ? <span>{tSales("place", { place: s.placeName })}</span> : null}
                  {s.soldLines > 0 ? (
                    <span className="num">
                      {tSales("sold", {
                        lines: s.soldLines,
                        total: format.number(s.soldTotal, { style: "currency", currency: s.currency }),
                      })}
                    </span>
                  ) : null}
                </div>
                {s.note ? <p className="mt-1 text-[13px]">{s.note}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Подсказка «залежалось» (ТЗ 25.1). Срока годности в данных нет ни одной
          колонкой, поэтому указываем на то, что есть: остаток, который не двигается. */}
      {stale.length > 0 ? (
        <section className="mb-8 border border-hairline rounded-md p-3">
          <h2 className="text-sm font-semibold mb-1">{tSales("staleHeading")}</h2>
          <p className="text-[13px] text-muted mb-2">{tSales("staleIntro", { days: SALE_STALE_DAYS })}</p>
          <ul className="flex flex-col gap-1 text-[13px]">
            {stale.map((row) => (
              <li key={row.productId}>
                <Link
                  href={`/${locale}/cabinet/companies/${company.id}/products/${row.productId}`}
                  className="hover:text-accent"
                >
                  {row.productName}
                </Link>
                <span className="text-muted">
                  {" · "}
                  {row.lastSaleAt
                    ? tSales("staleLast", {
                        date: format.dateTime(row.lastSaleAt, { day: "numeric", month: "short" }),
                      })
                    : tSales("staleNever")}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <PromoList
        locale={locale}
        editable={editable}
        sendBlocked={!listed ? "not_listed" : left === 0 ? "daily_cap" : null}
        promos={promos.map((p) => ({
          id: p.id,
          title: p.title,
          body: p.body,
          state: promoWindow(p, now),
          window: `${format.dateTime(p.startsAt, { day: "numeric", month: "short" })} — ${format.dateTime(p.endsAt, { day: "numeric", month: "short" })}`,
          archived: p.archivedAt !== null,
          sent: p.sentAt !== null,
          followers: p.followers,
          delivered: p.delivered,
          skipped: p.skipped,
          clicks: p.clicks,
          productSlug: p.productSlug,
        }))}
      />
    </main>
  );
}
