import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { getViewerCompanyById } from "@/lib/business";
import { can } from "@/lib/company-team/permissions";
import { ADMIN_COLUMN, ADMIN_TOGGLE_OFF } from "@/lib/admin-ui";
import { CARD_PANEL } from "@/lib/company-card-ui";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { DirArrow } from "@/components/dir-arrow";
import { OfferConversation } from "@/components/specialist/offer-conversation";
import { InviteMemberForm } from "@/components/business/invite-member-form";
import { readCompanyOffer } from "@/lib/specialists/offers-read";
import { markOfferRead } from "@/app/actions/company-offers";

export const dynamic = "force-dynamic";

/**
 * Предложение глазами предприятия: разговор, резюме человека и наём.
 *
 * **Наём остаётся дверью DD:** членство заводит `inviteMember` с согласием
 * человека, и здесь стоит та же форма, а не вторая дверь к тому же состоянию
 * (правила BI и BW). Открыта она только владельцу — так в `requireOwner`.
 */
export default async function CompanyOfferPage({
  params,
}: {
  params: Promise<{ locale: string; id: string; offerId: string }>;
}) {
  const { locale, id, offerId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations();
  const format = await getFormatter();
  const { userId, company, role, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!can(permissions, "hiring", "VIEW")) notFound();

  const view = await readCompanyOffer(company.id, offerId);
  if (!view) notFound();
  await markOfferRead(offerId).catch(() => undefined);

  const { row, messages, cvCard } = view;
  const base = `/${locale}/cabinet/companies/${company.id}`;

  const entries = (rows: { title: string; org: string; from: string; to: string; note: string }[]) => (
    <ul className="mt-1 space-y-2">
      {rows.map((r, i) => (
        <li key={i} className="border-t border-hairline pt-2 first:border-0 first:pt-0">
          <p className="text-[13px] font-semibold [overflow-wrap:anywhere]">{r.title}</p>
          {(r.org || r.from || r.to) && (
            <p className="num text-[12px] text-muted [overflow-wrap:anywhere]">
              {[r.org, [r.from, r.to].filter(Boolean).join(" — ")].filter(Boolean).join(" · ")}
            </p>
          )}
          {r.note && <p className="text-[12.5px] text-muted [overflow-wrap:anywhere]">{r.note}</p>}
        </li>
      ))}
    </ul>
  );

  return (
    <main className={`${ADMIN_COLUMN} overflow-x-clip py-8 space-y-5`}>
      <CabinetBackButton locale={locale} />
      <div>
        <Link href={`${base}/specialists`} className="text-[12px] text-muted underline">
          <DirArrow back /> {t("companyOffers.companyTitle")}
        </Link>
        <h1 className="mt-2 text-[26px] font-bold tracking-[-0.03em] [overflow-wrap:anywhere]">
          {row.person.displayName}
        </h1>
        <p className="num mt-1 text-sm text-muted">@{row.person.username}</p>
      </div>

      <section className={CARD_PANEL}>
        <div className="num text-[12px] text-muted">
          {t(`companyOffers.kind.${row.kind}`)} · {t(`companyOffers.statusCompany.${row.status}`)} ·{" "}
          {format.dateTime(row.createdAt, { dateStyle: "short", timeStyle: "short" })}
          {row.blocked ? ` · ${t("companyOffers.blockedMarkCompany")}` : ""}
        </div>
        <p className="mt-2 whitespace-pre-wrap text-[14px] [overflow-wrap:anywhere]">{row.message}</p>
        {row.service && (
          <p className="mt-2 text-[12.5px] text-muted">
            {t("companyOffers.aboutService", { title: row.service.title })}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <Link href={`/${locale}/u/${row.person.username}`} className={`${ADMIN_TOGGLE_OFF} px-4`}>
            {t("companyOffers.search.openProfile")}
          </Link>
          <Link href={`/${locale}/pro/${row.person.username}`} className={`${ADMIN_TOGGLE_OFF} px-4`}>
            {t("companyOffers.search.openServices")}
          </Link>
        </div>
      </section>

      {/* Резюме. Нет открытого — так и говорим: молчание читалось бы как «у него
          пусто» (правило BN). Документы досье сюда не попадают (решение GG). */}
      <section className={CARD_PANEL}>
        <div className="text-[13px] font-semibold">{t("companyOffers.cvCard.heading")}</div>
        {!cvCard ? (
          <p className="mt-1 text-[12.5px] text-muted">{t("companyOffers.cvCard.none")}</p>
        ) : (
          <div className="mt-2 space-y-3">
            <p className="text-[12px] text-muted">{t(`companyOffers.cvCard.scope.${row.cv}`)}</p>
            {cvCard.name && <p className="text-[14px] font-semibold">{cvCard.name}</p>}
            {(cvCard.email || cvCard.phone) && (
              <p className="num text-[12.5px] text-muted [overflow-wrap:anywhere]">
                {[cvCard.email, cvCard.phone].filter(Boolean).join(" · ")}
              </p>
            )}
            {cvCard.bio && (
              <p className="whitespace-pre-wrap text-[13px] [overflow-wrap:anywhere]">{cvCard.bio}</p>
            )}
            {cvCard.skills.length > 0 && (
              <p className="text-[12.5px] [overflow-wrap:anywhere]">{cvCard.skills.join(" · ")}</p>
            )}
            {cvCard.experience.length > 0 && (
              <div>
                <div className="text-[12.5px] font-semibold">{t("person.experience")}</div>
                {entries(cvCard.experience)}
              </div>
            )}
            {cvCard.education.length > 0 && (
              <div>
                <div className="text-[12.5px] font-semibold">{t("person.education")}</div>
                {entries(cvCard.education)}
              </div>
            )}
            {cvCard.certificates.length > 0 && (
              <div>
                <div className="text-[12.5px] font-semibold">{t("person.certificates")}</div>
                {entries(cvCard.certificates)}
              </div>
            )}
            {cvCard.portfolioUrl && (
              <a
                href={cvCard.portfolioUrl}
                target="_blank"
                rel="nofollow noopener noreferrer"
                className="text-[12.5px] font-semibold underline hover:text-accent [overflow-wrap:anywhere]"
              >
                {cvCard.portfolioUrl}
              </a>
            )}
          </div>
        )}
      </section>

      <OfferConversation
        offerId={row.id}
        side="COMPANY"
        status={row.status}
        blocked={row.blocked}
        cv={row.cv}
        messages={messages}
      />

      {/* Наём — та же дверь, что в разделе «Команда»: приглашение по нику с
          согласием человека (DD). Правит состав команды только владелец. */}
      {row.status === "ACCEPTED" && role === "OWNER" && (
        <section className={CARD_PANEL}>
          <div className="text-[13px] font-semibold">{t("companyOffers.hire.heading")}</div>
          <p className="mb-2 mt-1 text-[12.5px] text-muted">{t("companyOffers.hire.hint")}</p>
          <InviteMemberForm companyId={company.id} initialIdentifier={row.person.username} />
        </section>
      )}
    </main>
  );
}
