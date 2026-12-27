import type { TickerItem } from "@/components/home-ticker";
import type { GlobalSnap, ExchangeRates } from "@/lib/coingecko";
import type { FearGreed } from "@/lib/fear-greed";
import type { ListRow } from "@/lib/pinned-coins";
import type { Currency } from "@/lib/currency";
import { formatCompactInCurrency, formatPriceInCurrency } from "@/lib/currency";
import { thinLinePoints } from "@/lib/sparkline-points";

/**
 * The home page's running strip: phrases (white) interleaved with live stats
 * (orange). One builder for the page and for `/api/ticker` — the exchange's
 * terminal runs the same strip above its head, and a second copy of these
 * rules would part from the first (the locales' list did once).
 */
export function buildTickerItems(input: {
  locale: string;
  phrases: unknown;
  rows: readonly Pick<ListRow, "id" | "symbol" | "name" | "priceUsd" | "sparkline7d">[];
  stats: GlobalSnap | null;
  rates: ExchangeRates | null;
  currency: Currency;
  fearGreed: FearGreed | null;
  tlist: (key: string) => string;
}): TickerItem[] {
  const { locale, rows, stats, rates, currency, fearGreed, tlist } = input;
  const phrases: string[] = Array.isArray(input.phrases)
    ? (input.phrases as unknown[]).filter((x): x is string => typeof x === "string")
    : [];

  // Groups keep related items side by side: everything inside one group runs
  // without a phrase between the entries.
  const statGroups: TickerItem[][] = [];
  const btc = rows.find((r) => r.id === "bitcoin") ?? rows.find((r) => r.symbol === "BTC");
  if (stats && rates) {
    statGroups.push([
      {
        kind: "stat",
        label: tlist("globalMarketCap"),
        value: formatCompactInCurrency(stats.totalMarketCapUsd, currency, rates),
        href: `/${locale}/markets`,
      },
    ]);
  }
  // BTC with its 7-day chart, followed immediately by the aggregate 24h
  // turnover of all crypto across all exchanges.
  const btcGroup: TickerItem[] = [];
  // Цены у строки может не быть вовсе (монета, живущая одной карточкой, до
  // первого подтверждённого рынка) — тогда в бегущую строку ей нечего нести.
  if (btc && rates && btc.priceUsd !== null) {
    // Ряд за неделю — 168 часовых точек; прорежённый, он читается линией, а не
    // шумом на 132 px строки. Правило одно на оба места показа: своя копия
    // прореживания лежала здесь и однажды разошлась бы со списком.
    const points = thinLinePoints(btc.sparkline7d);
    btcGroup.push({
      kind: "chart",
      label: btc.symbol,
      value: formatPriceInCurrency(btc.priceUsd, currency, rates),
      points,
      href: `/${locale}/coin/${btc.id}`,
      ariaLabel: `${btc.name} ${formatPriceInCurrency(btc.priceUsd, currency, rates)}`,
    });
  }
  // Zero means CoinGecko's /global briefly lost the number — skip the entry
  // rather than advertise a $0.00 market.
  if (stats && rates && stats.total24hVolumeUsd > 0) {
    btcGroup.push({
      kind: "stat",
      label: tlist("globalVolume"),
      value: formatCompactInCurrency(stats.total24hVolumeUsd, currency, rates),
      href: `/${locale}/markets`,
    });
  }
  if (btcGroup.length > 0) statGroups.push(btcGroup);
  if (stats && rates) {
    statGroups.push([
      {
        kind: "stat",
        label: tlist("btcDominance"),
        value: `${stats.btcDominancePct.toFixed(1)}%`,
        href: `/${locale}/markets`,
      },
    ]);
  }
  if (fearGreed) {
    const fngKey =
      {
        "extreme fear": "fng.extremeFear",
        fear: "fng.fear",
        neutral: "fng.neutral",
        greed: "fng.greed",
        "extreme greed": "fng.extremeGreed",
      }[fearGreed.classification.toLowerCase()] ?? null;
    const fngLabel = fngKey ? tlist(fngKey) : fearGreed.classification;
    statGroups.push([
      {
        kind: "stat",
        label: tlist("fearGreed"),
        value: `${fearGreed.value} · ${fngLabel}`,
        href: `/${locale}/markets`,
      },
    ]);
  }

  // Interleave: phrase, stat group, phrase, stat group, ... — phrases cycle if
  // shorter than the number of groups.
  const tickerItems: TickerItem[] = [];
  const maxLen = Math.max(phrases.length, statGroups.length);
  for (let i = 0; i < maxLen; i++) {
    if (phrases.length > 0) {
      tickerItems.push({ kind: "phrase", text: phrases[i % phrases.length] });
    }
    if (statGroups[i]) tickerItems.push(...statGroups[i]);
  }
  return tickerItems;
}
