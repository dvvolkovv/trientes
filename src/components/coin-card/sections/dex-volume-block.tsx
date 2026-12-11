import { getTranslations } from "next-intl/server";
import { formatCompact, formatFeeAmount } from "@/lib/format";
import type { DeclaredVolume } from "@/lib/coin-card-declared-volume";

/**
 * Объём монеты на нашем обмене: заявленный оператором, наш собственный и по
 * парам.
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
 * Заявленный оператором объём (слайс FQ) стоит **над** нашим чтением и по
 * валютам, в которых расплачивались: разбор — в
 * `src/lib/coin-card-declared-volume.ts`.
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
  /** Заявление оператора обмена: число в монете и когда его назвали. */
  declared = null,
}: {
  rows: DexVolumeRow[];
  symbol: string;
  rowHasPrice?: boolean;
  declared?: DeclaredVolume | null;
}) {
  const t = await getTranslations("coinCard.dexVolume");
  if (rows.length === 0 && !declared) return null;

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
  // Большое число читается только с разделителями тысяч — и латинскими
  // цифрами, как оборот в `circulating-line.tsx`: класс `.num` набран
  // моноширинным шрифтом без арабо-индийских глифов (решение FH).
  const declaredAmount = (value: number) =>
    new Intl.NumberFormat("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);

  return (
    <div className="mt-4 border border-hairline rounded-[16px] bg-card p-4 md:p-5">
      <h3 className="text-[13px] uppercase tracking-[0.12em] text-muted">{t("title")}</h3>

      {declared ? (
        <>
          {/* Крупно — заявление оператора: своим чтением мы видим только часть
              обменов, и прятать большее число под меньшим незачем.

              Валюты идут строками одного веса и без итоговой строки: суммы
              разных валют не складываются (правила CK, CL, EI), а «всего» тут
              было бы нашим вычислением, выданным за слово оператора. Порядок —
              его: переставить по величине значило бы выбрать за него главную
              валюту оборота. */}
          <ul className="mt-1 space-y-0.5">
            {declared.legs.map((leg) => (
              <li
                key={leg.currency}
                className="num text-[20px] md:text-[24px] font-bold tracking-[-0.02em]"
              >
                {declaredAmount(leg.amount)}{" "}
                <span className="text-muted font-semibold">{leg.currency}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted mt-1">
            {t("declaredBy")} ·{" "}
            <span className="num">{t("declaredAt", { at: stamp(declared.at) })} UTC</span>
          </p>
          {declared.legs.length > 1 && (
            <p className="text-[11px] text-muted mt-1">{t("declaredMixed")}</p>
          )}
          <p className="text-[11px] text-muted mt-1">{t("declaredNote")}</p>
        </>
      ) : coinTotal > 0 ? (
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
        <div className={declared ? "mt-3 pt-3 border-t border-hairline" : ""}>
          {/* Наше чтение остаётся видимым и под заявлением: оно про книги
              заявок, и это другое число, а не проверка чужого. */}
          {declared && (
            <p className="text-xs mt-0">
              <span className="text-muted">{t("oursLabel")}: </span>
              {coinTotal > 0 ? (
                <span className="num">
                  {amount(coinTotal)}
                  {usdTotal != null && <span className="text-muted"> ≈ {formatCompact(usdTotal)}</span>}
                </span>
              ) : (
                t("none")
              )}
            </p>
          )}
          <p className="text-xs text-muted mt-1">
            {t("pairs", { traded: traded.length, total: rows.length })} · {t("clientTrades")}
          </p>
          {/* Строка рынка выше несёт ту же сумму, а пара в ней — та, по которой у
              нас цена: без этой оговорки число в таблице читалось бы как объём
              одной пары. */}
          {rowHasPrice && <p className="text-[11px] text-muted mt-1">{t("rowNote")}</p>}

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
