"use client";

import Image from "next/image";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { countryCodeFromName } from "@/lib/countries";
import { useCountryName } from "@/components/common/country-names";
import type { Exchange, ExchangeRates } from "@/lib/coingecko";
import { formatCompactInCurrency, type Currency } from "@/lib/currency";
import { ExchangeStar } from "@/components/exchange-star";

const VISIBLE = 25; // rows shown before "show all"
type TypeFilter = "ALL" | "CEX" | "DEX" | "HYBRID";
type TrustFilter = "ALL" | "10" | "25" | "50" | "100";

function trustBadgeCls(score: number | null): string {
  if (score === null) return "bg-card-alt text-muted";
  if (score >= 9) return "bg-up/15 text-up";
  if (score >= 7) return "bg-accent/15 text-accent";
  return "bg-down/15 text-down";
}

export function ExchangesTable({
  rows,
  currency,
  rates,
  watchedIds,
  isAuthed,
  locale,
  collapsible = true,
}: {
  rows: Exchange[];
  currency: Currency;
  rates: ExchangeRates | null;
  watchedIds: string[];
  isAuthed: boolean;
  locale: string;
  collapsible?: boolean;
}) {
  const t = useTranslations("exchanges");
  const [expanded, setExpanded] = useState(false);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("ALL");
  const [country, setCountry] = useState<string>("");
  const [trustFilter, setTrustFilter] = useState<TrustFilter>("ALL");
  const watched = new Set(watchedIds);
  const r = rates ?? {};
  const fmtV = (n: number) =>
    n <= 0 ? "—" : rates ? formatCompactInCurrency(n, currency, r) : `$${(n / 1e9).toFixed(2)}B`;

  const countryName = useCountryName();
  /** Имя страны из фида на языке страницы; незнакомое слово — как есть. */
  const landName = (raw: string | null | undefined) => {
    if (!raw) return null;
    const code = countryCodeFromName(raw);
    return code ? countryName(code) : raw;
  };
  const countryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const e of rows) if (e.country) set.add(e.country);
    // Фид записывает страну словом («Austria»), а человеку её называет язык
    // страницы. Разобралось имя в код — показываем перевод, нет («Panama Canal
    // Zone» страной не является) — показываем как есть.
    return Array.from(set)
      .map((value) => {
        const code = countryCodeFromName(value);
        return { value, label: landName(value) ?? value };
      })
      .sort((a, b) => a.label.localeCompare(b.label, locale));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, countryName, locale]);

  const filtered = useMemo(() => {
    return rows.filter((e) => {
      if (typeFilter !== "ALL" && e.exchangeType !== typeFilter) return false;
      if (country && e.country !== country) return false;
      if (trustFilter !== "ALL") {
        const limit = Number(trustFilter);
        const rank = e.trustScoreRank;
        if (rank == null || rank > limit) return false;
      }
      return true;
    });
  }, [rows, typeFilter, country, trustFilter]);

  const shown = collapsible && !expanded ? filtered.slice(0, VISIBLE) : filtered;
  const canCollapse = collapsible && filtered.length > VISIBLE;
  const filtersActive = typeFilter !== "ALL" || country !== "" || trustFilter !== "ALL";

  const chipCls = (active: boolean) =>
    "text-[12px] px-3 py-1.5 rounded-md border transition-all " +
    (active ? "bg-accent/15 text-accent border-accent/40" : "border-hairline text-muted hover:text-foreground");

  return (
    <>
      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="flex gap-1">
          {(["ALL", "CEX", "DEX", "HYBRID"] as TypeFilter[]).map((tf) => (
            <button key={tf} type="button" onClick={() => setTypeFilter(tf)} className={chipCls(typeFilter === tf)}>
              {tf === "ALL" ? t("filterAllTypes") : tf}
            </button>
          ))}
        </div>
        {/* `max-w-full`: ширину списка задаёт самая длинная строка, и «Saint Vincent
            and the Grenadines» растягивал полосу за край окна (живой замер 19 декабря:
            315 px при окне 280). Имя страны — на языке страницы там, где фид записал
            его знакомым словом; незнакомое показываем как есть (правило `countryLabel`). */}
        <select value={country} onChange={(e) => setCountry(e.target.value)}
          className="max-w-full min-w-0 truncate text-[12px] px-3 py-1.5 rounded-md border border-hairline bg-card text-foreground">
          <option value="">{t("filterAllCountries")}</option>
          {countryOptions.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
        <select value={trustFilter} onChange={(e) => setTrustFilter(e.target.value as TrustFilter)}
          className="text-[12px] px-3 py-1.5 rounded-md border border-hairline bg-card text-foreground">
          <option value="ALL">{t("filterAllRanks")}</option>
          <option value="10">{t("filterTopN", { n: 10 })}</option>
          <option value="25">{t("filterTopN", { n: 25 })}</option>
          <option value="50">{t("filterTopN", { n: 50 })}</option>
          <option value="100">{t("filterTopN", { n: 100 })}</option>
        </select>
        {filtersActive && (
          <button type="button"
            onClick={() => { setTypeFilter("ALL"); setCountry(""); setTrustFilter("ALL"); }}
            className="text-[12px] px-3 py-1.5 rounded-md border border-hairline text-muted hover:text-foreground">
            {t("clear")}
          </button>
        )}
        <span className="text-[11px] text-muted ms-auto">
          {filtered.length}/{rows.length}
        </span>
      </div>

      {/* Desktop table */}
      <div className="hidden md:block bg-card border border-hairline rounded-[20px] overflow-hidden overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="text-[11px] uppercase tracking-[0.18em] text-muted border-b border-hairline">
              <th className="w-10 px-3 py-4" />
              <th className="text-start font-medium px-5 py-4">{t("rank")}</th>
              <th className="text-start font-medium px-5 py-4">{t("name")}</th>
              <th className="text-start font-medium px-5 py-4">{t("trust")}</th>
              <th className="text-start font-medium px-5 py-4">{t("country")}</th>
              <th className="text-start font-medium px-5 py-4">{t("founded")}</th>
              <th className="text-end font-medium px-5 py-4">{t("volume24h")}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((e) => (
              <tr key={e.id} className="border-b border-hairline hover:bg-bg-tint transition-colors">
                <td className="px-3 py-5 text-center align-middle">
                  <ExchangeStar
                    exchangeId={e.id}
                    initialWatched={watched.has(e.id)}
                    isAuthed={isAuthed}
                    locale={locale}
                  />
                </td>
                <td className="num px-5 py-5 text-[13px] text-muted">{e.trustScoreRank ?? "—"}</td>
                <td className="px-5 py-5">
                  <div className="flex items-center gap-3">
                    {e.logoUrl && (
                      <Image src={e.logoUrl} alt="" width={28} height={28} className="rounded" unoptimized />
                    )}
                    <Link
                      href={`/${locale}/exchanges/${e.id}`}
                      className="font-medium text-[15px] hover:underline"
                    >
                      {e.name}
                    </Link>
                  </div>
                </td>
                <td className="px-5 py-5">
                  <span
                    className={`num text-[10px] uppercase tracking-[0.18em] px-2 py-1 rounded-sm font-medium ${trustBadgeCls(e.trustScore)}`}
                  >
                    {e.trustScore ?? "—"}/10
                  </span>
                </td>
                <td className="px-5 py-5 text-[13px] text-muted">{landName(e.country) ?? "—"}</td>
                <td className="num px-5 py-5 text-[13px] text-muted">{e.yearEstablished ?? "—"}</td>
                <td className="num text-end text-[13px] px-5 py-5 font-medium">{fmtV(e.volume24hUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile cards */}
      <div className="md:hidden space-y-2">
        {shown.map((e) => (
          <div key={e.id} className="bg-card border border-hairline rounded-[16px] p-4">
            <div className="flex items-center gap-3 mb-3">
              <ExchangeStar
                exchangeId={e.id}
                initialWatched={watched.has(e.id)}
                isAuthed={isAuthed}
                locale={locale}
              />
              {e.logoUrl && (
                <Image src={e.logoUrl} alt="" width={28} height={28} className="rounded flex-shrink-0" unoptimized />
              )}
              <div className="flex-1 min-w-0">
                <Link
                  href={`/${locale}/exchanges/${e.id}`}
                  className="font-medium hover:underline block truncate"
                >
                  {e.name}
                </Link>
                <div className="num text-[11px] text-muted">
                  {landName(e.country) ?? "—"} · {e.yearEstablished ?? "—"}
                </div>
              </div>
              <span
                className={`num text-[10px] uppercase tracking-[0.18em] px-2 py-1 rounded-sm font-medium flex-shrink-0 ${trustBadgeCls(e.trustScore)}`}
              >
                {e.trustScore ?? "—"}/10
              </span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="num text-[11px] text-muted uppercase tracking-wider">
                #{e.trustScoreRank ?? "—"}
              </span>
              <span className="num text-[14px] font-medium">{fmtV(e.volume24hUsd)}</span>
            </div>
          </div>
        ))}
      </div>

      {canCollapse && (
        <div className="mt-4 text-center">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="text-[12px] px-4 py-2 rounded-md font-medium border border-hairline text-muted hover:text-foreground transition-all uppercase tracking-wider"
          >
            {expanded ? t("collapse") : t("showAll", { count: rows.length })}
          </button>
        </div>
      )}
    </>
  );
}
