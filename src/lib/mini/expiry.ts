/**
 * Весть автору «срок вышел, продлить?» (слайс DN).
 *
 * Прогон **ничего не снимает**: истёкшее объявление гасит себя само — проверкой в
 * запросе и в чистой `miniState` (правило AS о праве с истёкшим сроком). Прогон мог бы
 * не состояться, и объявление прожило бы лишний день, а так оно исчезает ровно в срок.
 *
 * Поэтому у прогона одна работа — сказать человеку. Один повод говорится один раз
 * (`expiryNotifiedAt`, правило AO о неплодящемся звонке).
 */

import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { pickLocale } from "@/lib/locales";
import { rawMessage } from "@/lib/messages-raw";

const SITE_ORIGIN = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";
/** Потолок прогона: больше за раз незачем, остальное догонит следующая ночь. */
const BATCH = 200;

export type MiniExpiryStats = { checked: number; notified: number; failed: number };

export async function runMiniExpirySweep(now: Date = new Date()): Promise<MiniExpiryStats> {
  const rows = await prisma.miniPassport.findMany({
    where: {
      publishedAt: { not: null },
      expiresAt: { lte: now },
      expiryNotifiedAt: null,
      soldOutAt: null,
      suspendedAt: null,
      movedToProductId: null,
    },
    orderBy: { expiresAt: "asc" },
    take: BATCH,
    select: {
      id: true,
      title: true,
      authorUserId: true,
      author: { select: { preferredLocale: true } },
    },
  });

  const stats: MiniExpiryStats = { checked: rows.length, notified: 0, failed: 0 };
  for (const row of rows) {
    try {
      const locale = pickLocale(row.author.preferredLocale);
      const url = `${SITE_ORIGIN}/${locale}/cabinet/mini/${row.id}`;
      const subject = await rawMessage(locale, "notify.miniExpired.subject", { title: row.title });
      const body = await rawMessage(locale, "notify.miniExpired.body", { title: row.title });
      await notifyUser({ source: "work", userId: row.authorUserId, subject, text: [body, url].join("\n\n"), url });
      // Штамп ставится и при сбое отправки ниже — иначе один замолчавший канал
      // заставил бы прогон звонить каждую ночь по одному и тому же поводу.
      await prisma.miniPassport.update({
        where: { id: row.id },
        data: { expiryNotifiedAt: now },
      });
      stats.notified += 1;
    } catch (error) {
      stats.failed += 1;
      console.error("mini_expiry_notify_failed", row.id, error);
    }
  }
  return stats;
}
