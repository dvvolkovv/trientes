import { getTranslations } from "next-intl/server";
import type { ProviderMarketRow } from "@/lib/coin-card-provider-market";

/**
 * Оборот провайдера ликвидности за сутки — полными числами, под таблицей
 * рынков.
 *
 * Отдельный блок, а не строка в блоке нашего обмена: это числа другого автора
 * (разбор в `src/lib/coin-card-provider-market.ts`), и стоять они должны под
 * своим именем и своим знаком. В таблице выше те же суммы показаны кратко —
 * так же, как строка Trientes DEX несёт сумму, которую блок под ней раскрывает
 * по парам.
 */
export async function ProviderVolumeBlock({ row }: { row: ProviderMarketRow }) {
  const t = await getTranslations("coinCard");
  const { provider, legs } = row;

  // Большое число читается только с разделителями тысяч и латинскими цифрами:
  // класс `.num` набран моноширинным шрифтом без арабо-индийских глифов (FH).
  const amount = (value: number) =>
    new Intl.NumberFormat("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);

  return (
    <div className="mt-4 border border-hairline rounded-[16px] bg-card p-4 md:p-5">
      {/* На узком экране пометка переносится своей строкой: длинное
          «подтверждено оператором» иначе съедает ширину имени и наезжает на
          подпись роли (поймано живым прогоном на 390 px). */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {provider.logoUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={provider.logoUrl}
            alt=""
            width={40}
            height={40}
            className="w-10 h-10 rounded-full border border-hairline object-cover shrink-0"
          />
        )}
        <div className="min-w-0">
          <p className="font-semibold text-[15px]">
            {provider.url ? (
              <a
                href={provider.url}
                target="_blank"
                rel="nofollow noopener noreferrer"
                className="hover:underline"
              >
                {provider.name}
              </a>
            ) : (
              provider.name
            )}
          </p>
          <p className="text-[11px] uppercase tracking-[0.12em] text-muted">
            {t("providerVolume.role")}
          </p>
        </div>
        {/* Та же зелёная пометка, что в строке таблицы: числа подтверждает
            оператор обмена — это их автор, и сказано это его словом, а не
            нашим «проверено» (проверки книгами заявок у этих сумм нет). */}
        <span className="basis-full md:basis-auto md:ms-auto text-[10px] uppercase tracking-[0.1em] leading-tight text-center border rounded-full px-2 py-0.5 text-up border-up/40 bg-up/10 w-fit">
          {t("market.confirmedByOperator")}
        </span>
      </div>

      <h3 className="text-[13px] uppercase tracking-[0.12em] text-muted mt-4">
        {t("providerVolume.title")}
      </h3>
      {/* Валюты идут строками одного веса и без итога: суммы разных валют не
          складываются, а порядок — тот, в каком их назвали. */}
      <ul className="mt-2 divide-y divide-hairline border-y border-hairline">
        {legs.map((leg) => (
          <li key={leg.currency} className="flex items-center justify-between gap-3 py-2.5">
            <span className="num text-sm text-muted">{leg.currency}</span>
            <span className="num text-[15px] md:text-base font-semibold">
              {amount(leg.amount)}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-muted mt-2">
        {t("market.otc")} · {t("market.otcHint")}
      </p>
      <p className="text-[11px] text-muted mt-1">{t("providerVolume.updated")}</p>
      {legs.length > 1 && (
        <p className="text-[11px] text-muted mt-1">{t("providerVolume.mixed")}</p>
      )}
    </div>
  );
}
