/**
 * Что делает платформа с паспортом, которому отметили **запрещённую** группу (ТЗ WPP 12.4),
 * слайс EH.
 *
 * Отход от правила AR («снимает только человек») и DV («торговлю гасит только живой отзыв
 * партии»), и он сознательный: автор сам сообщил, что товар запрещён, и оставить его на
 * витрине значило бы торговать запрещённым по собственному признанию продавца. Вернуть
 * паспорт может только модератор, как любой снятый надзором.
 */
import { prisma } from "@/lib/prisma";
import { bannedAmong } from "@/lib/products/restrictions";
import { cascadeSupervision } from "@/lib/products/variant-sync";
import { logAdminAction } from "@/lib/admin/audit";
import { raiseAndNotify } from "@/lib/cases/admin-notify";

const STAFF_TAKE = 20;

export const BANNED_SUSPEND_REASON = "restricted_banned";

/**
 * Снять опубликованный паспорт, если у него появилась запрещённая группа. Черновик не
 * трогаем вовсе: снаружи его нет, а публикацию держит калитка `publishProduct`.
 */
export async function enforceBannedRestriction(input: {
  product: { id: string; name: string; slug: string; parentId: string | null; publishedAt: Date | null; suspendedAt: Date | null };
  restrictions: readonly string[];
  actorUserId: string;
}): Promise<{ suspended: boolean; keys: string[] }> {
  const keys = bannedAmong(input.restrictions);
  if (keys.length === 0) return { suspended: false, keys: [] };
  if (!input.product.publishedAt || input.product.suspendedAt) return { suspended: false, keys };

  const data = {
    suspendedAt: new Date(),
    // Причина — фраза, а не код: её читает модератор на экране паспорта (правило
    // журнала «строка должна читаться рассказом»). По-английски, как все служебные
    // тексты сотруднику (прецедент AO).
    suspendReason: `Seller marked a banned group: ${keys.join(", ")}`.slice(0, 500),
    suspendedById: input.actorUserId,
  };
  await prisma.product.update({ where: { id: input.product.id }, data });
  // Снятие модели снимает и варианты: одно решение, а не тринадцать (приём DT).
  const variants = input.product.parentId ? 0 : await cascadeSupervision(input.product.id, data);

  await logAdminAction({
    actorId: input.actorUserId,
    action: "SUSPEND_PRODUCT",
    targetType: "Product",
    targetId: input.product.id,
    details: { reason: BANNED_SUSPEND_REASON, keys, variants, bySeller: true },
  }).catch((error) => {
    // Сбой записи аудита снятие не отменяет: паспорт уже убран с витрины, а это важнее.
    console.error("[restrictions] audit failed:", error);
  });

  try {
    const staff = await prisma.user.findMany({
      where: { role: { in: ["ADMIN", "OWNER", "STAFF"] } },
      select: { id: true },
      take: STAFF_TAKE,
    });
    for (const s of staff) {
      await raiseAndNotify({
        userId: s.id,
        kind: "PASSPORT_AI_REVIEW",
        subjectId: input.product.id,
        title: input.product.name.slice(0, 200),
        body: `Seller marked a banned group (${keys.join(", ")}) — passport taken off the catalogue`,
        url: `/en/product/${input.product.slug}`,
      });
    }
  } catch (error) {
    console.error("[restrictions] staff notify failed:", error);
  }

  return { suspended: true, keys };
}
