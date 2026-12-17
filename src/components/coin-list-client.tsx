"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import type { ExchangeRates } from "@/lib/coingecko";
import type { ListRow } from "@/lib/pinned-coins";
import type { ListRowForClient } from "@/lib/sparkline-points";
import { CoinRow } from "./coin-row";
import type { Currency } from "@/lib/currency";

type SortKey = "rank" | "price" | "pctChange24h" | "marketCap" | "volume";
type SortDir = "asc" | "desc";

const SORT_FIELDS: Record<SortKey, (r: ListRow) => number> = {
  rank: (r) => r.rank,
  // Монета без цены или без объёма в сортировке по ним встаёт в хвост, а не
  // врёт нулём рядом с живыми — тот же приём, что у капитализации.
  price: (r) => r.priceUsd ?? 0,
  pctChange24h: (r) => r.pctChange24h ?? 0,
  marketCap: (r) => r.marketCapUsd ?? 0,
  volume: (r) => r.volume24hUsd ?? 0,
};

function SortHeader({
  label,
  field,
  currentKey,
  currentDir,
  onSort,
  align = "right",
}: {
  label: string;
  field: SortKey;
  currentKey: SortKey;
  currentDir: SortDir;
  onSort: (k: SortKey) => void;
  align?: "left" | "right";
}) {
  const isActive = currentKey === field;
  const arrow = isActive ? (currentDir === "asc" ? " ▲" : " ▼") : "";
  const alignCls = align === "right" ? "text-end" : "text-start";
  return (
    <th
      className={`${alignCls} font-medium px-5 py-4 cursor-pointer select-none hover:text-foreground transition-colors`}
      onClick={() => onSort(field)}
    >
      {label}
      <span className="num text-[10px]">{arrow}</span>
    </th>
  );
}

export function CoinListClient({
  rows,
  currency,
  rates,
  locale,
  watchedSet,
  watchedCardSet,
  isAuthed,
}: {
  /**
   * Строки уже прорежены: каждое их поле уезжает посетителю свойствами
   * клиентского компонента, и недельный ряд из 168 точек по семнадцать знаков
   * весил треть главной (замер 17.12.2026). Метку ставит только
   * `thinRowsForList` — передать сырые строки не компилируется.
   */
  rows: ListRowForClient<ListRow>[];
  currency: Currency;
  rates: ExchangeRates | null;
  locale: string;
  watchedSet: Set<string>;
  /**
   * Закладки на монеты, живущие одной карточкой. Свой набор: ключи у них из
   * другого пространства (`CoinCard.slug`), и в общем наборе закладка одной
   * монеты могла бы зажечь звёздочку другой.
   */
  watchedCardSet?: Set<string>;
  isAuthed: boolean;
}) {
  const t = useTranslations("listing");
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("rank");
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "rank" ? "asc" : "desc");
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = q
      ? rows.filter(
          (r) =>
            r.name.toLowerCase().includes(q) || r.symbol.toLowerCase().includes(q),
        )
      : rows;
    const fn = SORT_FIELDS[sortKey];
    const sorted = [...base].sort((a, b) => fn(a) - fn(b));
    if (sortDir === "desc") sorted.reverse();
    return sorted;
  }, [rows, query, sortKey, sortDir]);

  return (
    <div className="space-y-6">
      <input
        type="text"
        placeholder={t("search")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="bg-card border border-hairline rounded-md px-3 py-2 text-sm placeholder:text-muted focus:ring-1 focus:ring-accent outline-none w-full max-w-sm"
      />
      {/*
        Список один на обе ширины. Прежде тут стояли две разметки — таблица
        `hidden md:block` и карточки `md:hidden`, — и каждый посетитель получал
        обе: на телефоне треть элементов страницы не показывалась вовсе.
        Теперь строка одна (см. `CoinRow`), а вид задаёт ширина; поэтому у
        обёртки фон и рамка только с `md:` — на телефоне рамку носит сама
        строка-карточка.
      */}
      <div className="md:bg-card md:border md:border-hairline md:rounded-[20px] md:overflow-hidden md:overflow-x-auto">
        <table className="w-full max-md:block">
          <thead className="max-md:hidden">
            <tr className="text-[11px] uppercase tracking-[0.18em] text-muted border-b border-hairline">
              <SortHeader
                label={t("rank")}
                field="rank"
                currentKey={sortKey}
                currentDir={sortDir}
                onSort={toggleSort}
                align="left"
              />
              <th className="text-start font-medium px-5 py-4">{t("name")}</th>
              <SortHeader
                label={t("price")}
                field="price"
                currentKey={sortKey}
                currentDir={sortDir}
                onSort={toggleSort}
              />
              <th className="text-end font-medium px-5 py-4">{t("change1h")}</th>
              <SortHeader
                label={t("change24h")}
                field="pctChange24h"
                currentKey={sortKey}
                currentDir={sortDir}
                onSort={toggleSort}
              />
              <th className="text-end font-medium px-5 py-4">{t("change7d")}</th>
              <SortHeader
                label={t("marketCap")}
                field="marketCap"
                currentKey={sortKey}
                currentDir={sortDir}
                onSort={toggleSort}
              />
              <SortHeader
                label={t("volume24h")}
                field="volume"
                currentKey={sortKey}
                currentDir={sortDir}
                onSort={toggleSort}
              />
              <th className="text-start font-medium px-5 py-4">{t("sparkline7d")}</th>
              <th className="px-5 py-4 font-medium" />
            </tr>
          </thead>
          <tbody className="max-md:block max-md:space-y-2">
            {filtered.map((row) => (
              <CoinRow
                key={row.id}
                row={row}
                currency={currency}
                rates={rates}
                locale={locale}
                isWatched={
                  row.unranked
                    ? (watchedCardSet?.has(row.id) ?? false)
                    : watchedSet.has(row.id)
                }
                isAuthed={isAuthed}
                circulatingLabel={t("circulating")}
                priceStaleLabel={t("priceStale")}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
