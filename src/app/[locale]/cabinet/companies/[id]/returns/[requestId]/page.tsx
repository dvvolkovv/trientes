import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canSeeSection, canEditSection } from "@/lib/business";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { readReturnById } from "@/lib/returns/read";
import { canAnswerReturn } from "@/lib/returns/rules";
import { ReturnAnswer } from "@/components/returns/return-answer";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Заявка на возврат глазами продавца (слайс HN).
 *
 * Отвечает `sales: EDIT` — решение отменяет чек. Передумать нельзя: ответ, на который
 * покупатель уже смотрит, переписывать нечестно (правило CC), и кнопок у отвеченной
 * заявки нет вовсе, а не погашено (правило BI).
 */
export default async function CompanyReturnPage({
  params,
}: {
  params: Promise<{ locale: string; id: string; requestId: string }>;
}) {
  const { locale, id, requestId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetReturns");
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "sales")) notFound();

  const row = await readReturnById(requestId);
  if (!row || row.companyId !== company.id) notFound();

  const fmt = new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "long", timeZone: "UTC" });
  const answerable = canAnswerReturn(row.state).ok && canEditSection(permissions, "sales");

  return (
    <main className="max-w-[760px] mx-auto px-4 md:px-12 py-10">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <h1 className="text-[22px] font-semibold">{t("row", { number: row.saleNumber })}</h1>
      <p className="text-[13px] text-muted mt-1 mb-6">{t(`state.${row.state}`)}</p>

      <dl className="grid grid-cols-1 gap-2 rounded-[14px] border border-hairline bg-card p-4 text-[13px] sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-[11px] uppercase tracking-wider text-muted">{t("field.reason")}</dt>
          <dd className="break-words">{t(`reason.${row.reason}`)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[11px] uppercase tracking-wider text-muted">{t("field.buyer")}</dt>
          <dd className="break-words">{row.buyerUsername ? `@${row.buyerUsername}` : "—"}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[11px] uppercase tracking-wider text-muted">{t("field.requested")}</dt>
          <dd>{fmt.format(row.requestedAt)}</dd>
        </div>
        {row.state === "waiting" || row.state === "overdue" ? (
          // Срок ответа — обещание, пока ответа ждут; после просрочки это уже факт, а у
          // отвеченной заявки он не значит ничего (правило AI: подпись-ложь).
          <div className="min-w-0">
            <dt className="text-[11px] uppercase tracking-wider text-muted">
              {t(row.state === "overdue" ? "field.respondByOverdue" : "field.respondBy")}
            </dt>
            <dd>{fmt.format(row.respondBy)}</dd>
          </div>
        ) : null}
      </dl>

      {row.comment ? (
        <p className="mt-3 whitespace-pre-wrap rounded-[14px] bg-card-alt p-3 text-[13px]">{row.comment}</p>
      ) : null}

      {row.photos.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {row.photos.map((p) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={p.url} src={p.url} alt="" className="h-28 w-28 rounded-[12px] object-cover" />
          ))}
        </div>
      ) : null}

      {row.decisionNote ? (
        <p className="mt-3 whitespace-pre-wrap rounded-[14px] bg-card-alt p-3 text-[13px]">
          <span className="text-muted">{t("yourAnswer")} </span>
          {row.decisionNote}
        </p>
      ) : null}

      {row.disputeNote ? (
        <p className="mt-3 whitespace-pre-wrap rounded-[14px] bg-card-alt p-3 text-[13px]">
          <span className="text-muted">{t("platformSaid")} </span>
          {row.disputeNote}
        </p>
      ) : null}

      {answerable ? (
        <ReturnAnswer companyId={company.id} requestId={row.id} />
      ) : (
        <p className="mt-4 text-[12.5px] text-muted">{t(`noAnswer.${row.state}`)}</p>
      )}

      <p className="mt-4 text-[11.5px] text-muted">{t("moneyNote")}</p>
    </main>
  );
}
