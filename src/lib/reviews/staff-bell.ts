/**
 * Звонок сотрудникам платформы о жалобе продавца на отзыв (слайс DM, § 2.6).
 *
 * Дела под это не заводим: правило AT — не затаскиваем в слой дел то, чего не было ни
 * разу живьём, а решение тут одно (скрыть или нет) и переписки с жалобщиком нет.
 * Поэтому звонок привязан не к делу, а к самому отзыву (`subjectId`) — то же поле, что
 * слайс AS завёл для пересмотра доступа сотрудника.
 */
import { prisma } from "@/lib/prisma";
import { raiseAndNotify } from "@/lib/cases/admin-notify";

export async function raiseStaffBell(input: {
  reviewId: string;
  productName: string;
  reason: string;
}): Promise<void> {
  try {
    const staff = await prisma.user.findMany({
      where: {
        OR: [
          { role: { in: ["OWNER", "ADMIN"] } },
          {
            role: "STAFF",
            staffMember: { is: { revokedAt: null } },
            staffGrants: { some: { queue: "products" } },
          },
        ],
      },
      select: { id: true },
    });
    for (const s of staff) {
      await raiseAndNotify({
        userId: s.id,
        subjectId: input.reviewId,
        kind: "REVIEW_REPORTED",
        title: `A seller reports a review on ${input.productName}: ${input.reason}`,
      });
    }
  } catch (error) {
    console.error("review_report_bell_failed", input.reviewId, error);
  }
}
