import Image from "next/image";
import Link from "next/link";
import type { ExchangeRates } from "@/lib/coingecko";
import type { ListRow } from "@/lib/pinned-coins";
import { formatPercent, formatCountCompact } from "@/lib/format";
import { formatPriceInCurrency, formatCompactInCurrency, type Currency } from "@/lib/currency";
import { Sparkline } from "./sparkline";
import { WatchlistButton } from "./watchlist-button";

function pctClass(v: number | null): string {
  if (v === null) return "text-muted";
  return v >= 0 ? "text-up" : "text-down";
}

/**
 * Одна строка на обе ширины. Прежде список монет рисовался дважды — таблицей
 * для компьютера и карточками для телефона, — и обе разметки уходили по
 * проводу каждому: треть элементов главной человек с телефона не видел
 * никогда, но платил за них трафиком и временем. Теперь строка одна, а вид
 * задаёт ширина: на компьютере это ячейки таблицы, на узком экране та же
 * строка раскладывается сеткой в карточку.
 *
 * Отсюда правило вёрстки: отступы ячеек ставятся с `md:`, а на телефоне
 * место каждой ячейки названо явно (`max-md:col-start-*`/`row-start-*`).
 * Четыре столбца, которых в карточке не было и нет (1 ч, 7 дн,
 * капитализация, объём), на узком экране скрыты.
 */
const CELL = "md:px-5 md:py-5";

export function CoinRow({
  row,
  currency,
  rates,
  locale,
  isWatched,
  isAuthed,
  circulatingLabel,
  priceStaleLabel,
}: {
  row: ListRow;
  currency: Currency;
  rates: ExchangeRates | null;
  locale: string;
  isWatched: boolean;
  isAuthed: boolean;
  circulatingLabel: string;
  priceStaleLabel: string;
}) {
  const ratesOrEmpty = rates ?? {};
  const isBtc = row.symbol.toUpperCase() === "BTC";
  const fallbackBg = isBtc
    ? "bg-accent text-accent-foreground"
    : "bg-card-alt text-foreground";

  return (
    <tr
      className={
        "border-hairline hover:bg-bg-tint transition-colors md:border-b " +
        // Карточка на узком экране: та же строка, другая раскладка.
        "max-md:grid max-md:grid-cols-[auto_1fr_auto] max-md:items-center " +
        "max-md:gap-x-3 max-md:gap-y-1 max-md:border max-md:rounded-[16px] " +
        "max-md:bg-card max-md:p-4"
      }
    >
      {/* Номер строки в списке (`listNo`), а не место в мировом рейтинге:
          числа идут подряд, и у закреплённой монеты номер тоже есть. Там, где
          номера списка нет (закладки), по-прежнему виден `rank`. */}
      <td
        className={`num text-[13px] text-muted ${CELL} max-md:col-start-1 max-md:row-start-2 max-md:text-[11px]`}
      >
        <span className="md:hidden">#</span>
        {row.listNo ?? (row.unranked ? "—" : row.rank)}
      </td>
      <td className={`${CELL} max-md:col-start-1 max-md:col-span-2 max-md:row-start-1 max-md:min-w-0`}>
        <Link
          href={`/${locale}/coin/${row.id}`}
          className="flex items-center gap-3 hover:underline max-md:min-w-0"
        >
          {row.logoUrl ? (
            <Image
              src={row.logoUrl}
              alt=""
              width={28}
              height={28}
              className="rounded-full shrink-0"
              // Картинка идёт через свой домен: ссылка на чужой CDN в браузере
              // посетителя может и не открыться, а у нас всё будет «работать».
              // Пропускаем оптимизатор только для пути не-http(s) — файл из
              // `/uploads/` лежит мимо `public/` и оптимизатору не виден.
              unoptimized={!row.logoUrl.startsWith("http")}
            />
          ) : (
            <div
              className={`w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${fallbackBg}`}
              aria-hidden
            >
              {row.symbol[0]?.toUpperCase()}
            </div>
          )}
          <span className="font-medium text-[15px] max-md:truncate">{row.name}</span>
          <span className="num text-[11px] uppercase tracking-wider text-muted shrink-0">
            {row.symbol}
          </span>
        </Link>
      </td>
      {/* Цена: нет вовсе — «—», есть, но давно не подтверждалась — приглушена и
          с подсказкой (`priceStale`). Строка при этом остаётся на своём месте:
          присутствие монеты в списке — факт о ней, а не о свежести чужого
          ответа. */}
      <td
        className={
          `num text-end text-[15px] ${CELL} max-md:col-start-2 max-md:row-start-2 ` +
          `max-md:row-span-2 max-md:text-center max-md:text-[15px] ` +
          `min-[360px]:max-md:text-[18px] max-md:truncate max-md:min-w-0 ` +
          (row.priceStale ? "text-muted font-normal" : "font-medium")
        }
        data-live-price={row.id}
        title={row.priceStale ? priceStaleLabel : undefined}
      >
        {row.priceUsd === null
          ? "—"
          : rates
            ? formatPriceInCurrency(row.priceUsd, currency, ratesOrEmpty)
            : `$${row.priceUsd.toFixed(2)}`}
      </td>
      <td className={`num text-end text-[13px] ${CELL} max-md:hidden ${pctClass(row.pctChange1h)}`}>
        {formatPercent(row.pctChange1h)}
      </td>
      <td
        className={`num text-end text-[13px] ${CELL} max-md:col-start-1 max-md:row-start-3 max-md:text-[12px] max-md:text-start ${pctClass(row.pctChange24h)}`}
      >
        {formatPercent(row.pctChange24h)}
      </td>
      <td className={`num text-end text-[13px] ${CELL} max-md:hidden ${pctClass(row.pctChange7d)}`}>
        {formatPercent(row.pctChange7d)}
      </td>
      {/* Вместо капитализации — оборот в монетах, если капитализации нет. */}
      <td className={`num text-end text-[13px] text-muted ${CELL} max-md:hidden`}>
        {row.marketCapUsd !== null
          ? rates
            ? formatCompactInCurrency(row.marketCapUsd, currency, ratesOrEmpty)
            : `$${(row.marketCapUsd / 1e9).toFixed(2)}B`
          : row.circulatingSupply !== null
            ? <span title={circulatingLabel}>
                {/* Тикер в столбце не пишем — решение владельца: столбец
                    числовой, а что это за число, говорит подсказка. */}
                {formatCountCompact(row.circulatingSupply)}
              </span>
            : "—"}
      </td>
      <td className={`num text-end text-[13px] text-muted ${CELL} max-md:hidden`}>
        {row.volume24hUsd === null
          ? "—"
          : rates
            ? formatCompactInCurrency(row.volume24hUsd, currency, ratesOrEmpty)
            : `$${(row.volume24hUsd / 1e9).toFixed(2)}B`}
      </td>
      <td className={`${CELL} max-md:col-start-3 max-md:row-start-2 max-md:row-span-2 max-md:justify-self-end`}>
        {/* Один график на обе ширины: размер задаёт класс, а не атрибуты —
            иначе пришлось бы рисовать его дважды. */}
        <Sparkline
          points={row.sparkline7d}
          // Ниже 360 px график ужимается: цена — главное число строки, и
          // обрезать её ради графика нельзя (замер на 280 и 320 px).
          className="w-16 min-[360px]:w-20 h-6 md:w-[120px] md:h-9"
        />
      </td>
      <td
        className={`text-center ${CELL} max-md:col-start-3 max-md:row-start-1 max-md:justify-self-end`}
      >
        {/* Звёздочка есть у каждой строки: у монеты, живущей одной карточкой,
            закладка ложится в свою таблицу (`CardWatchlist`) — строки `Coin`
            у неё нет по замыслу. */}
        <WatchlistButton
          coinId={row.id}
          initialWatched={isWatched}
          isAuthed={isAuthed}
          locale={locale}
          kind={row.unranked ? "card" : "coin"}
        />
      </td>
    </tr>
  );
}
