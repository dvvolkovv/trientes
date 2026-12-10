import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { getViewerCompanyById, canSeeSection } from "@/lib/business";
import { reportTimezone } from "@/lib/reports/read";
import { REPORT_RANGES, resolvePeriod, type ReportRange } from "@/lib/reports/period";
import { ReportPeriodForm } from "@/components/reports/period-form";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { insightsActor, INSIGHTS_MAX_LINES } from "@/lib/products/insights";
import { familyProductIds, readProducerInsights } from "@/lib/products/insights-read";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Аналитика паспорта (слайс EL, ТЗ WPP 12.8). Производитель видит всех продавцов, их
 * страны, точки, диапазон цен, отзывы и долю отмен; продавец — то же только по своему
 * предложению.
 *
 * Чего на экране нет и почему сказано словами: **чужая выручка без согласия продавца**
 * (его коммерческая тайна — прецеденты BC и CN), **возвраты** (возврата денег в проекте
 * нет ни одного, доля считается по отменённым чекам — CK) и **продажи вне платформы**
 * (объём это нижняя граница: касса записывает лишь то, что продавец в неё внёс).
 */
export default async function ProductAnalyticsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string; productId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, id, productId } = await params;
  const query = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetProductInsights");
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();

  const product = await prisma.product.findFirst({
    where: { id: productId, deletedAt: null },
    select: {
      id: true,
      name: true,
      parentId: true,
      publishedAt: true,
      ownerCompanyId: true,
      createdByCompanyId: true,
    },
  });
  if (!product) notFound();

  const hasOffer = (await prisma.productOffer.count({ where: { productId: product.id, companyId: company.id } })) > 0;
  const actor = insightsActor(product, {
    companyId: company.id,
    hasOffer,
    canSeeProducts: canSeeSection(permissions, "products"),
    canSeePricing: canSeeSection(permissions, "pricing"),
  });
  if (!actor) notFound();

  // Деньги охраняются деньгами (решение CN): выручку показывает право на кассу или на
  // отчётность, а не право на паспорт.
  const showMoney = canSeeSection(permissions, "sales") || canSeeSection(permissions, "reports");

  const one = (key: string) => (Array.isArray(query[key]) ? query[key]?.[0] : query[key]) ?? null;
  const { tz, mixed } = await reportTimezone(company.id);
  const period = resolvePeriod({ range: one("range") ?? "month", from: one("from"), to: one("to"), tz });

  const ids = await familyProductIds(product);
  const data = await readProducerInsights({
    productIds: ids,
    selfCompanyIds: [company.id],
    onlyCompanyId: actor === "SELLER" ? company.id : null,
    from: period.from,
    to: period.to,
  });

  // Страну зовём одним словом на языке страницы: своя таблица имён отстала бы, а два
  // разных имени на одном экране читались бы как разные страны (болезнь BQ, решение EI).
  const regionNames = (() => {
    try {
      return new Intl.DisplayNames([locale], { type: "region" });
    } catch {
      return null;
    }
  })();
  const country = (code: string) => regionNames?.of(code) ?? code;

  const money = (value: number, currency: string) =>
    new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency }).format(value);
  const basePath = `/${locale}/cabinet/companies/${company.id}/products/${product.id}/analytics`;
  const card = "rounded-[12px] border border-hairline bg-card p-3";

  return (
    <main className="mx-auto w-full max-w-[900px] overflow-x-clip px-4 py-8 md:px-6">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="mb-5 break-words text-[12px] text-muted">
        <Link href={`/${locale}/cabinet/companies/${company.id}`} className="hover:text-foreground">
          {company.displayName}
        </Link>
        <span className="mx-2">/</span>
        <Link
          href={`/${locale}/cabinet/companies/${company.id}/products/${product.id}`}
          className="hover:text-foreground"
        >
          {product.name}
        </Link>
        <span className="mx-2">/</span>
        <span>{t("title")}</span>
      </nav>

      <header className="mb-5">
        <h1 className="text-[26px] font-bold tracking-[-0.02em]">{t("title")}</h1>
        <p className="mt-1 text-[13px] leading-snug text-muted">
          {actor === "OWNER" ? t("subtitleOwner") : t("subtitleSeller")}
        </p>
      </header>

      <ReportPeriodForm
        basePath={basePath}
        range={period.range}
        fromDay={period.fromDay}
        toDay={period.toDay}
        labels={{
          ranges: Object.fromEntries(REPORT_RANGES.map((r) => [r, t(`range.${r}` as never)])) as Record<
            ReportRange,
            string
          >,
          from: t("fromLabel"),
          to: t("toLabel"),
          apply: t("apply"),
        }}
      />

      <p className="mt-3 text-[12px] leading-snug text-muted">
        {t("timezoneNote", { tz })}
        {mixed ? ` ${t("timezoneMixed")}` : ""}
      </p>
      {ids.length > 1 ? <p className="mt-1 text-[12px] leading-snug text-muted">{t("familyNote", { count: ids.length })}</p> : null}
      {data.truncated ? (
        <p className="mt-3 rounded-[12px] border border-down/40 bg-card p-3 text-[12.5px] leading-snug text-down">
          {t("truncated", { max: INSIGHTS_MAX_LINES })}
        </p>
      ) : null}

      <section className="mt-7">
        <h2 className="mb-3 text-[12px] uppercase tracking-[0.2em] text-muted">{t("overview")}</h2>
        <dl className="grid grid-cols-2 gap-2">
          {/* «Продавцов: 1» на экране самого продавца не говорит ничего — плитка только
              у производителя (правило BD о числе, которого не измеряли). */}
          {actor === "OWNER" ? (
            <div className={card}>
              <dt className="text-[11.5px] leading-snug text-muted">{t("metric.sellers")}</dt>
              <dd className="mt-1 text-[15px] font-semibold num">{data.sellerCount}</dd>
            </div>
          ) : null}
          <div className={card}>
            <dt className="text-[11.5px] leading-snug text-muted">{t("metric.receipts")}</dt>
            <dd className="mt-1 text-[15px] font-semibold num">{data.totals.receipts}</dd>
          </div>
          <div className={card}>
            <dt className="text-[11.5px] leading-snug text-muted">{t("metric.cancelled")}</dt>
            <dd className="mt-1 text-[15px] font-semibold num">
              {data.cancelRate === null
                ? t("noReceipts")
                : t("cancelledValue", { count: data.totals.cancelled, rate: data.cancelRate })}
            </dd>
          </div>
          <div className={card}>
            <dt className="text-[11.5px] leading-snug text-muted">{t("metric.rating")}</dt>
            <dd className="mt-1 text-[15px] font-semibold num">
              {data.reviews.avg === null
                ? t("noReviews")
                : t("ratingValue", { avg: data.reviews.avg.toFixed(1), count: data.reviews.count })}
            </dd>
          </div>
        </dl>

        {data.totals.byCurrency.length > 0 ? (
          <ul className="mt-2 flex flex-col gap-1">
            {data.totals.byCurrency.map((row) => (
              <li key={row.currency} className={`${card} flex flex-wrap items-baseline justify-between gap-2`}>
                <span className="text-[12.5px] text-muted">{t("soldIn", { currency: row.currency })}</span>
                <span className="text-[13px] num">
                  {showMoney
                    ? t("qtyAndRevenue", { qty: row.qty, revenue: money(row.revenue, row.currency) })
                    : t("qtyOnly", { qty: row.qty })}
                </span>
              </li>
            ))}
          </ul>
        ) : null}

        <p className="mt-2 text-[11.5px] leading-snug text-muted">{t("volumeNote")}</p>
        <p className="mt-1 text-[11.5px] leading-snug text-muted">{t("cancelNote")}</p>
        {!showMoney ? <p className="mt-1 text-[11.5px] leading-snug text-muted">{t("moneyHidden")}</p> : null}
        {actor === "OWNER" ? (
          <p className="mt-1 text-[11.5px] leading-snug text-muted">
            {t("sharingNote", { sharing: data.sharingCount, total: data.sellerCount })}
          </p>
        ) : null}
      </section>

      {data.priceRange.length > 0 ? (
        <section className="mt-7">
          <h2 className="mb-3 text-[12px] uppercase tracking-[0.2em] text-muted">{t("priceRange")}</h2>
          <ul className="flex flex-col gap-1">
            {data.priceRange.map((row) => (
              <li key={row.currency} className={`${card} flex flex-wrap items-baseline justify-between gap-2`}>
                <span className="text-[12.5px] text-muted">{row.currency}</span>
                <span className="text-[13px] num">
                  {row.min === row.max
                    ? money(row.min, row.currency)
                    : t("fromTo", { min: money(row.min, row.currency), max: money(row.max, row.currency) })}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {data.countries.length > 0 || data.places.length > 0 ? (
        <section className="mt-7">
          <h2 className="mb-3 text-[12px] uppercase tracking-[0.2em] text-muted">{t("whereHeading")}</h2>
          {data.countries.length > 0 ? (
            <p className="text-[12.5px] leading-snug">
              {t("countriesLine", { list: data.countries.map((c) => country(c)).join(" · ") })}
            </p>
          ) : null}
          {data.places.length > 0 ? (
            <ul className="mt-2 flex flex-col gap-1">
              {data.places.map((place) => (
                <li key={`${place.name}-${place.city ?? ""}`} className={`${card} text-[12.5px]`}>
                  <span className="font-medium">{place.name}</span>
                  {place.city || place.countryCode ? (
                    <span className="text-muted">
                      {" · "}
                      {[place.city, place.countryCode ? country(place.countryCode) : null]
                        .filter(Boolean)
                        .join(", ")}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-[12px] leading-snug text-muted">{t("noPlaces")}</p>
          )}
        </section>
      ) : null}

      <section className="mt-7">
        <h2 className="mb-3 text-[12px] uppercase tracking-[0.2em] text-muted">
          {actor === "OWNER" ? t("sellersHeading") : t("yourOfferHeading")}
        </h2>
        {data.sellers.length === 0 ? (
          <p className="text-[13px] text-muted">{t("noSellers")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {data.sellers.map((seller) => (
              <li key={seller.companyId} className={card}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-[13.5px] font-semibold">
                    {seller.companyName}
                    {seller.isSelf && actor === "OWNER" ? (
                      <span className="ms-2 text-[11.5px] font-normal text-muted">{t("you")}</span>
                    ) : null}
                  </span>
                  <span className="text-[13px] num">{money(seller.price, seller.currency)}</span>
                </div>
                <p className="mt-1 text-[11.5px] leading-snug text-muted">
                  {seller.sellable ? t("sellingNow") : t("notSellingNow")}
                  {seller.countries.length > 0
                    ? ` · ${seller.countries.map((c) => country(c)).join(", ")}`
                    : ""}
                  {seller.reviews
                    ? ` · ${t("ratingValue", { avg: seller.reviews.avg.toFixed(1), count: seller.reviews.count })}`
                    : ""}
                </p>
                {seller.places.length > 0 ? (
                  <p className="mt-1 text-[11.5px] leading-snug text-muted">
                    {t("placesLine", {
                      list: seller.places
                        .map((p) => [p.name, p.city].filter(Boolean).join(", "))
                        .join(" · "),
                    })}
                  </p>
                ) : null}
                {seller.sales ? (
                  <p className="mt-1 text-[12.5px] leading-snug num">
                    {t("sellerSales", {
                      receipts: seller.sales.receipts,
                      cancelled: seller.sales.cancelled,
                    })}
                    {seller.sales.byCurrency.length > 0
                      ? ` · ${seller.sales.byCurrency
                          .map((row) =>
                            showMoney
                              ? t("qtyAndRevenue", { qty: row.qty, revenue: money(row.revenue, row.currency) })
                              : t("qtyOnly", { qty: row.qty }),
                          )
                          .join(" · ")}`
                      : ""}
                  </p>
                ) : (
                  <p className="mt-1 text-[11.5px] leading-snug text-muted">{t("notSharing")}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
