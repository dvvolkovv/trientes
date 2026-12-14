"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { hasQueueAccess } from "@/lib/authz/guard";
import { logCompanyAction } from "@/lib/company-team/journal";
import { editorCompany, canWrite } from "@/lib/products/editor-company";
import {
  reviewPhotos,
  validateAnswer,
  validateQuestion,
  validateReason,
  validateReview,
} from "@/lib/reviews/rules";
import { purchasesOf, ripe } from "@/lib/reviews/eligibility";
import { raiseStaffBell } from "@/lib/reviews/staff-bell";
import { answeringCompanies } from "@/lib/reviews/read";
import {
  notifyAskerOfAnswer,
  notifyAuthorOfReply,
  notifyParticipantsOfQuestion,
  notifySellerOfReview,
} from "@/lib/reviews/notify";

type Result = { ok: true } | { ok: false; reason: string };

async function viewerId(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

/** Паспорт виден покупателю: черновик, снятый надзором и слитый отзывов не принимают. */
function productLive(p: {
  publishedAt: Date | null;
  suspendedAt: Date | null;
  deletedAt: Date | null;
  mergedIntoId: string | null;
}): boolean {
  return Boolean(p.publishedAt) && !p.suspendedAt && !p.deletedAt && !p.mergedIntoId;
}

function refresh(slug: string): void {
  revalidatePath(`/[locale]/product/${slug}`, "page");
  revalidatePath("/[locale]/product/[slug]", "page");
}

/**
 * Отзыв покупателя. Право даёт **факт покупки в нашей базе**, а не слово автора: чек
 * кассы, запись на занятие или активированный абонемент (§ 2.1). Предприятие в отзыве
 * берётся из факта, а не из того, что прислал браузер — иначе отзыв о покупке у одного
 * продавца можно было бы приписать другому.
 */
export async function saveReview(input: {
  productId: string;
  companyId: string;
  stars: number;
  body?: string | null;
  photos?: { url: string }[];
  /**
   * Оценка преподавателя (слайс FJ). Три разных значения, и путать их нельзя: число —
   * оценка, `null` — «снимаю оценку», **отсутствие поля** — «шкалы на экране не было,
   * не трогай». Последнее нашёл живой прогон: студия сняла согласие DD, шкала у
   * покупателя исчезла, и первая же правка текста молча стёрла бы поставленную оценку.
   */
  instructorStars?: number | null;
}): Promise<Result> {
  const userId = await viewerId();
  if (!userId) return { ok: false, reason: "unauth" };

  const product = await prisma.product.findUnique({
    where: { id: input.productId },
    select: { id: true, slug: true, name: true, publishedAt: true, suspendedAt: true, deletedAt: true, mergedIntoId: true },
  });
  if (!product) return { ok: false, reason: "not_found" };

  const facts = (await purchasesOf(userId, product.id)).filter((f) => ripe(f));
  const fact = facts.find((f) => f.companyId === input.companyId) ?? null;

  const existing = await prisma.productReview.findUnique({
    where: {
      userId_productId_companyId: { userId, productId: product.id, companyId: input.companyId },
    },
    select: { id: true, replyAt: true, instructorUserId: true },
  });

  const photos = reviewPhotos(input.photos ?? []);
  const teacherTouched = "instructorStars" in input;
  const teacherStars = teacherTouched ? input.instructorStars ?? null : null;
  const check = validateReview(
    {
      stars: input.stars,
      body: input.body,
      photoCount: photos.length,
      editing: existing !== null,
      instructorStars: teacherTouched ? teacherStars : undefined,
    },
    {
      proof: fact?.proof ?? null,
      productLive: productLive(product),
      replied: Boolean(existing?.replyAt),
      // Оценить преподавателя можно только того, кого назвали: право даёт тот же факт
      // покупки (запись на занятие) плюс два согласия DD, а не то, что прислал браузер.
      // У правки преподаватель уже назван снимком — его и держимся.
      instructorRateable: existing ? existing.instructorUserId !== null : fact?.instructor !== null,
    },
  );
  if (!check.ok) return { ok: false, reason: check.reason };
  if (!fact) return { ok: false, reason: "not_purchased" };

  const body = (input.body ?? "").trim() || null;
  if (existing) {
    await prisma.productReview.update({
      where: { id: existing.id },
      // `instructorUserId` правкой **не переписывается**: правка — уточнение сказанного,
      // а не новый отзыв (правило BP), и оценка одного человека не должна однажды утром
      // стать оценкой другого.
      data: {
        stars: input.stars,
        body,
        photos: photos.length ? photos : undefined,
        // Поля не было на экране — значит его и не меняем (см. разбор выше).
        ...(teacherTouched ? { instructorStars: teacherStars } : {}),
      },
    });
  } else {
    await prisma.productReview.create({
      data: {
        productId: product.id,
        companyId: fact.companyId,
        userId,
        stars: input.stars,
        body,
        photos: photos.length ? photos : undefined,
        proof: fact.proof,
        purchasedAt: fact.purchasedAt,
        instructorStars: teacherStars,
        instructorUserId: teacherStars !== null ? fact.instructor?.userId ?? null : null,
        // Снимок ставится один раз, вместе с оценкой: без оценки оценивать некого.
        saleId: fact.saleId,
        bookingId: fact.bookingId,
        passId: fact.passId,
      },
    });
    await notifySellerOfReview({
      companyId: fact.companyId,
      companyName: fact.companyName,
      productName: product.name,
      productSlug: product.slug,
      stars: input.stars,
      body: body ?? "",
      authorUserId: userId,
    });
  }
  refresh(product.slug);
  return { ok: true };
}

/**
 * Удаление своего отзыва. Автор вправе всегда: это его слова и его персональные данные
 * (ТЗ раздел 13 требует удаления по запросу). Ответ продавца уходит вместе с отзывом —
 * он к нему и относился.
 */
export async function deleteReview(reviewId: string): Promise<Result> {
  const userId = await viewerId();
  if (!userId) return { ok: false, reason: "unauth" };
  const review = await prisma.productReview.findUnique({
    where: { id: reviewId },
    select: { userId: true, product: { select: { slug: true } } },
  });
  if (!review) return { ok: false, reason: "not_found" };
  if (review.userId !== userId) return { ok: false, reason: "forbidden" };
  await prisma.productReview.delete({ where: { id: reviewId } });
  refresh(review.product.slug);
  return { ok: true };
}

/** Ответ продавца — один и от имени магазина (§ 2.5), право `customers: EDIT`. */
export async function replyToReview(reviewId: string, body: string): Promise<Result> {
  const userId = await viewerId();
  if (!userId) return { ok: false, reason: "unauth" };
  const review = await prisma.productReview.findUnique({
    where: { id: reviewId },
    select: {
      id: true,
      companyId: true,
      userId: true,
      product: { select: { slug: true, name: true } },
    },
  });
  if (!review) return { ok: false, reason: "not_found" };
  const gate = await editorCompany(review.companyId, userId);
  if (!canWrite(gate, "customers")) return { ok: false, reason: "forbidden" };
  const check = validateAnswer(body, { participant: true, companyActive: true });
  if (!check.ok) return { ok: false, reason: check.reason };
  await prisma.productReview.update({
    where: { id: review.id },
    data: { replyBody: body.trim(), replyAt: new Date(), replyByUserId: userId },
  });
  await logCompanyAction({
    companyId: review.companyId,
    actorUserId: userId,
    action: "REVIEW_REPLIED",
    subject: review.product.name,
  });
  await notifyAuthorOfReply({
    authorUserId: review.userId,
    companyId: review.companyId,
    productName: review.product.name,
    productSlug: review.product.slug,
    companyName: gate!.displayName,
    body: body.trim(),
  });
  refresh(review.product.slug);
  return { ok: true };
}

/**
 * Жалоба продавца на отзыв. Отзыв она **не гасит** (§ 2.6): жалуется заинтересованная
 * сторона, и скрытие по её слову было бы цензурой. Зовёт сотрудника платформы.
 */
export async function reportReview(reviewId: string, reason: string): Promise<Result> {
  const userId = await viewerId();
  if (!userId) return { ok: false, reason: "unauth" };
  const review = await prisma.productReview.findUnique({
    where: { id: reviewId },
    select: { id: true, companyId: true, reportedAt: true, product: { select: { slug: true, name: true } } },
  });
  if (!review) return { ok: false, reason: "not_found" };
  const gate = await editorCompany(review.companyId, userId);
  if (!canWrite(gate, "customers")) return { ok: false, reason: "forbidden" };
  const check = validateReason(reason);
  if (!check.ok) return { ok: false, reason: check.reason };
  if (review.reportedAt) return { ok: false, reason: "already_reported" };
  await prisma.productReview.update({
    where: { id: review.id },
    data: { reportedAt: new Date(), reportReason: reason.trim(), reportedById: userId },
  });
  await logCompanyAction({
    companyId: review.companyId,
    actorUserId: userId,
    action: "REVIEW_REPORTED",
    subject: review.product.name,
  });
  // Звонок сотрудникам платформы — один на отзыв: каждая следующая жалоба того же
  // продавца звонила бы о том же (правило AQ).
  await raiseStaffBell({ reviewId: review.id, productName: review.product.name, reason: reason.trim() });
  refresh(review.product.slug);
  return { ok: true };
}

/** Скрыть чужие слова вправе только сотрудник платформы с правом на очередь `products`. */
export async function hideReview(reviewId: string, reason: string): Promise<Result> {
  const userId = await viewerId();
  if (!userId) return { ok: false, reason: "unauth" };
  if (!(await hasQueueAccess("products", "APPROVE"))) return { ok: false, reason: "forbidden" };
  const check = validateReason(reason);
  if (!check.ok) return { ok: false, reason: check.reason };
  const review = await prisma.productReview.findUnique({
    where: { id: reviewId },
    select: { id: true, product: { select: { slug: true } } },
  });
  if (!review) return { ok: false, reason: "not_found" };
  await prisma.productReview.update({
    where: { id: review.id },
    data: { hiddenAt: new Date(), hiddenReason: reason.trim(), hiddenById: userId },
  });
  refresh(review.product.slug);
  return { ok: true };
}

/** Вернуть скрытый отзыв: решение модератора обратимо, как надзор над точкой (AQ). */
export async function unhideReview(reviewId: string): Promise<Result> {
  const userId = await viewerId();
  if (!userId) return { ok: false, reason: "unauth" };
  if (!(await hasQueueAccess("products", "APPROVE"))) return { ok: false, reason: "forbidden" };
  const review = await prisma.productReview.findUnique({
    where: { id: reviewId },
    select: { id: true, product: { select: { slug: true } } },
  });
  if (!review) return { ok: false, reason: "not_found" };
  await prisma.productReview.update({
    where: { id: review.id },
    data: { hiddenAt: null, hiddenReason: null, hiddenById: null },
  });
  refresh(review.product.slug);
  return { ok: true };
}

/** Публичный вопрос: покупки не требует, вход обязателен (§ 2.7). */
export async function askQuestion(input: { productId: string; body: string }): Promise<Result> {
  const userId = await viewerId();
  if (!userId) return { ok: false, reason: "unauth" };
  const product = await prisma.product.findUnique({
    where: { id: input.productId },
    select: { id: true, slug: true, name: true, publishedAt: true, suspendedAt: true, deletedAt: true, mergedIntoId: true },
  });
  if (!product) return { ok: false, reason: "not_found" };
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const todayCount = await prisma.productQuestion.count({ where: { userId, createdAt: { gte: since } } });
  const check = validateQuestion(input.body, { productLive: productLive(product), todayCount });
  if (!check.ok) return { ok: false, reason: check.reason };
  await prisma.productQuestion.create({
    data: { productId: product.id, userId, body: input.body.trim() },
  });
  const companies = await answeringCompanies(product.id);
  await notifyParticipantsOfQuestion({
    companies,
    productName: product.name,
    productSlug: product.slug,
    body: input.body.trim(),
    authorUserId: userId,
  });
  refresh(product.slug);
  return { ok: true };
}

/** Свой вопрос автор убирает, пока на него не ответили (правило BP). */
export async function deleteQuestion(questionId: string): Promise<Result> {
  const userId = await viewerId();
  if (!userId) return { ok: false, reason: "unauth" };
  const question = await prisma.productQuestion.findUnique({
    where: { id: questionId },
    select: { userId: true, product: { select: { slug: true } }, _count: { select: { answers: true } } },
  });
  if (!question) return { ok: false, reason: "not_found" };
  if (question.userId !== userId) return { ok: false, reason: "forbidden" };
  if (question._count.answers > 0) return { ok: false, reason: "already_answered" };
  await prisma.productQuestion.delete({ where: { id: questionId } });
  refresh(question.product.slug);
  return { ok: true };
}

/** Ответ участника паспорта: продавец позиции или хозяин паспорта (§ 2.7). */
export async function answerQuestion(input: {
  questionId: string;
  companyId: string;
  body: string;
}): Promise<Result> {
  const userId = await viewerId();
  if (!userId) return { ok: false, reason: "unauth" };
  const question = await prisma.productQuestion.findUnique({
    where: { id: input.questionId },
    select: { id: true, userId: true, productId: true, product: { select: { slug: true, name: true } } },
  });
  if (!question) return { ok: false, reason: "not_found" };
  const gate = await editorCompany(input.companyId, userId);
  if (!canWrite(gate, "customers")) return { ok: false, reason: "forbidden" };
  const participants = await answeringCompanies(question.productId);
  const check = validateAnswer(input.body, {
    participant: participants.some((c) => c.id === input.companyId),
    companyActive: true,
  });
  if (!check.ok) return { ok: false, reason: check.reason };
  await prisma.productQuestionAnswer.create({
    data: { questionId: question.id, companyId: input.companyId, userId, body: input.body.trim() },
  });
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: userId,
    action: "QUESTION_ANSWERED",
    subject: question.product.name,
  });
  await notifyAskerOfAnswer({
    askerUserId: question.userId,
    companyId: input.companyId,
    productName: question.product.name,
    productSlug: question.product.slug,
    companyName: gate!.displayName,
    body: input.body.trim(),
  });
  refresh(question.product.slug);
  return { ok: true };
}

/** Скрыть вопрос или ответ — то же право модератора, что у отзыва. */
export async function hideQuestion(questionId: string, reason: string): Promise<Result> {
  const userId = await viewerId();
  if (!userId) return { ok: false, reason: "unauth" };
  if (!(await hasQueueAccess("products", "APPROVE"))) return { ok: false, reason: "forbidden" };
  const check = validateReason(reason);
  if (!check.ok) return { ok: false, reason: check.reason };
  const question = await prisma.productQuestion.findUnique({
    where: { id: questionId },
    select: { id: true, product: { select: { slug: true } } },
  });
  if (!question) return { ok: false, reason: "not_found" };
  await prisma.productQuestion.update({
    where: { id: question.id },
    data: { hiddenAt: new Date(), hiddenReason: reason.trim(), hiddenById: userId },
  });
  refresh(question.product.slug);
  return { ok: true };
}
