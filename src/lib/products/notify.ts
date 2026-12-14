/**
 * Уведомления по паспорту товара (ТЗ WPP 9.1: «после публикации создатель получает
 * уведомление с номером паспорта, а далее — когда к паспорту подключается новый продавец,
 * приходит предложение правки или бренд запрашивает передачу владения»), слайс DH.
 *
 * Каналы те же, что у приглашения в команду (`notifyUser`), язык — **кабинета
 * получателя**, а не страницы автора (прецеденты BF, BQ, DD). Колокольчика в кабинете
 * мерчанта нет: `AdminNotification` — таблица сотрудников платформы.
 *
 * Сбой уведомления работу не роняет (прецеденты `ensureCase` AN и `logCompanyAction` BE):
 * паспорт дороже письма о нём.
 */
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";

const SITE_ORIGIN = process.env.SITE_ORIGIN ?? "https://trientes.org";

export type PassportNotifyKind =
  | "published"
  | "seller_joined"
  | "revision_proposed"
  | "claim_requested"
  /**
   * Разрешение производителя на продажу (слайс EF, ТЗ WPP 9.2). Первые четыре вида пишут
   * стюарду паспорта, эти три — **продавцу**: решение по его заявке касается его витрины.
   * Адресат определяется тем, какой `companyId` передан, а не видом вести.
   */
  | "access_requested"
  | "access_approved"
  | "access_rejected"
  | "access_revoked"
  /**
   * Жёсткий фильтр по странам (слайс EG, ТЗ WPP 9.3): предложение продавца погасло или
   * снова продаётся. Пишется **продавцу** и только на смену состояния: весть на каждый
   * прогон пересчёта была бы спамом (правила BG и BP).
   */
  | "export_hold"
  | "export_hold_lifted"
  /**
   * Лицензия на ограниченную группу (слайс EH, ТЗ WPP 12.4): предложение погасло, пока у
   * продавца нет опубликованной лицензии, или снова продаётся. Пишется **продавцу** и
   * только на смену состояния.
   */
  | "license_hold"
  | "license_hold_lifted"
  /**
   * Жалоба на паспорт (слайс EH, ТЗ WPP 12.4: «автор получает уведомление и может
   * ответить»). Пишется стюарду **один раз на дело**, а не на каждую жалобу, и ведёт в
   * нитку дела, где ответ уже построен (AO).
   */
  | "reported"
  /**
   * Владение передано по доказанному домену (слайс FC, ТЗ WPP 13А.3). Пишется тому,
   * кто паспорт набрал: правило BB отдаёт его в правку любому залистованному
   * предприятию, и набравший обязан узнать, что у карточки появился хозяин.
   */
  | "owner_assigned"
  /**
   * Подтверждения экспертов (слайс FD, ТЗ WPP 5 и 6). Просьба пишется **эксперту**,
   * остальные три — стюарду: решение по его просьбе касается его паспорта. Адресат
   * определяется тем, какой `companyId` передан, а не видом вести.
   */
  | "attestation_requested"
  | "attestation_issued"
  | "attestation_declined"
  | "attestation_revoked";

/**
 * Стюард паспорта — тот, кто за него отвечает: хозяин-производитель, если он пришёл и
 * забрал паспорт, иначе завёдшее предприятие. Писать обоим незачем: до передачи владения
 * хозяина нет вовсе, после — создатель уже не решает ни правок, ни заявок.
 */
export function stewardCompanyId(product: {
  ownerCompanyId: string | null;
  createdByCompanyId: string | null;
}): string | null {
  return product.ownerCompanyId ?? product.createdByCompanyId;
}

export async function notifyPassportEvent(input: {
  kind: PassportNotifyKind;
  companyId: string | null;
  productId: string;
  productName: string;
  /** Номер паспорта — его адрес: идентификатора из контракта у нас нет (решение DH). */
  number: string;
  /** Кто это сделал, словами: другое предприятие или наш же сотрудник. */
  actor?: string | null;
  /** Автору своего действия не пишем — его id сюда и передаётся. */
  excludeUserId?: string | null;
  /**
   * Куда вести вместо кабинетной страницы паспорта: у вести о жалобе (EH) ответ живёт в
   * нитке дела, и ссылка в кабинет означала бы «мы вам написали, ищите сами».
   * Путь без языка — язык подставляется кабинетом получателя.
   */
  urlPath?: string;
}): Promise<void> {
  if (!input.companyId) return;
  try {
    // Владельцам предприятия: у мерчанта нет роли «ответственный за паспорта», а право
    // `products` живёт в наборе прав роли — владелец носит его всегда.
    const owners = await prisma.companyMember.findMany({
      where: { companyId: input.companyId, role: "OWNER" },
      select: { userId: true, user: { select: { preferredLocale: true } } },
    });
    const targets = owners.filter((m) => m.userId !== input.excludeUserId);
    if (targets.length === 0) return;
    for (const member of targets) {
      const locale = pickLocale(member.user?.preferredLocale ?? null);
      const url = input.urlPath
        ? `${SITE_ORIGIN}/${locale}${input.urlPath}`
        : `${SITE_ORIGIN}/${locale}/cabinet/companies/${input.companyId}/products/${input.productId}`;
      const vars = { name: input.productName, number: input.number, actor: input.actor ?? "" };
      const subject = await rawMessage(locale, `notify.passport.${input.kind}.subject`, vars);
      const body = await rawMessage(locale, `notify.passport.${input.kind}.body`, vars);
      await notifyUser({ source: "market", userId: member.userId, subject, text: [body, url].join("\n\n"), url });
    }
  } catch (error) {
    console.error("passport_notify_failed", input.productId, input.kind, error);
  }
}
