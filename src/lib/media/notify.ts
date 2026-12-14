/**
 * Весть загрузившему о жалобе на его материал (слайс EK).
 *
 * Язык — **кабинета получателя**, а не страницы заявителя (прецеденты AO, BF, DD).
 * Заявителю жалобы мы не пишем вовсе (дословно AQ: «с жалобщиком переписки нет»): адрес
 * он называет сам, проверить его нечем, а письмо на непроверенный адрес — спам с того
 * домена, которым мы пишем настоящим заявителям (BG, AT).
 *
 * Сбой вести работу не роняет (прецеденты `ensureCase` AN и `logCompanyAction` BE).
 */
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";

const SITE_ORIGIN = process.env.SITE_ORIGIN ?? "https://trientes.org";

export async function notifyMediaClaim(input: {
  kind: "held" | "upheld" | "restored";
  userId: string;
  path: string;
  urlPath?: string;
  /** Причина решения — её человек и прочтёт (у подтверждённой жалобы она обязательна). */
  reason?: string;
}): Promise<void> {
  try {
    const user = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { preferredLocale: true },
    });
    const locale = pickLocale(user?.preferredLocale ?? null);
    const vars = {
      file: input.path.slice(input.path.lastIndexOf("/") + 1),
      reason: input.reason ?? "",
    };
    const subject = await rawMessage(locale, `notify.media.${input.kind}.subject`, vars);
    const body = await rawMessage(locale, `notify.media.${input.kind}.body`, vars);
    const url = input.urlPath ? `${SITE_ORIGIN}/${locale}${input.urlPath}` : undefined;
    await notifyUser({ source: "compliance",
      userId: input.userId,
      subject,
      text: url ? [body, url].join("\n\n") : body,
      url,
    });
  } catch (error) {
    console.error("media_claim_notify_failed", input.userId, input.kind, error);
  }
}
