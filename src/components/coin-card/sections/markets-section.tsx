import { Fragment } from "react";
import Image from "next/image";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { getProvenance } from "@/lib/coin-card-provenance";
import { formatCoinAmount, formatCompact, formatPercent, formatPrice } from "@/lib/format";
import { isOwnDexMarket } from "@/lib/coin-card-dex-market";
import { dexUrlWithLang } from "@/lib/dex-link";
import { connectorIdOfMarket, exchangeDirectoryForMarkets } from "@/lib/exchange-directory";
import { ProvenanceBadge } from "../provenance-badge";
import { ExternalLink } from "../external-link";
import { DexVolumeBlock, type DexVolumeRow } from "./dex-volume-block";
import { ProviderVolumeBlock } from "./provider-volume-block";
import { providerMarketRow } from "@/lib/coin-card-provider-market";
import type { DeclaredProvider, DeclaredVolume } from "@/lib/coin-card-declared-volume";

type Market = {
  id: string;
  kind: string;
  exchangeId: string | null;
  exchangeName: string;
  pair: string;
  tradeUrl: string | null;
  chain: string | null;
  priceUsd: number | null;
  volumeUsd24h: number | null;
  /** Сколько из объёма пришло переносами монеты между её сетями (слайс FS). */
  transferCoin24h: number | null;
  change24h: number | null;
  isOutlier: boolean;
  checkError: string | null;
  confirmedAt: Date | string | null;
};

/** Ошибки, которые говорят о самом заявлении, а не о нашей связи с биржей. */
const CLAIM_ERRORS = new Set(["pair_not_found", "base_mismatch"]);

/**
 * Статус строки одним словом. Три состояния и три смысла: ошибка заявления
 * (проект назвал пару, которой нет), ошибка связи с биржей, и обычное
 * «проверено». Цвет повторяет смысл, а не красит ради цвета.
 */
function statusTone(m: Market): "bad" | "muted" | "good" {
  if (m.checkError) return CLAIM_ERRORS.has(m.checkError) ? "bad" : "muted";
  if (m.isOutlier) return "muted";
  return m.confirmedAt ? "good" : "muted";
}

const TONE_CLASS: Record<"bad" | "muted" | "good", string> = {
  bad: "text-down border-down/40 bg-down/10",
  muted: "text-muted border-hairline bg-bg-tint",
  good: "text-up border-up/40 bg-up/10",
};

export async function MarketsSection({
  markets,
  provenance,
  dexVolumes = [],
  symbol,
  declaredVolume = null,
  declaredProvider = null,
}: {
  markets: Market[];
  provenance: unknown;
  /** Разбивка объёма нашего обмена по парам монеты (слайс CX). */
  dexVolumes?: DexVolumeRow[];
  symbol: string;
  /** Оборот обмена по валютам (слайс FQ). */
  declaredVolume?: DeclaredVolume | null;
  /** Кто эти средства обменивает. */
  declaredProvider?: DeclaredProvider | null;
}) {
  const t = await getTranslations("coinCard");
  if (markets.length === 0) return null;
  const locale = await getLocale();
  // Логотип и адрес карточки биржи — из каталога, одним запросом на таблицу.
  const directory = await exchangeDirectoryForMarkets(markets);

  // Провайдер ликвидности: своя строка в таблице и своя плитка под ней. Числа
  // принадлежат ему, а не нашему обмену, — разбор в `coin-card-provider-market.ts`.
  const provider = providerMarketRow(symbol, declaredVolume, declaredProvider);

  const hasPrices = markets.some((m) => m.priceUsd != null);
  // Свой обмен — первой строкой: у монеты, которой нет на биржах, он
  // единственный рынок, и искать его в хвосте списка бессмысленно.
  const rows = [...markets].sort(
    (a, b) => Number(isOwnDexMarket(b)) - Number(isOwnDexMarket(a)),
  );

  const statusLabel = (m: Market) =>
    m.checkError
      ? t(`market.error.${m.checkError}`)
      : m.isOutlier
        ? t("market.outlier")
        : m.confirmedAt
          ? t("market.confirmed")
          : t("market.claimed");

  const price = (m: Market) => (m.priceUsd != null ? formatPrice(m.priceUsd) : "—");
  const volume = (m: Market) => (m.volumeUsd24h != null ? formatCompact(m.volumeUsd24h) : "—");
  /**
   * Переносы монеты между её сетями входят в объём строки (слайс FS), и это
   * сказано у самого числа: иначе объём расходился бы с разбивкой по парам под
   * таблицей, и человек не узнал бы, откуда разница. Отдельной строки «переносы»
   * в таблице нет — это тот же обмен, а не второй рынок.
   */
  const transferNote = (m: Market) =>
    m.volumeUsd24h != null && m.transferCoin24h != null && m.transferCoin24h > 0
      ? t("market.transfersIncluded", {
          amount: formatCoinAmount(m.transferCoin24h, locale),
          ticker: symbol.toUpperCase(),
        })
      : null;
  const changeClass = (m: Market) =>
    m.change24h == null ? "text-muted" : m.change24h >= 0 ? "text-up" : "text-down";

  /**
   * Биржа строки: логотип и ссылка внутрь сайта — на её карточку. У нашего
   * обмена карточки в каталоге нет, и выдумывать её незачем: страница обмена и
   * есть его карточка, адрес лежит в `tradeUrl` — и язык сайта в него
   * дописывает рендер: в базе строка одна на все локали.
   */
  const exchangeCell = (m: Market, own: boolean) => {
    const entry = own ? null : directory.get(connectorIdOfMarket(m) ?? "");
    return (
      <span className="inline-flex items-center gap-2 whitespace-nowrap">
        {own ? (
          <Image
            src="/logo.png"
            alt=""
            width={20}
            height={20}
            className="rounded-full border border-hairline shrink-0"
          />
        ) : entry?.logoUrl ? (
          <Image
            src={entry.logoUrl}
            alt=""
            width={20}
            height={20}
            className="rounded-full border border-hairline shrink-0"
            unoptimized
          />
        ) : (
          // Место под знак занято всегда — иначе строка биржи без логотипа
          // уезжает влево относительно соседних.
          <span className="w-5 h-5 shrink-0 rounded-full bg-bg-tint border border-hairline" />
        )}
        {own ? (
          <>
            <ExternalLink
              href={m.tradeUrl && dexUrlWithLang(m.tradeUrl, locale)}
              className="text-accent hover:underline"
            >
              {m.exchangeName}
            </ExternalLink>
            {!m.tradeUrl && m.exchangeName}
          </>
        ) : entry ? (
          <Link
            href={`/${locale}/exchanges/${entry.id}`}
            className="text-accent hover:underline"
          >
            {m.exchangeName}
          </Link>
        ) : (
          m.exchangeName
        )}
      </span>
    );
  };

  const kindLabel = (m: Market) => (m.chain ? `${m.kind} · ${m.chain}` : m.kind);

  return (
    <section id="card-markets" className="scroll-mt-24">
      <h2 className="text-[24px] md:text-[28px] font-bold tracking-[-0.025em] mb-4">
        {t("sections.markets")}
        <ProvenanceBadge entry={getProvenance(provenance, "markets")} />
      </h2>

      {/* Широкий экран: таблица. Каждая колонка выровнена так же, как её
          заголовок, — число под числом, подпись под подписью. */}
      <div className="hidden md:block border border-hairline rounded-[16px] bg-card overflow-hidden">
        <table className="w-full text-sm table-fixed">
          <thead className="text-muted text-[11px] uppercase tracking-[0.15em]">
            <tr className="border-b border-hairline">
              <th className="text-start font-medium px-5 py-3.5 w-[22%]">{t("market.exchange")}</th>
              <th className="text-center font-medium px-3 py-3.5 w-[18%]">{t("market.pair")}</th>
              <th className="text-center font-medium px-3 py-3.5 w-[14%]">{t("market.kind")}</th>
              {hasPrices && (
                <th className="text-center font-medium px-3 py-3.5 w-[14%]">{t("market.price")}</th>
              )}
              {hasPrices && (
                <th className="text-center font-medium px-3 py-3.5 w-[10%]">
                  {t("market.change24h")}
                </th>
              )}
              {hasPrices && (
                <th className="text-center font-medium px-3 py-3.5 w-[12%]">
                  {t("market.volume24h")}
                </th>
              )}
              <th className="text-center font-medium px-3 py-3.5 w-[14%]">{t("market.status")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => {
              const own = isOwnDexMarket(m);
              return (
                <tr
                  key={m.id}
                  className={`border-b border-hairline last:border-0 align-middle transition-colors hover:bg-bg-tint/60 ${
                    own ? "bg-bg-tint" : ""
                  }`}
                >
                  <td className="px-5 py-3.5 truncate">{exchangeCell(m, own)}</td>
                  <td className="px-3 py-3.5 text-center num whitespace-nowrap">{m.pair}</td>
                  <td className="px-3 py-3.5 text-center text-muted text-[12px] whitespace-nowrap">
                    {kindLabel(m)}
                  </td>
                  {hasPrices && (
                    <td className="px-3 py-3.5 text-center num whitespace-nowrap">{price(m)}</td>
                  )}
                  {hasPrices && (
                    <td className={`px-3 py-3.5 text-center num ${changeClass(m)}`}>
                      {m.change24h != null ? formatPercent(m.change24h) : "—"}
                    </td>
                  )}
                  {hasPrices && (
                    <td className="px-3 py-3.5 text-center whitespace-nowrap">
                      <span className="num">{volume(m)}</span>
                      {transferNote(m) && (
                        <span className="block text-[10px] text-muted whitespace-normal mt-0.5 leading-tight">
                          {transferNote(m)}
                        </span>
                      )}
                    </td>
                  )}
                  <td className="px-3 py-3.5 text-center">
                    <span
                      className={`inline-block text-[10px] uppercase tracking-[0.1em] border rounded-full px-2 py-0.5 ${
                        TONE_CLASS[statusTone(m)]
                      }`}
                      title={m.isOutlier ? t("market.outlierHint") : undefined}
                    >
                      {statusLabel(m)}
                    </span>
                  </td>
                </tr>
              );
            })}
            {provider && (
              <tr className="border-b border-hairline last:border-0 align-middle bg-bg-tint/60">
                <td className="px-5 py-3.5 truncate">
                  <span className="inline-flex items-center gap-2 whitespace-nowrap">
                    {provider.provider.logoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={provider.provider.logoUrl}
                        alt=""
                        width={20}
                        height={20}
                        className="w-5 h-5 rounded-full border border-hairline object-cover shrink-0"
                      />
                    ) : (
                      <span className="w-5 h-5 shrink-0 rounded-full bg-bg-tint border border-hairline" />
                    )}
                    {provider.provider.url ? (
                      <a
                        href={provider.provider.url}
                        target="_blank"
                        rel="nofollow noopener noreferrer"
                        className="text-accent hover:underline"
                      >
                        {provider.provider.name}
                      </a>
                    ) : (
                      provider.provider.name
                    )}
                  </span>
                </td>
                {/* Пар столько же, сколько валют расчёта, и числа напротив них
                    стоят строка в строку: сумма каждой валюты своя, в один итог
                    они не складываются (правила CK, CL, EI).

                    Столбики выравниваются сеткой, а не центровкой каждой
                    строки: у «485.78M» и «22.32M» разная длина, и по центру их
                    края разъезжаются. Сетка держит число правым краем, валюту
                    левым, а весь блок стоит по середине ячейки — и по
                    горизонтали, и по вертикали. */}
                <td className="px-3 py-3.5 align-middle text-center num whitespace-nowrap leading-5">
                  <span className="inline-grid justify-items-start gap-y-0.5">
                    {provider.legs.map((leg) => (
                      <span key={leg.currency}>{leg.pair}</span>
                    ))}
                  </span>
                </td>
                <td
                  className="px-3 py-3.5 align-middle text-center text-muted text-[12px] whitespace-nowrap"
                  title={t("market.otcHint")}
                >
                  {t("market.otc")}
                </td>
                {hasPrices && (
                  <td className="px-3 py-3.5 align-middle text-center num text-muted">—</td>
                )}
                {hasPrices && (
                  <td className="px-3 py-3.5 align-middle text-center num text-muted">—</td>
                )}
                {hasPrices && (
                  <td className="px-3 py-3.5 align-middle text-center num whitespace-nowrap leading-5">
                    <span className="inline-grid grid-cols-[auto_auto] gap-x-1.5 gap-y-0.5 items-baseline">
                      {provider.legs.map((leg) => (
                        <Fragment key={leg.currency}>
                          <span className="text-end">{leg.compact}</span>
                          <span className="text-muted text-start">{leg.currency}</span>
                        </Fragment>
                      ))}
                    </span>
                  </td>
                )}
                <td className="px-3 py-3.5 align-middle text-center">
                  <span className="inline-block text-[10px] uppercase tracking-[0.1em] border rounded-full px-2 py-0.5 text-up border-up/40 bg-up/10">
                    {t("market.confirmedByOperator")}
                  </span>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Узкий экран: карточка на рынок. Таблица в семь колонок на телефоне
          читается только боковой прокруткой, а прокрутки на сайте нет. */}
      <ul className="md:hidden space-y-2">
        {rows.map((m) => {
          const own = isOwnDexMarket(m);
          return (
            <li
              key={m.id}
              className={`border border-hairline rounded-[14px] p-3.5 ${own ? "bg-bg-tint" : "bg-card"}`}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate">{exchangeCell(m, own)}</span>
                {/* Длинная причина («обмен сейчас не назвал цену по этой паре») переносится в пределах
                    половины строки: без переноса она распирала карточку на 715 px при окне 390. */}
                <span
                  className={`max-w-[55%] text-center leading-snug text-[10px] uppercase tracking-[0.1em] border rounded-[10px] px-2 py-0.5 ${
                    TONE_CLASS[statusTone(m)]
                  }`}
                >
                  {statusLabel(m)}
                </span>
              </div>
              <div className="mt-1 text-center num text-[13px]">
                {m.pair}
                <span className="text-muted text-[11px]"> · {kindLabel(m)}</span>
              </div>
              {hasPrices && (
                <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <div className="min-w-0">
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-muted">
                      {t("market.price")}
                    </dt>
                    <dd className="num text-[13px] truncate">{price(m)}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-muted">
                      {t("market.change24h")}
                    </dt>
                    <dd className={`num text-[13px] truncate ${changeClass(m)}`}>
                      {m.change24h != null ? formatPercent(m.change24h) : "—"}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-muted">
                      {t("market.volume24h")}
                    </dt>
                    <dd className="num text-[13px] truncate">{volume(m)}</dd>
                  </div>
                </dl>
              )}
              {hasPrices && transferNote(m) && (
                <p className="mt-2 text-[11px] text-muted leading-tight">{transferNote(m)}</p>
              )}
            </li>
          );
        })}
        {provider && (
          <li className="border border-hairline rounded-[14px] p-3.5 bg-bg-tint/60">
            <div className="flex items-center justify-between gap-3">
              <span className="min-w-0 truncate inline-flex items-center gap-2">
                {provider.provider.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={provider.provider.logoUrl}
                    alt=""
                    width={20}
                    height={20}
                    className="w-5 h-5 rounded-full border border-hairline object-cover shrink-0"
                  />
                ) : (
                  <span className="w-5 h-5 shrink-0 rounded-full bg-bg-tint border border-hairline" />
                )}
                <span className="truncate">{provider.provider.name}</span>
              </span>
              <span className="shrink-0 text-[10px] uppercase tracking-[0.1em] border rounded-full px-2 py-0.5 text-muted border-hairline bg-bg-tint">
                {t("market.confirmedByOperator")}
              </span>
            </div>
            <div className="mt-0.5 text-muted text-[11px]">
              {t("market.otc")} · {t("market.otcHint")}
            </div>
            <ul className="mt-2 divide-y divide-hairline border-t border-hairline">
              {provider.legs.map((leg) => (
                <li key={leg.currency} className="flex items-center justify-between gap-3 py-2">
                  <span className="num text-[13px] text-muted">{leg.pair}</span>
                  {/* Число правым краем, валюта своим столбиком: суммы разной
                      длины иначе разъезжаются краями. */}
                  <span className="num text-[13px] grid grid-cols-[auto_auto] gap-x-1.5 items-baseline">
                    <span className="text-end">{leg.compact}</span>
                    <span className="text-muted text-start w-10">{leg.currency}</span>
                  </span>
                </li>
              ))}
            </ul>
          </li>
        )}
      </ul>

      <DexVolumeBlock
        rows={dexVolumes}
        symbol={symbol}
        rowHasPrice={markets.some((m) => isOwnDexMarket(m) && m.priceUsd != null)}
        rowHasTransfers={markets.some(
          (m) => isOwnDexMarket(m) && (m.transferCoin24h ?? 0) > 0 && m.volumeUsd24h != null,
        )}
      />
      {provider && <ProviderVolumeBlock row={provider} />}
    </section>
  );
}
