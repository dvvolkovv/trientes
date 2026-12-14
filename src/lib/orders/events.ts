/**
 * Карточки шагов заказа в разговоре (слайс DE, ТЗ: «ключевые документы приходят
 * в чат карточками»).
 *
 * Второго мессенджера нет: нитка «человек ↔ специалист» (DB) одна на пару и уже
 * неизменяема, поэтому она же служит заказу журналом — приём AQ («состояние
 * лестницы читается из журнала дела, а не из новых колонок»). Своей таблицы
 * журнала у заказа нет.
 *
 * Нитка одна, а заказов бывает несколько — поэтому карточка несёт номер заказа.
 */

import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import type { OrderEvent, OrderSide } from "@/lib/orders/rules";

const SITE_ORIGIN = process.env.SITE_ORIGIN ?? "https://trientes.org";

/**
 * Карточка в нитке плюс весть второй стороне. Текст карточки не хранится: у
 * сообщения стоит `orderEvent`, а слова подставляет страница на своём языке —
 * иначе шаг, записанный на языке автора, читался бы чужим (прецедент языка
 * заготовок в AO).
 */
export async function postOrderEvent(input: {
  orderId: string;
  threadId: string;
  number: number;
  /** Чья рука двинула шаг: от неё зависит, кому уходит весть. */
  side: OrderSide;
  actorUserId: string;
  otherUserId: string;
  event: OrderEvent;
}): Promise<void> {
  const now = new Date();
  try {
    await prisma.$transaction([
      prisma.specialistMessage.create({
        data: {
          threadId: input.threadId,
          side: input.side,
          authorUserId: input.actorUserId,
          body: "",
          orderId: input.orderId,
          orderEvent: input.event,
        },
      }),
      prisma.specialistThread.update({
        where: { id: input.threadId },
        data:
          input.side === "SPECIALIST"
            ? { lastMessageAt: now, specialistReadAt: now }
            : { lastMessageAt: now, customerReadAt: now },
      }),
    ]);
  } catch (error) {
    // Сбой карточки сам шаг не роняет (прецеденты `ensureCase` AN и
    // `logCompanyAction` BE): подписанный акт дороже строки о нём.
    console.error("order_event_card_failed", input.orderId, input.event, error);
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: input.otherUserId },
      select: { id: true, preferredLocale: true },
    });
    if (!user) return;
    const locale = pickLocale(user.preferredLocale);
    const url = `${SITE_ORIGIN}/${locale}/cabinet/orders/${input.orderId}`;
    // Слова шага берутся из того же словаря, что показывает экран: вторая
    // формулировка того же события читалась бы как другое событие.
    const what = await rawMessage(locale, `serviceOrder.event.${input.event}`, {});
    const vars = { number: String(input.number), what };
    const subject = await rawMessage(locale, "notify.serviceOrder.subject", vars);
    const body = await rawMessage(locale, "notify.serviceOrder.body", vars);
    await notifyUser({ source: "orders", userId: user.id, subject, text: [body, url].join("\n\n"), url });
  } catch (error) {
    console.error("order_event_notify_failed", input.orderId, input.event, error);
  }
}
