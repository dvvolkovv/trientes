import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { FollowButton } from "@/components/company/follow-button";
import { MessageStoreButton } from "@/components/customer-messages/message-store-button";
import { auth } from "@/auth";
import { readFollow } from "@/lib/promos/read";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { NOT_DELETED } from "@/lib/soft-delete";
import { sameWeek } from "@/lib/opening-hours";
import { buildCompanyCard } from "@/lib/company-card/view";
import { AdBanner } from "@/components/company-card/ad-banner";
import { CardOpenBadge } from "@/components/company-card/open-badge";
import {
  CardHoursPanel,
  CardIdentity,
  CardPayWays,
  CardPointBanner,
  CardRequisites,
  CardWeek,
} from "@/components/company-card/panels";
import { LineIcon } from "@/components/icons/line-icon";
import { serializeJsonLd } from "@/lib/json-ld";
import { TranslatedBadge } from "@/components/coin-card/translated-badge";
import { DocList } from "@/components/company-card/doc-list";
import { PayButton } from "@/components/company-card/pay-button";
import { CompanyScreenSwitch } from "@/components/company-card/screen-switch";
import { CompanyPointsField } from "@/components/company-card/points-field";
import { companyScreenHref, companyScreens } from "@/lib/company-screens";
import { CARD_ACTION, CARD_ACTION_PRIMARY, CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";

export const dynamic = "force-dynamic";

const SITE = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}): Promise<Metadata> {
  const { locale, id } = await params;
  const row = await prisma.company.findFirst({
    where: { id, ...NOT_DELETED },
    select: { displayName: true, legalName: true, description: true, logoUrl: true, country: true, city: true, status: true, kybStatus: true, suspendedAt: true },
  });
  if (!row || row.status !== "APPROVED" || row.suspendedAt) return {};
  const verifiedPrefix = row.kybStatus === "APPROVED" ? "✓ " : "";
  const tm = await getTranslations({ locale, namespace: "common.meta" });
  const title = `${verifiedPrefix}${tm("companyTitle", { name: row.displayName })}`;
  const location = [row.city, row.country].filter(Boolean).join(", ");
  // Своё описание предприятия машинно не переводим (решение BB) — запасное наше.
  const description = row.description?.slice(0, 200)
    ?? tm("companyDescription", { name: `${row.displayName}${location ? ` (${location})` : ""}` });
  const canonical = `${SITE}/${locale}/companies/${id}`;
  return {
    title, description,
    alternates: { canonical },
    openGraph: { title, description, url: canonical },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function PublicCompanyPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ orig?: string }>;
}) {
  const { locale, id } = await params;
  const { orig } = await searchParams;
  setRequestLocale(locale);

  // Карточка собирается одной функцией и рисуется теми же компонентами, что в
  // навигаторе (слайс BY): две сборки одной витрины уже расходились (BX).
  const card = await buildCompanyCard({ companyId: id, locale, original: orig === "1" });
  if (!card) notFound();

  const t = await getTranslations("companyPublic");
  const tb = await getTranslations("business");
  const tp = await getTranslations("payLink");

  // Подписка — согласие на рассылку (ТЗ 4.2), поэтому состояние читается на каждом
  // показе: отписавшийся не должен видеть «вы подписаны» до перезахода.
  const session = await auth();
  const viewerId = (session?.user as { id?: string } | undefined)?.id ?? null;
  const follow = viewerId ? await readFollow(viewerId, card.id) : null;
  // Нитка одна на магазин (BQ § 2.2): уже начавшего разговор кнопка ведёт в него, а
  // сотруднику этого же предприятия писать себе снаружи незачем.
  const [ownThread, viewerMembership] = viewerId
    ? await Promise.all([
        prisma.customerThread.findUnique({
          where: { companyId_customerUserId: { companyId: card.id, customerUserId: viewerId } },
          select: { id: true },
        }),
        prisma.companyMember.findUnique({
          where: { companyId_userId: { companyId: card.id, userId: viewerId } },
          select: { userId: true },
        }),
      ])
    : [null, null];

  const telHref = card.requisites.phone ? `tel:${card.requisites.phone.replace(/[^\d+]/g, "")}` : null;

  // Пересылаемая ссылка — постоянный адрес карточки: её кладут в «Поделиться»,
  // в карточку контакта и в событие календаря.
  const shareUrl = `${SITE}/${locale}/companies/${card.id}`;
  const screens = companyScreens(card.mapPointId !== null);
  const hrefs = Object.fromEntries(
    screens.map((s) => [s, companyScreenHref(s, { locale, companyId: card.id, mapPointId: card.mapPointId })]),
  );

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Companies", item: `${SITE}/${locale}/companies` },
      { "@type": "ListItem", position: 2, name: card.displayName, item: `${SITE}/${locale}/companies/${id}` },
    ],
  };
  const orgLd = card.verified ? {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: card.displayName,
    legalName: card.legalName ?? undefined,
    url: `${SITE}/${locale}/companies/${id}`,
    logo: card.logoUrl ?? undefined,
    description: card.description.text ?? undefined,
    address: card.requisites.address
      ? { "@type": "PostalAddress", streetAddress: card.requisites.address }
      : undefined,
  } : null;

  return (
    <main className="mx-auto w-full max-w-[760px] space-y-4 px-4 py-8 md:px-6 md:py-12">
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbLd) }}
      />
      {orgLd ? (
        <script
          type="application/ld+json"
          // eslint-disable-next-line react/no-danger
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(orgLd) }}
        />
      ) : null}

      {/* 1. Баннер: чистый кадр, управление под ним (слайс BY). */}
      {card.ads.length > 0 ? <AdBanner ads={card.ads} /> : null}

      {/* 2. Опознание и оплата: кто это, открыто ли сейчас и чем тут платят —
          первый экран телефона целиком (вариант «Свиток», 2 декабря). Описание
          уехало в свой раздел ниже: до него человек долистывает, а до ответа
          «могу ли я тут заплатить» — нет. */}
      <article className="overflow-hidden rounded-[22px] border border-hairline bg-card">
        <CardIdentity card={card} />
        {card.coins.length > 0 || card.payments.length > 0 ? (
          <div className="px-5 pb-5">
            <CardPayWays
              acceptsCrypto={card.acceptsCrypto}
              coins={card.coins}
              payments={card.payments}
              locale={locale}
              stale={card.coinsStale}
            />
          </div>
        ) : null}

        {/* Действия: главное — во всю ширину, остальные в два столбца даже на
            телефоне (пять кнопок друг под другом занимали экран). Выключатель
            продавца сильнее кнопки: скрытый телефон кнопки «позвонить» не даёт. */}
        <div className="space-y-2 border-t border-hairline px-5 py-5">
          {/* «Оплатить» (слайс CP): деньги идут прямо на кошелёк владельца магазина. */}
          {card.pay ? <PayButton href={card.pay.href} label={tp("payButton")} /> : null}
          {/* «Открыть витрину» (ТЗ § 9) — главное действие карточки: витрина это
              отдельная страница, и там **товары и услуги**. Монет на ней нет: их
              перечень живёт в самой карточке, под плиткой «криптовалюта»
              (просьба владельца 2 декабря, вечер). */}
          <Link href={`/${locale}/companies/${card.id}/showcase`} className={CARD_ACTION_PRIMARY}>
            <LineIcon name="bag" />
            {t("showcaseAction")}
          </Link>
          <div className="grid grid-cols-2 gap-2">
            <MessageStoreButton
              companyId={card.id}
              locale={locale}
              signedIn={viewerId !== null}
              threadId={ownThread?.id ?? null}
              isMember={viewerMembership !== null}
              primary={false}
            />
            {card.mapPointId ? (
              <Link href={`/${locale}/crypto-map?point=${card.mapPointId}`} className={CARD_ACTION}>
                <LineIcon name="pin" />
                {t("openOnMap")}
              </Link>
            ) : null}
            {telHref ? (
              <a href={telHref} className={CARD_ACTION}>
                <LineIcon name="phone" />
                {t("call")}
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
                {t("website")}
              </a>
            ) : null}
            <FollowButton
              companyId={card.id}
              locale={locale}
              following={follow !== null}
              signedIn={viewerId !== null}
            />
          </div>
        </div>
      </article>

      {/* 3. О компании — рассказ продавца о себе, отдельным разделом. */}
      {card.description.text ? (
        <section className={CARD_PANEL}>
          <h2 className={CARD_HEADING}>{t("aboutTitle")}</h2>
          <p className="whitespace-pre-wrap text-sm md:text-base">{card.description.text}</p>
          {card.description.translated ? (
            <p className="mt-1">
              <TranslatedBadge originalHref={`/${locale}/companies/${id}?orig=1`} />
            </p>
          ) : null}
        </section>
      ) : null}

      {/* 4. Где мы: адрес, точки баннерами и поле сети шариками по миру (ТЗ § 7).
          Адрес стоит **только здесь** — из реквизитов он убран: это один факт, и
          два места для него читаются как две разные правды. */}
      {card.points.length > 0 || card.requisites.address ? (
        <section className={CARD_PANEL}>
          <div className="mb-3 flex items-start justify-between gap-3">
            <h2 className={`${CARD_HEADING} mb-0`}>{t("whereTitle")}</h2>
            {card.points.length > 0 ? (
              <span className="text-[12px] text-muted">
                {t("pointsCount", {
                  points: card.points.length,
                  cities: new Set(card.points.map((p) => p.city ?? p.id)).size,
                })}
              </span>
            ) : null}
          </div>
          {card.requisites.address ? (
            <div className="mb-3 flex items-start gap-2.5 text-sm">
              <span className="mt-0.5 shrink-0 text-muted">
                <LineIcon name="pin" />
              </span>
              {/* Адрес без второй ссылки «на карте»: кадр точки под ним сам ведёт
                  в навигатор, и три одинаковые двери на одной странице — шум. */}
              <span className="flex-1">{card.requisites.address}</span>
            </div>
          ) : null}
          {card.points.length > 0 ? (
            <div className="space-y-3">
              {card.points.map((p) => {
                // Своя неделя точки показывается, только если она **отличается** от
                // часов предприятия. У Sangita обе недели совпадают слово в слово, и
                // на живой странице расписание стояло дважды, а «открыто сейчас» —
                // трижды (жалоба владельца 2 декабря).
                const own = Boolean(p.hours && !p.hours.inherited && !sameWeek(p.hours.week, card.hours?.week));
                return (
                  <div key={p.id} className="space-y-2">
                    <CardPointBanner point={p} locale={locale} showState={own} />
                    {own && p.hours ? (
                      <div className="rounded-[14px] border border-hairline bg-bg-tint px-3 py-2.5">
                        <CardWeek hours={p.hours} />
                      </div>
                    ) : null}
                  </div>
                );
              })}
              <CompanyPointsField points={card.points} locale={locale} title={null} />
            </div>
          ) : null}
        </section>
      ) : null}

      {/* 5. Часы работы: неделя и «Добавить в календарь» (ТЗ § 6). Состояние
          «открыто сейчас» здесь не повторяется — оно в шапке. */}
      {card.hours ? (
        <CardHoursPanel
          hours={card.hours}
          hint={t("officeHoursHint")}
          calendar={{ name: card.displayName, address: card.requisites.address, url: shareUrl, uid: card.id }}
        />
      ) : null}

      {/* 6. Реквизиты и контакты — одним баннером (решение владельца BY), но без
          адреса: он стоит в «Где мы». У блока своё «Поделиться» и карточка
          контакта файлом (ТЗ § 5). */}
      <CardRequisites card={card} hideAddress shareUrl={shareUrl} />

      {/* Публичные документы (слайсы BU и BV): политика возврата полностью,
          гарантия, лицензия. Это бумаги для покупателя, а не для проверяющего;
          разметка общая с бумагами объявления (слайс CB). */}
      <DocList docs={card.documents} heading={t("documentsTitle")} />

      {/* Товары, акции и кэшбэк живут на странице «Витрина» (ТЗ § 10): карточка
          витрину не повторяет — она в неё ведёт. Монеты, наоборот, вернулись
          сюда: витрина — это то, что продают, а не платёжный справочник. */}

      {card.onlinePoints.length > 0 ? (
        <section className={CARD_PANEL}>
          <h2 className={CARD_HEADING}>{t("onlineTitle")}</h2>
          <ul className="space-y-2">
            {card.onlinePoints.map((p) => (
              <li key={p.id} className="rounded-[14px] border border-hairline bg-bg-tint px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{p.name}</span>
                  {p.hours ? <CardOpenBadge state={p.hours.state} /> : null}
                </div>
                {p.website ? (
                  <a href={p.website} target="_blank" rel="noopener noreferrer nofollow" className="text-xs text-accent underline">
                    {p.website.replace(/^https?:\/\//, "")}
                  </a>
                ) : null}
                {p.hours ? (
                  <div className="mt-1.5">
                    <CardWeek hours={p.hours} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Три экрана: навигатор — карточка — витрина (ТЗ § 10). Свайп очевиден
          не всем, поэтому под ним полоса кнопок. */}
      <CompanyScreenSwitch screens={screens} current="card" hrefs={hrefs} />
    </main>
  );
}
