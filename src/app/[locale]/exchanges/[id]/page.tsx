import type { Metadata } from "next";
import { countryLabelStored } from "@/lib/country-label";
import { notFound, permanentRedirect } from "next/navigation";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { ExchangeCardHeader } from "@/components/exchange-card/header";
import { ExchangeCardParameters } from "@/components/exchange-card/parameters";
import { ExchangeCardFees } from "@/components/exchange-card/fees";
import { ExchangeCardMetrics } from "@/components/exchange-card/metrics";
import { ExchangeCardDescription, type DescriptionSource } from "@/components/exchange-card/description";
import { ExchangeCardSocials } from "@/components/exchange-card/socials";
import { ExchangeOutboundCta } from "@/components/exchange-card/outbound-cta";
import { ExchangeCardPairs } from "@/components/exchange-card/pairs";
import { ExchangeCardCoins } from "@/components/exchange-card/coins";
import { ExchangeCardNewPairs } from "@/components/exchange-card/new-pairs";
import { fetchWikipediaSummary } from "@/lib/wikipedia";
import { getFreshExchangeDetail } from "@/lib/exchange-fresh";
import { resolveCpId, CP_TO_CG_ALIAS } from "@/lib/coinpaprika";
import { connectorForDirectory } from "@/lib/cex-registry";
import { serializeJsonLd } from "@/lib/json-ld";
import type { Exchange } from "@/lib/coingecko";

export const revalidate = 60;

const SITE = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}): Promise<Metadata> {
  const { locale, id } = await params;
  const row = await prisma.exchange.findUnique({
    where: { id },
    select: { name: true, logoUrl: true, country: true },
  });
  if (!row) return {};
  const tm = await getTranslations({ locale, namespace: "common.meta" });
  const named = `${row.name}${row.country ? ` (${row.country})` : ""}`;
  const title = tm("exchangeTitle", { name: row.name });
  const description = tm("exchangeDescription", { name: named });
  const canonical = `${SITE}/${locale}/exchanges/${id}`;
  return {
    title, description,
    alternates: { canonical },
    openGraph: { title, description, url: canonical },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function ExchangeDetailPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  const row = await prisma.exchange.findUnique({ where: { id } });
  // Ключ, слитый в главную строку каталога, ведёт на неё, а не в 404: по этим
  // адресам биржа была на сайте, они разошлись ссылками и попали в выдачу.
  // Карта та же, по которой прогон CoinPaprika пишет в главную строку, —
  // второго списка соответствий не заводим (прецедент: один список локалей).
  if (!row) {
    const canonical = CP_TO_CG_ALIAS[id];
    if (canonical && canonical !== id) permanentRedirect(`/${locale}/exchanges/${canonical}`);
    notFound();
  }

  const t = await getTranslations("exchangeCard");

  const exchange: Exchange = {
    id: row.id,
    name: row.name,
    logoUrl: row.logoUrl,
    // Фид записывает страну словом по-английски («Austria»); человеку её
    // называет язык страницы (`countryLabelStored` — один автор имени, FO).
    country: countryLabelStored(locale, null, row.country),
    yearEstablished: row.yearEstablished,
    trustScore: row.trustScore,
    trustScoreRank: row.trustScoreRank,
    volume24hBtc: row.volume24hBtc,
    volume24hUsd: row.volume24hUsd,
    url: row.url,
    hasTradingIncentive: row.hasTradingIncentive,
    description: row.description,
    exchangeType: (row.exchangeType as Exchange["exchangeType"]) ?? null,
    currencies: row.currencies,
    pairsCount: row.pairsCount,
    fiats: row.fiats,
    socials: (row.socials as Exchange["socials"]) ?? null,
    source: (row.source as Exchange["source"]) ?? "cg",
  };

  // CoinPaprika id used for fresh detail (reverse the CG alias map: e.g. "gdax" → "coinbase")
  const cpId = row.source === "cp" ? row.id : resolveCpId(row.id);

  const [wiki, fresh] = await Promise.all([
    fetchWikipediaSummary(exchange.name, locale),
    // Платим только за то, чего в базе нет: у биржи с числами страница берёт их
    // из строки со своим штампом времени (слайс CZ).
    getFreshExchangeDetail(cpId, row.id, row.pairsCount === null),
  ]);

  let description: string | null = null;
  let source: DescriptionSource | null = null;
  let sourceUrl: string | null = null;
  let sourceLang: string | null = null;
  if (wiki) {
    description = wiki.extract;
    source = "wikipedia";
    sourceUrl = wiki.url;
    sourceLang = wiki.locale.toUpperCase();
  } else if (exchange.description) {
    description = exchange.description;
    source = "coinpaprika";
  }

  // Возраст показанных чисел. Дозаказ не состоялся (суточная доля запаса
  // выбрана или служба молчит) — берём **самый свежий** из двух штампов строки:
  // объём и пары пишутся в одну строку, и оба — «числа этой биржи». Старший из
  // них занижал бы свежесть, а это та же неправда, только в другую сторону.
  const rowStamp = [row.marketsFetchedAt, row.fetchedAt]
    .filter((d): d is Date => d instanceof Date)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  const fetchedAt = fresh ? new Date(fresh.fetchedAt) : rowStamp ?? row.fetchedAt;

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Exchanges", item: `${SITE}/${locale}/exchanges` },
      { "@type": "ListItem", position: 2, name: exchange.name, item: `${SITE}/${locale}/exchanges/${row.id}` },
    ],
  };

  return (
    <main className="max-w-3xl mx-auto px-5 py-10 space-y-6">
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbLd) }}
      />
      <Link href={`/${locale}/exchanges`} className="text-accent text-[13px] hover:underline inline-block">
        {t("back")}
      </Link>
      <ExchangeCardHeader exchange={exchange} />
      <ExchangeCardMetrics
        exchange={exchange}
        fetchedAt={fetchedAt}
        liveVolume24hUsd={fresh?.volume24hUsd}
      />
      <ExchangeCardParameters
        exchange={exchange}
        liveCurrencies={fresh?.currencies}
        livePairsCount={fresh?.pairsCount}
      />
      <ExchangeCardFees
        makerFeePercent={row.makerFeePercent}
        takerFeePercent={row.takerFeePercent}
        feesNote={row.feesNote}
        feesUrl={row.feesUrl}
      />
      <ExchangeCardNewPairs exchangeId={row.id} />
      <ExchangeCardCoins exchangeId={row.id} />
      {/* Пары CoinPaprika под живым списком монет не нужны пустой заглушкой:
          у биржи с коннектором раздел прячется, когда в нём нечего показать. */}
      <ExchangeCardPairs exchangeId={row.id} hideWhenEmpty={!!connectorForDirectory(row.id)} />
      <ExchangeCardDescription
        description={description}
        source={source}
        sourceUrl={sourceUrl}
        sourceLang={sourceLang}
      />
      <ExchangeCardSocials socials={exchange.socials} />
      <ExchangeOutboundCta name={exchange.name} url={exchange.url} />
    </main>
  );
}
