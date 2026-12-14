import Link from "next/link";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { readPersonOffers } from "@/lib/specialists/offers-read";

export const dynamic = "force-dynamic";

/**
 * Предложения компаний глазами человека (слайс GG, ТЗ: «в разделе Приглашения
 * принимает, отклоняет или отвечает в чате»).
 *
 * Своя страница, а не карточки в «Моих компаниях» (DD): там приглашения в
 * команду предприятий, где человек **уже** состоит, а здесь обращение чужого
 * предприятия, которое его ещё не наняло.
 */
export default async function CabinetOffersPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/offers");
  const t = await getTranslations();
  const format = await getFormatter();
  const rows = await readPersonOffers(user.id);

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("cabinet.kicker")}
      title={t("companyOffers.personTitle")}
      backLabel={t("cabinet.hub.back")}
    >
      <p className="mb-4 text-[13px] text-muted">{t("companyOffers.personIntro")}</p>
      {rows.length === 0 ? (
        <p className="text-[13px] text-muted">{t("companyOffers.personNone")}</p>
      ) : (
        <div className="grid grid-cols-1 gap-2">
          {rows.map((row) => (
            <Link
              key={row.id}
              href={`/${locale}/cabinet/offers/${row.id}`}
              className="flex min-h-[72px] items-center gap-3 rounded-[18px] border border-hairline bg-card px-4 py-3 transition-colors hover:border-accent/60"
            >
              <span className="h-10 w-10 shrink-0 overflow-hidden rounded-full border border-hairline bg-card-alt">
                {row.company.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={row.company.logoUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  <span className="flex h-full w-full items-center justify-center text-[15px] font-bold text-muted">
                    {row.company.name.trim().slice(0, 1).toUpperCase()}
                  </span>
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-[14px] font-semibold">{row.company.name}</span>
                  {row.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-accent" aria-hidden />}
                </span>
                <span className="block truncate text-[12.5px] text-muted">{row.message}</span>
                <span className="num block text-[11px] text-muted">
                  {t(`companyOffers.kind.${row.kind}`)} · {t(`companyOffers.status.${row.status}`)} ·{" "}
                  {format.dateTime(row.lastMessageAt, { dateStyle: "short", timeStyle: "short" })}
                  {row.blocked ? ` · ${t("companyOffers.blockedMark")}` : ""}
                </span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </CabinetSectionShell>
  );
}
