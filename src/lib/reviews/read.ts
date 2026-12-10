/**
 * Чтение отзывов и вопросов: одно правило на страницу покупателя, карточку каталога и
 * кабинет продавца. Второй сборки не заводим — живой прогон BX уже показал её цену
 * (выключатели читал фид, а витрина показывала выключенное).
 */
import { prisma } from "@/lib/prisma";
import { companyMarkVisible } from "@/lib/specialists/company-link";
import { reviewPhotos, summarizeReviews, type ReviewSummary } from "@/lib/reviews/rules";

export type PublicReview = {
  id: string;
  stars: number;
  body: string | null;
  photos: { url: string }[];
  /** Имя автора наружу — `@имя-входа`: публичной страницы человека в проекте нет (BT). */
  author: string;
  authorUserId: string;
  companyId: string;
  companyName: string;
  companyLogoUrl: string | null;
  proof: "SALE" | "BOOKING" | "PASS";
  purchasedAt: Date | null;
  createdAt: Date;
  reply: { body: string; at: Date } | null;
  reported: boolean;
  hidden: { reason: string | null } | null;
  /**
   * Оценка преподавателя (слайс FJ). Непусто **только** когда имя можно назвать сейчас
   * (два согласия DD): сняли согласие — строки нет, а оценка остаётся в средней. Имя без
   * согласий на публичной странице было бы публикацией имени человека, а безымянная
   * оценка «кому-то» не говорит ничего.
   */
  instructor: { name: string; stars: number } | null;
};

const REVIEW_PAGE = 20;

function authorName(user: { username: string | null; name: string | null }): string {
  if (user.username) return `@${user.username}`;
  return user.name?.trim() || "—";
}

/**
 * Отзывы паспорта. Скрытые модератором в список покупателю **не идут**, но сотруднику
 * очереди и самому автору видны с пометкой: убрать их с экрана совсем значило бы, что
 * человек не поймёт, почему его слов нет (правило BG о погасшей без объяснения кнопке).
 */
export async function readProductReviews(
  productId: string,
  viewer: { userId: string | null; moderator: boolean },
): Promise<{ summary: ReviewSummary; rows: PublicReview[]; mine: PublicReview | null; total: number }> {
  const [all, rows] = await Promise.all([
    prisma.productReview.findMany({ where: { productId }, select: { stars: true, hiddenAt: true } }),
    prisma.productReview.findMany({
      where: { productId },
      orderBy: { createdAt: "desc" },
      take: REVIEW_PAGE,
      select: {
        id: true,
        stars: true,
        body: true,
        photos: true,
        proof: true,
        purchasedAt: true,
        createdAt: true,
        replyBody: true,
        replyAt: true,
        reportedAt: true,
        hiddenAt: true,
        hiddenReason: true,
        userId: true,
        user: { select: { username: true, name: true } },
        companyId: true,
        company: { select: { displayName: true, logoUrl: true, status: true, suspendedAt: true, deletedAt: true } },
        instructorStars: true,
        instructorUserId: true,
        instructor: {
          select: { id: true, name: true, username: true, specialistProfile: { select: { enabled: true } } },
        },
      },
    }),
  ]);

  // Можно ли назвать преподавателя **сейчас**: те же два согласия, которыми его называет
  // расписание (`classes/read.ts`). Членство читается одним запросом на страницу.
  const teacherIds = [...new Set(rows.map((r) => r.instructorUserId).filter((id): id is string => Boolean(id)))];
  const marks = teacherIds.length
    ? await prisma.companyMember.findMany({
        where: { userId: { in: teacherIds }, companyId: { in: rows.map((r) => r.companyId) } },
        select: { userId: true, companyId: true, canActForCompany: true },
      })
    : [];
  const markOf = new Map(marks.map((m) => [`${m.companyId}:${m.userId}`, m.canActForCompany]));
  const teacherOf = (r: (typeof rows)[number]): { name: string; stars: number } | null => {
    if (r.instructorStars === null || !r.instructor) return null;
    const named =
      Boolean(r.instructor.specialistProfile?.enabled) &&
      companyMarkVisible({
        canActForCompany: markOf.get(`${r.companyId}:${r.instructor.id}`) ?? false,
        companyPublic: r.company.status === "APPROVED" && !r.company.suspendedAt && !r.company.deletedAt,
      });
    if (!named) return null;
    return {
      name: r.instructor.name?.trim() || `@${r.instructor.username ?? ""}`,
      stars: r.instructorStars,
    };
  };
  const mapped: PublicReview[] = rows.map((r) => ({
    id: r.id,
    stars: r.stars,
    body: r.body,
    photos: reviewPhotos(r.photos),
    author: authorName(r.user),
    authorUserId: r.userId,
    companyId: r.companyId,
    companyName: r.company.displayName,
    companyLogoUrl: r.company.logoUrl,
    proof: r.proof,
    purchasedAt: r.purchasedAt,
    createdAt: r.createdAt,
    reply: r.replyBody && r.replyAt ? { body: r.replyBody, at: r.replyAt } : null,
    reported: Boolean(r.reportedAt),
    hidden: r.hiddenAt ? { reason: r.hiddenReason } : null,
    instructor: teacherOf(r),
  }));
  const visible = mapped.filter(
    (r) => !r.hidden || viewer.moderator || (viewer.userId !== null && r.authorUserId === viewer.userId),
  );
  return {
    summary: summarizeReviews(all),
    rows: visible,
    mine: viewer.userId ? mapped.find((r) => r.authorUserId === viewer.userId) ?? null : null,
    total: all.length,
  };
}

/** Средние по многим паспортам разом — для карточек каталога (один запрос на страницу). */
export async function readReviewSummaries(productIds: readonly string[]): Promise<Map<string, ReviewSummary>> {
  const ids = [...new Set(productIds)].filter(Boolean);
  const out = new Map<string, ReviewSummary>();
  if (ids.length === 0) return out;
  const rows = await prisma.productReview.findMany({
    where: { productId: { in: ids }, hiddenAt: null },
    select: { productId: true, stars: true },
  });
  const byProduct = new Map<string, { stars: number; hiddenAt: null }[]>();
  for (const row of rows) {
    const list = byProduct.get(row.productId) ?? [];
    list.push({ stars: row.stars, hiddenAt: null });
    byProduct.set(row.productId, list);
  }
  for (const id of ids) out.set(id, summarizeReviews(byProduct.get(id) ?? []));
  return out;
}

export type PublicQuestion = {
  id: string;
  body: string;
  author: string;
  authorUserId: string;
  createdAt: Date;
  hidden: { reason: string | null } | null;
  answers: {
    id: string;
    body: string;
    companyId: string;
    companyName: string;
    companyLogoUrl: string | null;
    createdAt: Date;
    hidden: boolean;
  }[];
};

const QUESTION_PAGE = 20;

export async function readProductQuestions(
  productId: string,
  viewer: { userId: string | null; moderator: boolean },
): Promise<PublicQuestion[]> {
  const rows = await prisma.productQuestion.findMany({
    where: { productId },
    orderBy: { createdAt: "desc" },
    take: QUESTION_PAGE,
    select: {
      id: true,
      body: true,
      createdAt: true,
      hiddenAt: true,
      hiddenReason: true,
      userId: true,
      user: { select: { username: true, name: true } },
      answers: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          body: true,
          createdAt: true,
          hiddenAt: true,
          companyId: true,
          company: { select: { displayName: true, logoUrl: true } },
        },
      },
    },
  });
  return rows
    .map((q) => ({
      id: q.id,
      body: q.body,
      author: authorName(q.user),
      authorUserId: q.userId,
      createdAt: q.createdAt,
      hidden: q.hiddenAt ? { reason: q.hiddenReason } : null,
      answers: q.answers
        .filter((a) => !a.hiddenAt || viewer.moderator)
        .map((a) => ({
          id: a.id,
          body: a.body,
          companyId: a.companyId,
          companyName: a.company.displayName,
          companyLogoUrl: a.company.logoUrl,
          createdAt: a.createdAt,
          hidden: Boolean(a.hiddenAt),
        })),
    }))
    .filter((q) => !q.hidden || viewer.moderator || (viewer.userId !== null && q.authorUserId === viewer.userId));
}

/**
 * Участники паспорта, которые вправе отвечать: продавцы с живым предложением и хозяин
 * паспорта. Правило одно и для кнопки ответа, и для уведомлений — иначе уведомление
 * позвало бы того, кому действие откажет.
 */
export async function answeringCompanies(productId: string): Promise<{ id: string; displayName: string }[]> {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: {
      ownerCompanyId: true,
      ownerCompany: { select: { id: true, displayName: true, status: true, suspendedAt: true, deletedAt: true } },
      offers: {
        where: { status: "ACTIVE" },
        select: {
          company: { select: { id: true, displayName: true, status: true, suspendedAt: true, deletedAt: true } },
        },
      },
    },
  });
  if (!product) return [];
  const live = (c: { status: string; suspendedAt: Date | null; deletedAt: Date | null }) =>
    c.status === "APPROVED" && !c.suspendedAt && !c.deletedAt;
  const out = new Map<string, { id: string; displayName: string }>();
  const owner = product.ownerCompany;
  if (owner && live(owner)) out.set(owner.id, { id: owner.id, displayName: owner.displayName });
  for (const offer of product.offers) {
    if (live(offer.company)) out.set(offer.company.id, { id: offer.company.id, displayName: offer.company.displayName });
  }
  return [...out.values()];
}

/** Сколько фотографий отзывов есть у паспорта — канал «Отзывы» баннер-экрана (DL). */
export async function readReviewPhotos(productId: string, limit = 12): Promise<{ url: string; author: string }[]> {
  const rows = await prisma.productReview.findMany({
    // Фильтр «есть фото» на уровне JSONB Prisma выражает неудобно, а строк отзывов у
    // паспорта десятки: берём свежие и отбираем в коде.
    where: { productId, hiddenAt: null },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: { photos: true, user: { select: { username: true, name: true } } },
  });
  const out: { url: string; author: string }[] = [];
  for (const row of rows) {
    for (const photo of reviewPhotos(row.photos)) {
      out.push({ url: photo.url, author: authorName(row.user) });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export type SellerReviewRow = {
  id: string;
  productId: string;
  productName: string;
  productSlug: string;
  stars: number;
  body: string | null;
  author: string;
  createdAt: Date;
  answered: boolean;
  reported: boolean;
  hidden: boolean;
};

export type SellerQuestionRow = {
  id: string;
  productId: string;
  productName: string;
  productSlug: string;
  body: string;
  author: string;
  createdAt: Date;
  answers: number;
  /** Отвечало ли **это** предприятие: чужой ответ его работы не делает. */
  answeredByUs: boolean;
};

/**
 * Отзывы и вопросы глазами продавца (ТЗ 12.8 «аналитика … только по своему
 * предложению»). Вопросы берутся по паспортам, которые предприятие продаёт или которыми
 * владеет — тем же правилом, что решает, кому можно ответить (`answeringCompanies`):
 * две раскладки одного права разошлись бы.
 */
export async function readSellerFeedback(companyId: string): Promise<{
  summary: ReviewSummary;
  reviews: SellerReviewRow[];
  questions: SellerQuestionRow[];
  unansweredReviews: number;
  unansweredQuestions: number;
}> {
  const products = await prisma.product.findMany({
    where: {
      OR: [{ ownerCompanyId: companyId }, { offers: { some: { companyId } } }],
      publishedAt: { not: null },
      deletedAt: null,
    },
    select: { id: true },
    take: 500,
  });
  const productIds = products.map((p) => p.id);

  const [reviewRows, allStars, questionRows] = await Promise.all([
    prisma.productReview.findMany({
      where: { companyId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        stars: true,
        body: true,
        createdAt: true,
        replyAt: true,
        reportedAt: true,
        hiddenAt: true,
        user: { select: { username: true, name: true } },
        product: { select: { id: true, name: true, slug: true } },
      },
    }),
    prisma.productReview.findMany({ where: { companyId }, select: { stars: true, hiddenAt: true } }),
    productIds.length
      ? prisma.productQuestion.findMany({
          where: { productId: { in: productIds }, hiddenAt: null },
          orderBy: { createdAt: "desc" },
          take: 50,
          select: {
            id: true,
            body: true,
            createdAt: true,
            user: { select: { username: true, name: true } },
            product: { select: { id: true, name: true, slug: true } },
            answers: { select: { companyId: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  const reviews: SellerReviewRow[] = reviewRows.map((r) => ({
    id: r.id,
    productId: r.product.id,
    productName: r.product.name,
    productSlug: r.product.slug,
    stars: r.stars,
    body: r.body,
    author: authorName(r.user),
    createdAt: r.createdAt,
    answered: Boolean(r.replyAt),
    reported: Boolean(r.reportedAt),
    hidden: Boolean(r.hiddenAt),
  }));
  const questions: SellerQuestionRow[] = questionRows.map((q) => ({
    id: q.id,
    productId: q.product.id,
    productName: q.product.name,
    productSlug: q.product.slug,
    body: q.body,
    author: authorName(q.user),
    createdAt: q.createdAt,
    answers: q.answers.length,
    answeredByUs: q.answers.some((a) => a.companyId === companyId),
  }));
  return {
    summary: summarizeReviews(allStars),
    reviews,
    questions,
    unansweredReviews: reviews.filter((r) => !r.answered && !r.hidden).length,
    unansweredQuestions: questions.filter((q) => !q.answeredByUs).length,
  };
}
