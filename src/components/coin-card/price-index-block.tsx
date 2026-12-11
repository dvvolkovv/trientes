import { getTranslations } from "next-intl/server";
import { formatCompact, formatCountCompact, formatPercent, formatPrice } from "@/lib/format";
import { getProvenance } from "@/lib/coin-card-provenance";
import { indexStale } from "@/lib/coin-card-index-age";
import { ProvenanceBadge } from "./provenance-badge";
import { IndexMethodology } from "./index-methodology";
import { CirculatingLine } from "./circulating-line";
import type { CirculatingView } from "@/lib/coin-card-circulating";
import type { DeclaredVolume } from "@/lib/coin-card-declared-volume";

export type PriceIndexView = {
  priceUsd: number;
  change24h: number | null;
  volumeUsd24h: number;
  marketCount: number;
  confidence: string;
  computedAt: Date | string;
};

/**
 * Собственный ценовой индекс в шапке карточки. Показывается там, где он
 * единственный источник цены — у самостоятельно залистингованных монет,
 * которых CoinGecko не знает.
 */
export async function PriceIndexBlock({
  index,
  provenance,
  circulating,
  symbol,
  supplyAt,
  declaredVolume = null,
}: {
  index: PriceIndexView;
  provenance: unknown;
  circulating: CirculatingView | null;
  symbol: string;
  supplyAt: Date | string | null;
  /** Объём, заявленный оператором обмена (слайс FQ). */
  declaredVolume?: DeclaredVolume | null;
}) {
  const t = await getTranslations("coinCard.index");
  const up = (index.change24h ?? 0) >= 0;
  const at = new Date(index.computedAt).toISOString().slice(0, 16).replace("T", " ");
  // Индекс пересчитывается из подтверждённых рынков, и сбой прежние числа не
  // стирает (слайс C). Поэтому цена, которой никто не подтверждал полдня,
  // подписывается «последняя известная» и показывается приглушённо: тот же
  // шрифт, что у живой цены, выдавал бы вчерашнюю котировку за сегодняшнюю
  // (живой случай 10 декабря — закрытая торговля TAL на нашем обмене).
  const stale = indexStale(index.computedAt, new Date());

  return (
    <div className="mt-5">
      <div className="flex flex-wrap items-baseline gap-3">
        <span
          className={`num text-[32px] md:text-[40px] font-bold tracking-[-0.03em] ${
            stale ? "text-muted" : ""
          }`}
        >
          {formatPrice(index.priceUsd)}
        </span>
        {index.change24h != null && (
          <span className={`num text-[16px] font-semibold ${up ? "text-up" : "text-down"}`}>
            {formatPercent(index.change24h)}
          </span>
        )}
        <ProvenanceBadge entry={getProvenance(provenance, "price")} />
      </div>
      <div className="text-xs text-muted mt-1 num">
        {/* Объём показываем, только когда он есть: наш обмен его не публикует
            вовсе, и «$0.00» читалось бы как «торгов не было».

            Заявленный оператором объём (слайс FQ) вытесняет здесь наше число:
            у объёма на экране должен быть один автор, иначе шапка и блок ниже
            читаются как спор двух чисел (правило CV «один факт — одно место»).
            Наше чтение остаётся там же, в блоке, и названо своими словами. */}
        {declaredVolume ? (
          <>
            {t("volumeDeclared", {
              /* Валюты перечисляются подряд и без итога: суммы разных валют не
                 складываются, а выбрать одну «главную» значило бы решить за
                 оператора (правила CK, CL, EI). Кратко — потому что строка
                 шапки это сводка; полные числа с центами стоят в блоке ниже. */
              value: declaredVolume.legs
                .map((l) => `${formatCountCompact(l.amount)} ${l.currency}`)
                .join(" · "),
            })}{" "}
            ·{" "}
          </>
        ) : index.volumeUsd24h > 0 ? (
          <>{t("volume", { value: formatCompact(index.volumeUsd24h) })} · </>
        ) : null}
        {stale ? <>{t("stale")} · </> : null}
        {t(`confidence.${index.confidence}`)} · {at} UTC
      </div>
      <CirculatingLine view={circulating} symbol={symbol} at={supplyAt} />
      <div className="mt-1">
        <IndexMethodology marketCount={index.marketCount} />
      </div>
    </div>
  );
}
