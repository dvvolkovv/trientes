/**
 * Вести об оптовом прайсе и торге (ТЗ WPP 18, слайс EQ) — теми же каналами, что заказ
 * поставщику (BI) и приглашение в команду, и **на языке кабинета получателя**
 * (прецедент — письмо сброса пароля). Колокольчика у мерчанта нет (`AdminNotification` —
 * таблица сотрудников платформы). Сбой вести работу не роняет: цена дороже письма о ней.
 */
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import { can, parsePermissions, permissionsFor, type TeamSection } from "@/lib/company-team/permissions";

const SITE_ORIGIN = process.env.SITE_ORIGIN ?? "https://trientes.org";

/**
 * Кому в предприятии писать: тем, кто вправе этим заниматься. Право читается из базы на
 * каждом вызове — снятое перестаёт звать тем же часом (правило AS).
 */
export async function sectionManagers(companyId: string, section: TeamSection): Promise<string[]> {
  const members = await prisma.companyMember.findMany({
    where: { companyId },
    select: { userId: true, role: true, teamRole: { select: { permissions: true } } },
  });
  return members
    .filter((m) =>
      can(
        permissionsFor({
          role: m.role,
          rolePermissions: m.teamRole ? parsePermissions(m.teamRole.permissions) : null,
        }),
        section,
        "EDIT",
      ),
    )
    .map((m) => m.userId);
}

export type WholesaleNotifyKind =
  | "price_changed"
  | "request_opened"
  | "request_round"
  | "request_accepted"
  | "request_rejected";

export async function notifyWholesale(input: {
  kind: WholesaleNotifyKind;
  userIds: readonly string[];
  /** Предприятие, в чьём кабинете откроется паспорт. */
  companyId: string;
  productId: string;
  productName: string;
  /** Имя второй стороны или цена словами — подстановка в текст. */
  extra?: string | null;
}): Promise<void> {
  const targets = [...new Set(input.userIds.filter(Boolean))];
  if (targets.length === 0) return;
  try {
    const users = await prisma.user.findMany({
      where: { id: { in: targets } },
      select: { id: true, preferredLocale: true },
    });
    for (const user of users) {
      const locale = pickLocale(user.preferredLocale);
      const url = `${SITE_ORIGIN}/${locale}/cabinet/companies/${input.companyId}/products/${input.productId}`;
      const vars = { product: input.productName, extra: input.extra ?? "" };
      const subject = await rawMessage(locale, `notify.wholesale.${input.kind}.subject`, vars);
      const body = await rawMessage(locale, `notify.wholesale.${input.kind}.body`, vars);
      await notifyUser({ source: "market",
        userId: user.id,
        subject,
        text: [body, url].filter(Boolean).join("\n\n"),
        url,
      });
    }
  } catch (error) {
    console.error("wholesale_notify_failed", input.kind, input.productId, error);
  }
}
