/**
 * Письмо с кодом сертификата (слайс IU) — тот же путь, что письмо абонемента DJ: на
 * адрес, а не пользователю (получатель подарка может не иметь у нас записи), на языке
 * кабинета, если адрес нашёлся, иначе на языке страницы. Сбой письма выпуск не роняет:
 * код виден продавцу один раз, и он назовёт его голосом.
 */
import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale, intlLocale } from "@/lib/locales";
import { certificateAddUrl } from "@/lib/certificates/code";

export async function notifyCertificateIssued(input: {
  email: string;
  locale: string;
  code: string;
  companyName: string;
  amount: number;
  currency: string;
  expiresAt: Date;
}): Promise<{ ok: boolean }> {
  try {
    const person = await prisma.user.findFirst({
      where: { email: input.email },
      select: { id: true, preferredLocale: true },
    });
    const locale = person ? pickLocale(person.preferredLocale ?? null) : pickLocale(input.locale);
    const loc = intlLocale(locale);
    const vars = {
      company: input.companyName,
      amount: new Intl.NumberFormat(loc, { style: "currency", currency: input.currency }).format(input.amount),
      code: input.code,
      until: new Intl.DateTimeFormat(loc, { dateStyle: "medium", timeZone: "UTC" }).format(input.expiresAt),
      url: certificateAddUrl(locale, input.code),
    };
    const subject = await rawMessage(locale, "notify.certificates.issued.subject", vars);
    const body = await rawMessage(locale, "notify.certificates.issued.body", vars);
    const text = [body, vars.url].join("\n\n");
    const sent = await sendEmail({ to: input.email, subject, text });
    if (person) await notifyUser({ source: "orders", userId: person.id, subject, text, url: vars.url });
    return { ok: sent.ok };
  } catch (e) {
    console.error("certificate_issue_email_failed", e);
    return { ok: false };
  }
}
