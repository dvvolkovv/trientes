import Link from "next/link";
import { getTranslations, getFormatter } from "next-intl/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { hasQueueAccess } from "@/lib/authz/guard";
import { can, parsePermissions, permissionsFor } from "@/lib/company-team/permissions";
import { filledStars } from "@/lib/ratings";
import { readProductQuestions, readProductReviews, answeringCompanies } from "@/lib/reviews/read";
import { purchasesOf, ripe } from "@/lib/reviews/eligibility";
import { ReviewForm } from "@/components/product/review-form";
import {
  AnswerQuestion,
  AskQuestion,
  DeleteQuestion,
  ModerateQuestion,
  ModerateReview,
  ReplyToReview,
  ReportReview,
} from "@/components/product/review-tools";

/**
 * Блок 8 карточки покупателя — «Отзывы и вопросы» (слайс DM, ТЗ WPP 10).
 *
 * Отзыв пишет только тот, у кого есть подтверждённая покупка (§ 2.1), и это сказано
 * словами, а не пустотой: у паспорта без продаж отзывов не будет никогда, и человек
 * обязан понимать, почему формы нет. Вопрос, наоборот, задают до покупки — там довольно
 * входа.
 */
export async function ReviewsSection({ productId, slug, locale }: { productId: string; slug: string; locale: string }) {
  const [t, format, session] = await Promise.all([getTranslations("products"), getFormatter(), auth()]);
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  const moderator = await hasQueueAccess("products", "VIEW");

  const [reviews, questions, participants] = await Promise.all([
    readProductReviews(productId, { userId, moderator }),
    readProductQuestions(productId, { userId, moderator }),
    answeringCompanies(productId),
  ]);

  // Где этот человек вправе отвечать от имени предприятия: право `customers: EDIT` у
  // участника паспорта. Правило одно и для кнопки, и для действия — вторая копия
  // разошлась бы с первой.
  const myCompanies = userId
    ? (
        await prisma.companyMember.findMany({
          where: { userId, companyId: { in: participants.map((c) => c.id) } },
          select: {
            companyId: true,
            role: true,
            teamRole: { select: { permissions: true } },
            company: { select: { displayName: true } },
          },
        })
      )
        .filter((m) =>
          can(
            permissionsFor({
              role: m.role,
              rolePermissions: m.teamRole ? parsePermissions(m.teamRole.permissions) : null,
            }),
            "customers",
            "EDIT",
          ),
        )
        .map((m) => ({ id: m.companyId, displayName: m.company.displayName }))
    : [];
  const canAnswerFor = new Set(myCompanies.map((c) => c.id));

  // Покупки этого человека по этой позиции: созревшие (занятие уже началось — ТЗ
  // «после занятия оставляет отзыв»).
  const facts = userId ? (await purchasesOf(userId, productId)).filter((f) => ripe(f)) : [];
  const mine = reviews.mine;
  const sellers = facts.map((f) => ({
    companyId: f.companyId,
    companyName: f.companyName,
    // Преподаватель приходит из факта покупки (слайс FJ): имя названо только при двух
    // согласиях DD, иначе второй шкалы в форме нет вовсе.
    instructorName: f.instructor?.name ?? null,
  }));

  const date = (value: Date) => format.dateTime(value, { day: "2-digit", month: "2-digit", year: "numeric" });

  return (
    <section id="reviews" className="mt-10 scroll-mt-24">
      <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("reviews.heading")}</h2>

      {reviews.summary.average !== null ? (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <span className="text-accent text-xl leading-none" aria-hidden>
            {"★".repeat(filledStars(reviews.summary.average))}
            <span className="text-muted/40">{"★".repeat(5 - filledStars(reviews.summary.average))}</span>
          </span>
          <span className="num text-lg font-semibold">{reviews.summary.average.toFixed(1)}</span>
          <span className="text-sm text-muted">{t("reviews.count", { count: reviews.summary.count })}</span>
        </div>
      ) : (
        <p className="text-sm text-muted mb-4">{t("reviews.none")}</p>
      )}

      {/* Форма — только тому, у кого есть покупка; остальным честная строка о том, кто
          вправе писать (молчание читалось бы как «отзывы отключены»). */}
      {userId === null ? (
        <p className="text-sm text-muted mb-4">
          <Link href={`/${locale}/login?next=/${locale}/product/${slug}`} className="text-accent">
            {t("reviews.loginToReview")}
          </Link>
        </p>
      ) : sellers.length > 0 ? (
        <div className="mb-6">
          <ReviewForm
            productId={productId}
            sellers={sellers}
            existing={
              mine
                ? {
                    id: mine.id,
                    companyId: mine.companyId,
                    stars: mine.stars,
                    body: mine.body,
                    photos: mine.photos,
                    instructorStars: mine.instructor?.stars ?? null,
                  }
                : null
            }
            locked={Boolean(mine?.reply)}
          />
        </div>
      ) : (
        <p className="text-sm text-muted mb-6">{t("reviews.needPurchase")}</p>
      )}

      {reviews.rows.length > 0 ? (
        <ul className="flex flex-col gap-4 mb-8">
          {reviews.rows.map((r) => (
            <li key={r.id} className="rounded-lg border border-hairline p-4">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="text-accent leading-none" aria-hidden>
                  {"★".repeat(r.stars)}
                  <span className="text-muted/40">{"★".repeat(5 - r.stars)}</span>
                </span>
                <span className="text-sm font-medium">{r.author}</span>
                <span className="text-xs text-muted">{date(r.createdAt)}</span>
              </div>
              <p className="text-xs text-muted mb-2">
                {/* Подтверждение покупки — главная подпись отзыва: оно и отличает его
                    от мнения прохожего. */}
                {t(`reviews.proof.${r.proof}`, { company: r.companyName })}
              </p>
              {r.hidden ? (
                <p className="text-sm text-muted mb-2">
                  {t("reviews.hiddenNotice")}
                  {r.hidden.reason ? ` · ${r.hidden.reason}` : ""}
                </p>
              ) : null}
              {/* Оценка преподавателя (слайс FJ): строка стоит только когда имя можно
                  назвать сейчас — сняли согласие, и строки нет, а оценка остаётся в
                  средней. */}
              {r.instructor ? (
                <p className="text-sm mb-2">
                  <span className="text-muted">{t("reviews.instructorLine", { name: r.instructor.name })}</span>{" "}
                  <span className="text-accent" aria-hidden>
                    {"★".repeat(r.instructor.stars)}
                    <span className="text-muted/40">{"★".repeat(5 - r.instructor.stars)}</span>
                  </span>{" "}
                  <span className="num">{r.instructor.stars}</span>
                </p>
              ) : null}
              {r.body ? <p className="whitespace-pre-line leading-relaxed mb-2">{r.body}</p> : null}
              {r.photos.length > 0 ? (
                <div className="flex flex-wrap gap-2 mb-2">
                  {r.photos.map((p) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={p.url} src={p.url} alt="" className="h-24 w-24 rounded-md object-cover" />
                  ))}
                </div>
              ) : null}
              {r.reply ? (
                <div className="mt-2 rounded-md bg-hairline/30 p-3">
                  <p className="text-xs text-muted mb-1">{t("reviews.replyBy", { company: r.companyName })}</p>
                  <p className="text-sm whitespace-pre-line">{r.reply.body}</p>
                </div>
              ) : canAnswerFor.has(r.companyId) ? (
                <ReplyToReview reviewId={r.id} companyName={r.companyName} />
              ) : null}
              {canAnswerFor.has(r.companyId) && !r.reported ? <ReportReview reviewId={r.id} /> : null}
              {canAnswerFor.has(r.companyId) && r.reported ? (
                <p className="text-xs text-muted mt-2">{t("reviews.reportedNotice")}</p>
              ) : null}
              {moderator ? <ModerateReview reviewId={r.id} hidden={Boolean(r.hidden)} /> : null}
            </li>
          ))}
        </ul>
      ) : null}

      <h3 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("questions.heading")}</h3>
      {userId === null ? (
        <p className="text-sm text-muted mb-4">
          <Link href={`/${locale}/login?next=/${locale}/product/${slug}`} className="text-accent">
            {t("questions.loginToAsk")}
          </Link>
        </p>
      ) : (
        <div className="mb-4">
          <AskQuestion productId={productId} />
        </div>
      )}

      {questions.length === 0 ? (
        <p className="text-sm text-muted">{t("questions.none")}</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {questions.map((q) => (
            <li key={q.id} className="rounded-lg border border-hairline p-4">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="text-sm font-medium">{q.author}</span>
                <span className="text-xs text-muted">{date(q.createdAt)}</span>
              </div>
              {q.hidden ? <p className="text-sm text-muted mb-2">{t("questions.hiddenNotice")}</p> : null}
              <p className="whitespace-pre-line leading-relaxed">{q.body}</p>
              {q.answers.length > 0 ? (
                <ul className="mt-3 flex flex-col gap-2">
                  {q.answers.map((a) => (
                    <li key={a.id} className="rounded-md bg-hairline/30 p-3">
                      <p className="text-xs text-muted mb-1">
                        <Link href={`/${locale}/companies/${a.companyId}`} className="text-accent">
                          {a.companyName}
                        </Link>
                        {a.hidden ? ` · ${t("questions.answerHidden")}` : ""}
                      </p>
                      <p className="text-sm whitespace-pre-line">{a.body}</p>
                    </li>
                  ))}
                </ul>
              ) : null}
              {myCompanies.length > 0 ? <AnswerQuestion questionId={q.id} companies={myCompanies} /> : null}
              {userId === q.authorUserId && q.answers.length === 0 ? <DeleteQuestion questionId={q.id} /> : null}
              {moderator && !q.hidden ? <ModerateQuestion questionId={q.id} /> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
