import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { WhereToBuy as WhereToBuyData } from "@/lib/products/offers-read";
import { readProductPromos } from "@/lib/promos/read";
import { countryName } from "@/lib/countries";
import { CountrySwitch } from "@/components/product/country-switch";
import { StockLine } from "@/components/product/stock-line";
import { PriceAsk } from "@/components/product/price-ask";
import { BuyNow } from "@/components/product/buy-now";
import { ADMIN_BUTTON } from "@/lib/admin-ui";
import { auth } from "@/auth";
import { allowsBuyerPrice, canAskPrice } from "@/lib/products/price-modes";
import { countryLabel } from "@/lib/country-label";

/**
 * «Где взять»: продавцы, их цена, ставка кэшбэка и места, где товар лежит на полке.
 *
 * Два решения видно глазом. Цена стоит **в валюте продавца** и не пересчитывается в
 * валюту сайта: пересчёт обещал бы платёж по нашему курсу, а платёж пойдёт через
 * эквайринг (прецедент — пожертвования, слайс AV). И остаток показывается **наличием**,
 * а не числом: точный остаток — коммерческая тайна продавца и к тому же заявление,
 * которого мы не проверяли.
 *
 * Ноль — это ноль: раздел не скрывается, а честно говорит «пока никто не продаёт».
 */
export async function WhereToBuy({
  productId,
  slug,
  locale,
  data,
}: {
  productId: string;
  slug: string;
  locale: string;
  /**
   * Предложения читает страница и передаёт их сюда (слайс DS). Прежде раздел читал их
   * сам, и живой прогон показал цену второго чтения: при входе с витрины предприятия
   * (`?from=`) блок цены называл одного продавца, а первая строка списка — другого.
   * Один автор порядка на странице (правило BI).
   */
  data: WhereToBuyData;
}) {
  const [t, tp, tSale, format, promos, session] = await Promise.all([
    getTranslations("products.whereToBuy"),
    getTranslations("promos"),
    getTranslations("products.sale"),
    getFormatter(),
    // Акция продавца стоит у его же строки: обещание относится к товару, и место ему
    // там, где товар (то же решение, что ставка кэшбэка в BD).
    readProductPromos(productId),
    // Просьбу о цене подаёт **вошедший** (ТЗ 19.1, механизм торга): анонимная дверь —
    // дверь без обратного адреса, ответ продавца некому доставить (разбор BQ).
    auth(),
  ]);
  const signedIn = Boolean((session?.user as { id?: string } | undefined)?.id);
  // Дата срока акции — на языке страницы: `toLocaleDateString()` без языка однажды уже
  // дал «12/17/2026» на русской странице (дефект DD).
  const day = (value: Date) => format.dateTime(value, { day: "2-digit", month: "2-digit", year: "numeric" });
  const promoByCompany = new Map(promos.map((p) => [p.companyId, p]));

  // Страны, в которые продают продавцы этого паспорта (слайс EI). Переключатель рисуем
  // только при двух и более: кнопка-одиночка ничего не переключает (правило DY), а
  // названия считает сервер — иначе разметка сервера и браузера расходятся.
  const offered = [...new Set(data.offers.flatMap((o) => o.sellCountries))].sort();
  // Имя страны — общей функцией: второй её расчёт рядом с первым однажды уже дал два
  // разных имени одной страны на одном экране (разбор `src/lib/country-label.ts`).
  const landName = (code: string) => countryLabel(locale, code);
  const names = Object.fromEntries(offered.map((c) => [c, landName(c)]));

  const money = (price: number, currency: string) => {
    try {
      return format.number(price, { style: "currency", currency });
    } catch {
      // Валюта из белого списка, но форматтер — чужой код: цифры важнее оформления.
      return `${price} ${currency}`;
    }
  };

  return (
    <section id="where-to-buy" className="mt-10 scroll-mt-24">
      <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("heading")}</h2>

      {data.offers.length === 0 ? (
        <p className="text-sm text-muted border border-hairline rounded-lg p-4">{t("empty")}</p>
      ) : (
        <>
          {offered.length > 1 ? (
            <CountrySwitch countries={offered} current={data.country} label={t("countryLabel")} names={names} />
          ) : null}
          {data.country ? (
            <p className="mb-3 text-[12px] text-muted">
              {t("countryNotice", { country: landName(data.country) })}
            </p>
          ) : null}
          <ul className="flex flex-col gap-3">
            {data.offers.map((o) => (
              <li key={o.offerId} className="border border-hairline rounded-lg p-4">
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-full bg-hairline/30 overflow-hidden shrink-0 flex items-center justify-center">
                    {o.logoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={o.logoUrl} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <span className="opacity-40 text-[12px]">🏬</span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <Link href={`/${locale}/companies/${o.companyId}`} className="text-sm font-medium hover:text-accent">
                      {o.companyName}
                    </Link>
                    <div className="text-[13px] mt-0.5">
                      {/* Режим цены (ТЗ WPP 19.1, слайс ER): у договорной и «по запросу»
                          публичной цены нет вовсе, и базовую цену продавца подставлять
                          нельзя — он её покупателю не обещал. */}
                      {o.priceView.kind === "negotiable" ? (
                        <span className="font-medium">{t("negotiable")}</span>
                      ) : o.priceView.kind === "on_request" ? (
                        <span className="font-medium">{t("onRequest")}</span>
                      ) : (
                        <>
                          <span className="num font-medium">
                            {o.priceView.kind === "from"
                              ? t("fromPrice", { price: money(o.priceView.price, o.currency) })
                              : money(o.priceView.price, o.currency)}
                          </span>
                          <span className="text-muted"> / {t(`units.${o.unit}`)}</span>
                        </>
                      )}
                      {/* Акция продавца (ТЗ WPP 25.2, слайс EU): цена выше уже уценённая,
                          поэтому рядом стоит прежняя — уценка без прежней цены ничего не
                          говорит. */}
                      {o.sale ? (
                        <>
                          {o.sale.discountPercent !== null ? (
                            <span className="text-accent num"> · {tSale("discount", { percent: o.sale.discountPercent })}</span>
                          ) : null}
                          <span className="text-muted line-through num"> {money(o.sale.priceBefore, o.currency)}</span>
                        </>
                      ) : null}
                      {o.cashbackPercent !== null ? (
                        <span className="text-accent num"> · {t("cashback", { percent: o.cashbackPercent })}</span>
                      ) : null}
                      {/* Цена взята у страны, а не у предложения — подписываем, а не
                          выдаём за общую (слайс EI). */}
                      {o.priceFromCountry && data.country ? (
                        <span className="text-muted"> · {t("priceForCountry", { country: landName(data.country) })}</span>
                      ) : null}
                    </div>
                    {/* Срок, место и подпись акции — строками: обещание «до 15 декабря» и
                        «только на этой точке» покупатель обязан прочесть до поездки. */}
                    {o.sale ? (
                      <div className="mt-1 flex flex-col gap-0.5 text-[12px]">
                        <span className="text-accent">
                          {o.sale.urgent ? tSale("urgent") : tSale("badge")} · {tSale("until", { date: day(o.sale.endsAt) })}
                        </span>
                        {o.sale.placeName ? (
                          <span className="text-muted">{tSale("place", { place: o.sale.placeName })}</span>
                        ) : null}
                        {o.sale.cashbackPercent !== null ? (
                          <span className="text-muted">{tSale("cashback", { percent: o.sale.cashbackPercent })}</span>
                        ) : null}
                        {o.sale.note ? <span className="text-muted">{o.sale.note}</span> : null}
                        {o.sale.bulkDeal ? <span className="text-muted">{tSale("bulk")}</span> : null}
                      </div>
                    ) : null}
                    {/* Наличие так, как его разрешил показать продавец (слайс EX): число,
                        полоса или «не раскрывает». У услуги строки нет вовсе: «нет в
                        наличии» у занятия по записи — неправда. */}
                    <StockLine stock={o.stock} unit={o.unit} />
                    {/* Ступени по объёму (ТЗ 19.1): таблица, а не одна цена — обещание
                        «возьмёшь больше — дешевле» читается только списком. */}
                    {o.priceTiers.length > 0 ? (
                      <ul className="mt-1 flex flex-col gap-0.5 text-[12px] text-muted">
                        {o.priceTiers.map((tier) => (
                          <li key={`${o.offerId}-${tier.minQty}`} className="num">
                            {t("tier", {
                              qty: tier.minQty,
                              price:
                                tier.price !== null
                                  ? money(tier.price, o.currency)
                                  : money(
                                      Math.round(o.price * (1 - (tier.discountPercent ?? 0) / 100) * 100) / 100,
                                      o.currency,
                                    ),
                            })}
                            {tier.discountPercent !== null ? ` · −${tier.discountPercent}%` : null}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {/* Смешанный режим: цена видна, но от названного объёма она
                        договорная (ТЗ 19.1). */}
                    {o.negotiateFromQty !== null ? (
                      <p className="num mt-1 text-[12px] text-muted">
                        {t("mixedFrom", { qty: o.negotiateFromQty })}
                      </p>
                    ) : null}
                    {o.negotiateReplyHours !== null ? (
                      <p className="num mt-0.5 text-[12px] text-muted">
                        {t("replyHours", { hours: o.negotiateReplyHours })}
                      </p>
                    ) : null}
                    {/* Торг открыт режимом цены (ER) **или** отметкой акции «обсужу весь
                        остаток» (ТЗ 25.3, слайс EU): инструмент «договорная цена на весь
                        остаток» выражается тем же торгом, а не второй моделью. */}
                    {canAskPrice(
                      { priceMode: o.priceMode, negotiateFromQty: o.negotiateFromQty },
                      o.negotiateFromQty ?? 1,
                    ) || o.sale?.bulkDeal ? (
                      <div className="mt-2">
                        <PriceAsk
                          offerId={o.offerId}
                          locale={locale}
                          currency={o.currency}
                          mayPrice={allowsBuyerPrice(o.priceMode) || Boolean(o.sale?.bulkDeal)}
                          fromQty={o.negotiateFromQty}
                          signedIn={signedIn}
                        />
                      </div>
                    ) : null}
                    {/* «Купить» у строки продавца (слайс FU): счёт на точную сумму
                        выписывает служба оплаты. Кнопка есть только там, где единица
                        цены совпала с единицей ссылки магазина, — иначе служба отвергла
                        бы счёт, а кнопка-обманка хуже её отсутствия (BI). */}
                    {o.canBuy && o.sellsHere ? (
                      <div className="mt-2">
                        <BuyNow
                          productId={productId}
                          companyId={o.companyId}
                          compact
                          className={`${ADMIN_BUTTON} border-accent text-accent`}
                        />
                      </div>
                    ) : null}
                    {/* Продавец в выбранную страну не продаёт — говорим это строкой, а
                        не скрываем его: страны это заявление продавца (EG), а пустой
                        раздел читался бы как «никто не продаёт». */}
                    {!o.sellsHere && data.country ? (
                      <div className="text-[12px] text-muted mt-0.5">
                        {t("notSellingHere", { country: landName(data.country) })}
                      </div>
                    ) : null}
                    {/* Доставка — заявление продавца, а не наш расчёт: заказа и доставки
                        в проекте нет ни одной строкой (решение BC), и так и сказано. */}
                    {o.deliveryDays !== null || o.deliveryNote ? (
                      <div className="text-[12px] text-muted mt-0.5">
                        <span className="uppercase tracking-wider text-[10.5px]">{t("delivery")}: </span>
                        {o.deliveryDays !== null ? <span className="num">{t("deliveryDays", { days: o.deliveryDays })}</span> : null}
                        {o.deliveryDays !== null && o.deliveryNote ? " · " : null}
                        {o.deliveryNote ? <span className="whitespace-pre-line">{o.deliveryNote}</span> : null}
                        <span className="block text-[11px]">{t("deliveryBySeller")}</span>
                      </div>
                    ) : null}
                    {o.saleRules ? <p className="text-[12px] text-muted mt-1 whitespace-pre-line">{o.saleRules}</p> : null}
                    {promoByCompany.has(o.companyId) ? (
                      <p className="text-[12px] mt-1">
                        <Link href={`/${locale}/promo/${promoByCompany.get(o.companyId)!.id}`} className="text-accent underline">
                          🎁 {promoByCompany.get(o.companyId)!.title}
                        </Link>
                        <span className="text-muted">
                          {" · "}
                          {tp("until", {
                            date: format.dateTime(promoByCompany.get(o.companyId)!.endsAt, { day: "numeric", month: "short" }),
                          })}
                        </span>
                      </p>
                    ) : null}
                  </div>
                  {o.onlineUrl ? (
                    <a
                      href={o.onlineUrl}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="h-12 px-4 rounded-md border border-hairline text-sm flex items-center shrink-0 hover:border-accent"
                    >
                      {t("toShop")}
                    </a>
                  ) : null}
                </div>

                {/* Политика возврата (слайс BN, ТЗ § 3.1 — «обязательно видна клиенту
                    на карточке и перед оплатой»). Не указана — так и пишем:
                    промолчать значит создать впечатление, которого мы не вправе
                    создавать ни в ту, ни в другую сторону. Выключатель продавца
                    сильнее (решение владельца 22 ноября): выключено — строки нет. */}
                {o.showReturns ? (
                  <p className="mt-2 text-[12px] text-muted">
                    <span className="uppercase tracking-wider text-[10.5px]">{t("returns")}: </span>
                    {o.returnPolicy || o.returnDays !== null ? (
                      <>
                        {o.returnDays !== null ? <span className="num">{t("returnDays", { days: o.returnDays })}</span> : null}
                        {o.returnDays !== null && o.returnPolicy ? " · " : null}
                        {o.returnPolicy ? <span className="whitespace-pre-line">{o.returnPolicy}</span> : null}
                      </>
                    ) : (
                      t("returnsUnknown")
                    )}
                  </p>
                ) : null}

                {/* Гарантия **продавца** (ТЗ WPP 12.6, слайс EJ): страна сильнее
                    предложения. Гарантия производителя стоит своим разделом выше — ТЗ
                    требует показывать обе. Выключателя публичности у гарантии нет: её
                    не дают пустым полем, а не прячут. */}
                {o.warrantyMonths !== null || o.warrantyTerms ? (
                  <p className="mt-2 text-[12px] text-muted">
                    <span className="uppercase tracking-wider text-[10.5px]">{t("warranty")}: </span>
                    {o.warrantyMonths !== null ? (
                      <span className="num">{t("warrantyMonths", { months: o.warrantyMonths })}</span>
                    ) : null}
                    {o.warrantyMonths !== null && o.warrantyTerms ? " · " : null}
                    {o.warrantyTerms ? <span className="whitespace-pre-line">{o.warrantyTerms}</span> : null}
                  </p>
                ) : null}

                {/* Страны продаж (слайс EG, ТЗ WPP 9.3). Это ответ на вопрос «продаёт ли
                    он туда, где я»: страны доставки покупателя у нас нет, и «мы
                    проверили» мы не говорим. Пустого списка не бывает — пусто в базе
                    читается как страна предприятия. */}
                {o.sellCountries.length > 0 ? (
                  <p className="mt-2 text-[12px] text-muted">
                    <span className="uppercase tracking-wider text-[10.5px]">{t("sellCountries")}: </span>
                    {o.sellCountries.map((c) => landName(c)).join(", ")}
                  </p>
                ) : null}

                {o.places.length > 0 ? (
                  <ul className="mt-3 pt-3 border-t border-hairline flex flex-col gap-1 text-[12px]">
                    {o.places.map((p, i) => (
                      <li key={`${o.offerId}-${p.pointId ?? i}`} className="flex items-center gap-2">
                        <span className="truncate">
                          {p.name}
                          {p.city ? `, ${p.city}` : ""}
                          {p.countryCode ? ` · ${landName(p.countryCode)}` : ""}
                        </span>
                        {p.pointId && p.lat !== null && p.lon !== null ? (
                          <Link
                            href={`/${locale}/crypto-map?product=${encodeURIComponent(slug)}&point=${p.pointId}`}
                            className="text-accent shrink-0"
                          >
                            {t("whereExactly")}
                          </Link>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>

          {/* Карта открывается прямоугольником полок с товаром — а не там, где стоит
              нажавший: единственный магазин может оказаться в другой стране. */}
          {data.area ? (
            <Link
              href={`/${locale}/crypto-map?product=${encodeURIComponent(slug)}`}
              className="inline-flex items-center h-12 px-4 mt-4 rounded-md border border-hairline text-sm hover:border-accent"
            >
              {t("openMap")}
            </Link>
          ) : null}
        </>
      )}
    </section>
  );
}
