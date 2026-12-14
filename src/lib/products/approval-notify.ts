/**
 * Вести о согласовании блоков (слайс EE). Адресат здесь **названный человек**, а не
 * владельцы предприятия, как у `notifyPassportEvent`: подпись поручена лично, и звать к
 * ней всю смену значило бы писать тем, кто решить не вправе (разбор BQ о звонке по
 * нитке). Язык — кабинета получателя (прецеденты BF, BQ, DD); сбой вести работу не
 * роняет (приёмы AN и BE).
 */
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";

const SITE_ORIGIN = process.env.SITE_ORIGIN ?? "https://trientes.org";

export type BlockNotifyKind = "queued" | "approved" | "changes_requested" | "locked";

export async function notifyBlockApproval(input: {
  kind: BlockNotifyKind;
  userIds: readonly string[];
  productId: string;
  productName: string;
  blockLabelKey: string;
  companyId: string;
  comment?: string | null;
  excludeUserId?: string | null;
}): Promise<void> {
  const targets = [...new Set(input.userIds)].filter((id) => id && id !== input.excludeUserId);
  if (targets.length === 0) return;
  try {
    const users = await prisma.user.findMany({
      where: { id: { in: targets } },
      select: { id: true, preferredLocale: true },
    });
    for (const user of users) {
      const locale = pickLocale(user.preferredLocale ?? null);
      const url = `${SITE_ORIGIN}/${locale}/cabinet/companies/${input.companyId}/products/${input.productId}/approval`;
      const block = await rawMessage(locale, input.blockLabelKey, {});
      const vars = { name: input.productName, block, comment: input.comment ?? "" };
      const subject = await rawMessage(locale, `notify.blockApproval.${input.kind}.subject`, vars);
      const body = await rawMessage(locale, `notify.blockApproval.${input.kind}.body`, vars);
      await notifyUser({ source: "market", userId: user.id, subject, text: [body, url].join("\n\n"), url });
    }
  } catch (error) {
    console.error("block_approval_notify_failed", input.productId, input.kind, error);
  }
}
