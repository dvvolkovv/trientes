import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { buildCompanyCard } from "@/lib/company-card/view";
import { CardOffers } from "@/components/company-card/offers";
import { CompanyPromosBlock } from "@/components/company/promos-block";
import { CompanyLoyaltyLine } from "@/components/company/loyalty-line";
import { CompanyScreenSwitch } from "@/components/company-card/screen-switch";
import { PayButton } from "@/components/company-card/pay-button";
import { companyScreenHref, companyScreens } from "@/lib/company-screens";
import { CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import { logoBoxClass, logoImageClass } from "@/lib/company-logo";
import { LineIcon } from "@/components/icons/line-icon";
import { readCompanyOffers } from "@/lib/products/offers-read";
import { readShopGroups, showcaseShelves } from "@/lib/shop-groups/read";
import { ADMIN_PILL, adminChoiceLook } from "@/lib/admin-ui";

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
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ group?: string }>;
}) {
  const { locale, id } = await params;
  const { group: groupParam } = await searchParams;
  setRequestLocale(locale);
  const card = await buildCompanyCard({ companyId: id, locale });
  if (!card) notFound();

  const t = await getTranslations("companyScreens");
  const tp = await getTranslations("payLink");
  const screens = companyScreens(card.mapPointId !== null);

  // Свои группы магазина (слайс JT) — полки этой витрины. Читаются, только когда
  // витрина вообще показывает товары (выключатель BX): иначе полки вели бы в то,
  // что продавец скрыл. Пустая полка не показывается (правило BI), незнакомая
  // группа в адресе — «все позиции», а не пустой экран (правило DC).
  const groups = card.offers.length > 0 ? await readShopGroups(card.id) : [];
  const allOffers = groups.length > 0 ? await readCompanyOffers(card.id, 500) : card.offers;
  const shelves = showcaseShelves(groups, allOffers);
  const shelf = shelves.find((g) => g.id === groupParam) ?? null;
  const listed = shelf ? shelf.members : allOffers;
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
            <LineIcon name="building" className="h-5 w-5 text-muted" />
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

      {shelves.length > 0 ? (
        <nav aria-label={t("shelves")} className="flex flex-wrap gap-2">
          {[{ id: null as string | null, name: t("shelfAll"), count: allOffers.length }, ...shelves.map((g) => ({ id: g.id as string | null, name: g.name, count: g.members.length }))].map((g) => {
            const active = (shelf?.id ?? null) === g.id;
            const look = adminChoiceLook(null, active);
            return (
              <Link
                key={g.id ?? "all"}
                href={g.id ? `/${locale}/companies/${card.id}/showcase?group=${g.id}` : `/${locale}/companies/${card.id}/showcase`}
                aria-current={active ? "page" : undefined}
                className={`${ADMIN_PILL} ${look.className} min-w-0 max-w-full`}
              >
                <span className="truncate">{g.name}</span>
                <span className="num ms-1.5 text-muted">{g.count}</span>
              </Link>
            );
          })}
        </nav>
      ) : null}

      {listed.length > 0 ? (
        <CardOffers offers={listed} locale={locale} />
      ) : (
        <section className={CARD_PANEL}>
          {/* Без заголовка: слово «Витрина» уже стоит в шапке страницы, и второе
              такое же читается как второй раздел. */}
          <p className="text-[13px] text-muted">{t("empty")}</p>
        </section>
      )}

      {/* Монет на витрине нет (просьба владельца 2 декабря, вечер): витрина —
          это товары и услуги, а чем платят — вопрос карточки предприятия, и
          перечень монет живёт там, под плиткой «криптовалюта». Платёжным
          справочником витрина быть не должна. */}

      {/* Что продавец обещает вообще и чем зовёт: ставка кэшбэка и акции —
          это тоже «что продают», и место им на витрине, а не в карточке. */}
      <CompanyLoyaltyLine companyId={card.id} />
      {card.showPromos ? <CompanyPromosBlock companyId={card.id} locale={locale} /> : null}

      <CompanyScreenSwitch screens={screens} current="showcase" hrefs={hrefs} />
    </main>
  );
}
