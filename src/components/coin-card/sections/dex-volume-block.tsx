import { getTranslations } from "next-intl/server";
import { formatCompact, formatFeeAmount } from "@/lib/format";
import type { DeclaredProvider, DeclaredVolume } from "@/lib/coin-card-declared-volume";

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
 * Объём по валютам (слайс FQ) стоит **над** нашим чтением и показан так же,
 * как остальные числа обмена: без выделения в заголовок и без подписи «по
 * данным оператора» (решение владельца 11.12.2026 — числа принадлежат самому
 * обмену, а не чьему-то заявлению о нём). Штампа у них нет вовсе: срок у этих
 * данных свой, суточный, и он назван словами. Кто именно обменивает средства,
 * сказано строкой провайдера ликвидности. Разбор — в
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
  /** Оборот обмена по валютам, в которых расплачивались. */
  declared = null,
  /** Кто эти средства обменивает. */
  provider = null,
}: {
  rows: DexVolumeRow[];
  symbol: string;
  rowHasPrice?: boolean;
  declared?: DeclaredVolume | null;
  provider?: DeclaredProvider | null;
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
          {/* Валюты идут строками одного веса и без итога: суммы разных валют
              не складываются (правила CK, CL, EI), а «всего» тут было бы нашим
              вычислением. Порядок — тот, в каком их назвали: переставить по
              величине значило бы выбрать главную валюту оборота за обмен.

              Вид — такой же, как у разбивки по парам ниже: эти числа принадлежат
              обмену наравне с остальными, и выделять их крупнее незачем
              (решение владельца 11.12.2026). */}
          <ul className="mt-2 divide-y divide-hairline border-y border-hairline">
            {declared.legs.map((leg) => (
              <li key={leg.currency} className="flex items-center justify-between gap-3 py-2.5">
                <span className="num text-sm text-muted">{leg.currency}</span>
                <span className="num text-[15px] md:text-base font-semibold">
                  {declaredAmount(leg.amount)}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-muted mt-2">{t("declaredUpdated")}</p>
          {declared.legs.length > 1 && (
            <p className="text-[11px] text-muted mt-1">{t("declaredMixed")}</p>
          )}
          {provider && (
            <p className="text-[11px] text-muted mt-2 flex items-center gap-2">
              {provider.logoUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={provider.logoUrl}
                  alt=""
                  width={20}
                  height={20}
                  className="w-5 h-5 rounded-full object-cover shrink-0"
                />
              )}
              <span>
                {provider.url ? (
                  <a
                    href={provider.url}
                    target="_blank"
                    rel="nofollow noopener noreferrer"
                    className="underline underline-offset-2"
                  >
                    {t("declaredProvider", { name: provider.name })}
                  </a>
                ) : (
                  t("declaredProvider", { name: provider.name })
                )}
              </span>
            </p>
          )}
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
