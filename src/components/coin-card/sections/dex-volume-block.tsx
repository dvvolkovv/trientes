import { getTranslations } from "next-intl/server";
import { formatCompact, formatFeeAmount } from "@/lib/format";

/**
 * Объём монеты на нашем обмене: по валютам обмена, наш собственный и по парам.
 *
 * Строка рынка в таблице выше несёт **сумму** по всем парам монеты (так же, как
 * строка биржи в «Топ бирж» с слайса AD), и без разбивки эта сумма не
 * объяснима: у Taler её делают `TRI/TAL` и `TAL/DOT`, а вовсе не та пара,
 * которая стоит в строке. Поэтому разбивка — здесь, под таблицей, и у неё
 * сказано прямо, что это сделки клиентов, а не котировки маркетмейкера.
 *
 * Пары без сделок за сутки перечислять незачем — их просто больше, — но и
 * молчать о них нельзя: иначе «сделки в двух парах» не говорит, велика ли доля.
 *
 * Оборот провайдера ликвидности (слайс FQ) здесь **не показывается**: это
 * числа другого автора, и у него своя строка в таблице рынков и своя плитка
 * под ней (`provider-volume-block.tsx`). Прятать своё чтение за чужим словом
 * нельзя — наш объём это наш факт, и он стоит крупным числом (решение
 * владельца 11.12.2026).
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
  /**
   * Несёт ли строка рынка выше цену. Торговлю закрыли — цены в ней нет, и
   * оговорка «пара там — источник нашей цены» становится неправдой: подпись,
   * которая спорит с таблицей над ней, хуже её отсутствия (правило CV «один
   * факт — одно место»).
   */
  rowHasPrice = true,
  /**
   * Вошли ли в объём строки рынка переносы монеты между её сетями (слайс FS).
   * Тогда суммы здесь и там **не равны**, и подпись «та же сумма» становится
   * неправдой — а подпись-ложь хуже её отсутствия (правило AI).
   */
  rowHasTransfers = false,
}: {
  rows: DexVolumeRow[];
  symbol: string;
  rowHasPrice?: boolean;
  rowHasTransfers?: boolean;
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
  // Пары читаются с разным сроком: торговавшие — раз в две минуты, молчащие —
  // раз в полчаса (`dex-pair-activity.ts`). Поэтому один штамп на весь блок
  // соврал бы в одну из двух сторон: по самому свежему чтению — о молчащих, по
  // самому ветхому — о показанных числах. Штампа два, и каждый о своём.
  const stamp = (d: Date) => d.toISOString().slice(0, 16).replace("T", " ");
  const oldestOf = (list: DexVolumeRow[]): Date | null =>
    list.length === 0
      ? null
      : list
          .map((r) => new Date(r.readAt))
          .reduce((min, d) => (d < min ? d : min));

  const quiet = rows.filter((r) => r.coinVolume <= 0);
  // Свежесть показанных чисел — по самому ветхому из них: сумма верна на тот
  // миг, когда прочитано последнее её слагаемое.
  const at = stamp(oldestOf(traded) ?? oldestOf(rows) ?? new Date());
  const quietAt = oldestOf(quiet);

  const ticker = symbol.toUpperCase();
  const amount = (value: number) => `${formatFeeAmount(value, 4)} ${ticker}`;

  return (
    <div className="mt-4 border border-hairline rounded-[16px] bg-card p-4 md:p-5">
      <h3 className="text-[13px] uppercase tracking-[0.12em] text-muted">{t("title")}</h3>

      {coinTotal > 0 ? (
        /* Крупное число — только когда есть что показать: «0 BTC ≈ $0.00» во всю
           строку кричит о том, чего не было, а словами это сказано ниже. */
        <p className="num text-[22px] md:text-[26px] font-bold tracking-[-0.02em] mt-1">
          {amount(coinTotal)}
          {usdTotal != null && (
            <span className="text-muted font-semibold"> ≈ {formatCompact(usdTotal)}</span>
          )}
        </p>
      ) : (
        <p className="text-sm mt-1">{t("none")}</p>
      )}

      {rows.length > 0 && (
        <div>
          <p className="text-xs text-muted mt-1">
            {t("pairs", { traded: traded.length, total: rows.length })} · {t("clientTrades")}
          </p>
          {/* Строка рынка выше несёт ту же сумму, а пара в ней — та, по которой у
              нас цена: без этой оговорки число в таблице читалось бы как объём
              одной пары. */}
          {rowHasPrice && (
            <p className="text-[11px] text-muted mt-1">
              {rowHasTransfers ? t("rowNoteTransfers") : t("rowNote")}
            </p>
          )}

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
                  <span className="shrink-0 text-end">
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

          {quiet.length > 0 && (
            <p className="text-[11px] text-muted mt-2">
              {t("quiet", { count: quiet.length })}
              {quietAt && <span className="num"> · {t("quietAt", { at: stamp(quietAt) })} UTC</span>}
            </p>
          )}
          <p className="text-[11px] text-muted mt-2 num">{t("readAt", { at })} UTC</p>
        </div>
      )}
    </div>
  );
}
