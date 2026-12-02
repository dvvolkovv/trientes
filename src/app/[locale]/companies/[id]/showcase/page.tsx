import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { buildCompanyCard } from "@/lib/company-card/view";
import { CardOffers } from "@/components/company-card/offers";
import { CardPayments } from "@/components/company-card/panels";
import { CompanyPromosBlock } from "@/components/company/promos-block";
import { CompanyLoyaltyLine } from "@/components/company/loyalty-line";
import { CompanyScreenSwitch } from "@/components/company-card/screen-switch";
import { PayButton } from "@/components/company-card/pay-button";
import { companyScreenHref, companyScreens } from "@/lib/company-screens";
import { CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import { logoBoxClass, logoImageClass } from "@/lib/company-logo";

export const dynamic = "force-dynamic";

const SITE = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

/**
 * Витрина предприятия — **отдельная страница**, а не вкладка внутри карточки
 * (ТЗ от 29.11.2026, § 10). Товары и услуги с ценами; наполнение витрины
 * описывается своим документом, здесь — то, что уже есть в данных (BC).
 *
 * Карточка собирается той же функцией, что страница предприятия и карточка в
 * навигаторе: вторая сборка одной витрины уже расходилась с первой (BX).
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}): Promise<Metadata> {
  const { locale, id } = await params;
  const card = await buildCompanyCard({ companyId: id, locale });
  if (!card) return {};
  const t = await getTranslations({ locale, namespace: "companyScreens" });
  const title = `${card.displayName} — ${t("showcase")}`;
  return {
    title,
    description: card.description.text?.slice(0, 200) ?? title,
    alternates: { canonical: `${SITE}/${locale}/companies/${id}/showcase` },
  };
}

export default async function CompanyShowcasePage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const card = await buildCompanyCard({ companyId: id, locale });
  if (!card) notFound();

  const t = await getTranslations("companyScreens");
  const tc = await getTranslations("companyCard");
  const tp = await getTranslations("payLink");
  const screens = companyScreens(card.mapPointId !== null);
  const hrefs = Object.fromEntries(
    screens.map((s) => [s, companyScreenHref(s, { locale, companyId: card.id, mapPointId: card.mapPointId })]),
  );

  return (
    <main className="mx-auto w-full max-w-[760px] space-y-4 px-4 py-8 md:px-6 md:py-12">
      {/* Шапка витрины: чьё это и возврат в карточку — ровно один шаг назад. */}
      <div className="flex items-center gap-3">
        <Link href={`/${locale}/companies/${card.id}`} className={`${logoBoxClass(card.logoShape)} h-12 w-12 shrink-0`}>
          {card.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={card.logoUrl} alt="" className={logoImageClass(card.logoFit)} />
          ) : (
            <span className="text-lg" aria-hidden>🏢</span>
          )}
        </Link>
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-[0.18em] text-muted">{t("showcase")}</div>
          <h1 className="truncate text-[22px] font-bold leading-tight tracking-[-0.02em]">{card.displayName}</h1>
        </div>
      </div>

      {/* «Оплатить» первой кнопкой: на витрину приходят купить (правило CP). */}
      {card.pay ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <PayButton href={card.pay.href} label={tp("payButton")} />
        </div>
      ) : null}

      {card.offers.length > 0 ? (
        <CardOffers offers={card.offers} locale={locale} />
      ) : (
        <section className={CARD_PANEL}>
          {/* Без заголовка: слово «Витрина» уже стоит в шапке страницы, и второе
              такое же читается как второй раздел. */}
          <p className="text-[13px] text-muted">{t("empty")}</p>
        </section>
      )}

      {/* Чем можно заплатить: сами монеты стоят **здесь**, а не в карточке
          (просьба владельца 2 декабря). Витрина — место, где названа цена, и
          список монет отвечает ровно на её вопрос; в карточке предприятия он
          занимал пол-экрана россыпью значков. Якорь `#coins` — цель плитки
          «криптовалюта» с карточки. */}
      {card.coins.length > 0 ? (
        <div id="coins" className="scroll-mt-20">
          <CardPayments
            coins={card.coins}
            /* Наличные, карта и перевод названы плитками в карточке: здесь нужен
               ответ на другой вопрос — «какой монетой». */
            payments={[]}
            locale={locale}
            from={card.coinsFrom}
            stale={card.coinsStale}
            heading={tc("coinsTitle")}
          />
        </div>
      ) : null}

      {/* Что продавец обещает вообще и чем зовёт: ставка кэшбэка и акции —
          это тоже «что продают», и место им на витрине, а не в карточке. */}
      <CompanyLoyaltyLine companyId={card.id} />
      {card.showPromos ? <CompanyPromosBlock companyId={card.id} locale={locale} /> : null}

      <CompanyScreenSwitch screens={screens} current="showcase" hrefs={hrefs} />
    </main>
  );
}
