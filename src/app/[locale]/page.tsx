import type { Metadata } from "next";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { SUPPORTED_LOCALES } from "@/lib/locales";
import { readTop100, readGlobalStats, readExchangeRates, readNews, readFearGreed } from "@/lib/snapshot";
import { GlobalStatsHero } from "@/components/global-stats-hero";
import { CoinListClient } from "@/components/coin-list-client";
import { SelfListedRail } from "@/components/self-listed-rail";
import { ListingTabs } from "@/components/listing-tabs";
import { countSelfListedCards } from "@/lib/coin-card-directory";
import { NewsRail } from "@/components/news-rail";
import { GuestWelcome } from "@/components/guest-welcome";
import { DonateRail } from "@/components/donate-rail";
import { LivePrices } from "@/components/live-prices";
import { HomeTicker } from "@/components/home-ticker";
import { buildTickerItems } from "@/lib/home-ticker-items";
import { thinRowsForList } from "@/lib/sparkline-points";
import { MarketMoodAnimal } from "@/components/market-mood-animal";
import { getCurrency } from "@/lib/get-currency";
import { readUserWatchedIds, readUserWatchedCardSlugs, isAuthenticated } from "@/lib/watchlist";
import { computeMarketMood } from "@/lib/market-mood";
import { readPinnedCardRows, insertPinned } from "@/lib/pinned-coins";

export const revalidate = 60;

/**
 * Ссылки на переводы главной. Стоят у страницы, а не у раскладки: метаданные
 * раскладки наследует всё под ней, и тогда `canonical` главной объявил бы
 * дубликатом себя каждую страницу без собственных метаданных.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const languages: Record<string, string> = {};
  for (const l of SUPPORTED_LOCALES) languages[l] = `/${l}`;
  return { alternates: { canonical: `/${locale}`, languages } };
}

export default async function Home({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const tl = await getTranslations("listing");
  const th = await getTranslations("home");
  const tk = await getTranslations("common");

  const [feedRows, stats, rates, currency, watchedSet, watchedCardSet, isAuthed, news, fearGreed, selfListedCount, pinned] =
    await Promise.all([
    readTop100(),
    readGlobalStats(),
    readExchangeRates(),
    getCurrency(),
    readUserWatchedIds(),
    readUserWatchedCardSlugs(),
    isAuthenticated(),
    readNews(),
    readFearGreed(),
    countSelfListedCards(),
    readPinnedCardRows(),
  ]);

  // Монеты, закреплённые в списке решением владельца (Taler — восьмая строка):
  // рыночного фида у них нет, цену и оборот даёт наша же карточка.
  const rows = insertPinned(feedRows, pinned);
  // Клиентскому списку — прорежённые ряды: см. `src/lib/sparkline-points.ts`.
  const listRows = thinRowsForList(rows);

  const tlist = await getTranslations("listing");

  // Bull while the cap-weighted Layer-1 trend is up, bear while it is down.
  const mood = computeMarketMood(rows, fearGreed);

  // ----- Ticker items: one builder for this page and for /api/ticker (the
  // exchange's terminal runs the same strip above its own head).
  const tickerItems = buildTickerItems({
    locale,
    phrases: th.raw("ticker.phrases"),
    rows,
    stats,
    rates,
    currency,
    fearGreed,
    tlist,
  });

  return (
    <main className="bg-bg">
      {/* TICKER BANNER — full-bleed strip directly beneath the header */}
      <HomeTicker items={tickerItems} ariaLabel={th("ticker.ariaLabel")} />

      <div className="max-w-[1600px] mx-auto px-4 md:px-12 xl:px-20">
        {/* GUEST — зачем сайт и три двери; вошедшему не показывается */}
        {!isAuthed && <GuestWelcome locale={locale} />}

        {/* HERO */}
        <section className="py-12 md:py-20">
          {/*
            Двенадцать колонок заводятся только с `lg:`. На узком экране
            `grid-cols-12` с `gap-8` требует 11 промежутков по 32 px — 352 px
            только на воздух, — и сетка выходила шире окна: на 320 px зверь и
            числа обрезались справа на 48 px (замер 17.12.2026, виновник найден
            обходом элементов, а не глазом). Одна колонка на телефоне даёт то
            же расположение без переполнения.
          */}
          <div className="grid gap-8 items-center lg:grid-cols-12">
            <div className="lg:col-span-8">
              <MarketMoodAnimal mood={mood} label={th(`mood.${mood}`)} />
            </div>
            <div className="lg:col-span-4">
              <GlobalStatsHero stats={stats} currency={currency} rates={rates} fearGreed={fearGreed} />
            </div>
          </div>
        </section>

        {/* NEWSFLOW BANNER */}
        {news.length > 0 && (
          <section className="pb-12">
            <div className="flex items-baseline justify-between mb-5">
              <div className="num text-[11px] uppercase tracking-[0.3em] text-accent inline-flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-accent" aria-hidden />
                {tk("kicker.newsflow")}
              </div>
              <span className="hidden sm:inline text-muted text-[12px] font-light">
                {th("newsflowHint")}
              </span>
            </div>
            <NewsRail items={news} locale={locale} />
          </section>
        )}

        {/* DONATIONS — суммы называет служба оплаты; закрыты или молчит — раздела нет */}
        <DonateRail locale={locale} />

        {/* COIN TABLE */}
        <section className="py-12">
          <div className="num text-[11px] uppercase tracking-[0.3em] text-muted mb-2">
            {tk("kicker.section")} · I
          </div>
          <h2 className="text-[32px] md:text-[40px] font-bold tracking-[-0.03em] mb-8">
            {th("topCoinsHeading")}
          </h2>
          <LivePrices currency={currency} rates={rates} />
          <ListingTabs
            marketLabel={tl("tabs.all")}
            selfLabel={tl("tabs.selfListed")}
            selfCount={selfListedCount}
            market={
              rows.length > 0 ? (
                <CoinListClient
                  rows={listRows}
                  currency={currency}
                  rates={rates}
                  locale={locale}
                  watchedSet={watchedSet}
                  watchedCardSet={watchedCardSet}
                  isAuthed={isAuthed}
                />
              ) : (
                <p className="text-muted">{tl("loadingFallback")}</p>
              )
            }
            self={<SelfListedRail locale={locale} currency={currency} rates={rates} />}
          />
        </section>
      </div>
    </main>
  );
}
