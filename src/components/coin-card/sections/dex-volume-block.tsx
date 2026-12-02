import { getTranslations } from "next-intl/server";
import { formatCompact, formatFeeAmount } from "@/lib/format";

/**
 * Объём монеты на нашем обмене: совокупный и по парам.
 *
 * Строка рынка в таблице выше несёт **сумму** по всем парам монеты (так же, как
 * строка биржи в «Топ бирж» с слайса AD), и без разбивки эта сумма не
 * объяснима: у Taler её делают `TRI/TAL` и `TAL/DOT`, а вовсе не та пара,
 * которая стоит в строке. Поэтому разбивка — здесь, под таблицей, и у неё
 * сказано прямо, что это сделки клиентов, а не котировки маркетмейкера.
 *
 * Пары без сделок за сутки перечислять незачем — их просто больше, — но и
 * молчать о них нельзя: иначе «сделки в двух парах» не говорит, велика ли доля.
 */
export type DexVolumeRow = {
  pair: string;
  side: string;
  counter: string;
  via: string | null;
  coinVolume: number;
  volumeUsd: number | null;
  readAt: Date | string;
};

export async function DexVolumeBlock({
  rows,
  symbol,
}: {
  rows: DexVolumeRow[];
  symbol: string;
}) {
  const t = await getTranslations("coinCard.dexVolume");
  if (rows.length === 0) return null;

  const traded = rows
    .filter((r) => r.coinVolume > 0)
    .sort((a, b) => b.coinVolume - a.coinVolume);
  const coinTotal = rows.reduce((s, r) => s + r.coinVolume, 0);
  // Доллар суммы — сумма долларов строк, а не второе умножение: иначе на экране
  // стояли бы два числа одного смысла, посчитанных по-разному.
  const usdRows = rows.filter((r) => r.volumeUsd != null);
  const usdTotal = usdRows.length > 0 ? usdRows.reduce((s, r) => s + (r.volumeUsd ?? 0), 0) : null;
  const at = new Date(
    rows.reduce<Date>((max, r) => {
      const d = new Date(r.readAt);
      return d > max ? d : max;
    }, new Date(0)),
  )
    .toISOString()
    .slice(0, 16)
    .replace("T", " ");

  const amount = (value: number) => `${formatFeeAmount(value, 4)} ${symbol.toUpperCase()}`;

  return (
    <div className="mt-4 border border-hairline rounded-[16px] bg-card p-4 md:p-5">
      <h3 className="text-[13px] uppercase tracking-[0.12em] text-muted">{t("title")}</h3>
      {/* Крупное число — только когда есть что показать: «0 BTC ≈ $0.00» во всю
          строку кричит о том, чего не было, а словами это сказано ниже. */}
      {coinTotal > 0 ? (
        <p className="num text-[22px] md:text-[26px] font-bold tracking-[-0.02em] mt-1">
          {amount(coinTotal)}
          {usdTotal != null && (
            <span className="text-muted font-semibold"> ≈ {formatCompact(usdTotal)}</span>
          )}
        </p>
      ) : (
        <p className="text-sm mt-1">{t("none")}</p>
      )}
      <p className="text-xs text-muted mt-1">
        {t("pairs", { traded: traded.length, total: rows.length })} · {t("clientTrades")}
      </p>
      {/* Строка рынка выше несёт ту же сумму, а пара в ней — та, по которой у
          нас цена: без этой оговорки число в таблице читалось бы как объём
          одной пары. */}
      <p className="text-[11px] text-muted mt-1">{t("rowNote")}</p>

      {traded.length > 0 && (
        <ul className="mt-3 divide-y divide-hairline border-t border-hairline">
          {traded.map((r) => (
            <li key={r.pair} className="flex items-center justify-between gap-3 py-2.5">
              <span className="min-w-0">
                <span className="num text-sm">{r.pair}</span>
                {r.via && (
                  <span className="block text-[11px] text-muted">{t("via", { coin: r.via })}</span>
                )}
              </span>
              <span className="shrink-0 text-right">
                <span className="num text-sm block">{amount(r.coinVolume)}</span>
                {r.volumeUsd != null && (
                  <span className="num text-[11px] text-muted block">
                    ≈ {formatCompact(r.volumeUsd)}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      {traded.length > 0 && traded.length < rows.length && (
        <p className="text-[11px] text-muted mt-2">
          {t("quiet", { count: rows.length - traded.length })}
        </p>
      )}
      <p className="text-[11px] text-muted mt-2 num">{t("readAt", { at })} UTC</p>
    </div>
  );
}
