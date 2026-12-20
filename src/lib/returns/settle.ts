/**
 * Решение спора о возврате (слайс HN).
 *
 * «Подтвердить возврат» зовёт **ту же дверь**, что касса и ответ продавца
 * (`cancelSaleCore`, правило BI), но без калитки предприятия: решает платформа, и автора
 * среди людей предприятия у этой отмены нет вовсе (приём задачи без автора в CO).
 * «Оставить отказ продавца» ничего не меняет в чеке и только закрывает спор.
 *
 * Денег платформа не возвращает тоже: их платит эквайринг. На экранах обеих сторон это
 * сказано словами (правило BN) — решение значит «возврат признан обоснованным», а не
 * «деньги отправлены».
 */
import { prisma } from "@/lib/prisma";
import { cancelSaleCore } from "@/lib/sales/cancel";
import { notifyInUserLocale } from "@/lib/notify-user-locale";
import { returnState } from "./rules";

export type SettleResult = { ok: true } | { ok: false; reason: string };

export async function settleReturnDispute(input: {
  requestId: string;
  /** `true` — возврат подтверждён (чек отменяется), `false` — отказ продавца оставлен. */
  confirmed: boolean;
  reason: string;
}): Promise<SettleResult> {
  const row = await prisma.returnRequest.findUnique({
    where: { id: input.requestId },
    select: {
      id: true,
      saleId: true,
      companyId: true,
      buyerUserId: true,
      respondBy: true,
      decision: true,
      decidedAt: true,
      disputeOpenedAt: true,
      disputeOutcome: true,
      sale: { select: { number: true, status: true } },
    },
  });
  if (!row) return { ok: false, reason: "not_found" };
  // Спор ещё не открыт или уже решён — дело должно уйти из очереди, а не висеть вечно
  // (`isAlreadySettled` читает именно `not_pending`).
  const state = returnState(row, new Date());
  if (state !== "dispute") return { ok: false, reason: "not_pending" };

  const note = (input.reason ?? "").trim();

  // Исход занимается **первым**, и только потом отменяется чек — тот же порядок, что у
  // ответа продавца: два одновременных решения иначе могли бы оставить отменённый чек с
  // исходом «отказ оставлен в силе». Сорвавшаяся отмена исход снимает обратно.
  const claimed = await prisma.returnRequest.updateMany({
    where: { id: row.id, disputeOutcome: null },
    data: {
      disputeOutcome: input.confirmed ? "RETURNED" : "KEPT",
      disputeNote: note || null,
      disputeDecidedAt: new Date(),
    },
  });
  if (claimed.count === 0) return { ok: false, reason: "not_pending" };

  if (input.confirmed && row.sale.status === "COMPLETED") {
    const cancelled = await cancelSaleCore({
      saleId: row.saleId,
      companyId: row.companyId,
      reason: note || `dispute #${row.sale.number}`,
      actorUserId: null,
      // Решение платформы — не «продавец принял возврат»: слова журнала обязаны
      // называть того, кто решил (правило AI).
      action: "RETURN_DISPUTE_SETTLED",
    });
    // Чек, отменённый кем-то раньше, решению не мешает: возврат уже состоялся.
    if (!cancelled.ok && cancelled.reason !== "already_cancelled") {
      await prisma.returnRequest.updateMany({
        where: { id: row.id, disputeOutcome: "RETURNED" },
        data: { disputeOutcome: null, disputeNote: null, disputeDecidedAt: null },
      });
      return { ok: false, reason: cancelled.reason };
    }
  }

  if (row.buyerUserId) {
    await notifyInUserLocale({
      userId: row.buyerUserId,
      source: "orders",
      key: `notify.returns.dispute.${input.confirmed ? "returned" : "kept"}`,
      vars: { number: row.sale.number },
      path: `/cabinet/receipts/${row.saleId}`,
      companyId: row.companyId,
    });
  }
  return { ok: true };
}
