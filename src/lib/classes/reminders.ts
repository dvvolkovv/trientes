/**
 * Напоминание о занятии (слайс DZ, ТЗ конструктора занятий: «напоминание о занятии
 * (очно и онлайн) — в пределах дневного лимита уведомлений»).
 *
 * Повод один, а время зависит от вида (`reminderAt`): очно — заранее, чтобы доехать;
 * онлайн — в момент раскрытия ссылки, чтобы письмо несло саму ссылку. Два письма об
 * одном занятии это спам, которым мы портим домен (правила BG, BP, BQ).
 */
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import { formatSlotTime } from "@/lib/classes/rules";
import { REMIND_WINDOW_MIN, liveAccess, livePlatformLabel, opensMinutesOf, reminderDue } from "@/lib/classes/live";

const SITE_ORIGIN = process.env.SITE_ORIGIN ?? "https://trientes.org";

/** Сторож прогона: больше пятисот напоминаний за десять минут — не расписание, а авария. */
const MAX_PER_RUN = 500;

export type ClassReminderStats = { due: number; sent: number; failed: number; taken: number };

/**
 * Разослать напоминания тем, кому пора.
 *
 * Штамп ставится **до** отправки условным `updateMany` по `remindedAt: null`: два прогона
 * (или прогон и его повтор) иначе пришлют два письма об одном занятии, а дубль здесь
 * хуже потерянной вести — человек всё равно видит занятие в кабинете. Тот же приём, что
 * у одноразовой ссылки сброса пароля и у погашения кода абонемента.
 */
export async function runClassReminders(now: Date = new Date()): Promise<ClassReminderStats> {
  const until = new Date(now.getTime() + REMIND_WINDOW_MIN * 60_000);
  const rows = await prisma.classBooking.findMany({
    where: {
      status: "BOOKED",
      remindedAt: null,
      slot: { status: "SCHEDULED", startsAt: { gt: now, lte: until } },
    },
    orderBy: [{ slot: { startsAt: "asc" } }],
    take: MAX_PER_RUN,
    select: {
      id: true,
      status: true,
      userId: true,
      slot: {
        select: {
          startsAt: true,
          endsAt: true,
          timezone: true,
          status: true,
          online: true,
          liveUrl: true,
          point: { select: { name: true, city: true } },
          product: { select: { name: true } },
          offer: {
            select: {
              liveUrl: true,
              liveOpensMin: true,
              livePlatform: true,
              livePlatformCustom: true,
              company: { select: { displayName: true } },
            },
          },
        },
      },
    },
  });

  const stats: ClassReminderStats = { due: 0, sent: 0, failed: 0, taken: 0 };
  for (const row of rows) {
    const slot = row.slot;
    if (!reminderDue(slot, slot.offer, now)) continue;
    stats.due += 1;

    const claimed = await prisma.classBooking.updateMany({
      where: { id: row.id, remindedAt: null },
      data: { remindedAt: now },
    });
    if (claimed.count === 0) {
      // Весть уже взял другой прогон — это не сбой.
      stats.taken += 1;
      continue;
    }

    try {
      const person = await prisma.user.findUnique({
        where: { id: row.userId },
        select: { preferredLocale: true },
      });
      const locale = pickLocale(person?.preferredLocale ?? null);
      const when = formatSlotTime(slot, locale);
      const place = slot.online
        ? (livePlatformLabel(slot.offer.livePlatform, slot.offer.livePlatformCustom) ??
          (await rawMessage(locale, "classes.online", {})))
        : [slot.point?.name, slot.point?.city].filter(Boolean).join(" · ") || "—";
      const vars = {
        name: slot.product.name,
        company: slot.offer.company.displayName,
        when: `${when.day} ${when.time} (${slot.timezone})`,
        place,
      };
      const subject = await rawMessage(locale, "notify.classes.reminder.subject", vars);
      const body = await rawMessage(locale, "notify.classes.reminder.body", vars);
      const url = `${SITE_ORIGIN}/${locale}/cabinet/classes`;

      // Ссылка идёт в письмо, только когда окно раскрытия уже открыто: правило одно
      // (`liveAccess`) на кабинет, билет и эту рассылку.
      const access = liveAccess(slot, slot.offer, row, now);
      const lines = [body];
      if (access.state === "open") {
        lines.push(await rawMessage(locale, "notify.classes.reminder.link", { url: access.url }));
      } else if (slot.online) {
        lines.push(
          await rawMessage(locale, "notify.classes.reminder.linkSoon", { min: opensMinutesOf(slot.offer) }),
        );
      }
      lines.push(url);

      await notifyUser({ source: "orders", userId: row.userId, subject, text: lines.join("\n\n"), url });
      stats.sent += 1;
    } catch (e) {
      // Сбой вести занятие не роняет и штамп не снимает: иначе следующий прогон
      // прислал бы второе письмо тому, у кого первое, возможно, дошло (приём AN).
      stats.failed += 1;
      console.error("class_reminder_failed", row.id, e);
    }
  }
  return stats;
}
