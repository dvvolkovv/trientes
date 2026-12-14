/**
 * Весть «в курсе появился новый урок» (слайс EC; ТЗ — строка «Уведомления»: «новость о
 * новом уроке (видеокурс) — в пределах дневного лимита уведомлений»).
 *
 * Уходит владельцам **живых** доступов каналами `notifyUser` и на языке их кабинета
 * (прецеденты BF, BQ, DD, DZ). Отозванному и истёкшему не пишем: обещание снято, а
 * письмо звало бы туда, куда не пустят.
 *
 * Один раз на урок (штамп `CourseLesson.notifiedAt`, ставится **до** отправки): письмо на
 * каждую правку названия — спам, которым мы портим домен, с которого пишем настоящим
 * заявителям (правила BG, BP, BQ). Сбой вести штамп не снимает (приём AN).
 */
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";

const SITE_ORIGIN = process.env.SITE_ORIGIN ?? "https://trientes.org";

export async function notifyNewLesson(lessonId: string): Promise<{ sent: number }> {
  try {
    // Штамп ставится условным обновлением: два одновременных нажатия иначе разошлют
    // весть дважды (приём `remindedAt` в DZ).
    const taken = await prisma.courseLesson.updateMany({
      where: { id: lessonId, notifiedAt: null },
      data: { notifiedAt: new Date() },
    });
    if (taken.count === 0) return { sent: 0 };

    const lesson = await prisma.courseLesson.findUnique({
      where: { id: lessonId },
      select: { title: true, product: { select: { id: true, name: true, slug: true } } },
    });
    if (!lesson) return { sent: 0 };

    const now = new Date();
    const accesses = await prisma.courseAccess.findMany({
      where: {
        productId: lesson.product.id,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: { userId: true, user: { select: { preferredLocale: true } } },
    });

    let sent = 0;
    for (const a of accesses) {
      const locale = pickLocale(a.user.preferredLocale ?? null);
      const vars = { course: lesson.product.name, lesson: lesson.title };
      const subject = await rawMessage(locale, "notify.courses.newLesson.subject", vars);
      const body = await rawMessage(locale, "notify.courses.newLesson.body", vars);
      const url = `${SITE_ORIGIN}/${locale}/cabinet/courses/${lesson.product.id}`;
      await notifyUser({ source: "orders", userId: a.userId, subject, text: `${body}\n\n${url}`, url });
      sent += 1;
    }
    return { sent };
  } catch (e) {
    console.error("course_new_lesson_notify_failed", e);
    return { sent: 0 };
  }
}
