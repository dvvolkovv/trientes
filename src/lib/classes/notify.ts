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
import { pickLocale } from "@/lib/locales";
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
      await notifyUser({ userId: person.id, subject, text: [body, url].join("\n\n"), url });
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
    await notifyUser({ userId: input.userId, subject, text: [body, url].join("\n\n"), url });
  } catch (e) {
    console.error("class_assign_notify_failed", e);
  }
}
