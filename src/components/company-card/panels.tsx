"use client";

import { useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { CardOpenBadge } from "@/components/company-card/open-badge";
import { CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import { WEEK_DAYS } from "@/lib/opening-hours";
import { logoBoxClass, logoImageClass } from "@/lib/company-logo";
import { merchantCategory } from "@/lib/merchant-categories";
import { industry as industryOf } from "@/lib/industries";
import { paymentMethod } from "@/lib/payment-methods";
import { LineIcon, type LineIconName } from "@/components/icons/line-icon";
import { HoursCalendarButton, ShareIconButton, ShareRow } from "@/components/company-card/share-actions";
import type { CardHours, CardPoint, CompanyCardView } from "@/lib/company-card/view";
import type { AcceptedCoin } from "@/lib/crypto-map";

/**
 * Шапка опознания: знак, род занятий, имя, состояние и место — одной строкой слева
 * (вариант «Свиток», согласован владельцем 2 декабря по прототипу).
 *
 * Прежде это была колонка по центру с логотипом 80 px, юридическим лицом, городом и
 * тремя чипами с эмодзи — на телефоне она занимала экран целиком, и до того, ради чего
 * карточку открыли, приходилось листать. Каждый факт теперь стоит ровно один раз:
 * юридическое лицо — в реквизитах, адрес — в разделе «Где мы», состояние «открыто» —
 * только здесь, род занятий — только кикером.
 */
export function CardIdentity({ card, compact = false }: { card: CompanyCardView; compact?: boolean }) {
  const tb = useTranslations("business");
  const t = useTranslations("companyPublic");
  const category = merchantCategory(card.categoryKey);
  const industry = industryOf(card.industryKey);
  // Род занятий одной строкой: вид заведения, отрасль и своё название отрасли —
  // это ответ на один вопрос «чем тут занимаются», и три чипа под именем его дробили.
  const kicker = [
    category ? tb(`category.${category.key}`) : null,
    industry ? tb(`industryKind.${industry.key}`) : null,
    card.industryCustom,
  ]
    .filter(Boolean)
    .join(" · ");
  const place = [card.city, card.country].filter(Boolean).join(", ");
  return (
    <div className={`flex items-start gap-3.5 ${compact ? "" : "px-5 pt-5 pb-4"}`}>
      <div className={`${logoBoxClass(card.logoShape)} ${compact ? "h-12 w-12" : "h-14 w-14 md:h-16 md:w-16"} shrink-0`}>
        {card.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={card.logoUrl} alt="" className={logoImageClass(card.logoFit)} />
        ) : (
          <LineIcon name="building" className="h-6 w-6 text-muted" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        {kicker ? (
          <div className="text-[10.5px] uppercase leading-snug tracking-[0.16em] text-muted">{kicker}</div>
        ) : null}
        <h1
          className={`mt-1 font-bold leading-tight tracking-[-0.02em] ${
            compact ? "text-[20px]" : "text-[23px] md:text-[30px]"
          }`}
        >
          {card.displayName}
        </h1>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          {/* Состояние — только здесь. В разделе часов его больше нет: один факт
              стоит один раз (просьба владельца 2 декабря). */}
          {card.hours ? <CardOpenBadge state={card.hours.state} /> : null}
          {place ? <span className="text-[12.5px] text-muted">{place}</span> : null}
          {card.verified ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-green-500/15 px-2 py-0.5 text-[11.5px] font-medium text-green-500">
              ✓ {t("verified")}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * Способы оплаты — плитками, и **перечень монет живёт здесь же** (решение
 * владельца 6 декабря).
 *
 * Способов четыре: криптовалюта, наличные, платёжная карта, банковский
 * перевод. Про крипту карточка утверждает ровно один факт — «берём», — а
 * **какими монетами, говорит служба оплаты**: прежде предприниматель отмечал
 * монеты сам, и в карточке стояли SOL, XMR и XRP, которых эквайринг не
 * принимает вовсе. Поэтому плитка «криптовалюта» раскрывается только когда
 * список пришёл от службы; без приёма платежей она стоит плиткой без списка, и
 * под ней сказано словами, что подробности появятся с подключением.
 *
 * Монеты раскрываются **на месте**: утром 2 декабря россыпь из двадцати трёх
 * значков занимала пол-экрана, вечером список уехал на витрину — а витрина это
 * товары и услуги, не платёжный справочник. Свёрнутый список оставляет один
 * факт в одном месте и не съедает первый экран.
 */
export function CardPayWays({
  acceptsCrypto,
  coins,
  payments,
  locale,
  stale = false,
}: {
  /** Факт приёма крипты: плитка стоит от него, а не от длины списка монет. */
  acceptsCrypto: boolean;
  /** Монеты службы оплаты; пусто — подробностей нет. */
  coins: AcceptedCoin[];
  payments: string[];
  /** Нужен ссылкам на страницы монет. */
  locale: string;
  stale?: boolean;
}) {
  const t = useTranslations("companyCard");
  const [open, setOpen] = useState(false);
  const hasList = coins.length > 0;
  const ways: { key: string; icon: LineIconName; label: string; note?: string }[] = [];
  if (acceptsCrypto) {
    ways.push({
      key: "crypto",
      icon: "crypto",
      label: t("payment.crypto"),
      note: hasList ? t("coinsCount", { count: coins.length }) : undefined,
    });
  }
  for (const key of payments) {
    const m = paymentMethod(key);
    if (!m) continue;
    ways.push({ key: m.key, icon: m.key as LineIconName, label: t(`payment.${m.key}`) });
  }
  if (ways.length === 0) return null;
  const tile =
    "flex min-h-[74px] flex-col items-center justify-center gap-1.5 rounded-[16px] border border-hairline bg-card-alt px-2 py-3 text-center text-[12px] font-semibold leading-tight";
  return (
    <div>
      {/* Три способа идут в ряд, четыре — квадратом: 3 + 1 читается как
          «последний лишний». */}
      <div className={`grid gap-2 ${ways.length === 4 ? "grid-cols-2" : "grid-cols-3"}`}>
        {ways.map((w) =>
          w.key === "crypto" && hasList ? (
            <button
              key={w.key}
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              data-testid="pay-way-crypto"
              className={`${tile} transition-colors hover:border-accent/60 ${open ? "border-accent" : ""}`}
            >
              <LineIcon name={w.icon} className="h-[22px] w-[22px] text-muted-strong" />
              {w.label}
              {w.note ? (
                <span className="text-[11px] font-medium text-muted">
                  {w.note} {open ? "▴" : "▾"}
                </span>
              ) : null}
            </button>
          ) : (
            <div key={w.key} className={tile} data-testid={w.key === "crypto" ? "pay-way-crypto" : undefined}>
              <LineIcon name={w.icon} className="h-[22px] w-[22px] text-muted-strong" />
              {w.label}
            </div>
          ),
        )}
      </div>
      {hasList && open ? (
        <div className="mt-2.5 rounded-[16px] border border-hairline bg-bg-tint p-3" data-testid="card-coins">
          <CoinChips coins={coins} locale={locale} />
        </div>
      ) : null}
      {acceptsCrypto ? (
        <p className="mt-2.5 text-[12px] leading-snug text-muted">
          {hasList ? t("coinsFromAcquiring") : t("cryptoNoList")}
          {hasList && stale ? ` ${t("coinsStale")}` : ""}
        </p>
      ) : null}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-0.5 text-[11px] uppercase tracking-wider text-muted">{label}</div>
      {children}
    </div>
  );
}

/**
 * Реквизиты и контакты — одним баннером (решение владельца). Прежде это были две
 * панели, и человек читал про одно предприятие дважды.
 */
export function CardRequisites({
  card,
  hideAddress = false,
  shareUrl,
}: {
  card: CompanyCardView;
  /**
   * В навигаторе адрес уже стоит строкой самой точки — а это адрес места, куда
   * человек поедет. Повтор юридического адреса рядом читается как две разные
   * правды об одном (живой прогон BY).
   */
  hideAddress?: boolean;
  /**
   * Постоянный адрес карточки. Пусто — блоком не делятся: в навигаторе кнопки
   * «Поделиться» у реквизитов нет, потому что там карточка не страница, а
   * панель, и пересылать по сути нужно её же адрес (он даётся на витрине).
   */
  shareUrl?: string;
}) {
  const t = useTranslations("companyPublic");
  const ts = useTranslations("companyShare");
  const locale = useLocale();
  const r = card.requisites;
  const tel = r.phone ? `tel:${r.phone.replace(/[^\d+]/g, "")}` : null;
  const address = hideAddress ? null : r.address;
  const any =
    r.legalName || r.registrationNumber || r.taxNumber || r.phone || r.email || r.website || address || r.returnsShown;
  if (!any) return null;
  // Текст пересылки собирается из тех же полей, что видны на экране: пересылают
  // ровно то, что прочли (ТЗ § 5). Подписи — переведённые, иначе пересланный
  // текст был бы английским на русской странице.
  const block = shareUrl
    ? {
        title: `${card.displayName} — ${t("requisitesAndContacts")}`,
        rows: ([
          [t("legalName"), r.legalName ?? ""],
          [t("registrationNumber"), r.registrationNumber ?? ""],
          [t("taxNumber"), r.taxNumber ?? ""],
          [t("phone"), r.phone ?? ""],
          [t("email"), r.email ?? ""],
          [t("website"), r.website ?? ""],
          [t("address"), address ?? ""],
        ] as [string, string][]),
        url: shareUrl,
      }
    : null;
  return (
    <section className={CARD_PANEL}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <h2 className={`${CARD_HEADING} mb-0`}>{t("requisitesAndContacts")}</h2>
        {block ? <ShareIconButton block={block} label={ts("share")} /> : null}
      </div>
      <div className="grid gap-3 text-sm sm:grid-cols-2">
        {r.legalName ? <Field label={t("legalName")}><span>{r.legalName}</span></Field> : null}
        {r.registrationNumber ? (
          <Field label={t("registrationNumber")}>
            <span className="font-mono text-[13px]">{r.registrationNumber}</span>
          </Field>
        ) : null}
        {r.taxNumber ? (
          <Field label={t("taxNumber")}>
            <span className="font-mono text-[13px]">{r.taxNumber}</span>
          </Field>
        ) : null}
        {r.phone ? (
          <Field label={t("phone")}>
            <a href={tel ?? "#"} className="text-accent underline">{r.phone}</a>
          </Field>
        ) : null}
        {r.email ? (
          <Field label={t("email")}>
            <a href={`mailto:${r.email}`} className="text-accent underline">{r.email}</a>
          </Field>
        ) : null}
        {r.website ? (
          <Field label={t("website")}>
            <a href={r.website} target="_blank" rel="noopener noreferrer nofollow" className="text-accent underline">
              {r.website.replace(/^https?:\/\//, "")}
            </a>
          </Field>
        ) : null}
        {address ? (
          <div className="sm:col-span-2">
            <Field label={t("address")}><span>{address}</span></Field>
          </div>
        ) : null}
        {r.termsVersion !== null ? (
          <div className="sm:col-span-2">
            <Field label={t("terms")}>
              <a
                className="underline"
                href={`/${locale}/companies/${card.id}/terms`}
                target="_blank"
                rel="noreferrer"
              >
                {t("termsLink", { version: r.termsVersion })}
              </a>
            </Field>
          </div>
        ) : null}
        {r.returnsShown ? (
          <div className="sm:col-span-2">
            <Field label={t("returns")}>
              {r.returnPolicy || r.returnDays !== null ? (
                <span className="whitespace-pre-wrap">
                  {r.returnDays !== null ? <span className="num">{t("returnDays", { days: r.returnDays })}</span> : null}
                  {r.returnDays !== null && r.returnPolicy ? " · " : null}
                  {r.returnPolicy}
                </span>
              ) : (
                <span className="text-muted">{t("returnsUnknown")}</span>
              )}
            </Field>
          </div>
        ) : null}
      </div>
      {block ? (
        <ShareRow
          block={block}
          fileBase={card.displayName}
          vcard={{
            displayName: card.displayName,
            legalName: r.legalName,
            phone: r.phone,
            email: r.email,
            website: r.website,
            address,
            note: [r.legalName, r.registrationNumber, r.taxNumber].filter(Boolean).join(", ") || null,
            url: block.url,
          }}
        />
      ) : null}
    </section>
  );
}

/** Неделя. Сегодняшний день выделен — его и ищут глазом. */
export function CardWeek({ hours }: { hours: CardHours }) {
  const t = useTranslations("business.hours");
  if (!hours.week) return null;
  return (
    <div className="space-y-0.5">
      {WEEK_DAYS.map((day) => {
        const d = hours.week?.[day] ?? { kind: "closed" as const };
        const today = hours.state.today === day;
        return (
          <div
            key={day}
            className={`flex items-baseline justify-between gap-3 text-[12.5px] ${today ? "font-semibold" : "text-muted"}`}
          >
            <span>{t(`day.${day}`)}</span>
            <span className="num text-end">
              {d.kind === "allday"
                ? t("kind.allday")
                : d.kind === "closed"
                  ? t("kind.closed")
                  : d.spans.map((s) => `${s[0]}–${s[1]}`).join(", ")}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Часы: таблица недели и «добавить в календарь». Состояния «открыто сейчас» здесь
 * **нет** — оно стоит в шапке карточки (просьба владельца 2 декабря: один факт
 * показывается один раз). В навигаторе, где шапки предприятия нет, состояние
 * просится отдельно — `showState`.
 */
export function CardHoursPanel({
  hours,
  hint,
  calendar,
  showState = false,
}: {
  hours: CardHours;
  hint?: string;
  showState?: boolean;
  /**
   * Данные для «Добавить в календарь» (ТЗ § 6). Пусто — кнопки нет: в
   * навигаторе человек смотрит на часы одной точки с телефона в дороге, а
   * скачанный там файл он открывать не станет.
   */
  calendar?: { name: string; address: string | null; url: string; uid: string };
}) {
  const t = useTranslations("companyPublic");
  return (
    <section className={CARD_PANEL}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className={`${CARD_HEADING} mb-0 whitespace-nowrap`}>{t("officeHoursTitle")}</h2>
        {showState ? <CardOpenBadge state={hours.state} /> : null}
      </div>
      <CardWeek hours={hours} />
      {hint ? <p className="mt-2 text-[12px] text-muted">{hint}</p> : null}
      {calendar ? (
        <HoursCalendarButton
          hours={hours}
          name={calendar.name}
          address={calendar.address}
          url={calendar.url}
          uid={calendar.uid}
        />
      ) : null}
    </section>
  );
}

/**
 * Точка приёма — баннер во всю ширину, нажатие ведёт в навигатор на саму точку.
 * Прежде это была строка с фотографией 80×80 («маленький кубик», жалоба владельца):
 * место, куда человек поедет, не может быть мельче логотипа.
 */
export function CardPointBanner({
  point,
  locale,
  showState = true,
}: {
  point: CardPoint;
  locale: string;
  /**
   * Состояние «открыто сейчас» на кадре. Карточка предприятия гасит его, когда
   * расписание точки совпадает с расписанием предприятия: оно уже стоит в шапке.
   */
  showState?: boolean;
}) {
  const t = useTranslations("companyPublic");
  const tb = useTranslations("business");
  const category = merchantCategory(point.categoryKey);
  const inner = (
    <>
      {point.photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={point.photo} alt="" loading="lazy" className="h-full w-full object-cover opacity-80" />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-card-alt text-[34px]" aria-hidden>
          {category?.emoji ?? <LineIcon name="pin" className="h-8 w-8 text-muted" />}
        </div>
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-black/10 via-black/35 to-black/85" />
      {/* Состояние — только у точки со **своим** расписанием: унаследованное от
          предприятия уже стоит в шапке карточки, и второй такой же значок читался
          бы как другой факт (просьба владельца 2 декабря). */}
      {point.hours && showState ? (
        <div className="absolute start-3 top-3"><CardOpenBadge state={point.hours.state} /></div>
      ) : null}
      <div className="absolute inset-x-3 bottom-3 flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[17px] font-bold text-white">{point.name}</div>
          <div className="truncate text-[12.5px] text-white/75">
            {point.address ?? (category ? tb(`category.${category.key}`) : "")}
          </div>
        </div>
        {point.mappable ? (
          <span className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-white px-3 text-[12px] font-bold text-black">
            <LineIcon name="pin" className="h-[15px] w-[15px]" />
            {t("openOnMap")}
          </span>
        ) : null}
      </div>
    </>
  );
  const shell = "relative block aspect-[16/9] w-full overflow-hidden rounded-[22px] border border-hairline bg-bg-tint";
  return point.mappable ? (
    <Link href={`/${locale}/crypto-map?point=${point.id}`} className={shell} data-testid="point-banner">
      {inner}
    </Link>
  ) : (
    <div className={shell}>{inner}</div>
  );
}

/**
 * Монеты чипами — список, который раскрывает плитка «криптовалюта».
 *
 * Откуда он взялся, сказано словами рядом (ТЗ § 1): у магазина с подключённым
 * приёмом платежей его отдаёт служба оплаты, и монетой **действительно можно
 * заплатить**; без эквайринга это слово продавца, а оплата идёт вне платформы.
 * Молчание тут создавало бы впечатление в обе стороны — ровно то, чего BN не
 * позволил сделать с политикой возврата.
 */
export function CoinChips({ coins, locale }: { coins: AcceptedCoin[]; locale: string }) {
  if (coins.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {coins.map((c) => {
        // Знака нет — остаётся один тикер, а не кружок с двумя первыми буквами
        // рядом с ним: живой прогон показал, что это читается как «LILINK»
        // (монет LINK, USDS и UNI в нашем каталоге нет вовсе).
        const chip = (
          <>
            {c.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={c.logoUrl} alt="" loading="lazy" className="h-[26px] w-[26px] rounded-full bg-white" />
            ) : null}
            <span className="text-[12.5px] font-semibold">{c.symbol}</span>
          </>
        );
        return c.slug ? (
          <Link
            key={`${c.own ? "card" : "coin"}-${c.key}`}
            href={`/${locale}/coin/${c.slug}`}
            className={`inline-flex items-center gap-2 rounded-full border border-hairline bg-card py-1.5 pe-3 transition-colors hover:border-accent/60 ${c.logoUrl ? "ps-1.5" : "ps-3"}`}
          >
            {chip}
          </Link>
        ) : (
          <span
            key={`${c.own ? "card" : "coin"}-${c.key}`}
            className={`inline-flex items-center gap-2 rounded-full border border-hairline bg-card py-1.5 pe-3 ${c.logoUrl ? "ps-1.5" : "ps-3"}`}
          >
            {chip}
          </span>
        );
      })}
    </div>
  );
}
