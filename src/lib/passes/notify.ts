/**
 * Письмо с кодом активации (слайс DJ).
 *
 * Уходит **на адрес**, а не пользователю: покупатель абонемента может не иметь у нас
 * учётной записи вовсе — он только что заплатил на стойке. Поэтому `sendEmail`, а не
 * `notifyUser` (тот пишет записи и её каналам).
 *
 * Язык — **кабинета получателя**, если адрес нашёлся среди учётных записей (прецедент
 * письма сброса пароля: человек мог открыть сайт на чужом языке с чужого устройства);
 * не нашёлся — язык страницы, с которой выпустили.
 *
 * Сбой письма выпуск не роняет: абонемент уже оплачен и уже существует, а код продавец
 * увидит в кабинете и назовёт голосом (приём `ensureCase` в AN, `logCompanyAction` в BE).
 */
import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale, intlLocale } from "@/lib/locales";
import { passActivateUrl } from "@/lib/passes/code";

export async function notifyPassIssued(input: {
  email: string;
  locale: string;
  code: string;
  companyName: string;
  productName: string;
  /** «10 посещений» или «безлимит», уже словами на языке письма — считает вызывающий. */
  terms: string;
  activationExpiresAt: Date;
}): Promise<{ ok: boolean; reason?: string }> {
  try {
    const person = await prisma.user.findFirst({
      where: { email: input.email },
      select: { id: true, preferredLocale: true },
    });
    const locale = person ? pickLocale(person.preferredLocale ?? null) : pickLocale(input.locale);
    const until = new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeZone: "UTC" }).format(
      input.activationExpiresAt,
    );
    const vars = {
      company: input.companyName,
      name: input.productName,
      code: input.code,
      terms: input.terms,
      until,
      url: passActivateUrl(locale, input.code),
    };
    const subject = await rawMessage(locale, "notify.passes.issued.subject", vars);
    const body = await rawMessage(locale, "notify.passes.issued.body", vars);
    const text = [body, vars.url].join("\n\n");
    const sent = await sendEmail({ to: input.email, subject, text });
    // Та же запись у нас есть — продублируем её каналами: человек мог привязать Telegram,
    // а письмо уйти в спам. Автору своего действия мы не пишем, но покупатель не автор.
    if (person) {
      await notifyUser({ source: "orders", userId: person.id, subject, text, url: vars.url });
    }
    return sent;
  } catch (e) {
    console.error("pass_issue_email_failed", e);
    return { ok: false, reason: "exception" };
  }
}

/**
 * Весть владельцу: по его абонементу списано посещение, остаток назван в тексте.
 *
 * Остаток приходит **числом** (или `null` у безлимита), а словом его называет этот модуль
 * на языке получателя: вызывающий языка получателя не знает, и считать за него строку
 * значило бы написать человеку по-чужому.
 */
export async function notifyPassVisit(input: {
  holderUserId: string;
  companyName: string;
  productName: string;
  left: number | null;
  passId: string;
}): Promise<void> {
  try {
    const person = await prisma.user.findUnique({
      where: { id: input.holderUserId },
      select: { preferredLocale: true },
    });
    const locale = pickLocale(person?.preferredLocale ?? null);
    const left =
      input.left === null
        ? await rawMessage(locale, "notify.passes.terms.unlimited", {})
        : String(input.left);
    const vars = { company: input.companyName, name: input.productName, left };
    const subject = await rawMessage(locale, "notify.passes.visit.subject", vars);
    const body = await rawMessage(locale, "notify.passes.visit.body", vars);
    const origin = (process.env.SITE_ORIGIN ?? "https://trientes.org").replace(/\/+$/, "");
    const url = `${origin}/${locale}/cabinet/passes/${input.passId}`;
    await notifyUser({ source: "orders", userId: input.holderUserId, subject, text: [body, url].join("\n\n"), url });
  } catch (e) {
    console.error("pass_visit_notify_failed", e);
  }
}
