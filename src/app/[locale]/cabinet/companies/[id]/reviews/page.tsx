import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { getViewerCompanyById } from "@/lib/business";
import { ADMIN_COLUMN, ADMIN_TILE } from "@/lib/admin-ui";
import { can } from "@/lib/company-team/permissions";
import { filledStars } from "@/lib/ratings";
import { readSellerFeedback } from "@/lib/reviews/read";
import { readCompanyInstructorRatings } from "@/lib/reviews/instructor";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { DirArrow } from "@/components/dir-arrow";

export const dynamic = "force-dynamic";

/**
 * Отзывы и вопросы глазами продавца (слайс DM, ТЗ 12.8). Своего раздела прав не заводим
 * — работает `customers` (BQ): это то же лицо магазина, повёрнутое к тому же человеку,
 * и право «отвечать покупателю» без права «видеть, что он сказал» было бы правом
 * вслепую.
 *
 * Ответ даётся **на самой странице паспорта**, а не здесь: ответ публичный, и писать
 * его надо там, где он будет виден (решение § 2.5). Отсюда — ссылки и числа.
 */
export default async function CompanyReviewsPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const [t, format] = await Promise.all([getTranslations("cabinetReviews"), getFormatter()]);
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!can(permissions, "customers", "VIEW")) notFound();

  const [feedback, instructors] = await Promise.all([
    readSellerFeedback(company.id),
    // Оценки преподавателей (слайс FJ) — только по отзывам этой студии: чужие оценки
    // того же человека в другой студии её работой не являются.
    readCompanyInstructorRatings(company.id),
  ]);
  const base = `/${locale}/cabinet/companies/${company.id}`;
  const when = (value: Date) => format.dateTime(value, { dateStyle: "short" });

  return (
    <main className={`${ADMIN_COLUMN} overflow-x-clip py-8 space-y-5`}>
      <CabinetBackButton locale={locale} />
      <div>
        <Link href={`${base}/g/showcase`} className="text-[12px] text-muted underline">
          <DirArrow back /> {company.displayName}
        </Link>
        <h1 className="mt-2 text-[26px] font-bold tracking-[-0.03em]">⭐ {t("title")}</h1>
        <p className="mt-1 text-sm text-muted">{t("subtitle")}</p>
      </div>

      <div className={ADMIN_TILE}>
        {feedback.summary.average !== null ? (
          <>
            <p className="text-[28px] font-bold leading-none num">
              {/* Закрашенные плюс серые, как на странице товара: один факт — один вид. */}
              <span aria-hidden>
                <span className="text-accent">{"★".repeat(filledStars(feedback.summary.average))}</span>
                <span className="text-muted/40">{"★".repeat(5 - filledStars(feedback.summary.average))}</span>
              </span>{" "}
              {feedback.summary.average.toFixed(1)}
            </p>
            <p className="mt-1 text-sm text-muted">{t("reviewsCount", { count: feedback.summary.count })}</p>
          </>
        ) : (
          <p className="text-sm text-muted">{t("noReviews")}</p>
        )}
        <p className="mt-2 text-sm">
          {t("unanswered", {
            reviews: feedback.unansweredReviews,
            questions: feedback.unansweredQuestions,
          })}
        </p>
      </div>

      <section className="space-y-3">
        <h2 className="text-[12px] uppercase tracking-[0.18em] text-muted">{t("reviewsHeading")}</h2>
        {feedback.reviews.length === 0 ? (
          <p className="rounded-[14px] border border-hairline bg-card p-4 text-sm text-muted">{t("reviewsEmpty")}</p>
        ) : (
          <ul className="space-y-3">
            {feedback.reviews.map((r) => (
              <li key={r.id}>
                <Link href={`/${locale}/product/${r.productSlug}#reviews`} className={`${ADMIN_TILE} block`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold">{r.productName}</span>
                    <span className="text-[11px] text-muted">{when(r.createdAt)}</span>
                  </div>
                  <p className="mt-1 text-accent text-sm" aria-hidden>
                    {"★".repeat(r.stars)}
                    <span className="text-muted/40">{"★".repeat(5 - r.stars)}</span>
                  </p>
                  {r.body ? <p className="mt-1 line-clamp-2 text-sm text-muted">{r.body}</p> : null}
                  <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
                    <span className="text-muted">{r.author}</span>
                    {!r.answered ? (
                      <span className="rounded-full bg-accent/15 px-2 py-[2px] text-accent">{t("needsReply")}</span>
                    ) : null}
                    {r.reported ? (
                      <span className="rounded-full bg-hairline px-2 py-[2px] text-muted">{t("reported")}</span>
                    ) : null}
                    {r.hidden ? (
                      <span className="rounded-full bg-down/15 px-2 py-[2px] text-down">{t("hidden")}</span>
                    ) : null}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Преподаватели (слайс FJ). Пустой раздел не рисуем вовсе: оценок за занятия у
          магазина без занятий не бывает, и строка о них была бы шумом (правило AA). */}
      {instructors.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-[12px] uppercase tracking-[0.18em] text-muted">{t("instructorsHeading")}</h2>
          <ul className="space-y-3">
            {instructors.map((row) => (
              <li key={row.userId} className={ADMIN_TILE}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-sm font-semibold">{row.label}</span>
                  <span className="num text-sm">
                    <span className="text-accent" aria-hidden>
                      {"★".repeat(filledStars(row.summary.average))}
                      <span className="text-muted/40">{"★".repeat(5 - filledStars(row.summary.average))}</span>
                    </span>{" "}
                    {row.summary.average?.toFixed(1)}
                  </span>
                </div>
                <p className="mt-1 text-[12px] text-muted">
                  {t("instructorVotes", { votes: row.summary.count })}
                </p>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-muted">{t("instructorsHint")}</p>
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-[12px] uppercase tracking-[0.18em] text-muted">{t("questionsHeading")}</h2>
        {feedback.questions.length === 0 ? (
          <p className="rounded-[14px] border border-hairline bg-card p-4 text-sm text-muted">{t("questionsEmpty")}</p>
        ) : (
          <ul className="space-y-3">
            {feedback.questions.map((q) => (
              <li key={q.id}>
                <Link href={`/${locale}/product/${q.productSlug}#reviews`} className={`${ADMIN_TILE} block`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold">{q.productName}</span>
                    <span className="text-[11px] text-muted">{when(q.createdAt)}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm text-muted">{q.body}</p>
                  <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
                    <span className="text-muted">{q.author}</span>
                    {!q.answeredByUs ? (
                      <span className="rounded-full bg-accent/15 px-2 py-[2px] text-accent">{t("needsAnswer")}</span>
                    ) : null}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="text-[11px] text-muted">{t("answerHint")}</p>
    </main>
  );
}
