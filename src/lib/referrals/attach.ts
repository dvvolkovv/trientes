/**
 * Привязка покупки к рекомендации — **единственный автор** (слайс GI, правило BI).
 *
 * Его зовут четыре двери: запись чека (CK/FZ), привязка чека к кабинету (CK —
 * единственный миг, когда покупатель называет себя), запись на занятие (DI) и
 * оплаченный заказ позиции (FU). Вторая реализация разошлась бы с первой в первый же
 * день — прецеденты `applyDeltas` (BI), `applyFields` (EE), `offer-write` (EN).
 *
 * Сбой привязки покупку не роняет: чек и запись дороже строки учёта (приём `ensureCase`
 * в AN). Поэтому звонящий оборачивает вызов в `catch` и пишет в лог.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { intlLocale, pickLocale } from "@/lib/locales";
import { holdUntilFor, referralLive, rewardAmount } from "@/lib/referrals/rules";

export type PurchaseKind = "SALE" | "CLASS" | "ORDER";

export type PurchaseItem = {
  productId: string;
  /** Сумма этой позиции в чеке. Неизвестна — вознаграждения числом не будет (правило BD). */
  amount: number | null;
  currency: string | null;
};

/**
 * Засчитать покупку рекомендациям этого покупателя у этого продавца.
 *
 * Возвращает число засчитанных ссылок: ноль — норма (рекомендации не было), и это не
 * сбой.
 */
export async function attachReferralPurchase(input: {
  buyerUserId: string;
  companyId: string;
  items: readonly PurchaseItem[];
  kind: PurchaseKind;
  purchaseId: string;
  now?: Date;
}): Promise<number> {
  if (!input.buyerUserId || input.items.length === 0) return 0;
  const now = input.now ?? new Date();
  const productIds = [...new Set(input.items.map((i) => i.productId))];

  const links = await prisma.referralLink.findMany({
    where: {
      claimedByUserId: input.buyerUserId,
      companyId: input.companyId,
      productId: { in: productIds },
      purchasedAt: null,
      cancelledAt: null,
      // Покупка засчитывается только внутри суток — так в ТЗ дословно: «если за 24 часа
      // покупки не было, ссылка сгорает».
      expiresAt: { gt: now },
    },
    orderBy: { claimedAt: "asc" },
    select: {
      id: true,
      productId: true,
      recommenderUserId: true,
      rewardPercent: true,
      expiresAt: true,
      claimedAt: true,
      purchasedAt: true,
      holdUntil: true,
      cancelledAt: true,
      product: { select: { name: true, slug: true } },
      company: { select: { displayName: true } },
    },
  });
  if (links.length === 0) return 0;

  // Срок возврата продавца решает, когда обещание станет готовым (ТЗ). Читаем его один
  // раз на предприятие: у предложений одного продавца он обычно общий, а разницу по
  // позициям берём у самой строки.
  const offers = await prisma.productOffer.findMany({
    where: { companyId: input.companyId, productId: { in: productIds } },
    select: { productId: true, returnDays: true, company: { select: { returnDays: true } } },
  });
  const returnDays = new Map(offers.map((o) => [o.productId, o.returnDays ?? o.company.returnDays ?? null]));

  let counted = 0;
  for (const link of links) {
    // Покупатель мог купить **своё же**: рекомендовать самому себе нельзя (ТЗ). Такая
    // ссылка до сюда не доходит (её не закрепить), но проверка стоит и здесь: правило
    // дешевле одной строки, а цена ошибки — накрутка.
    if (link.recommenderUserId === input.buyerUserId) continue;
    if (!referralLive(link, now)) continue;

    const item = input.items.find((i) => i.productId === link.productId)!;
    const percent = Number(link.rewardPercent);
    const reward = rewardAmount(item.amount, percent);
    const hold = holdUntilFor(now, returnDays.get(link.productId) ?? null);

    // Условный `updateMany` по `purchasedAt: null`: два одновременных подтверждения
    // (страница оплаты и прогон службы) иначе засчитали бы покупку дважды.
    const done = await prisma.referralLink.updateMany({
      where: { id: link.id, purchasedAt: null, cancelledAt: null },
      data: {
        purchaseKind: input.kind,
        purchaseId: input.purchaseId,
        purchasedAt: now,
        purchaseAmount: item.amount === null ? null : new Prisma.Decimal(item.amount.toFixed(2)),
        rewardAmount: reward === null ? null : new Prisma.Decimal(reward.toFixed(2)),
        currency: item.currency,
        holdUntil: hold,
      },
    });
    if (done.count === 0) continue;
    counted += 1;

    // Весть рекомендателю — на языке его кабинета (прецедент письма сброса пароля), и
    // **числа с датой в его записи**: «1.50 EUR» и «2026-12-21» на русском экране
    // читаются как чужая строка, а рядом в кабинете стоит «1,50 €» (находки EQ и DD —
    // одно число двумя записями).
    try {
      const locale = pickLocale(await userLocale(link.recommenderUserId));
      const amount =
        reward !== null && item.currency
          ? new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency: item.currency }).format(reward)
          : new Intl.NumberFormat(intlLocale(locale), { style: "percent", maximumFractionDigits: 2 }).format(percent / 100);
      await notifyUser({
        userId: link.recommenderUserId,
        // Источник — «Моя работа»: это заработок самого человека, а не предложение
        // магазина. Та же метка уже стоит у объявления частного лица (`mini/expiry.ts`)
        // — обе вещи лежат в группе «Заработок» кабинета, и разводить их по двум
        // меткам значило бы звать одно двумя словами (болезнь BQ).
        source: "work",
        subject: await rawMessage(locale, "notify.referral.subject"),
        text: await rawMessage(locale, "notify.referral.text", {
          product: link.product.name,
          company: link.company.displayName,
          amount,
          date: new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "long" }).format(hold),
        }),
        url: `/${locale}/cabinet/referrals`,
      });
    } catch (e) {
      // Весть — не часть учёта: строка уже записана, и человек найдёт её в разделе.
      console.error("referral_notify_failed", link.id, e);
    }
  }
  return counted;
}

/**
 * Покупку отменили (отмена чека CK, отмена записи DI) — обещание гаснет.
 *
 * Строка **не удаляется**: кому и за что обещали — факт, и отмена его не отменяет
 * (правила BC, BV, DF). Возврата денег в проекте нет вовсе, поэтому других поводов
 * погасить обещание не существует.
 */
export async function cancelReferralPurchase(input: {
  kind: PurchaseKind;
  purchaseId: string;
  reason: string;
  now?: Date;
}): Promise<number> {
  const res = await prisma.referralLink.updateMany({
    where: { purchaseKind: input.kind, purchaseId: input.purchaseId, cancelledAt: null },
    data: { cancelledAt: input.now ?? new Date(), cancelReason: input.reason.slice(0, 200) },
  });
  return res.count;
}

async function userLocale(userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { preferredLocale: true } });
  return user?.preferredLocale ?? "en";
}

/**
 * Отмена занятия продавцом (DI/EA) снимает записи пачкой — и обещания по ним тоже.
 * Ссылки ищутся по самим записям: вид покупки у них `CLASS`, и второго правила «что
 * считать покупкой» здесь не появляется.
 */
export async function cancelReferralsForSlots(slotIds: readonly string[], reason: string): Promise<number> {
  if (slotIds.length === 0) return 0;
  const bookings = await prisma.classBooking.findMany({
    where: { slotId: { in: [...slotIds] } },
    select: { id: true },
  });
  if (bookings.length === 0) return 0;
  const res = await prisma.referralLink.updateMany({
    where: { purchaseKind: "CLASS", purchaseId: { in: bookings.map((b) => b.id) }, cancelledAt: null },
    data: { cancelledAt: new Date(), cancelReason: reason.slice(0, 200) },
  });
  return res.count;
}
