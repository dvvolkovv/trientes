/**
 * Вести по расписанию занятий (слайс DI).
 *
 * Пишем ровно двум поводам, и оба — чужие планы, а не наша строка в базе:
 * **слот отменён** (каждому записавшемуся) и **вам назначены занятия** (инструктору,
 * одним письмом на серию, а не по письму на слот — шестнадцать вестей об одном
 * расписании это спам, правило BG/BP).
 *
 * Записавшемуся при самой записи не пишем: он смотрит на экран, где всё и сказано
 * (правило BF/BQ «автору своего действия не пишем»).
 *
 * Язык — **кабинета получателя** (прецеденты письма сброса пароля, BF, BQ, DD). Сбой
 * вести работу не роняет: запись человека дороже письма о ней (приём `ensureCase` AN).
 */
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale, intlLocale } from "@/lib/locales";
import { formatSlotTime } from "@/lib/classes/rules";

const SITE_ORIGIN = process.env.SITE_ORIGIN ?? "https://trientes.org";

export async function notifySlotCancelled(input: {
  userIds: readonly string[];
  productName: string;
  companyName: string;
  slot: { startsAt: Date; endsAt: Date; timezone: string };
  reason: string;
}): Promise<void> {
  if (input.userIds.length === 0) return;
  try {
    const people = await prisma.user.findMany({
      where: { id: { in: [...input.userIds] } },
      select: { id: true, preferredLocale: true },
    });
    for (const person of people) {
      const locale = pickLocale(person.preferredLocale ?? null);
      const when = formatSlotTime(input.slot, locale);
      const vars = {
        name: input.productName,
        company: input.companyName,
        when: `${when.day} ${when.time} (${input.slot.timezone})`,
        reason: input.reason,
      };
      const subject = await rawMessage(locale, "notify.classes.cancelled.subject", vars);
      const body = await rawMessage(locale, "notify.classes.cancelled.body", vars);
      const url = `${SITE_ORIGIN}/${locale}/cabinet/classes`;
      await notifyUser({ source: "orders", userId: person.id, subject, text: [body, url].join("\n\n"), url });
    }
  } catch (e) {
    console.error("class_cancel_notify_failed", e);
  }
}

export async function notifyInstructorAssigned(input: {
  userId: string;
  companyId: string;
  companyName: string;
  productName: string;
  count: number;
  firstSlot: { startsAt: Date; endsAt: Date; timezone: string };
}): Promise<void> {
  try {
    const person = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { preferredLocale: true },
    });
    const locale = pickLocale(person?.preferredLocale ?? null);
    const when = formatSlotTime(input.firstSlot, locale);
    const vars = {
      name: input.productName,
      company: input.companyName,
      count: input.count,
      when: `${when.day} ${when.time} (${input.firstSlot.timezone})`,
    };
    const subject = await rawMessage(locale, "notify.classes.assigned.subject", vars);
    const body = await rawMessage(locale, "notify.classes.assigned.body", vars);
    const url = `${SITE_ORIGIN}/${locale}/cabinet/companies/${input.companyId}/classes`;
    await notifyUser({ source: "work", companyId: input.companyId, userId: input.userId, subject, text: [body, url].join("\n\n"), url });
  } catch (e) {
    console.error("class_assign_notify_failed", e);
  }
}

/**
 * Снятие занятий **за период** (слайс EA): одна весть на человека, а не весть на занятие.
 * Пачка из восьми занятий у пяти записавшихся — сорок писем об одном решении студии, и
 * правило BG/BP/BQ («шестнадцать вестей об одном расписании это спам») тут нарушается
 * грубее всего.
 */
export async function notifySlotsCancelledBatch(input: {
  /** Сколько занятий снято у каждого человека. */
  perUser: ReadonlyMap<string, number>;
  productName: string;
  companyName: string;
  from: string;
  to: string;
  reason: string;
}): Promise<void> {
  if (input.perUser.size === 0) return;
  try {
    const people = await prisma.user.findMany({
      where: { id: { in: [...input.perUser.keys()] } },
      select: { id: true, preferredLocale: true },
    });
    for (const person of people) {
      const locale = pickLocale(person.preferredLocale ?? null);
      const vars = {
        name: input.productName,
        company: input.companyName,
        count: input.perUser.get(person.id) ?? 0,
        from: input.from,
        to: input.to,
        reason: input.reason,
      };
      const subject = await rawMessage(locale, "notify.classes.cancelledBatch.subject", vars);
      const body = await rawMessage(locale, "notify.classes.cancelledBatch.body", vars);
      const url = `${SITE_ORIGIN}/${locale}/cabinet/classes`;
      await notifyUser({ source: "orders", userId: person.id, subject, text: [body, url].join("\n\n"), url });
    }
  } catch (e) {
    console.error("class_cancel_batch_notify_failed", e);
  }
}

/**
 * Место освободилось и обещано **этому** человеку (слайс EA). Весть несёт срок удержания:
 * обещание без срока читается как «место ваше навсегда», а оно уйдёт следующему.
 */
export async function notifyWaitlistOffer(input: {
  userId: string;
  productName: string;
  companyName: string;
  slot: { startsAt: Date; endsAt: Date; timezone: string };
  holdUntil: Date;
}): Promise<void> {
  try {
    const person = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { preferredLocale: true },
    });
    const locale = pickLocale(person?.preferredLocale ?? null);
    const when = formatSlotTime(input.slot, locale);
    const until = new Intl.DateTimeFormat(intlLocale(locale), {
      timeZone: input.slot.timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(input.holdUntil);
    const vars = {
      name: input.productName,
      company: input.companyName,
      when: `${when.day} ${when.time} (${input.slot.timezone})`,
      until: `${until} (${input.slot.timezone})`,
    };
    const subject = await rawMessage(locale, "notify.classes.waitlistOffer.subject", vars);
    const body = await rawMessage(locale, "notify.classes.waitlistOffer.body", vars);
    const url = `${SITE_ORIGIN}/${locale}/cabinet/classes`;
    await notifyUser({ source: "orders", userId: input.userId, subject, text: [body, url].join("\n\n"), url });
  } catch (e) {
    console.error("class_waitlist_offer_notify_failed", e);
  }
}

/**
 * Занятие снято, а человек стоял **в очереди** (слайс EA). Своими словами, а не вестью
 * об отменённой записи: записи у него не было, и подменять одно другим нельзя (прецедент
 * AO «заявителю статус пишется другими словами»).
 */
export async function notifyWaitlistCancelled(input: {
  userIds: readonly string[];
  productName: string;
  companyName: string;
  slot: { startsAt: Date; endsAt: Date; timezone: string };
  reason: string;
}): Promise<void> {
  if (input.userIds.length === 0) return;
  try {
    const people = await prisma.user.findMany({
      where: { id: { in: [...input.userIds] } },
      select: { id: true, preferredLocale: true },
    });
    for (const person of people) {
      const locale = pickLocale(person.preferredLocale ?? null);
      const when = formatSlotTime(input.slot, locale);
      const vars = {
        name: input.productName,
        company: input.companyName,
        when: `${when.day} ${when.time} (${input.slot.timezone})`,
        reason: input.reason,
      };
      const subject = await rawMessage(locale, "notify.classes.waitlistCancelled.subject", vars);
      const body = await rawMessage(locale, "notify.classes.waitlistCancelled.body", vars);
      const url = `${SITE_ORIGIN}/${locale}/cabinet/classes`;
      await notifyUser({ source: "orders", userId: person.id, subject, text: [body, url].join("\n\n"), url });
    }
  } catch (e) {
    console.error("class_waitlist_cancel_notify_failed", e);
  }
}

/**
 * Студия просит у ученика телефон и почту (слайс GZ).
 *
 * Источник `messages`: это обращение студии к человеку, а не срочное дело о его деньгах
 * — срочные источники не глушатся тихими часами (GH), и просьба о контактах к ним не
 * относится.
 */
export async function notifyContactsRequested(input: {
  userId: string;
  companyName: string;
}): Promise<void> {
  try {
    const person = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { preferredLocale: true },
    });
    const locale = pickLocale(person?.preferredLocale ?? null);
    const vars = { company: input.companyName };
    const subject = await rawMessage(locale, "notify.classes.contactsAsked.subject", vars);
    const body = await rawMessage(locale, "notify.classes.contactsAsked.body", vars);
    const url = `${SITE_ORIGIN}/${locale}/cabinet/classes`;
    await notifyUser({ source: "messages", userId: input.userId, subject, text: [body, url].join("\n\n"), url });
  } catch (e) {
    console.error("contacts_request_notify_failed", e);
  }
}

/**
 * Напоминание о занятии, посланное **рукой** из рабочего листа (слайс GZ). Источник тот
 * же, что у автоматического (DZ): для человека это одно и то же — весть о его занятии.
 */
export async function notifyManualReminder(input: {
  userIds: readonly string[];
  productName: string;
  companyName: string;
  slot: { startsAt: Date; endsAt: Date; timezone: string };
}): Promise<void> {
  if (input.userIds.length === 0) return;
  try {
    const people = await prisma.user.findMany({
      where: { id: { in: [...input.userIds] } },
      select: { id: true, preferredLocale: true },
    });
    for (const person of people) {
      const locale = pickLocale(person.preferredLocale ?? null);
      const when = formatSlotTime(input.slot, locale);
      const vars = {
        name: input.productName,
        company: input.companyName,
        when: `${when.day} ${when.time} (${input.slot.timezone})`,
      };
      const subject = await rawMessage(locale, "notify.classes.remindManual.subject", vars);
      const body = await rawMessage(locale, "notify.classes.remindManual.body", vars);
      const url = `${SITE_ORIGIN}/${locale}/cabinet/classes`;
      await notifyUser({ source: "orders", userId: person.id, subject, text: [body, url].join("\n\n"), url });
    }
  } catch (e) {
    console.error("manual_reminder_notify_failed", e);
  }
}
