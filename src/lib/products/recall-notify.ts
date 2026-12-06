/**
 * Оповещение об отзыве партии (ТЗ WPP 12.3: «всем продавцам приходит уведомление…
 * покупателям этих партий — уведомление с инструкцией»), слайс DV.
 *
 * **Адресной рассылки «покупателям этих партий» не будет, и это честно:** партий и
 * серийных номеров в остатках и чеках у нас нет вовсе (решение BC), поэтому оповещение
 * уходит всем покупателям этой позиции, а номера партий стоят в тексте — сверит человек
 * по упаковке. Выдуманная привязка была бы хуже и молчания, и этой прямой фразы.
 *
 * Каналы те же, что у приглашения в команду (`notifyUser`), язык — **кабинета
 * получателя** (прецеденты AO, BF, BQ, DD). Сбой оповещения отзыв не роняет: запись уже
 * в базе, и предложения уже погашены (прецеденты `ensureCase` AN, `logCompanyAction` BE).
 */
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import { MAX_BUYER_NOTICES, type RecallMode } from "@/lib/products/lifecycle";

const SITE_ORIGIN = process.env.SITE_ORIGIN ?? "https://trientes.org";

type RecallNotice = {
  productId: string;
  productSlug: string;
  productName: string;
  mode: RecallMode;
  batches: string | null;
  reason: string;
  instruction: string;
};

/** Продавцы, у которых по этой позиции есть живое предложение, — им торговать остановлено. */
export async function notifySellersAboutRecall(notice: RecallNotice, excludeCompanyId: string | null): Promise<number> {
  try {
    const offers = await prisma.productOffer.findMany({
      where: { productId: notice.productId, company: { deletedAt: null } },
      select: { companyId: true },
    });
    const companyIds = [...new Set(offers.map((o) => o.companyId))].filter((id) => id !== excludeCompanyId);
    if (companyIds.length === 0) return 0;
    const owners = await prisma.companyMember.findMany({
      where: { companyId: { in: companyIds }, role: "OWNER" },
      select: { companyId: true, userId: true, user: { select: { preferredLocale: true } } },
    });
    let sent = 0;
    for (const member of owners) {
      const locale = pickLocale(member.user?.preferredLocale ?? null);
      const url = `${SITE_ORIGIN}/${locale}/cabinet/companies/${member.companyId}/products`;
      const vars = {
        name: notice.productName,
        batches: notice.batches ?? "",
        reason: notice.reason,
        instruction: notice.instruction,
      };
      const key = notice.mode === "BLOCK" ? "recall_seller_block" : "recall_seller_withdraw";
      const subject = await rawMessage(locale, `notify.recall.${key}.subject`, vars);
      const body = await rawMessage(locale, `notify.recall.${key}.body`, vars);
      await notifyUser({ userId: member.userId, subject, text: [body, url].join("\n\n"), url });
      sent += 1;
    }
    return sent;
  } catch (error) {
    console.error("recall_seller_notify_failed", notice.productId, error);
    return 0;
  }
}

/**
 * Покупатели позиции: привязанный чек (CK), запись на занятие (DI), активированный
 * абонемент (DJ) — те же три факта покупки, которыми открывается отзыв (DM). Потолок
 * назван числом и записан в строке отзыва: молчаливое обрезание читалось бы как
 * «оповестили всех» (правило BK).
 */
export async function notifyBuyersAboutRecall(notice: RecallNotice): Promise<number> {
  try {
    const [lines, bookings, passes] = await Promise.all([
      prisma.saleLine.findMany({
        where: { productId: notice.productId, sale: { status: "COMPLETED", buyerUserId: { not: null } } },
        select: { sale: { select: { buyerUserId: true } } },
        take: MAX_BUYER_NOTICES * 2,
      }),
      prisma.classBooking.findMany({
        where: { slot: { productId: notice.productId } },
        select: { userId: true },
        take: MAX_BUYER_NOTICES * 2,
      }),
      prisma.pass.findMany({
        where: { productId: notice.productId, holderUserId: { not: null } },
        select: { holderUserId: true },
        take: MAX_BUYER_NOTICES * 2,
      }),
    ]);
    const ids = new Set<string>();
    for (const l of lines) if (l.sale.buyerUserId) ids.add(l.sale.buyerUserId);
    for (const b of bookings) ids.add(b.userId);
    for (const p of passes) if (p.holderUserId) ids.add(p.holderUserId);
    const targets = [...ids].slice(0, MAX_BUYER_NOTICES);
    if (targets.length === 0) return 0;
    const users = await prisma.user.findMany({
      where: { id: { in: targets } },
      select: { id: true, preferredLocale: true },
    });
    let sent = 0;
    for (const user of users) {
      const locale = pickLocale(user.preferredLocale);
      const url = `${SITE_ORIGIN}/${locale}/product/${notice.productSlug}`;
      const vars = {
        name: notice.productName,
        batches: notice.batches ?? "",
        reason: notice.reason,
        instruction: notice.instruction,
      };
      const subject = await rawMessage(locale, "notify.recall.buyer.subject", vars);
      const body = await rawMessage(locale, "notify.recall.buyer.body", vars);
      await notifyUser({ userId: user.id, subject, text: [body, url].join("\n\n"), url });
      sent += 1;
    }
    return sent;
  } catch (error) {
    console.error("recall_buyer_notify_failed", notice.productId, error);
    return 0;
  }
}

/** Отмена отзыва: продавцам — что торговля вернулась. Покупателям не пишем: им уже сказали. */
export async function notifySellersRecallLifted(notice: {
  productId: string;
  productName: string;
}, excludeCompanyId: string | null): Promise<number> {
  try {
    const offers = await prisma.productOffer.findMany({
      where: { productId: notice.productId, company: { deletedAt: null } },
      select: { companyId: true },
    });
    const companyIds = [...new Set(offers.map((o) => o.companyId))].filter((id) => id !== excludeCompanyId);
    if (companyIds.length === 0) return 0;
    const owners = await prisma.companyMember.findMany({
      where: { companyId: { in: companyIds }, role: "OWNER" },
      select: { companyId: true, userId: true, user: { select: { preferredLocale: true } } },
    });
    let sent = 0;
    for (const member of owners) {
      const locale = pickLocale(member.user?.preferredLocale ?? null);
      const url = `${SITE_ORIGIN}/${locale}/cabinet/companies/${member.companyId}/products`;
      const subject = await rawMessage(locale, "notify.recall.lifted.subject", { name: notice.productName });
      const body = await rawMessage(locale, "notify.recall.lifted.body", { name: notice.productName });
      await notifyUser({ userId: member.userId, subject, text: [body, url].join("\n\n"), url });
      sent += 1;
    }
    return sent;
  } catch (error) {
    console.error("recall_lift_notify_failed", notice.productId, error);
    return 0;
  }
}
