"use client";

import { useState } from "react";
import type { Poi } from "@/lib/crypto-map";
import type { StepTranslator } from "@/components/coin-detail/route-steps-panel";
import { CHIP, ROW_BTN, usePoiPhoto } from "@/components/coin-detail/poi-sheet-ui";
import { PoiBannerOverlay } from "@/components/coin-detail/poi-banner-overlay";
import { PoiReportDialog } from "@/components/coin-detail/poi-report-dialog";
import { reportablePointId, TILE_PAD_CLASS, TILE_SHELL } from "@/lib/poi-tile";
import { safeHttpUrl } from "@/lib/safe-url";
import { PoiHours } from "@/components/coin-detail/poi-hours";
import { AdBanner } from "@/components/company-card/ad-banner";
import { CardPayWays, CardPointBanner, CardRequisites } from "@/components/company-card/panels";
import { DocList } from "@/components/company-card/doc-list";
import { LineIcon } from "@/components/icons/line-icon";
import type { LineIconName } from "@/lib/ui/line-icons";
import { CARD_ACTION, CARD_ACTION_PRIMARY } from "@/lib/company-card-ui";
import { PayButton } from "@/components/company-card/pay-button";
import { useCompanyCard } from "@/components/company-card/use-company-card";
import { useTranslations } from "next-intl";
import { DirArrow } from "@/components/dir-arrow";

/**
 * Страница «Место» — **полная карточка предприятия** (просьба владельца
 * 2 декабря, вечер): всё, что человек видит на странице предприятия, кроме
 * товаров. Прежде здесь стоял укороченный набор — адрес, часы, связь, — и чтобы
 * прочесть реквизиты, бумаги или перечень монет, приходилось уходить из
 * навигатора на сайт. Витрина (соседняя страница) осталась витриной: там только
 * товары и услуги.
 *
 * Сверху — плитка в пропорции банковской карты (`TILE_SHELL`) с закруглёнными
 * углами, ровно такая же, как окно карты на соседней странице: лента в 160 px
 * рекламой не была. Нажатие раскрывает баннер на весь экран, а там он
 * поднимается вверх и открывает под собой витрину заведения.
 */
export function PoiPaneCard({
  poi,
  locale,
  near,
  routeSummary,
  onShowRoute,
  onShowShowcase,
  onStreetView,
  t,
}: {
  poi: Poi;
  locale: string;
  near: boolean;
  /** Сводка активного маршрута к этой точке, уже собранная оболочкой. */
  routeSummary: { icon: LineIconName; text: string } | null;
  onShowRoute: () => void;
  /** Переход на соседнюю страницу «Витрина» — там товары и услуги. */
  onShowShowcase: () => void;
  onStreetView: () => void;
  t: StepTranslator;
}) {
  const tc = useTranslations("common");
  const tp = useTranslations("payLink");
  // Те же слова, что на странице предприятия: одна вещь — одно имя. Своей копии
  // подписей не заводим (болезнь «Сообщения клиентов» против «Сообщения
  // покупателей» из BQ).
  const tcp = useTranslations("companyPublic");
  const website = safeHttpUrl(poi.website);
  const photo = usePoiPhoto(poi, website);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  // Жалоба — только на нашу точку: чужую мы снять не можем (см. reportablePointId).
  const reportId = reportablePointId(poi.id);
  // Та же карточка, что на витрине предприятия (слайс BY): владелец просил показывать
  // её и здесь «в таком же виде». Берётся отдельным запросом при открытии точки.
  const card = useCompanyCard(poi.companyId, locale);
  // Постоянный адрес карточки собирается в браузере: до ответа на запрос карточки
  // этого блока нет вовсе, поэтому разметка сервера и браузера не расходятся.
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  // Точка, карточку которой открыли, в списке «где ещё» не повторяется: id точки в
  // фиде несёт префикс `company/`, в карточке он без него.
  const thisPointId = poi.id.startsWith("company/") ? poi.id.slice("company/".length) : null;
  const otherPoints = (card?.points ?? []).filter((p) => p.id !== thisPointId);
  // Наша точка: приём крипты — факт карточки предприятия (решение владельца
  // 6 декабря). Точка зеркала BTC Map карточки не имеет, и там остаются теги
  // OSM: это чужой факт о месте, а не отметка нашего продавца.
  const hasAccepted = card
    ? card.acceptsCrypto
    : poi.acceptedCoins.length > 0 || poi.acceptedGeneric || poi.lightning;

  return (
    <div className="pb-4">
      {/* Баннер предприятия: чистый кадр, управление под ним. Он старше плитки
          фотографии — это то, что предприятие само хочет сказать первым. */}
      {card && card.ads.length > 0 ? (
        <div className={TILE_PAD_CLASS}>
          <AdBanner ads={card.ads} />
        </div>
      ) : null}
      {!card?.ads.length && photo.image && (
        <div className={TILE_PAD_CLASS}>
          <button
            type="button"
            onClick={() => setPhotoOpen(true)}
            aria-label={t("expandPhoto")}
            data-testid="poi-photo-tile"
            className={`${TILE_SHELL} block bg-bg-tint`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={photo.image}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={photo.onError}
              className="h-full w-full object-cover"
            />
          </button>
        </div>
      )}
      {photo.loading && !photo.image && !card?.ads.length && (
        <div className={TILE_PAD_CLASS}>
          <div className={`${TILE_SHELL} animate-pulse bg-bg-tint`} />
        </div>
      )}
      {photoOpen && photo.image && (
        <PoiBannerOverlay
          src={photo.image}
          poi={poi}
          locale={locale}
          onClose={() => setPhotoOpen(false)}
          t={t}
        />
      )}

      <div className="space-y-5 px-4 pt-4">
        {routeSummary && (
          <button type="button" onClick={onShowRoute} className={ROW_BTN}>
            <LineIcon name={routeSummary.icon} className="h-4 w-4 shrink-0" />
            <span className="num font-semibold">{routeSummary.text}</span>
            <span className="ms-auto text-[12px] text-muted">{t("routeOnMap")} <DirArrow /></span>
          </button>
        )}

        {/* Чем платят — тот же баннер, что на витрине (слайс BY), но монеты берутся
            **у точки**: у неё набор бывает уже, чем у предприятия, и показать здесь
            весь список предприятия значило бы обещать приём там, где его нет. */}
        {hasAccepted || card?.payments.length ? (
          <section className="space-y-2">
            {/* Способы оплаты плитками, а под плиткой «криптовалюта» —
                раскрывающийся перечень монет (просьба владельца 2 декабря,
                вечер): витрина платёжным справочником быть не должна. У магазина
                с подключённым приёмом платежей список приходит от службы оплаты,
                и отметки точки тогда не читаются вовсе — иначе на одной карточке
                два списка, и один из них врёт. */}
            {/* Монеты — только от службы оплаты (решение владельца 6 декабря).
                У точки зеркала BTC Map карточки предприятия нет вовсе, и там
                список приходит из тегов OSM: это чужой факт о месте, а не
                отметка нашего продавца, и его мы по-прежнему передаём. */}
            <CardPayWays
              acceptsCrypto={card ? card.acceptsCrypto : poi.acceptedGeneric || poi.acceptedCoins.length > 0}
              coins={card ? card.coins : poi.acceptedCoins}
              payments={card?.payments ?? []}
              locale={locale}
              stale={card?.coinsStale ?? false}
            />
            {(poi.acceptedGeneric && poi.acceptedCoins.length === 0) || poi.lightning ? (
              <div className="flex flex-wrap gap-2">
                {poi.acceptedGeneric && poi.acceptedCoins.length === 0 && (
                  <span className={`${CHIP} text-muted`}>₿ {t("acceptedAny")}</span>
                )}
                {poi.lightning && <span className={`${CHIP} text-muted`}>⚡ Lightning</span>}
              </div>
            ) : null}
          </section>
        ) : null}

        <section className="space-y-2.5">
          {/* «Оплатить» (слайс CP): та же кнопка, что на витрине, и первой — человек,
              стоящий у прилавка, пришёл заплатить. Видят её все. */}
          {card?.pay ? <PayButton href={card.pay.href} label={tp("payButton")} /> : null}
          {/* Действия — те же, что на странице предприятия (ТЗ § 9): главная
              дверь это витрина, и она здесь соседняя страница, а не чужой сайт —
              поэтому кнопка переключает листалку, а не уводит из навигатора.
              Остальное в два столбца: пять кнопок друг под другом занимали экран. */}
          {card ? (
            <div className="space-y-2">
              <button type="button" onClick={onShowShowcase} className={CARD_ACTION_PRIMARY}>
                <LineIcon name="bag" />
                {tcp("showcaseAction")}
              </button>
              <div className="grid grid-cols-2 gap-2">
                <a href={`/${locale}/companies/${card.id}`} className={CARD_ACTION}>
                  <LineIcon name="user" />
                  {t("openCompany")}
                </a>
                {card.requisites.phone ? (
                  <a href={`tel:${card.requisites.phone.replace(/[^\d+]/g, "")}`} className={CARD_ACTION}>
                    <LineIcon name="phone" />
                    {tcp("call")}
                  </a>
                ) : null}
                {card.requisites.website ? (
                  <a
                    href={card.requisites.website}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className={CARD_ACTION}
                  >
                    <LineIcon name="globe" />
                    {tcp("website")}
                  </a>
                ) : null}
              </div>
            </div>
          ) : null}
          {/* Идущая акция заведения (слайс BG). Строка, а не плашка: обещание
              продавца не должно спорить за внимание с адресом и часами. */}
          {poi.promo && (
            <a href={`/${locale}/promo/${poi.promo.id}`} className={`${ROW_BTN} text-accent`}>
              <LineIcon name="gift" />
              <span className="flex-1 truncate text-start">{poi.promo.title}</span>
            </a>
          )}
          {poi.description && (
            <p className="text-[13px] leading-relaxed text-muted">
              {poi.description}
              {/* Перевод — производный текст, а не само заявление продавца: знак
                  стоит там же, где на витрине (решение BB и карточки монеты). */}
              {poi.descriptionTranslated ? (
                <span className="ms-2 rounded border border-hairline px-1.5 py-0.5 text-[10px] uppercase tracking-[0.12em] align-middle">
                  {tc("machineTranslated")}
                </span>
              ) : null}
            </p>
          )}

          {/* Часы: у своей точки расписание со состоянием «открыто сейчас» (BN), у
              точки зеркала BTC Map — прежний текст из тегов OSM как есть. */}
          <PoiHours
            hours={poi.hours}
            timezone={poi.timezone}
            fallbackText={poi.openingHours}
            title={t("hoursTitle")}
            note={poi.hoursFrom === "company" ? t("hoursFromCompany") : null}
          />
          {poi.address && (
            <div className="flex gap-2 text-[13px] leading-snug">
              <LineIcon name="pin" className="mt-[1px] h-5 w-5 shrink-0 text-muted" />
              <span className="flex-1">{poi.address}</span>
            </div>
          )}

          {/* Товары живут на странице «Витрина» (решение владельца, слайс BY):
              витрина — это товары и услуги, а «Место» — про само место. Одна вещь в
              двух местах расходится. */}

          {/* Политика возврата (BW): показывается там же, где названа цена, — то
              есть рядом с товаром, а не в конце карточки. У нашей точки её несёт
              карточка предприятия ниже, и вторая такая же строка была бы повтором. */}
          {!card && (poi.returnPolicy || poi.returnDays) && (
            <div className="flex gap-2 text-[13px] leading-snug">
              <span aria-hidden className="w-5 shrink-0 text-center text-muted">↩️</span>
              <span className="flex-1 text-muted">
                <span className="text-foreground">{t("returnsTitle")}</span>
                {poi.returnDays ? ` · ${t("returnsDays", { days: poi.returnDays })}` : ""}
                {poi.returnPolicy ? ` · ${poi.returnPolicy}` : ""}
              </span>
            </div>
          )}

          {/* Реквизиты и контакты одним баннером — тот же компонент, что на
              странице предприятия: карточка одна. Пересылаемый адрес тот же, по
              которому карточка живёт на сайте (ТЗ § 5): «Поделиться» и карточка
              контакта должны вести туда, где они открываются у получателя, а не
              на экран навигатора. */}
          {card ? (
            <CardRequisites
              card={card}
              hideAddress
              shareUrl={`${origin}/${locale}/companies/${card.id}`}
            />
          ) : null}

          {/* Бумаги предприятия (BU/BV) — тот же список, что на странице: лицензию
              и гарантию читают, стоя у прилавка, а не дома. */}
          {card && card.documents.length > 0 ? (
            <DocList docs={card.documents} heading={tcp("documentsTitle")} />
          ) : null}

          {/* Остальные точки сети: отсюда видно, что у заведения есть ещё места, и
              нажатие ведёт в каждое. Текущая точка не повторяется — она и есть та,
              карточку которой человек открыл. */}
          {otherPoints.length > 0 ? (
            <section className="space-y-2">
              <h3 className="text-[11px] uppercase tracking-[0.16em] text-muted">
                {tcp("whereTitle")}
              </h3>
              {otherPoints.map((p) => (
                <CardPointBanner key={p.id} point={p} locale={locale} showState={false} />
              ))}
            </section>
          ) : null}

          <button type="button" onClick={onStreetView} className={`${ROW_BTN} ${near ? "border-up" : ""}`}>
            <LineIcon name="eye" />
            {t("streetview")}
            {near && <span className="ms-auto text-[11px] text-up">{t("streetviewNear")}</span>}
          </button>

          {poi.underReview && (
            <p className="rounded-xl bg-bg-tint px-3 py-2 text-[12px] leading-snug text-muted">
              ⚠️ {t("report.underReview")}
            </p>
          )}

          {reportId && (
            <button
              type="button"
              onClick={() => setReportOpen(true)}
              className={`${ROW_BTN} text-muted`}
            >
              <LineIcon name="flag" />
              {t("report.button")}
            </button>
          )}
        </section>
      </div>

      {reportOpen && reportId && (
        <PoiReportDialog pointId={reportId} onClose={() => setReportOpen(false)} t={t} />
      )}
    </div>
  );
}
