import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/locales";
import { readTop100, readGlobalStats, readExchangeRates, readFearGreed } from "@/lib/snapshot";
import { readPinnedCardRows, insertPinned } from "@/lib/pinned-coins";
import { getCurrency } from "@/lib/get-currency";
import { buildTickerItems } from "@/lib/home-ticker-items";

/**
 * `GET /api/ticker?locale=ru` — the home page's running strip as data, for the
 * exchange's terminal (a separate app on the same origin, trientes.org/exchange).
 * The same builder as the page, the visitor's own currency (cookie or account),
 * hrefs as site paths. An unknown locale reads as English, never as an error:
 * the strip is decoration, and a broken one must not cost the terminal a request.
 */
export async function GET(req: Request) {
  const asked = new URL(req.url).searchParams.get("locale") ?? "en";
  const locale: Locale = (SUPPORTED_LOCALES as readonly string[]).includes(asked) ? (asked as Locale) : "en";
  const [feedRows, stats, rates, currency, fearGreed, pinned] = await Promise.all([
    readTop100(),
    readGlobalStats(),
    readExchangeRates(),
    getCurrency(),
    readFearGreed(),
    readPinnedCardRows(),
  ]);
  const th = await getTranslations({ locale, namespace: "home" });
  const tlist = await getTranslations({ locale, namespace: "listing" });
  const items = buildTickerItems({
    locale,
    phrases: th.raw("ticker.phrases"),
    rows: insertPinned(feedRows, pinned),
    stats,
    rates,
    currency,
    fearGreed,
    tlist: (k) => tlist(k as never),
  });
  return NextResponse.json(
    { items: items.map((it) => (it.kind === "chart" ? { ...it, kind: "stat" as const, points: undefined } : it)) },
    { headers: { "Cache-Control": "private, max-age=60" } },
  );
}
