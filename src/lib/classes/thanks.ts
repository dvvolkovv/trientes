/**
 * Прогон «после занятия» (слайс HQ): благодарность с призывом оценить и весть о поздней
 * похвале.
 *
 * Поводов два, и они разные: благодарность — про занятие, которое человек посетил;
 * весть о похвале — про отметку, поставленную **после** того, как благодарность уже
 * ушла. Поставленная вовремя похвала своей вести не получает: она входит в текст
 * благодарности, а два письма об одном занятии это спам (правила BG, BP, BQ).
 *
 * Штамп ставится **до** отправки условным `updateMany`: два прогона иначе пришлют два
 * письма, а дубль хуже потерянной вести — человек всё равно видит занятие в кабинете
 * (приём напоминаний DZ и одноразовой ссылки сброса пароля).
 */
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import { formatSlotTime } from "@/lib/classes/rules";
import { praiseNoticeDue, thanksDue, THANKS_DELAY_MIN } from "@/lib/classes/praise";

const SITE_ORIGIN = process.env.SITE_ORIGIN ?? "https://trientes.org";

/** Сторож прогона: больше двухсот вестей за четверть часа — не расписание, а авария. */
const MAX_PER_RUN = 200;

export type ClassThanksStats = { thanks: number; praise: number; failed: number; taken: number };

const SELECT = {
  id: true,
  userId: true,
  status: true,
  thanksSentAt: true,
  praisedAt: true,
  praiseNotifiedAt: true,
  praiseNote: true,
  slot: {
    select: {
      startsAt: true,
      endsAt: true,
      timezone: true,
      status: true,
      product: { select: { name: true, slug: true } },
      offer: { select: { company: { select: { displayName: true } } } },
    },
  },
  user: { select: { preferredLocale: true } },
} as const;

export async function runClassThanks(now: Date = new Date()): Promise<ClassThanksStats> {
  const stats: ClassThanksStats = { thanks: 0, praise: 0, failed: 0, taken: 0 };
  const until = new Date(now.getTime() - THANKS_DELAY_MIN * 60_000);

  const thanksRows = await prisma.classBooking.findMany({
    where: {
      status: "ATTENDED",
      thanksSentAt: null,
      slot: { status: { not: "CANCELLED" }, endsAt: { lte: until } },
    },
    orderBy: [{ slot: { endsAt: "asc" } }],
    take: MAX_PER_RUN,
    select: SELECT,
  });

  for (const row of thanksRows) {
    if (!thanksDue(row, now)) continue;
    // Похвала, стоящая к этому мигу, уходит внутри благодарности — поэтому её штамп
    // ставится здесь же, и второй вести по ней не будет.
    const withPraise = row.praisedAt !== null && row.praiseNotifiedAt === null;
    const taken = await prisma.classBooking.updateMany({
      where: { id: row.id, thanksSentAt: null },
      data: {
        thanksSentAt: now,
        ...(withPraise ? { praiseNotifiedAt: now } : {}),
      },
    });
    if (taken.count === 0) {
      stats.taken += 1;
      continue;
    }
    try {
      await sendThanks(row, row.praisedAt !== null);
      stats.thanks += 1;
    } catch (e) {
      stats.failed += 1;
      console.error("class_thanks_failed", row.id, e);
    }
  }

  const praiseRows = await prisma.classBooking.findMany({
    where: {
      praisedAt: { not: null },
      praiseNotifiedAt: null,
      thanksSentAt: { not: null },
    },
    orderBy: [{ praisedAt: "asc" }],
    take: MAX_PER_RUN,
    select: SELECT,
  });

  for (const row of praiseRows) {
    if (!praiseNoticeDue(row)) continue;
    const taken = await prisma.classBooking.updateMany({
      where: { id: row.id, praiseNotifiedAt: null },
      data: { praiseNotifiedAt: now },
    });
    if (taken.count === 0) {
      stats.taken += 1;
      continue;
    }
    try {
      await sendPraise(row);
      stats.praise += 1;
    } catch (e) {
      stats.failed += 1;
      console.error("class_praise_notify_failed", row.id, e);
    }
  }

  return stats;
}

type Row = {
  id: string;
  userId: string;
  praiseNote: string | null;
  slot: {
    startsAt: Date;
    endsAt: Date;
    timezone: string;
    product: { name: string; slug: string };
    offer: { company: { displayName: string } } | null;
  };
  user: { preferredLocale: string | null };
};

async function sendThanks(row: Row, praised: boolean): Promise<void> {
  const locale = pickLocale(row.user.preferredLocale ?? null);
  const when = formatSlotTime(row.slot, locale);
  const vars = {
    name: row.slot.product.name,
    company: row.slot.offer?.company.displayName ?? "",
    when: `${when.day} ${when.time}`,
  };
  const subject = await rawMessage(locale, "notify.classes.thanks.subject", vars);
  const body = await rawMessage(locale, "notify.classes.thanks.body", vars);
  // Ведём туда, где форма отзыва уже стоит (DM, FJ, FY): своей «оцените занятие» не
  // заводим (правило BW о двух дверях).
  const url = `${SITE_ORIGIN}/${locale}/product/${row.slot.product.slug}#reviews`;
  const lines = [body];
  if (praised) lines.push(await praiseLine(locale, row.praiseNote));
  lines.push(url);
  await notifyUser({ source: "orders", userId: row.userId, subject, text: lines.join("\n\n"), url });
}

async function sendPraise(row: Row): Promise<void> {
  const locale = pickLocale(row.user.preferredLocale ?? null);
  const vars = { name: row.slot.product.name, company: row.slot.offer?.company.displayName ?? "" };
  const subject = await rawMessage(locale, "notify.classes.praise.subject", vars);
  const body = await rawMessage(locale, "notify.classes.praise.body", vars);
  const url = `${SITE_ORIGIN}/${locale}/cabinet/classes`;
  // Фраза преподавателя — только если она есть: сам факт похвалы уже сказан телом вести,
  // и повторять его второй строкой значило бы сказать одно дважды (правило CV).
  const lines = [body];
  if (row.praiseNote) lines.push(await praiseLine(locale, row.praiseNote));
  lines.push(url);
  await notifyUser({ source: "orders", userId: row.userId, subject, text: lines.join("\n\n"), url });
}

/**
 * Строка похвалы внутри вести. Без фразы заголовок с двоеточием читался бы как обрыв
 * («Похвала от преподавателя:» и пустота — поймано живым прогоном 20.12.2026), поэтому у
 * похвалы без слов своя законченная фраза.
 */
async function praiseLine(locale: string, note: string | null): Promise<string> {
  if (!note) return rawMessage(locale, "notify.classes.praise.markPlain", {});
  const head = await rawMessage(locale, "notify.classes.praise.mark", {});
  return `${head} ${note}`;
}
