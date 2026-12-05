import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { AcceptedCoin } from "@/lib/crypto-map";
import { CARD_ACTION_PRIMARY, CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import type { PrimaryAction } from "@/lib/products/buy-box";

/**
 * Блок 3 и блок 4 карточки покупателя (ТЗ WPP, раздел 10): цена с кэшбэком и монетами
 * и главное действие.
 *
 * Цена — **ведущего продавца и в его валюте**: пересчёт в валюту сайта обещал бы платёж
 * по нашему курсу (решения BC и AV), а «от» по минимуму из разных валют складывал бы
 * несложимое (CK, CL). Предложений больше одного — строка со ссылкой в «Где взять».
 */
export type BuyBoxOffer = {
  companyId: string;
  companyName: string;
  price: number;
  currency: string;
  unit: string;
  cashbackPercent: number | null;
};

export async function BuyBox({
  locale,
  offer,
  offerCount,
  coins,
  action,
}: {
  locale: string;
  offer: BuyBoxOffer | null;
  offerCount: number;
  coins: AcceptedCoin[];
  action: PrimaryAction | null;
}) {
  const [t, format] = await Promise.all([getTranslations("products"), getFormatter()]);
  if (!offer && !action) return null;

  const money = (() => {
    if (!offer) return null;
    try {
      return format.number(offer.price, { style: "currency", currency: offer.currency });
    } catch {
      return `${offer.price} ${offer.currency}`;
    }
  })();

  return (
    <div className={`${CARD_PANEL} mb-4`}>
      {offer ? (
        <>
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="num text-[26px] font-bold leading-none tracking-[-0.01em]">{money}</span>
            <span className="text-[13px] text-muted">/ {t(`whereToBuy.units.${offer.unit}`)}</span>
          </p>
          {offer.cashbackPercent !== null ? (
            <p className="num mt-1 text-[13px] text-accent">
              {t("whereToBuy.cashback", { percent: offer.cashbackPercent })}
            </p>
          ) : null}
          <p className="mt-1 text-[13px] text-muted">
            {t("buy.seller")}{" "}
            <Link href={`/${locale}/companies/${offer.companyId}`} className="text-foreground hover:text-accent">
              {offer.companyName}
            </Link>
          </p>
        </>
      ) : null}

      {coins.length > 0 ? (
        <div className="mt-4">
          <p className={CARD_HEADING}>{t("buy.coins")}</p>
          <ul className="flex flex-wrap gap-1.5">
            {coins.slice(0, 12).map((c) => (
              <li key={c.key}>
                <span className="flex items-center gap-1.5 rounded-full border border-hairline bg-card-alt px-2.5 py-1 text-[12px]">
                  {c.logoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.logoUrl} alt="" className="h-4 w-4 rounded-full object-cover" />
                  ) : null}
                  <span className="num">{c.symbol}</span>
                </span>
              </li>
            ))}
          </ul>
          {/* Оплата идёт мимо нас: платежа по позиции у сайта нет ни одного. */}
          <p className="mt-2 text-[11px] leading-snug text-muted">{t("buy.coinsNote")}</p>
        </div>
      ) : null}

      {action ? (
        <div className="mt-4">
          <a href={`#${action.anchor}`} className={CARD_ACTION_PRIMARY}>
            {t(`buy.action.${action.key}`)}
          </a>
        </div>
      ) : null}

      {offerCount > 1 ? (
        <p className="mt-2 text-center text-[12px]">
          <a href="#where-to-buy" className="text-accent">
            {t("buy.more", { count: offerCount - 1 })}
          </a>
        </p>
      ) : null}
    </div>
  );
}

/**
 * Закреплённая снизу полоса на телефоне (ТЗ 10: «на мобильном главное действие
 * закреплено внизу экрана»).
 *
 * Действие и его подпись берутся из той же чистой `primaryAction`, что блок выше:
 * вторая копия правила разошлась бы с первой (урок BX). Отступ снизу —
 * `env(safe-area-inset-bottom)`: на iPhone нижние пиксели уходят под панель браузера
 * (починка CW).
 */
export async function BuyBar({
  offer,
  action,
}: {
  offer: BuyBoxOffer | null;
  action: PrimaryAction | null;
}) {
  const [t, format] = await Promise.all([getTranslations("products"), getFormatter()]);
  if (!action) return null;
  let money: string | null = null;
  if (offer) {
    try {
      money = format.number(offer.price, { style: "currency", currency: offer.currency });
    } catch {
      money = `${offer.price} ${offer.currency}`;
    }
  }
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-hairline bg-card/95 px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur md:hidden">
      <div className="flex items-center gap-3">
        {money ? (
          <div className="min-w-0">
            <p className="num truncate text-[15px] font-semibold leading-tight">{money}</p>
            {offer ? (
              <p className="truncate text-[11px] text-muted">/ {t(`whereToBuy.units.${offer.unit}`)}</p>
            ) : null}
          </div>
        ) : null}
        <a href={`#${action.anchor}`} className={`${CARD_ACTION_PRIMARY} flex-1`}>
          {t(`buy.action.${action.key}`)}
        </a>
      </div>
    </div>
  );
}
