import { getTranslations } from "next-intl/server";
import { getCurrency } from "@/lib/get-currency";
import { readExchangeRates } from "@/lib/snapshot";
import { convert, formatCompactInCurrency, type Currency } from "@/lib/currency";
import { formatCompact } from "@/lib/format";
import { readChainTurnover24h } from "@/lib/chain-turnover-read";

/**
 * Оборот монеты в её собственной сети за сутки.
 *
 * Это **другое число**, чем объём на нашем обмене, и стоит оно отдельным
 * блоком именно поэтому: обмен — одна площадка, а сеть — всё движение монеты
 * между счетами, кем бы оно ни было сделано. Складывать их нельзя, и сравнивать
 * тоже: разбор — в `src/lib/chain-turnover.ts`.
 *
 * Валюты показываем три: доллар (в нём у нас цена монеты), евро и ту, что
 * выбрана на странице, — и только если она не совпала с первыми двумя. Каждая
 * из них получена **двумя пересчётами** (монета → доллар по нашему индексу,
 * доллар → валюта по курсу), и это сказано словами: придумывать точность,
 * которой нет, нельзя.
 */
export async function ChainTurnoverSection({
  chainKey,
  symbol,
  priceUsd,
}: {
  chainKey: string | null;
  symbol: string;
  priceUsd: number | null;
}) {
  if (!chainKey) return null;
  const view = await readChainTurnover24h(chainKey);
  if (!view) return null;

  const t = await getTranslations("coinCard.chainTurnover");
  const [currency, rates] = await Promise.all([getCurrency(), readExchangeRates()]);

  const coin = view.coin.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });
  const usd = priceUsd != null && priceUsd > 0 ? view.coin * priceUsd : null;

  // Доллар и евро — всегда, выбранная валюта — если она не одна из них.
  const shown: string[] = [];
  if (usd != null) {
    shown.push(formatCompact(usd));
    if (rates) {
      const eur = convert(usd, "EUR", rates);
      if (Number.isFinite(eur)) shown.push(formatCompactInCurrency(usd, "EUR", rates));
      const picked = currency as Currency;
      if (picked !== "USD" && picked !== "EUR") {
        const v = convert(usd, picked, rates);
        if (Number.isFinite(v)) shown.push(formatCompactInCurrency(usd, picked, rates));
      }
    }
  }

  const stamp = (d: Date) => d.toISOString().slice(0, 16).replace("T", " ");

  return (
    <div className="mt-4 border border-hairline rounded-[16px] bg-card p-4 md:p-5">
      <h3 className="text-[13px] uppercase tracking-[0.12em] text-muted">{t("title")}</h3>
      <p className="num text-[22px] md:text-[26px] font-bold tracking-[-0.02em] mt-1">
        {coin} {symbol.toUpperCase()}
      </p>
      {shown.length > 0 && <p className="num text-sm text-muted mt-1">≈ {shown.join(" · ")}</p>}
      <p className="text-xs text-muted mt-2">
        {t("what", { transfers: view.transfers })}
      </p>
      {/* Окно называем честно: пока суток не набралось, число меньше суточного
          не потому, что движения не было. */}
      <p className="text-[11px] text-muted mt-1">
        {view.full ? t("window") : t("windowPartial", { from: `${stamp(view.from)} UTC` })}
      </p>
      {view.missed > 0 && (
        <p className="text-[11px] text-muted mt-1">{t("missed", { count: view.missed })}</p>
      )}
      {usd != null && <p className="text-[11px] text-muted mt-1">{t("rateNote")}</p>}
      <p className="text-[11px] text-muted mt-1 num">{t("readAt", { at: stamp(view.to) })} UTC</p>
    </div>
  );
}
