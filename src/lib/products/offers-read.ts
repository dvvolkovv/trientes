/**
 * Чтение предложений продавцов: раздел «Где взять» на паспорте, витрина предприятия,
 * блок предложения в кабинете. Правило видимости — одно (`offerVisible` в
 * `offers-rules.ts` плюс `PUBLIC_COMPANY` в запросе), чтобы страница не называла
 * продавца, которого на витрине нет.
 */
import { prisma } from "@/lib/prisma";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import { buyable } from "@/lib/shop-orders/rules";
import { areaOf } from "@/lib/coin-card-acceptance";
import type { MapArea } from "@/lib/map-start";
import { firstPhotoUrl, VISIBLE_PRODUCT } from "@/lib/products/read";
import {
  SELLABLE_OFFER,
  SERVICE_UNIT_LIST,
  availabilityOf,
  isServiceUnit,
  offerVisible,
} from "@/lib/products/offers-rules";
import { formatOf, showsPhysicalPlaces } from "@/lib/products/formats";
import { parseVariantValues } from "@/lib/products/variants";
import { stockView, type StockView, type StockVisibility } from "@/lib/products/stock-visibility";
import { readCategoryRates, readCompanyRates } from "@/lib/loyalty/read";
import { effectiveCashback, type CashbackSource } from "@/lib/loyalty/rates";
import { applySale } from "@/lib/promos/offer-sale";
import { publicFieldOn } from "@/lib/company-public-fields";
import { orderOffers } from "@/lib/products/buy-box";
import { priceView, sortTiers, type PriceMode, type PriceTier, type PriceView } from "@/lib/products/price-modes";
import { effectiveSellCountries } from "@/lib/export-control/rules";
import { availableStockWhere } from "@/lib/warehouse/lots";
import {
  offerTermsFor,
  orderByCountry,
  pickBuyerCountry,
  sellsToCountry,
  type CountryTermsRow,
} from "@/lib/products/country-terms";

/** Полка, на которой товар лежит: место, куда покупатель может прийти. */
export type SellerPlace = {
  pointId: string | null;
  name: string;
  city: string | null;
  countryCode: string | null;
  lat: number | null;
  lon: number | null;
  /**
   * Покупателю — наличие, а не число: остаток продавца мы не проверяли. У услуги
   * (единицы `service` и `hour`) наличия нет вовсе — `null`, а не `false`: занятие
   * по записи «кончиться на складе» не может, и «нет в наличии» было бы неправдой.
   */
  inStock: boolean | null;
  /**
   * То же наличие словами продавца (ТЗ WPP раздел 7, слайс EX): точное число, полоса
   * «есть / мало / нет» или «не раскрывает». `inStock` рядом остаётся **фактом** — по
   * нему отбираются места и работают фильтры, а `stock` это только показ.
   */
  stock: StockView;
};

export type SellerOffer = {
  offerId: string;
  companyId: string;
  companyName: string;
  logoUrl: string | null;
  price: number;
  currency: string;
  unit: string;
  /** Действующая ставка: товар → категория → «на всё» (`effectiveCashback`). */
  cashbackPercent: number | null;
  cashbackSource: CashbackSource | null;
  /**
   * Ставка **рекомендателю** этого продавца (слайс GI). Это не кэшбэк покупателю:
   * кэшбэк обещан тому, кто купил, а эта ставка — тому, кто привёл покупателя.
   * Действующую считает `effectiveReferral` вместе со ставкой паспорта.
   */
  referralPercent: number | null;
  saleRules: string | null;
  onlineUrl: string | null;
  /**
   * Политика возврата продавца (слайс BN). ТЗ § 3.1 требует показывать её «на
   * карточке и перед оплатой»; оплаты у нас нет, поэтому «перед оплатой» — это
   * место, где названа цена, то есть вот эта строка.
   */
  returnPolicy: string | null;
  returnDays: number | null;
  /**
   * Гарантия **продавца** (ТЗ WPP 12.6, слайс EJ): страна сильнее предложения. Гарантия
   * производителя живёт в паспорте и показывается рядом отдельным блоком — на карточке
   * стоят обе, и ни одна не переопределяет другую.
   */
  warrantyMonths: number | null;
  warrantyTerms: string | null;
  /**
   * Что продавец обещает, если занятие отменит он сам (ТЗ WPP 12.6). Выключателя
   * публичности у этого обещания нет: его не дают пустым полем.
   */
  providerCancelTerms: string | null;
  /**
   * Показывает ли продавец политику возврата вовсе (выключатель BU, решение
   * владельца 22 ноября). Выключено — строки нет ни на витрине, ни здесь: один
   * выключатель на оба места, иначе продавец спрятал бы строку у себя и нашёл её
   * на паспорте товара.
   */
  showReturns: boolean;
  /**
   * Страны, в которых продавец объявил продажу (слайс EG, ТЗ WPP 9.3). Пустой список в
   * базе читается как страна предприятия, поэтому здесь он уже выведен: покупателю
   * нужно знать «продаёт ли он туда, где я», а не то, заполнил ли продавец поле.
   */
  sellCountries: string[];
  /**
   * Срок и способы доставки в выбранную страну (ТЗ WPP 12.5, слайс EI) — **заявление
   * продавца**, а не наш расчёт: заказа и доставки в проекте нет ни одной строкой
   * (решение BC), и рядом на экране сказано, что доставку организует продавец.
   */
  deliveryDays: number | null;
  deliveryNote: string | null;
  /** Нашлись ли особые условия выбранной страны — экран говорит это словами. */
  hasCountryTerms: boolean;
  /** Цена взята у страны, а не у предложения: подписываем строку, а не молчим. */
  priceFromCountry: boolean;
  /**
   * Продаёт ли продавец в выбранную страну. `false` не скрывает его: страны — заявление
   * продавца (EG), а пустой раздел при неверном выборе читался бы как «никто не продаёт».
   */
  sellsHere: boolean;
  /** Хоть где-то на полке есть. У услуги — `null`: полки у неё нет по построению. */
  inStock: boolean | null;
  /**
   * Наличие так, как его разрешил показать продавец (слайс EX). При точном числе здесь
   * сумма по тем же полкам, что в `places`: у онлайн-продавца место одно, и строка без
   * числа выглядела бы недоделкой.
   */
  stock: StockView;
  /** Уровень видимости — чтобы экран мог объяснить, почему числа нет. */
  stockVisibility: StockVisibility;
  places: SellerPlace[];
  /**
   * Чем у этого продавца можно заплатить (блок 3 карточки, ТЗ WPP 10). Монеты
   * называет **только служба оплаты** (решение владельца 6 декабря), поэтому здесь
   * лежит один признак — есть ли живая ссылка приёма платежей. Сами монеты словами
   * читает `readOfferCoins`, и только у ведущего предложения: запрос на каждого из
   * пятидесяти продавцов рисовал бы страницу вдвое дольше.
   */
  payLinkLive: boolean;
  /**
   * Можно ли оплатить это предложение счётом службы (слайс FU). Считает чистая
   * `buyable`: живая ссылка плюс совпавшая единица цены. Не сошлось — кнопки «Купить»
   * нет, и остаётся прежнее «Оплатить» без суммы (правило BI).
   */
  canBuy: boolean;
  /** Продавец принимает криптовалюту — один факт вместо набора монет. */
  acceptsCrypto: boolean;
  /**
   * Режим цены (ТЗ WPP 19.1, слайс ER) и то, что из него показывается вместо числа.
   * `price` остаётся базовой ценой: у ступеней покупатель читает «от», у договорной и
   * «по запросу» публичной цены нет вовсе, и подставлять базовую нельзя — продавец её
   * покупателю не обещал.
   */
  priceMode: PriceMode;
  priceView: PriceView;
  /** Ступени по возрастанию порога — так их читают и так показывают. */
  priceTiers: PriceTier[];
  /** Смешанный режим: от этого количества цена договорная (ТЗ 19.1). */
  negotiateFromQty: number | null;
  /** Срок ответа, обещанный продавцом, часов. Пусто — срок не обещан. */
  negotiateReplyHours: number | null;
  /**
   * Живая акция продавца (ТЗ WPP 25, слайс EU). `price` выше — уже со скидкой, а
   * `priceBefore` показывают зачёркнутой рядом: уценка без прежней цены ничего не
   * говорит. `placeName` стоит, когда акция привязана к складу или точке: цена там
   * такая, и покупатель не должен приехать не туда.
   */
  sale: {
    discountPercent: number | null;
    cashbackPercent: number | null;
    priceBefore: number;
    note: string | null;
    urgent: boolean;
    bulkDeal: boolean;
    endsAt: Date;
    placeName: string | null;
  } | null;
};

export type WhereToBuy = {
  offers: SellerOffer[];
  /** Страна, для которой посчитаны условия (слайс EI). `null` — выбора не было. */
  country: string | null;
  /** Прямоугольник полок с координатами — с него открывается карта этого товара. */
  area: MapArea | null;
};

/**
 * Живая точка предприятия — место, где оказывают услугу.
 *
 * Услуга полки не требует (правило кассы CK), поэтому «где взять» у неё считается не
 * по остатку, а по тому, где стоит продавец: у студии йоги занятие происходит в самой
 * студии. Без этого первый же продавец услуг получал бы «нет в наличии» и паспорт без
 * адреса — то есть витрина говорила бы неправду о том, что мы про него знаем.
 */
const LIVE_PUBLIC_POINT = {
  status: "APPROVED" as const,
  deletedAt: null,
  suspendedAt: null,
};

/** Полки, видимые покупателю: не архивные, и либо онлайн, либо на живой одобренной точке. */
const LIVE_SHELF = {
  kind: "SHELF" as const,
  archivedAt: null,
  OR: [
    { online: true },
    {
      point: {
        status: "APPROVED" as const,
        deletedAt: null,
        suspendedAt: null,
      },
    },
  ],
};

/**
 * «Где взять»: живые предложения по товару с полками, где он действительно лежит.
 * Сторонний склад здесь не показывается никогда — это чужое плечо логистики, а не
 * место, куда можно прийти (решение спеки, раздел 3.1).
 */
export async function readProductOffers(
  productId: string,
  opts: { firstCompanyId?: string | null; country?: string | null } = {},
): Promise<WhereToBuy> {
  // Страна покупателя — его выбор, а не наша догадка (слайс EI): гео-IP базы нет, а язык
  // страной не является. Выбор приходит из cookie или адреса, страницей; умолчание
  // выводится ниже из данных ведущего предложения.
  const offers = await prisma.productOffer.findMany({
    where: {
      productId,
      ...SELLABLE_OFFER,
      company: { ...PUBLIC_COMPANY },
      product: { ...VISIBLE_PRODUCT },
    },
    orderBy: [{ price: "asc" }],
    take: 50,
    select: {
      id: true,
      companyId: true,
      product: {
        select: {
          publishedAt: true,
          suspendedAt: true,
          deletedAt: true,
          mergedIntoId: true,
          category: true,
          variantValues: true,
          kind: true,
        },
      },
      price: true,
      currency: true,
      unit: true,
      // Видимость остатка и порог «мало» (слайс EX, ТЗ WPP раздел 7).
      stockVisibility: true,
      stockLowQty: true,
      // Режим цены, ступени и поля торга (слайс ER).
      priceMode: true,
      negotiateFromQty: true,
      negotiateReplyHours: true,
      priceTiers: { select: { minQty: true, price: true, discountPercent: true } },
      cashbackPercent: true,
      /// Ставка рекомендателю (слайс GI) — сырое число продавца: действующую считает
      /// `effectiveReferral` там, где известна и ставка паспорта.
      referralPercent: true,
      taxPercent: true,
      saleRules: true,
      onlineUrl: true,
      // Гарантия, возврат и правила отмены исполнителем (ТЗ WPP 12.6, слайс EJ).
      warrantyMonths: true,
      warrantyTerms: true,
      returnDays: true,
      returnPolicy: true,
      providerCancelTerms: true,
      // Согласие показать продажи производителю (слайс EL): его правит та же форма.
      shareSalesWithOwner: true,
      status: true,
      recallHoldAt: true,
      accessRevokedAt: true,
      exportHoldAt: true,
      licenseHoldAt: true,
      sellCountries: true,
      // Живая акция продавца (слайс EU). Живой бывает одна по построению — `take: 1`
      // здесь сторож, а не отбор; истёкшую отсекает условие, а не прогон (правило AS).
      offerPromos: {
        where: { stoppedAt: null, endsAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" as const },
        take: 1,
        select: {
          id: true,
          discountPercent: true,
          cashbackPercent: true,
          bulkDeal: true,
          urgent: true,
          note: true,
          warehouseId: true,
          startsAt: true,
          endsAt: true,
          stoppedAt: true,
        },
      },
      // Условия по странам (слайс EI): переопределение цены, ставок, доставки и возврата.
      countryTerms: {
        select: {
          country: true,
          price: true,
          currency: true,
          taxPercent: true,
          cashbackPercent: true,
          deliveryDays: true,
          deliveryNote: true,
          returnDays: true,
          returnPolicy: true,
          warrantyMonths: true,
          warrantyTerms: true,
        },
      },
      company: {
        select: {
          displayName: true,
          logoUrl: true,
          status: true,
          suspendedAt: true,
          deletedAt: true,
          cashbackBasePercent: true,
          // Страна предприятия — умолчание стран продаж (слайс EG).
          countryCode: true,
          country: true,
          returnPolicy: true,
          returnDays: true,
          publicFields: true,
          acceptsCrypto: true,
          payLink: { select: { hiddenAt: true, unit: true, coinSymbol: true } },
          warehouses: {
            where: LIVE_SHELF,
            select: {
              id: true,
              name: true,
              online: true,
              point: {
                select: {
                  id: true,
                  name: true,
                  city: true,
                  countryCode: true,
                  lat: true,
                  lon: true,
                },
              },
              // Просроченная партия в наличии не считается (слайс EY).
              balances: { where: { productId, ...availableStockWhere() }, select: { qty: true } },
            },
          },
          // Точки предприятия нужны услуге: её «где» — это место продавца.
          points: {
            where: LIVE_PUBLIC_POINT,
            select: { id: true, name: true, city: true, countryCode: true, lat: true, lon: true },
            take: 20,
          },
        },
      },
    },
  });

  // Ставки категории — одним запросом на всех продавцов товара: у товара категория
  // одна, а продавцов до пятидесяти.
  const visible = offers.filter((o) => offerVisible(o, o.company, o.product));
  const categoryRates = await readCategoryRates(
    visible.map((o) => o.companyId),
    visible[0]?.product.category ?? "",
  );

  // Страна, для которой считаем условия: выбор человека, иначе данные ведущего
  // предложения (`pickBuyerCountry`). Ведущее — то же, что станет первой строкой:
  // предложение витрины, с которой пришёл покупатель (DS).
  const lead = orderOffers(visible, opts.firstCompanyId ?? null)[0] ?? null;
  const country = pickBuyerCountry({
    asked: opts.country ?? null,
    leadCountries: lead ? effectiveSellCountries(lead, lead.company) : [],
    leadCompanyCountry: lead ? (lead.company.countryCode ?? lead.company.country) : null,
  });

  const rows: SellerOffer[] = visible
    .map((o) => {
      const service = isServiceUnit(o.unit);
      // Видимость остатка (слайс EX) — одна чистая функция на все места показа: число у
      // полки, полоса или «продавец не раскрывает».
      const lowQty = o.stockLowQty === null ? null : Number(o.stockLowQty);
      const viewOf = (qty: number | null): StockView =>
        stockView({ visibility: o.stockVisibility, lowQty, qty, service });
      // Остаток по полкам считается до показа: сумма у продавца нужна и при полосе, и
      // при скрытом числе, а из `stock` места её уже не вынуть.
      const shelfQty = o.company.warehouses.map((w) =>
        w.balances.reduce((sum, b) => sum + Number(b.qty), 0),
      );
      const shelfPlaces: SellerPlace[] = o.company.warehouses.map((w, i) => {
        const qty = shelfQty[i] ?? 0;
        return {
          pointId: w.point?.id ?? null,
          // У онлайн-полки имени точки нет — её называет сам склад.
          name: w.point?.name ?? w.name,
          city: w.point?.city ?? null,
          countryCode: w.point?.countryCode ?? null,
          lat: w.point?.lat ?? null,
          lon: w.point?.lon ?? null,
          inStock: availabilityOf([{ qty }]),
          stock: viewOf(qty),
        };
      });
      const servicePlaces: SellerPlace[] = o.company.points.map((pt) => ({
        pointId: pt.id,
        name: pt.name,
        city: pt.city,
        countryCode: pt.countryCode,
        lat: pt.lat,
        lon: pt.lon,
        inStock: null,
        stock: { kind: "none" } as StockView,
      }));
      // Место из точек предприятия есть только у очного вида (ТЗ: «на карте
      // показывается только очный формат»). Онлайн-занятие и видеокурс точек не
      // получают вовсе — иначе карточка обещала бы приход по адресу (слайс DY).
      const onsite = showsPhysicalPlaces(formatOf(parseVariantValues(o.product.variantValues)));
      const places = service ? (onsite ? servicePlaces : []) : shelfPlaces;
      // Действующие условия страны — одной чистой функцией: её читают и этот раздел, и
      // блок цены карточки, и касса (слайс EI). Пустое поле строки значит «как у
      // предложения», а не ноль.
      const terms = offerTermsFor({
        base: {
          price: Number(o.price),
          currency: o.currency,
          taxPercent: o.taxPercent === null ? null : Number(o.taxPercent),
          cashbackPercent: o.cashbackPercent === null ? null : Number(o.cashbackPercent),
          warrantyMonths: o.warrantyMonths,
          warrantyTerms: o.warrantyTerms,
          returnDays: o.returnDays,
          returnPolicy: o.returnPolicy,
        },
        terms: o.countryTerms.map((t) => ({
          country: t.country,
          price: t.price === null ? null : Number(t.price),
          currency: t.currency,
          taxPercent: t.taxPercent === null ? null : Number(t.taxPercent),
          cashbackPercent: t.cashbackPercent === null ? null : Number(t.cashbackPercent),
          deliveryDays: t.deliveryDays,
          deliveryNote: t.deliveryNote,
          returnDays: t.returnDays,
          returnPolicy: t.returnPolicy,
          warrantyMonths: t.warrantyMonths,
          warrantyTerms: t.warrantyTerms,
        })),
        country,
        companyReturn: { days: o.company.returnDays, policy: o.company.returnPolicy },
      });
      // Акция продавца — последний слой цены (слайс EU): страна → ступень → скидка
      // акции. Место здесь не названо (это карточка товара, а не касса), поэтому
      // привязанная к складу акция показывается с подписью места.
      const promoRow = o.offerPromos[0]
        ? {
            id: o.offerPromos[0].id,
            discountPercent:
              o.offerPromos[0].discountPercent === null ? null : Number(o.offerPromos[0].discountPercent),
            cashbackPercent:
              o.offerPromos[0].cashbackPercent === null ? null : Number(o.offerPromos[0].cashbackPercent),
            bulkDeal: o.offerPromos[0].bulkDeal,
            urgent: o.offerPromos[0].urgent,
            note: o.offerPromos[0].note,
            warehouseId: o.offerPromos[0].warehouseId,
            startsAt: o.offerPromos[0].startsAt,
            endsAt: o.offerPromos[0].endsAt,
            stoppedAt: o.offerPromos[0].stoppedAt,
          }
        : null;
      const sale = applySale({
        price: terms.price,
        cashbackPercent: terms.cashbackPercent,
        promo: promoRow,
        at: new Date(),
      });
      // То, что покупатель читает вместо числа, уценяется тем же слоем: иначе «от 9 €»
      // спорило бы с акционной ценой строки. Порядок один на витрину и кассу — ступень
      // по количеству, потом скидка акции.
      const rawView = priceView({
        price: terms.price,
        priceMode: o.priceMode,
        priceTiers: sortTiers(
          o.priceTiers.map((t) => ({
            minQty: Number(t.minQty),
            price: t.price === null ? null : Number(t.price),
            discountPercent: t.discountPercent === null ? null : Number(t.discountPercent),
          })),
        ),
      });
      const saleView: PriceView =
        rawView.kind === "amount" || rawView.kind === "from"
          ? {
              ...rawView,
              price: applySale({ price: rawView.price, cashbackPercent: null, promo: promoRow, at: new Date() }).price,
            }
          : rawView;
      const salePlace = promoRow?.warehouseId
        ? (o.company.warehouses.find((w) => w.id === promoRow.warehouseId) ?? null)
        : null;
      // Лестница кэшбэка не раздваивается: страна подменяет первую ступень («ставка
      // предложения»), дальше работает та же `effectiveCashback` (BD). Акция подменяет
      // ту же ступень — второй лестницы не заводим.
      const cashback = effectiveCashback({
        offer: sale.cashbackPercent,
        category: categoryRates.get(o.companyId) ?? null,
        company: o.company.cashbackBasePercent === null ? null : Number(o.company.cashbackBasePercent),
      });
      const countries = effectiveSellCountries(o, o.company);
      const tiers: PriceTier[] = sortTiers(
        o.priceTiers.map((t) => ({
          minQty: Number(t.minQty),
          price: t.price === null ? null : Number(t.price),
          discountPercent: t.discountPercent === null ? null : Number(t.discountPercent),
        })),
      );
      return {
        offerId: o.id,
        companyId: o.companyId,
        companyName: o.company.displayName,
        logoUrl: o.company.logoUrl,
        price: sale.price,
        currency: terms.currency,
        unit: o.unit,
        cashbackPercent: cashback?.percent ?? null,
        cashbackSource: cashback?.source ?? null,
        referralPercent: o.referralPercent === null ? null : Number(o.referralPercent),
        saleRules: o.saleRules,
        onlineUrl: o.onlineUrl,
        returnPolicy: terms.returnPolicy,
        returnDays: terms.returnDays,
        showReturns: publicFieldOn(o.company.publicFields, "returnPolicy"),
        warrantyMonths: terms.warrantyMonths,
        warrantyTerms: terms.warrantyTerms,
        providerCancelTerms: o.providerCancelTerms,
        sellCountries: countries,
        deliveryDays: terms.deliveryDays,
        deliveryNote: terms.deliveryNote,
        hasCountryTerms: terms.hasCountryTerms,
        priceFromCountry: terms.priceFromCountry,
        sellsHere: sellsToCountry(countries, country),
        inStock: service ? null : places.some((p) => p.inStock === true),
        // При точном числе — сумма по тем же полкам, что уходят в `places`. Отрицательный
        // остаток в сумму не идёт: минус это след незаписанного прихода (правило BC), а
        // не товар, который можно забрать.
        stock: viewOf(service ? null : shelfQty.reduce((sum, q) => sum + (q > 0 ? q : 0), 0)),
        stockVisibility: o.stockVisibility,
        places: service ? places : places.filter((p) => p.inStock === true),
        payLinkLive: Boolean(o.company.payLink && o.company.payLink.hiddenAt === null),
        canBuy: buyable({
          currency: terms.currency,
          priceMode: o.priceMode,
          payLink: o.company.payLink,
          productKind: o.product.kind,
        }),
        acceptsCrypto: o.company.acceptsCrypto,
        priceMode: o.priceMode,
        // Ступени считаются от **действующей** цены: страновое переопределение (EI) уже
        // применено, и процент ступени берётся от того числа, которое покупатель видит.
        priceView: saleView,
        priceTiers: tiers,
        negotiateFromQty: o.negotiateFromQty === null ? null : Number(o.negotiateFromQty),
        negotiateReplyHours: o.negotiateReplyHours,
        sale:
          promoRow && sale.applied
            ? {
                discountPercent: sale.discountPercent,
                cashbackPercent: promoRow.cashbackPercent,
                priceBefore: sale.priceBefore,
                note: promoRow.note,
                urgent: promoRow.urgent,
                bulkDeal: promoRow.bulkDeal,
                endsAt: promoRow.endsAt,
                placeName: salePlace ? (salePlace.point?.name ?? salePlace.name) : null,
              }
            : null,
      };
    });

  // Прямоугольник считается по полкам, где товар есть: камера карты не должна уезжать
  // к пустой полке на другом конце страны.
  const area = areaOf(
    rows
      .flatMap((r) => r.places)
      .filter((p) => p.lat !== null && p.lon !== null)
      .map((p) => ({
        id: "",
        name: "",
        city: null,
        countryCode: null,
        type: "SHOP" as const,
        lat: p.lat,
        lon: p.lon,
      })),
  );

  // Сперва продающие в выбранную страну (слайс EI), и только потом — предложение того
  // предприятия, с витрины которого пришёл покупатель: его строка обязана остаться
  // первой (ТЗ WPP 10, первая строка). Оба правила чистые и накрыты тестами.
  return { offers: orderOffers(orderByCountry(rows, country), opts.firstCompanyId ?? null), area, country };
}

export type ShowcaseOffer = {
  productId: string;
  slug: string;
  name: string;
  brand: string | null;
  photoUrl: string | null;
  price: number;
  currency: string;
  unit: string;
  /** Действующая ставка — та же, что покупатель видит на паспорте товара. */
  cashbackPercent: number | null;
  /** У услуги наличия нет: `null`, а не `false` (то же правило, что в «где взять»). */
  inStock: boolean | null;
  /** Наличие словами продавца (слайс EX): то же правило, что в «где взять». */
  stock: StockView;
  /**
   * Живая акция продавца (слайс EU): `price` уже уценён, `priceBefore` показывают
   * зачёркнутым. Витрина и карточка товара читают один слой — вторая сборка разошлась бы
   * с первой (урок BX).
   */
  sale: { discountPercent: number | null; priceBefore: number; urgent: boolean } | null;
  /**
   * Что нужно правилу своей группы витрины (слайс JT): ветка дерева с родителем,
   * группа каталога и страна происхождения. Всё это публично на карточке товара.
   */
  rubricId: string | null;
  rubricParentId: string | null;
  category: string;
  originCountry: string | null;
};

/** Витрина предприятия: его живые предложения по живым паспортам. */
export async function readCompanyOffers(companyId: string, take = 24): Promise<ShowcaseOffer[]> {
  const offers = await prisma.productOffer.findMany({
    where: { companyId, ...SELLABLE_OFFER, product: { ...VISIBLE_PRODUCT } },
    orderBy: [{ updatedAt: "desc" }],
    take,
    select: {
      productId: true,
      price: true,
      currency: true,
      unit: true,
      // Видимость остатка (слайс EX): витрина показывает то же, что «где взять».
      stockVisibility: true,
      stockLowQty: true,
      cashbackPercent: true,
      // Живая акция продавца (слайс EU).
      offerPromos: {
        where: { stoppedAt: null, endsAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" as const },
        take: 1,
        select: {
          id: true,
          discountPercent: true,
          cashbackPercent: true,
          bulkDeal: true,
          urgent: true,
          note: true,
          warehouseId: true,
          startsAt: true,
          endsAt: true,
          stoppedAt: true,
        },
      },
      product: {
        select: {
          slug: true,
          name: true,
          brand: true,
          photos: true,
          category: true,
          originCountry: true,
          rubricId: true,
          rubric: { select: { parentId: true } },
        },
      },
    },
  });
  if (offers.length === 0) return [];

  // Ставки предприятия читаются один раз на всю витрину: база и все категории.
  const rates = await readCompanyRates(companyId);

  // Наличие — одним запросом по всем товарам витрины, а не запросом на строку.
  const balances = await prisma.stockBalance.groupBy({
    by: ["productId"],
    where: {
      productId: { in: offers.map((o) => o.productId) },
      warehouse: { companyId, ...LIVE_SHELF },
      // Просроченная партия наличием не является (слайс EY).
      ...availableStockWhere(),
    },
    _sum: { qty: true },
  });
  const stock = new Map(balances.map((b) => [b.productId, Number(b._sum.qty ?? 0)]));

  const now = new Date();
  return offers.map((o) => {
    const promo = o.offerPromos[0]
      ? {
          id: o.offerPromos[0].id,
          discountPercent:
            o.offerPromos[0].discountPercent === null ? null : Number(o.offerPromos[0].discountPercent),
          cashbackPercent:
            o.offerPromos[0].cashbackPercent === null ? null : Number(o.offerPromos[0].cashbackPercent),
          bulkDeal: o.offerPromos[0].bulkDeal,
          urgent: o.offerPromos[0].urgent,
          note: o.offerPromos[0].note,
          warehouseId: o.offerPromos[0].warehouseId,
          startsAt: o.offerPromos[0].startsAt,
          endsAt: o.offerPromos[0].endsAt,
          stoppedAt: o.offerPromos[0].stoppedAt,
        }
      : null;
    const applied = applySale({
      price: Number(o.price),
      cashbackPercent: o.cashbackPercent === null ? null : Number(o.cashbackPercent),
      promo,
      at: now,
    });
    return {
      productId: o.productId,
      slug: o.product.slug,
      name: o.product.name,
      brand: o.product.brand,
      photoUrl: firstPhotoUrl(o.product.photos),
      price: applied.price,
      currency: o.currency,
      unit: o.unit,
      cashbackPercent:
        effectiveCashback({
          offer: applied.cashbackPercent,
          category: rates.byCategory[o.product.category] ?? null,
          company: rates.base,
        })?.percent ?? null,
      inStock: isServiceUnit(o.unit) ? null : (stock.get(o.productId) ?? 0) > 0,
      stock: stockView({
        visibility: o.stockVisibility,
        lowQty: o.stockLowQty === null ? null : Number(o.stockLowQty),
        qty: stock.get(o.productId) ?? 0,
        service: isServiceUnit(o.unit),
      }),
      sale: applied.applied
        ? { discountPercent: applied.discountPercent, priceBefore: applied.priceBefore, urgent: promo!.urgent }
        : null,
      rubricId: o.product.rubricId,
      rubricParentId: o.product.rubric?.parentId ?? null,
      category: o.product.category,
      originCountry: o.product.originCountry,
    };
  });
}

/** Предложение предприятия в кабинете — вместе с паузой и черновым состоянием. */
export async function readOfferForCabinet(companyId: string, productId: string) {
  const offer = await prisma.productOffer.findUnique({
    where: { companyId_productId: { companyId, productId } },
    select: {
      id: true,
      price: true,
      currency: true,
      unit: true,
      cashbackPercent: true,
      /// Ставка рекомендателю (слайс GI): в форме стоит своё число продавца, а не
      /// действующее — иначе он не поймёт, своё оно или унаследованное от паспорта.
      referralPercent: true,
      /// Ставка налога, включённого в цену (слайс DR).
      taxPercent: true,
      saleRules: true,
      onlineUrl: true,
      // Условия абонемента (слайс DJ): они принадлежат предложению, потому что
      // обязательство исполняет продавец, а паспорт правит любое залистованное
      // предприятие (BB).
      passVisits: true,
      passValidDays: true,
      passAppliesToProductId: true,
      // Онлайн live (слайс DZ): комната продавца, платформа и окно раскрытия ссылки.
      livePlatform: true,
      livePlatformCustom: true,
      liveUrl: true,
      liveOpensMin: true,
      // Срок и правила отмены записи (слайс EA): у каждого вида услуги свои.
      cancelCutoffHours: true,
      cancelPolicy: true,
      // Условия доступа к видеокурсу (слайс EC): срок и число устройств.
      courseAccessDays: true,
      courseDeviceLimit: true,
      // Страны и каналы продаж (слайс EG): их правит та же форма предложения.
      sellCountries: true,
      sellChannels: true,
      // Гарантия, возврат и обещание при отмене исполнителем (слайс EJ, ТЗ WPP 12.6).
      warrantyMonths: true,
      warrantyTerms: true,
      returnDays: true,
      returnPolicy: true,
      providerCancelTerms: true,
      // Согласие показать продажи производителю (слайс EL): его правит та же форма.
      shareSalesWithOwner: true,
      // Видимость остатка и порог «мало» (слайс EX): их правит та же форма предложения.
      stockVisibility: true,
      stockLowQty: true,
      /** Учёт партий (слайс EY): его правит та же форма. */
      lotTracking: true,
      // Режим цены, ступени и поля торга (слайс ER, ТЗ WPP 19.1).
      priceMode: true,
      negotiateMinPrice: true,
      negotiateReplyHours: true,
      negotiateFromQty: true,
      priceTiers: { select: { minQty: true, price: true, discountPercent: true } },
      status: true,
      recallHoldAt: true,
      accessRevokedAt: true,
      exportHoldAt: true,
      licenseHoldAt: true,
      updatedAt: true,
    },
  });
  if (!offer) return null;
  return {
    ...offer,
    price: Number(offer.price),
    cashbackPercent: offer.cashbackPercent === null ? null : Number(offer.cashbackPercent),
    taxPercent: offer.taxPercent === null ? null : Number(offer.taxPercent),
    negotiateMinPrice: offer.negotiateMinPrice === null ? null : Number(offer.negotiateMinPrice),
    negotiateFromQty: offer.negotiateFromQty === null ? null : Number(offer.negotiateFromQty),
    priceTiers: sortTiers(
      offer.priceTiers.map((t) => ({
        minQty: Number(t.minQty),
        price: t.price === null ? null : Number(t.price),
        discountPercent: t.discountPercent === null ? null : Number(t.discountPercent),
      })),
    ),
  };
}

/**
 * Точки, где товар лежит на полке, — для фильтра фида карты (`?product=<slug>`). Зеркало
 * BTC Map и каталог финтеха о товарах не знают, поэтому при этом фильтре фид отдаёт
 * только наши точки.
 */
export async function pointIdsWithProduct(slug: string): Promise<string[]> {
  const product = await prisma.product.findFirst({
    where: { slug, ...VISIBLE_PRODUCT },
    select: { id: true, variantValues: true },
  });
  if (!product) return [];
  // Онлайн-вид и видеокурс на карте не показываются: у них нет места по построению, и
  // булавка обещала бы приход по адресу (ТЗ, «Витрина, оплата, навигатор»).
  if (!showsPhysicalPlaces(formatOf(parseVariantValues(product.variantValues)))) return [];
  // Услуга лежит не на полке, а в месте продавца: иначе фильтр по товару у продавца
  // услуг отдавал бы пустую карту, то есть «нигде» вместо «вот где».
  const servicePoints = await prisma.companyPoint.findMany({
    where: {
      ...LIVE_PUBLIC_POINT,
      company: {
        ...PUBLIC_COMPANY,
        productOffers: {
          some: { productId: product.id, ...SELLABLE_OFFER, unit: { in: SERVICE_UNIT_LIST } },
        },
      },
    },
    select: { id: true },
    take: 500,
  });
  const rows = await prisma.stockBalance.findMany({
    where: {
      productId: product.id,
      qty: { gt: 0 },
      ...availableStockWhere(),
      warehouse: {
        ...LIVE_SHELF,
        pointId: { not: null },
        company: {
          ...PUBLIC_COMPANY,
          productOffers: { some: { productId: product.id, ...SELLABLE_OFFER } },
        },
      },
    },
    select: { warehouse: { select: { pointId: true } } },
    take: 500,
  });
  return [
    ...new Set([
      ...servicePoints.map((pt) => pt.id),
      ...rows.map((r) => r.warehouse.pointId).filter((id): id is string => Boolean(id)),
    ]),
  ];
}

/**
 * Что предприятие продаёт **на этих точках** — для карточки с карты (слайс BX).
 *
 * Идём от полки, а не от товара: «где взять» на паспорте отвечает на вопрос «кто
 * продаёт эту вещь», а карточка точки — на обратный «что тут есть». Правило
 * видимости то же самое (`offerVisible`), второго не заводим.
 *
 * Один запрос на кадр, как справочник монет и акции: в кадре бывает двести точек.
 */
export async function readPointOffers(
  pointIds: readonly string[],
  perPoint = 3,
): Promise<Map<string, { slug: string; name: string; price: string | null }[]>> {
  const out = new Map<string, { slug: string; name: string; price: string | null }[]>();
  if (pointIds.length === 0) return out;

  // Чьи это точки: услуга принадлежит предприятию, а не полке, и без этой связи
  // карточка студии йоги показывала бы пустую витрину (у неё полок нет вовсе).
  const points = await prisma.companyPoint.findMany({
    where: { id: { in: [...pointIds] } },
    select: { id: true, companyId: true },
  });
  if (points.length === 0) return out;

  const shelves = await prisma.warehouse.findMany({
    where: { pointId: { in: [...pointIds] }, ...LIVE_SHELF },
    select: {
      pointId: true,
      companyId: true,
      balances: { where: { qty: { gt: 0 }, ...availableStockWhere() }, select: { productId: true }, take: 50 },
    },
  });

  const productIds = Array.from(new Set(shelves.flatMap((w) => w.balances.map((b) => b.productId))));
  const companyIds = Array.from(new Set(points.map((pt) => pt.companyId)));
  const offers = await prisma.productOffer.findMany({
    where: {
      companyId: { in: companyIds },
      // Товар — через полку этой точки; услуга — вся, что есть у предприятия.
      OR: [
        ...(productIds.length > 0 ? [{ productId: { in: productIds } }] : []),
        { unit: { in: SERVICE_UNIT_LIST }, ...SELLABLE_OFFER },
      ],
    },
    orderBy: [{ updatedAt: "desc" }],
    take: 200,
    select: {
      companyId: true,
      productId: true,
      price: true,
      currency: true,
      unit: true,
      status: true,
      recallHoldAt: true,
      accessRevokedAt: true,
      exportHoldAt: true,
      licenseHoldAt: true,
      product: {
        select: { slug: true, name: true, publishedAt: true, suspendedAt: true, deletedAt: true, mergedIntoId: true },
      },
      company: {
        select: { status: true, suspendedAt: true, deletedAt: true, publicFields: true },
      },
    },
  });
  if (offers.length === 0) return out;
  const byKey = new Map(offers.map((o) => [`${o.companyId}:${o.productId}`, o]));

  type Row = { slug: string; name: string; price: string | null };
  const line = (o: (typeof offers)[number]): Row => ({
    slug: o.product.slug,
    name: o.product.name,
    price: `${Number(o.price)} ${o.currency}${o.unit ? ` / ${o.unit}` : ""}`,
  });
  // Выключатель «товары» читается здесь: фид публичный, и спрятать список вёрсткой
  // значит всё равно отдать его наружу (правило слайса BX).
  const showable = (o: (typeof offers)[number]) =>
    publicFieldOn(o.company.publicFields, "products") && offerVisible(o, o.company, o.product);

  const push = (pointId: string, o: (typeof offers)[number]) => {
    const rows = out.get(pointId) ?? [];
    if (rows.length >= perPoint) return;
    if (!showable(o)) return;
    if (rows.some((r) => r.slug === o.product.slug)) return;
    rows.push(line(o));
    out.set(pointId, rows);
  };

  // Услуги предприятия — на каждой его живой точке: занятие происходит там, где стоит
  // продавец.
  const servicesByCompany = new Map<string, (typeof offers)[number][]>();
  for (const o of offers) {
    if (!isServiceUnit(o.unit)) continue;
    const list = servicesByCompany.get(o.companyId) ?? [];
    list.push(o);
    servicesByCompany.set(o.companyId, list);
  }
  for (const pt of points) {
    for (const o of servicesByCompany.get(pt.companyId) ?? []) push(pt.id, o);
  }

  for (const w of shelves) {
    if (!w.pointId) continue;
    for (const b of w.balances) {
      const offer = byKey.get(`${w.companyId}:${b.productId}`);
      if (!offer) continue;
      push(w.pointId, offer);
    }
  }
  return out;
}

/**
 * Условия предложения по странам для кабинета (ТЗ WPP 12.5, слайс EI). Числа отдаются
 * обычными, а не `Decimal`: форма и чистые правила работают с обычными.
 */
export async function readOfferCountryTerms(companyId: string, productId: string): Promise<CountryTermsRow[]> {
  const offer = await prisma.productOffer.findUnique({
    where: { companyId_productId: { companyId, productId } },
    select: {
      countryTerms: {
        orderBy: { country: "asc" },
        select: {
          country: true,
          price: true,
          currency: true,
          taxPercent: true,
          cashbackPercent: true,
          deliveryDays: true,
          deliveryNote: true,
          returnDays: true,
          returnPolicy: true,
          warrantyMonths: true,
          warrantyTerms: true,
        },
      },
    },
  });
  return (offer?.countryTerms ?? []).map((t) => ({
    country: t.country,
    price: t.price === null ? null : Number(t.price),
    currency: t.currency,
    taxPercent: t.taxPercent === null ? null : Number(t.taxPercent),
    cashbackPercent: t.cashbackPercent === null ? null : Number(t.cashbackPercent),
    deliveryDays: t.deliveryDays,
    deliveryNote: t.deliveryNote,
    returnDays: t.returnDays,
    returnPolicy: t.returnPolicy,
    warrantyMonths: t.warrantyMonths,
    warrantyTerms: t.warrantyTerms,
  }));
}
