import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { getViewerCompanyById } from "@/lib/business";
import { can } from "@/lib/company-team/permissions";
import { ADMIN_COLUMN, ADMIN_BUTTON, ADMIN_TOGGLE_OFF } from "@/lib/admin-ui";
import { CARD_PANEL } from "@/lib/company-card-ui";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { DirArrow } from "@/components/dir-arrow";
import { SendOfferForm } from "@/components/specialist/send-offer-form";
import { readCompanyOffers, searchSpecialists, SEARCH_LIMIT } from "@/lib/specialists/offers-read";
import { parseSearchFilter } from "@/lib/specialists/offers";
import { SPECIALIST_SKILLS } from "@/lib/specialists/skills";

export const dynamic = "force-dynamic";

/**
 * Поиск специалистов и свои предложения (слайс GG, ТЗ § «Поиск специалистов для
 * компаний»).
 *
 * Раздел охраняется правом `hiring` — тем же, которым кадровик зовёт людей в
 * команду (CH) и просит досье (DF): своего раздела прав не заводим (правило BE).
 * В выдачу попадают **только** те, кто сам включил «открыт для предложений».
 */
export default async function CompanySpecialistsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ skill?: string; format?: string; country?: string; city?: string }>;
}) {
  const { locale, id } = await params;
  const sp = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations();
  const format = await getFormatter();
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!can(permissions, "hiring", "VIEW")) notFound();

  const filter = parseSearchFilter(sp);
  const [found, offers] = await Promise.all([
    searchSpecialists(company.id, filter),
    readCompanyOffers(company.id),
  ]);
  const base = `/${locale}/cabinet/companies/${company.id}`;
  const mayWrite = can(permissions, "hiring", "EDIT");
  const live = company.status === "APPROVED" && !company.suspendedAt;

  return (
    <main className={`${ADMIN_COLUMN} overflow-x-clip py-8 space-y-5`}>
      <CabinetBackButton locale={locale} />
      <div>
        <Link href={`${base}/g/order`} className="text-[12px] text-muted underline">
          <DirArrow back /> {company.displayName}
        </Link>
        <h1 className="mt-2 text-[26px] font-bold tracking-[-0.03em]">💼 {t("companyOffers.companyTitle")}</h1>
        <p className="mt-1 text-sm text-muted">{t("companyOffers.companySubtitle")}</p>
      </div>

      {!live && (
        <p className={`${CARD_PANEL} text-[13px] font-semibold text-muted-strong`}>
          {t("companyOffers.err.company_unavailable")}
        </p>
      )}

      {/* Отбор — обычная форма: страница серверная, ссылку с отбором пересылают,
          а выдуманный ключ это «без отбора», а не пустой список (правило DC). */}
      <form className={`${CARD_PANEL} space-y-3`} method="get">
        <div className="text-[13px] font-semibold">{t("companyOffers.search.heading")}</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="block">
            <span className="block text-[12.5px] font-semibold">{t("companyOffers.search.skill")}</span>
            <select
              name="skill"
              defaultValue={filter.skill ?? ""}
              className="mt-1 min-h-12 w-full rounded-[14px] border border-hairline bg-card px-3 text-[16px]"
            >
              <option value="">{t("companyOffers.search.any")}</option>
              {SPECIALIST_SKILLS.map((s) => (
                <option key={s} value={s}>
                  {t(`specialist.skill.${s}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="block text-[12.5px] font-semibold">{t("companyOffers.search.format")}</span>
            <select
              name="format"
              defaultValue={filter.format ?? ""}
              className="mt-1 min-h-12 w-full rounded-[14px] border border-hairline bg-card px-3 text-[16px]"
            >
              <option value="">{t("companyOffers.search.any")}</option>
              <option value="onsite">{t("specialist.format.onsite")}</option>
              <option value="atPlace">{t("specialist.format.atPlace")}</option>
              <option value="online">{t("specialist.format.online")}</option>
            </select>
          </label>
          <label className="block">
            <span className="block text-[12.5px] font-semibold">{t("companyOffers.search.country")}</span>
            <input
              name="country"
              defaultValue={filter.country ?? ""}
              maxLength={2}
              placeholder="AT"
              className="num mt-1 min-h-12 w-full rounded-[14px] border border-hairline bg-card px-3 text-[16px]"
            />
          </label>
          <label className="block">
            <span className="block text-[12.5px] font-semibold">{t("companyOffers.search.city")}</span>
            <input
              name="city"
              defaultValue={filter.city ?? ""}
              maxLength={60}
              className="mt-1 min-h-12 w-full rounded-[14px] border border-hairline bg-card px-3 text-[16px]"
            />
          </label>
        </div>
        <button type="submit" className={ADMIN_BUTTON}>
          {t("companyOffers.search.submit")}
        </button>
        <p className="text-[12px] text-muted">{t("companyOffers.search.hint")}</p>
      </form>

      <section className="space-y-2">
        <div className="text-[13px] font-semibold">{t("companyOffers.search.results")}</div>
        {found.rows.length === 0 ? (
          <p className="text-[13px] text-muted">{t("companyOffers.search.none")}</p>
        ) : (
          <div className="grid grid-cols-1 gap-2">
            {found.rows.map((hit) => (
              <div key={hit.userId} className="rounded-[18px] border border-hairline bg-card px-4 py-3">
                <div className="flex items-center gap-3">
                  <span className="h-10 w-10 shrink-0 overflow-hidden rounded-full border border-hairline bg-card-alt">
                    {hit.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={hit.avatarUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-[15px] font-bold text-muted">
                        {(hit.displayName || hit.username).trim().slice(0, 1).toUpperCase()}
                      </span>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold">{hit.displayName}</span>
                    <span className="num block truncate text-[12px] text-muted">@{hit.username}</span>
                  </span>
                </div>
                {hit.headline && (
                  <p className="mt-2 text-[12.5px] text-muted [overflow-wrap:anywhere]">{hit.headline}</p>
                )}
                <p className="mt-1 text-[12px] text-muted [overflow-wrap:anywhere]">
                  {hit.services.map((s) => s.title).join(" · ")}
                </p>
                {hit.kinds.length > 0 && (
                  <p className="mt-1 text-[12px] text-muted">
                    {hit.kinds.map((k) => t(`companyOffers.open.kind.${k}`)).join(" · ")}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                  <Link href={`/${locale}/u/${hit.username}`} className={`${ADMIN_TOGGLE_OFF} px-4`}>
                    {t("companyOffers.search.openProfile")}
                  </Link>
                  <Link href={`/${locale}/pro/${hit.username}`} className={`${ADMIN_TOGGLE_OFF} px-4`}>
                    {t("companyOffers.search.openServices")}
                  </Link>
                </div>
                {/* Кнопка «написать» стоит по факту: уже писали — ведём в
                    разговор, дверь закрыта человеком — говорим это словами
                    (правила BI и BG). */}
                {hit.offerId && hit.offerStatus !== "DECLINED" ? (
                  <Link
                    href={`${base}/specialists/${hit.offerId}`}
                    className={`${ADMIN_TOGGLE_OFF} mt-2 px-4`}
                  >
                    {t("companyOffers.search.openOffer")}
                  </Link>
                ) : hit.blocked ? (
                  <p className="mt-2 text-[12.5px] font-semibold text-muted-strong">
                    {t("companyOffers.err.blocked_by_person")}
                  </p>
                ) : mayWrite && live ? (
                  <>
                    {/* Отклонённое предложение — не тупик: писать заново можно
                        (правило GG), и кнопка «открыть диалог» вела бы в
                        закрытый разговор (правило BI, поймано живым прогоном).
                        Прошлый разговор остаётся строкой-ссылкой. */}
                    {hit.offerId && (
                      <Link
                        href={`${base}/specialists/${hit.offerId}`}
                        className="mt-2 block text-[12.5px] text-muted underline hover:text-accent"
                      >
                        {t("companyOffers.search.openDeclined")}
                      </Link>
                    )}
                      <SendOfferForm
                      companyId={company.id}
                      userId={hit.userId}
                      services={hit.services.map((s) => ({ id: s.id, title: s.title }))}
                      offerBase={`${base}/specialists`}
                    />
                  </>
                ) : (
                  <p className="mt-2 text-[12.5px] text-muted">{t("companyOffers.search.viewOnly")}</p>
                )}
              </div>
            ))}
          </div>
        )}
        {found.truncated && (
          <p className="text-[12px] text-muted">{t("companyOffers.search.truncated", { max: SEARCH_LIMIT })}</p>
        )}
      </section>

      <section className="space-y-2">
        <div className="text-[13px] font-semibold">{t("companyOffers.companySent")}</div>
        {offers.length === 0 ? (
          <p className="text-[13px] text-muted">{t("companyOffers.companyNone")}</p>
        ) : (
          <div className="grid grid-cols-1 gap-2">
            {offers.map((row) => (
              <Link
                key={row.id}
                href={`${base}/specialists/${row.id}`}
                className="rounded-[18px] border border-hairline bg-card px-4 py-3 transition-colors hover:border-accent/60"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-[14px] font-semibold">{row.person.displayName}</span>
                  {row.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-accent" aria-hidden />}
                </div>
                <div className="num text-[12px] text-muted">
                  @{row.person.username} · {t(`companyOffers.kind.${row.kind}`)} ·{" "}
                  {t(`companyOffers.statusCompany.${row.status}`)} ·{" "}
                  {format.dateTime(row.lastMessageAt, { dateStyle: "short", timeStyle: "short" })}
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
