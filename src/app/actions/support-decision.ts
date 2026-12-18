"use server";

import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";

/**
 * Закрытие обращения в поддержку (слайс GY).
 *
 * Зовётся только из `applyDecision` — второй двери к тому же состоянию не заводим
 * (правило BW). «Решено» и «закрыто без решения» различаются словами, а не двумя
 * механизмами: обращение либо закрыто, либо открыто.
 *
 * **Автору всегда пишем.** Решение дела заявителю не пишет ни по одному типу, и для
 * заявки это верно (объект сам меняется на витрине), а у обращения закрытие и есть весь
 * ответ: человек обязан узнать его от нас, а не из пустой очереди.
 */
export async function settleSupportTicket(input: {
  ticketId: string;
  resolved: boolean;
  reason: string;
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  const ticket = await prisma.supportTicket.findUnique({
    where: { id: input.ticketId },
    select: { id: true, userId: true, locale: true, closedAt: true },
  });
  if (!ticket) return { ok: false, reason: "not_found" };
  if (ticket.closedAt) return { ok: false, reason: "not_pending" };

  const now = new Date();
  await prisma.supportTicket.update({
    where: { id: ticket.id },
    data: {
      closedAt: now,
      resolvedAt: input.resolved ? now : null,
      closedReason: input.reason.trim() || null,
    },
  });

  if (ticket.userId) {
    // Язык кабинета автора на момент обращения: отвечать ему нужно на его языке
    // (прецедент письма сброса пароля).
    const locale = pickLocale(ticket.locale);
    const kind = input.resolved ? "resolved" : "closed";
    const reason = input.reason.trim();
    try {
      const subject = await rawMessage(locale, `notify.support.${kind}.subject`);
      const text = reason
        ? await rawMessage(locale, `notify.support.${kind}.bodyWithReason`, { reason })
        : await rawMessage(locale, `notify.support.${kind}.body`);
      await notifyUser({
        userId: ticket.userId,
        source: "platform",
        subject,
        text,
        url: `/${locale}/cabinet/support`,
      });
    } catch (err) {
      // Сбой вести закрытие не роняет: обращение уже закрыто, и повторная попытка
      // завела бы второе закрытие (прецеденты `ensureCase` AN, `logCompanyAction` BE).
      console.error("support notify failed", ticket.id, err);
    }
  }

  return { ok: true };
}
