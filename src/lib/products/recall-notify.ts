/**
 * Оповещение об отзыве партии (ТЗ WPP 12.3: «всем продавцам приходит уведомление…
 * покупателям этих партий — уведомление с инструкцией»), слайсы DV и EZ.
 *
 * **Рассылка адресная с слайса EZ.** DV писал всем покупателям позиции и честно объяснял
 * почему: партий в чеках не было вовсе. EY их завёл (`SaleLine.lotCode`), и теперь письмо
 * уходит двум группам **разными словами** — у кого в чеке отозванная партия и у кого
 * партия неизвестна (продавец её не вёл). Покупателю с **другой** партией не пишем вовсе:
 * письмо тому, кого беда не касается, обесценивает следующее письмо, которое его коснётся.
 *
 * Продавцам пишем всем (так в ТЗ), но тоже разными словами: кому торговля остановлена
 * целиком, у кого помечены партии, и кого отзыв не затронул — проверить склад руками.
 *
 * Каналы те же, что у приглашения в команду (`notifyUser`), язык — **кабинета
 * получателя** (прецеденты AO, BF, BQ, DD). Сбой оповещения отзыв не роняет: запись уже
 * в базе, и предложения уже погашены (прецеденты `ensureCase` AN, `logCompanyAction` BE).
 */
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import { MAX_BUYER_NOTICES, type RecallMode, type RecallScope } from "@/lib/products/lifecycle";

const SITE_ORIGIN = process.env.SITE_ORIGIN ?? "https://trientes.org";

type RecallNotice = {
  productId: string;
  productSlug: string;
  productName: string;
  mode: RecallMode;
  scope: RecallScope;
  /** Коды отозванных партий — источник адресности (слайс EZ). Пусто при `scope = ALL`. */
  codes: readonly string[];
  batches: string | null;
  reason: string;
  instruction: string;
};

/**
 * Продавцы позиции. Исход у каждого свой, и слова разные: торговля остановлена целиком
 * (партий он не ведёт либо отозваны все выпуски), помечены его партии (предложение живо,
 * но эти партии продавать нельзя) или отзыв его не затронул — тогда просим проверить склад
 * руками: код на коробке мы не видим, видит он.
 */
export async function notifySellersAboutRecall(
  notice: RecallNotice,
  excludeCompanyId: string | null,
  /** Паспорт и его варианты: партии лежат у вариантов своими строками (приём DT). */
  productIds: readonly string[] = [notice.productId],
): Promise<number> {
  try {
    const offers = await prisma.productOffer.findMany({
      where: { productId: { in: [...productIds] }, company: { deletedAt: null } },
      select: { companyId: true, recallHoldAt: true },
    });
    const companyIds = [...new Set(offers.map((o) => o.companyId))].filter((id) => id !== excludeCompanyId);
    if (companyIds.length === 0) return 0;

    const heldCompanies = new Set(offers.filter((o) => o.recallHoldAt).map((o) => o.companyId));
    const flagged = await prisma.productLot.findMany({
      where: { companyId: { in: companyIds }, productId: { in: [...productIds] }, recallId: { not: null } },
      select: { companyId: true, code: true },
    });
    const lotsByCompany = new Map<string, string[]>();
    for (const lot of flagged) {
      lotsByCompany.set(lot.companyId, [...(lotsByCompany.get(lot.companyId) ?? []), lot.code]);
    }

    const owners = await prisma.companyMember.findMany({
      where: { companyId: { in: companyIds }, role: "OWNER" },
      select: { companyId: true, userId: true, user: { select: { preferredLocale: true } } },
    });
    let sent = 0;
    for (const member of owners) {
      const locale = pickLocale(member.user?.preferredLocale ?? null);
      const url = `${SITE_ORIGIN}/${locale}/cabinet/companies/${member.companyId}/products`;
      const mine = lotsByCompany.get(member.companyId) ?? [];
      const vars = {
        name: notice.productName,
        batches: notice.batches ?? "",
        lots: mine.join(", "),
        reason: notice.reason,
        instruction: notice.instruction,
      };
      const key = heldCompanies.has(member.companyId)
        ? notice.mode === "BLOCK"
          ? "recall_seller_block"
          : "recall_seller_withdraw"
        : mine.length > 0
          ? "recall_seller_lots"
          : "recall_seller_untouched";
      const subject = await rawMessage(locale, `notify.recall.${key}.subject`, vars);
      const body = await rawMessage(locale, `notify.recall.${key}.body`, vars);
      await notifyUser({ source: "market", userId: member.userId, subject, text: [body, url].join("\n\n"), url });
      sent += 1;
    }
    return sent;
  } catch (error) {
    console.error("recall_seller_notify_failed", notice.productId, error);
    return 0;
  }
}

/**
 * Покупатели. При `scope = ALL` — те же три факта покупки, которыми открывается отзыв
 * (привязанный чек CK, запись на занятие DI, активированный абонемент DJ).
 *
 * При адресном отзыве — **только чеки, и только задетые**: партия бывает у товара, а не у
 * занятия, поэтому записи и абонементы адресного письма не получают (письмо не по адресу).
 * Чек с **другой** партией не оповещается вовсе; чек без партии оповещается своими словами
 * («мы не знаем партию вашей покупки — сверьте код на упаковке»).
 *
 * Потолок назван числом и записан в строке отзыва: молчаливое обрезание читалось бы как
 * «оповестили всех» (правило BK).
 */
export async function notifyBuyersAboutRecall(
  notice: RecallNotice,
  productIds: readonly string[] = [notice.productId],
): Promise<number> {
  try {
    const ids = [...productIds];
    const saleWhere = { status: "COMPLETED" as const, buyerUserId: { not: null } };
    let matched: { userId: string; lotCode: string | null }[] = [];
    let unknownLot: string[] = [];
    const other = new Set<string>();

    if (notice.scope === "BATCHES" && notice.codes.length > 0) {
      const [hit, blind] = await Promise.all([
        prisma.saleLine.findMany({
          where: {
            productId: { in: ids },
            sale: saleWhere,
            OR: notice.codes.map((code) => ({ lotCode: { equals: code, mode: "insensitive" as const } })),
          },
          select: { lotCode: true, sale: { select: { buyerUserId: true } } },
          take: MAX_BUYER_NOTICES * 2,
        }),
        prisma.saleLine.findMany({
          where: { productId: { in: ids }, sale: saleWhere, lotCode: null },
          select: { sale: { select: { buyerUserId: true } } },
          take: MAX_BUYER_NOTICES * 2,
        }),
      ]);
      matched = hit
        .filter((l) => l.sale.buyerUserId)
        .map((l) => ({ userId: l.sale.buyerUserId!, lotCode: l.lotCode }));
      const seen = new Set(matched.map((m) => m.userId));
      unknownLot = [
        ...new Set(blind.map((l) => l.sale.buyerUserId!).filter((id) => id && !seen.has(id))),
      ];
    } else {
      const [lines, bookings, passes] = await Promise.all([
        prisma.saleLine.findMany({
          where: { productId: { in: ids }, sale: saleWhere },
          select: { sale: { select: { buyerUserId: true } } },
          take: MAX_BUYER_NOTICES * 2,
        }),
        prisma.classBooking.findMany({
          where: { slot: { productId: { in: ids } } },
          select: { userId: true },
          take: MAX_BUYER_NOTICES * 2,
        }),
        prisma.pass.findMany({
          where: { productId: { in: ids }, holderUserId: { not: null } },
          select: { holderUserId: true },
          take: MAX_BUYER_NOTICES * 2,
        }),
      ]);
      for (const l of lines) if (l.sale.buyerUserId) other.add(l.sale.buyerUserId);
      for (const b of bookings) other.add(b.userId);
      for (const p of passes) if (p.holderUserId) other.add(p.holderUserId);
    }

    // У одного человека бывает несколько чеков: берём первый совпавший код — письмо одно.
    const byUser = new Map<string, { key: string; lot: string }>();
    for (const m of matched) {
      if (!byUser.has(m.userId)) byUser.set(m.userId, { key: "buyer_lot", lot: m.lotCode ?? "" });
    }
    for (const id of unknownLot) if (!byUser.has(id)) byUser.set(id, { key: "buyer_unknown_lot", lot: "" });
    for (const id of other) if (!byUser.has(id)) byUser.set(id, { key: "buyer", lot: "" });

    const targets = [...byUser.keys()].slice(0, MAX_BUYER_NOTICES);
    if (targets.length === 0) return 0;
    const users = await prisma.user.findMany({
      where: { id: { in: targets } },
      select: { id: true, preferredLocale: true },
    });
    let sent = 0;
    for (const user of users) {
      const locale = pickLocale(user.preferredLocale);
      const url = `${SITE_ORIGIN}/${locale}/product/${notice.productSlug}`;
      const pick = byUser.get(user.id)!;
      const vars = {
        name: notice.productName,
        batches: notice.batches ?? "",
        lot: pick.lot,
        reason: notice.reason,
        instruction: notice.instruction,
      };
      const subject = await rawMessage(locale, `notify.recall.${pick.key}.subject`, vars);
      const body = await rawMessage(locale, `notify.recall.${pick.key}.body`, vars);
      await notifyUser({ source: "orders", userId: user.id, subject, text: [body, url].join("\n\n"), url });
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
      await notifyUser({ source: "market", userId: member.userId, subject, text: [body, url].join("\n\n"), url });
      sent += 1;
    }
    return sent;
  } catch (error) {
    console.error("recall_lift_notify_failed", notice.productId, error);
    return 0;
  }
}
