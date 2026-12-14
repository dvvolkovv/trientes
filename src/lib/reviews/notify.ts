/**
 * Уведомления об отзывах и вопросах — теми же каналами, что переписка покупателя
 * (`notifyUser`: Telegram → почта → web-push) и **на языке кабинета получателя**.
 *
 * Своего действия автору не пишем (правило BF/BQ): он видит результат на экране.
 * Сбой отправки работу не роняет — отзыв дороже письма о нём (приём `ensureCase` AN).
 */
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import { can, parsePermissions, permissionsFor } from "@/lib/company-team/permissions";

const SITE_ORIGIN = process.env.PUBLIC_ORIGIN ?? process.env.SITE_ORIGIN ?? "https://trientes.org";

/** Сколько слов уходит в уведомление: остальное человек прочтёт на странице. */
const EXCERPT = 300;

/** Предприятий, которым уходит весть об одном вопросе. Остаток называется в логе. */
const NOTIFY_COMPANIES_MAX = 10;

function excerpt(body: string): string {
  return body.length > EXCERPT ? `${body.slice(0, EXCERPT)}…` : body;
}

/**
 * Кому в предприятии писать: тем, кто вправе отвечать (`customers: EDIT`). Право
 * читается из базы на каждом вызове — снятое перестаёт звать тем же часом (приём BI).
 */
async function repliers(companyId: string): Promise<string[]> {
  const members = await prisma.companyMember.findMany({
    where: { companyId },
    select: { userId: true, role: true, teamRole: { select: { permissions: true } } },
  });
  return members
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
    .map((m) => m.userId);
}

async function send(
  companyId: string,
  userIds: readonly string[],
  key: string,
  vars: Record<string, string>,
  path: (locale: string) => string,
  body: string,
  skipUserId?: string | null,
): Promise<void> {
  const targets = [...new Set(userIds.filter((id) => id && id !== skipUserId))];
  if (targets.length === 0) return;
  try {
    const users = await prisma.user.findMany({
      where: { id: { in: targets } },
      select: { id: true, preferredLocale: true },
    });
    for (const user of users) {
      const locale = pickLocale(user.preferredLocale);
      const url = `${SITE_ORIGIN}${path(locale)}`;
      const subject = await rawMessage(locale, `${key}.subject`, vars);
      const text = await rawMessage(locale, `${key}.body`, vars);
      await notifyUser({ source: "company", companyId, userId: user.id, subject, text: [text, excerpt(body), url].join("\n\n"), url });
    }
  } catch (error) {
    console.error("review_notify_failed", key, error);
  }
}

/** Новый отзыв → тем, кто вправе ответить у продавца, у которого купили. */
export async function notifySellerOfReview(input: {
  companyId: string;
  companyName: string;
  productName: string;
  productSlug: string;
  stars: number;
  body: string;
  authorUserId: string;
}): Promise<void> {
  const userIds = await repliers(input.companyId);
  await send(
    input.companyId,
    userIds,
    "notify.productReview.toSeller",
    { product: input.productName, stars: String(input.stars) },
    (locale) => `/${locale}/cabinet/companies/${input.companyId}/reviews`,
    input.body,
    input.authorUserId,
  );
}

/** Ответ продавца → автору отзыва: ответа ждут (правило BQ). */
export async function notifyAuthorOfReply(input: {
  authorUserId: string;
  companyId: string;
  productName: string;
  productSlug: string;
  companyName: string;
  body: string;
}): Promise<void> {
  await send(
    input.companyId,
    [input.authorUserId],
    "notify.productReview.toAuthor",
    { product: input.productName, company: input.companyName },
    (locale) => `/${locale}/product/${input.productSlug}`,
    input.body,
  );
}

/**
 * Новый вопрос → участникам паспорта. Потолок предприятий назван вслух: молчаливое
 * обрезание читалось бы как «позвали всех» (правило BK).
 */
export async function notifyParticipantsOfQuestion(input: {
  companies: readonly { id: string; displayName: string }[];
  productName: string;
  productSlug: string;
  body: string;
  authorUserId: string;
}): Promise<void> {
  const list = input.companies.slice(0, NOTIFY_COMPANIES_MAX);
  if (input.companies.length > list.length) {
    console.log(
      `product_question_notify_capped product=${input.productSlug} companies=${input.companies.length} notified=${list.length}`,
    );
  }
  for (const company of list) {
    const userIds = await repliers(company.id);
    await send(
      company.id,
      userIds,
      "notify.productQuestion.toParticipant",
      { product: input.productName },
      (locale) => `/${locale}/cabinet/companies/${company.id}/reviews`,
      input.body,
      input.authorUserId,
    );
  }
}

/** Ответ на вопрос → автору вопроса. */
export async function notifyAskerOfAnswer(input: {
  askerUserId: string;
  companyId: string;
  productName: string;
  productSlug: string;
  companyName: string;
  body: string;
}): Promise<void> {
  await send(
    input.companyId,
    [input.askerUserId],
    "notify.productQuestion.toAsker",
    { product: input.productName, company: input.companyName },
    (locale) => `/${locale}/product/${input.productSlug}`,
    input.body,
  );
}
