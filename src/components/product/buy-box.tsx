import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { AcceptedCoin } from "@/lib/crypto-map";
import {
  CARD_ACTION_PRIMARY,
  CARD_HEADING,
  CARD_PANEL,
} from "@/lib/company-card-ui";
import type { PrimaryAction } from "@/lib/products/buy-box";
import type { PriceView } from "@/lib/products/price-modes";
import type { StockView } from "@/lib/products/stock-visibility";
import { StockLine } from "@/components/product/stock-line";
import { StickyReveal } from "@/components/product/sticky-reveal";
import { BuyNow } from "@/components/product/buy-now";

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
  /**
   * Можно ли оплатить позицию счётом службы (слайс FU). Считает чистая `buyable`:
   * живая ссылка приёма платежей плюс совпавшая единица цены. Не сошлось — главное
   * действие остаётся прежним («у кого купить»), а не превращается в обманку (BI).
   */
  canBuy?: boolean;
  productId?: string;
  companyName: string;
  price: number;
  currency: string;
  unit: string;
  cashbackPercent: number | null;
  /**
   * Что показать вместо числа (ТЗ WPP 19.1, слайс ER): одно число, «от X», «цена
   * договорная» или «цена по запросу». Считает чистая `priceView`, и её же читает
   * раздел «Где купить» — вторая копия правила разошлась бы с первой (урок BX).
   */
  priceView?: PriceView;
  /**
   * Живая акция продавца (ТЗ WPP 25.2, слайс EU). Цена выше — уже уценённая, поэтому
   * рядом стоит прежняя: уценка без прежней цены ничего не говорит.
   */
  sale?: {
    discountPercent: number | null;
    priceBefore: number;
    urgent: boolean;
    endsAt: Date;
  } | null;
  /**
   * Наличие так, как его разрешил показать продавец (ТЗ WPP раздел 7, слайс EX). Тот же
   * компонент, что в «Где взять» и на витрине: вторая сборка той же строки разошлась бы
   * с первой (урок BX).
   */
  stock?: StockView;
};

/** Якорь блока цены: по нему закреплённая полоса понимает, что он ушёл с экрана. */
const BUY_BOX_ID = "buy-box";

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
  const [t, format] = await Promise.all([
    getTranslations("products"),
    getFormatter(),
  ]);
  if (!offer && !action) return null;

  const view =
    offer?.priceView ??
    (offer ? ({ kind: "amount", price: offer.price } as PriceView) : null);
  const amount = (value: number) => {
    if (!offer) return null;
    try {
      return format.number(value, {
        style: "currency",
        currency: offer.currency,
      });
    } catch {
      return `${value} ${offer.currency}`;
    }
  };
  // Публичной цены у договорного режима нет — вместо числа слова: базовая цена продавца
  // покупателю не обещана (правило BD в применении к цене).
  const money =
    view === null
      ? null
      : view.kind === "negotiable"
        ? t("whereToBuy.negotiable")
        : view.kind === "on_request"
          ? t("whereToBuy.onRequest")
          : view.kind === "from"
            ? t("whereToBuy.fromPrice", { price: amount(view.price) ?? "" })
            : amount(view.price);
  const showUnit =
    view !== null && (view.kind === "amount" || view.kind === "from");

  return (
    // `id` читает закреплённая полоса (слайс FV): пока блок цены на экране, второй
    // кнопки внизу быть не должно.
    <div id={BUY_BOX_ID} className={`${CARD_PANEL} mb-4`}>
      {offer ? (
        <>
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="num text-[26px] font-bold leading-none tracking-[-0.01em]">
              {money}
            </span>
            {showUnit ? (
              <span className="text-[13px] text-muted">
                / {t(`whereToBuy.units.${offer.unit}`)}
              </span>
            ) : null}
          </p>
          {offer.sale ? (
            <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-[13px]">
              <span className="rounded-full bg-accent/10 px-2 py-0.5 text-accent">
                {offer.sale.urgent ? t("sale.urgent") : t("sale.badge")}
                {offer.sale.discountPercent !== null
                  ? ` · ${t("sale.discount", { percent: offer.sale.discountPercent })}`
                  : ""}
              </span>
              <span className="num text-muted line-through">
                {amount(offer.sale.priceBefore)}
              </span>
              <span className="text-muted">
                {t("sale.until", {
                  date: format.dateTime(offer.sale.endsAt, {
                    day: "2-digit",
                    month: "2-digit",
                    year: "numeric",
                  }),
                })}
              </span>
            </p>
          ) : null}
          {offer.cashbackPercent !== null ? (
            <p className="num mt-1 text-[13px] text-accent">
              {t("whereToBuy.cashback", { percent: offer.cashbackPercent })}
            </p>
          ) : null}
          {offer.stock ? (
            <StockLine
              stock={offer.stock}
              unit={offer.unit}
              className="mt-1 text-[13px] text-muted"
            />
          ) : null}
          <p className="mt-1 text-[13px] text-muted">
            {t("buy.seller")}{" "}
            <Link
              href={`/${locale}/companies/${offer.companyId}`}
              className="text-foreground hover:text-accent"
            >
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
                    <img
                      src={c.logoUrl}
                      alt=""
                      className="h-4 w-4 rounded-full object-cover"
                    />
                  ) : null}
                  <span className="num">{c.symbol}</span>
                </span>
              </li>
            ))}
          </ul>
          {/* Оплата идёт мимо нас: платежа по позиции у сайта нет ни одного. */}
          <p className="mt-2 text-[11px] leading-snug text-muted">
            {t("buy.coinsNote")}
          </p>
        </div>
      ) : null}

      {offer?.canBuy && offer.productId ? (
        <div className="mt-4">
          <BuyNow
            productId={offer.productId}
            companyId={offer.companyId}
            className={CARD_ACTION_PRIMARY}
          />
        </div>
      ) : action ? (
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
 * вторая копия правила разошлась бы с первой (урок BX). Полоса стоит **над** нижней
 * панелью вкладок (`--tabbar-h`, слайс GW), а безопасную зону iPhone держит сама
 * панель — иначе отступ был бы учтён дважды (прежде его держала эта полоса, починка CW).
 */
export async function BuyBar({
  offer,
  action,
}: {
  offer: BuyBoxOffer | null;
  action: PrimaryAction | null;
}) {
  const [t, format] = await Promise.all([
    getTranslations("products"),
    getFormatter(),
  ]);
  if (!action) return null;
  let money: string | null = null;
  let unitShown = false;
  if (offer) {
    const view =
      offer.priceView ?? ({ kind: "amount", price: offer.price } as PriceView);
    const amount = (value: number) => {
      try {
        return format.number(value, {
          style: "currency",
          currency: offer.currency,
        });
      } catch {
        return `${value} ${offer.currency}`;
      }
    };
    money =
      view.kind === "negotiable"
        ? t("whereToBuy.negotiable")
        : view.kind === "on_request"
          ? t("whereToBuy.onRequest")
          : view.kind === "from"
            ? t("whereToBuy.fromPrice", { price: amount(view.price) })
            : amount(view.price);
    unitShown = view.kind === "amount" || view.kind === "from";
  }
  return (
    <StickyReveal watchId={BUY_BOX_ID}>
      <div className="fixed inset-x-0 bottom-[var(--tabbar-h)] z-30 border-t border-hairline bg-card/95 px-4 pt-2 pb-2 backdrop-blur md:hidden">
        <div className="flex items-center gap-3">
          {money ? (
            <div className="min-w-0">
              <p className="num truncate text-[15px] font-semibold leading-tight">
                {money}
              </p>
              {offer && unitShown ? (
                <p className="truncate text-[11px] text-muted">
                  / {t(`whereToBuy.units.${offer.unit}`)}
                </p>
              ) : null}
            </div>
          ) : null}
          {offer?.canBuy && offer.productId ? (
            <BuyNow
              productId={offer.productId}
              companyId={offer.companyId}
              className={`${CARD_ACTION_PRIMARY} flex-1`}
              compact
            />
          ) : (
            <a
              href={`#${action.anchor}`}
              className={`${CARD_ACTION_PRIMARY} flex-1`}
            >
              {t(`buy.action.${action.key}`)}
            </a>
          )}
        </div>
      </div>
    </StickyReveal>
  );
}
