import Link from "next/link";
import { notFound } from "next/navigation";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { readPersonOffer } from "@/lib/specialists/offers-read";
import { markOfferRead } from "@/app/actions/company-offers";
import { OfferConversation } from "@/components/specialist/offer-conversation";
import { CARD_PANEL } from "@/lib/company-card-ui";

export const dynamic = "force-dynamic";

/**
 * Одно предложение глазами человека: обращение, разговор, решение, резюме.
 *
 * Чужое предложение отдаёт 404, а не «нет права»: иначе имя предприятия
 * светилось бы тому, кому его не адресовали (правило DH).
 */
export default async function CabinetOfferPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, `/cabinet/offers/${id}`);
  const t = await getTranslations();
  const format = await getFormatter();
  const view = await readPersonOffer(user.id, id);
  if (!view) notFound();
  // Прочтение — по стороне (решение AO/BQ). Сбой не роняет страницу: значок
  // дороже не бывает самого разговора.
  await markOfferRead(id).catch(() => undefined);

  const { row, messages } = view;

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("cabinet.kicker")}
      title={row.company.name}
      backLabel={t("cabinet.hub.back")}
    >
      <div className="space-y-4">
        <section className={CARD_PANEL}>
          <div className="num text-[12px] text-muted">
            {t(`companyOffers.kind.${row.kind}`)} · {t(`companyOffers.status.${row.status}`)} ·{" "}
            {format.dateTime(row.createdAt, { dateStyle: "short", timeStyle: "short" })}
          </div>
          <p className="mt-2 whitespace-pre-wrap text-[14px] [overflow-wrap:anywhere]">{row.message}</p>
          {row.service && (
            <p className="mt-2 text-[12.5px] text-muted">
              {t("companyOffers.aboutService", { title: row.service.title })}
            </p>
          )}
          <Link
            href={`/${locale}/companies/${row.company.id}`}
            className="mt-3 inline-block text-[12.5px] font-semibold underline hover:text-accent"
          >
            {t("companyOffers.companyProfile")}
          </Link>
        </section>

        <OfferConversation
          offerId={row.id}
          side="PERSON"
          status={row.status}
          blocked={row.blocked}
          cv={row.cv}
          messages={messages}
        />
      </div>
    </CabinetSectionShell>
  );
}
