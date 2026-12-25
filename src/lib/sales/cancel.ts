/**
 * Отмена чека — единственный автор (слайс HN, правило BI).
 *
 * У отмены шесть последствий: статус чека, встречный приход **в ту же партию**, сторно
 * проводок бухгалтерии (они считаются по чеку — HJ), гашение обещания рекомендателю (GI),
 * отзыв доступа к видеокурсу этой продажи (EC) и событие автоматизации. Вторая
 * реализация разошлась бы с первой первой же правкой, поэтому ядро живёт здесь, а двери
 * приносят свои калитки:
 *
 * - касса продавца (`cancelSale`) — право `sales: EDIT` плюс участок по точкам;
 * - ответ продавца по заявке на возврат — то же право, но свой путь и свои слова;
 * - решение спора платформой — калитки предприятия нет вовсе, актор сотрудник.
 *
 * Денег ядро не возвращает: их платит эквайринг, а у службы оплаты возврата нет ни одним
 * путём. На экранах обеих сторон это сказано словами (правило BN).
 */
import { prisma } from "@/lib/prisma";
import { applyDeltas } from "@/lib/warehouse/apply";
import { logCompanyAction } from "@/lib/company-team/journal";
import { emitCompanyEvent } from "@/lib/automation/emit";
import { revokeCourseAccessForSaleTx } from "@/lib/courses/access";
import { closedMonthAt } from "@/lib/accounting/period-guard";
import { cancelAllowed } from "./rules";
import { reverseCertificateRedemptionTx } from "@/lib/certificates/redeem";

export type CancelSaleFail = "not_found" | "already_cancelled" | "reason_required" | "period_closed";

export type CancelSaleResult = { ok: true; number: number } | { ok: false; reason: CancelSaleFail };

/**
 * Отменить чек. `companyId` обязателен: чек принадлежит предприятию, и читать его по
 * одному номеру значило бы открыть дверь к чужому документу.
 *
 * `actorUserId` бывает пуст — так отмену записывает платформа по решению спора: автора
 * у неё нет среди людей предприятия (приём задачи без автора в CO).
 */
export async function cancelSaleCore(input: {
  saleId: string;
  companyId: string;
  reason: string;
  actorUserId: string | null;
  /** Проверка участка: касса сужает по точкам, прочие двери — нет. */
  allowPoint?: (pointId: string | null) => boolean;
  /** Код журнала предприятия: касса и возврат пишут разными словами. */
  action?: "SALE_CANCELLED" | "RETURN_ACCEPTED" | "RETURN_DISPUTE_SETTLED";
}): Promise<CancelSaleResult> {
  const sale = await prisma.sale.findFirst({
    where: { id: input.saleId, companyId: input.companyId },
    select: {
      id: true,
      number: true,
      status: true,
      warehouseId: true,
      pointId: true,
      total: true,
      currency: true,
      createdAt: true,
      movements: {
        where: { status: "DONE", kind: "ISSUE" },
        select: { id: true, productId: true, qty: true, lotId: true },
      },
    },
  });
  if (!sale) return { ok: false, reason: "not_found" };
  if (input.allowPoint && !input.allowPoint(sale.pointId)) return { ok: false, reason: "not_found" };

  const note = (input.reason ?? "").trim();
  const allowed = cancelAllowed({ status: sale.status, reason: note });
  if (!allowed.ok) return { ok: false, reason: allowed.reason };

  // Сторно идёт датой самого чека (HJ), поэтому отмена правит **месяц продажи**: закрыт
  // он — отмены нет, пока консультант не откроет период обратно (слайс HO).
  if (await closedMonthAt(input.companyId, sale.createdAt)) return { ok: false, reason: "period_closed" };

  const applied = await prisma.$transaction(async (tx) => {
    const claimed = await tx.sale.updateMany({
      where: { id: sale.id, status: "COMPLETED" },
      data: {
        status: "CANCELLED",
        cancelledAt: new Date(),
        cancelReason: note,
        cancelledById: input.actorUserId,
      },
    });
    if (claimed.count === 0) return false;
    for (const m of sale.movements) {
      if (!sale.warehouseId) continue;
      await tx.stockMovement.create({
        data: {
          companyId: input.companyId,
          productId: m.productId,
          kind: "RECEIPT",
          status: "DONE",
          toWarehouseId: sale.warehouseId,
          qty: m.qty,
          // Возврат идёт **в ту же партию**, из которой ушёл: иначе отменённая продажа
          // возвращала бы товар без партии, и остаток разошёлся бы с партиями.
          lotId: m.lotId,
          note,
          reverseOfId: m.id,
          saleId: sale.id,
          createdById: input.actorUserId,
        },
      });
      await applyDeltas(
        tx,
        m.productId,
        [{ warehouseId: sale.warehouseId, delta: Number(m.qty), lotId: m.lotId }],
        "RECEIPT",
      );
    }
    // Отмена чека отзывает доступы к видеокурсам этой продажи (слайс EC): продажа
    // отменена — значит обещание снято. Выданное рукой не трогаем: оно не от этого чека.
    await revokeCourseAccessForSaleTx(tx, sale.id, note);
    // Списанное с подарочного сертификата возвращается на него (слайс IU): отмена чека
    // не должна съесть деньги владельца сертификата.
    await reverseCertificateRedemptionTx(tx, sale.id);
    return true;
  });
  if (!applied) return { ok: false, reason: "already_cancelled" };

  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: input.actorUserId,
    action: input.action ?? "SALE_CANCELLED",
    subject: `#${sale.number}`,
    // Автор пуст у двух разных случаев: участника удалили и решение приняла платформа.
    // Второе помечаем сами — иначе журнал подписал бы Trientes «удалённым участником»
    // (прецедент пометки ночного прогона).
    meta: input.actorUserId ? { reason: note } : { reason: note, by: "platform" },
  });
  // Возврат товара порога не пересекает (остаток растёт), поэтому событий остатка тут
  // нет — только сам факт отмены.
  await emitCompanyEvent({
    companyId: input.companyId,
    kind: "SALE_CANCELLED",
    subject: `#${sale.number}`,
    actorUserId: input.actorUserId,
    data: {
      number: sale.number,
      total: Number(sale.total),
      currency: sale.currency,
      pointId: sale.pointId,
      warehouseId: sale.warehouseId,
      reason: note,
    },
  });
  // Отменённая покупка гасит обещание рекомендателю (слайс GI): возврата денег в
  // проекте нет, и отмена чека — единственный повод его погасить.
  try {
    const { cancelReferralPurchase } = await import("@/lib/referrals/attach");
    await cancelReferralPurchase({ kind: "SALE", purchaseId: sale.id, reason: "purchase_cancelled" });
  } catch (e) {
    console.error("referral_cancel_on_sale_failed", sale.id, e);
  }
  return { ok: true, number: sale.number };
}
