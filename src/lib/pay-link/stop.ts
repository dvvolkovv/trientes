/**
 * Остановить и вернуть приём (слайс IZ).
 *
 * Прежде «отключить» **удаляло** ссылку, и это была дыра: после удаления следующая ссылка
 * считалась первой установкой и вставала сразу, то есть запертый кошелёк отпирался двумя
 * нажатиями. Теперь ссылка остаётся и только скрывается пометкой `owner_stopped` — той же,
 * которой суточная проверка гасит кнопку «Оплатить» на всех поверхностях (одно поле, а не
 * двадцать новых условий). Смена на другой магазин по-прежнему идёт через проверку.
 */
import { prisma } from "@/lib/prisma";
import { OWNER_STOPPED } from "@/lib/pay-link/payout-change-rules";
import { logPayChange, notifyOwners, type ActorFacts } from "@/lib/pay-link/store";
import type { PairingTarget } from "@/lib/pay-link/pairing";

export async function stopPayLink(target: PairingTarget, userId: string, actor: ActorFacts): Promise<boolean> {
  const now = new Date();
  if (target.kind === "personal") {
    const done = await prisma.personalPayLink.updateMany({
      where: { userId, hiddenAt: null },
      data: { hiddenAt: now, hiddenReason: OWNER_STOPPED },
    });
    return done.count > 0;
  }
  const link = await prisma.companyPayLink.findUnique({ where: { companyId: target.companyId } });
  if (!link || link.hiddenAt !== null) return false;
  await prisma.companyPayLink.update({
    where: { companyId: target.companyId },
    data: { hiddenAt: now, hiddenReason: OWNER_STOPPED },
  });
  // Ждущая отложенная смена прежнего вида снимается: остановка значит «ничего не менять».
  await prisma.companyPayLinkPending.deleteMany({ where: { companyId: target.companyId } });
  await logPayChange({
    companyId: target.companyId,
    action: "HIDDEN",
    before: { linkId: link.linkId, merchantId: link.merchantId },
    note: OWNER_STOPPED,
    actor,
  });
  await notifyOwners(target.companyId, "stopped", { merchant: link.merchantName });
  return true;
}

/** Вернуть приём можно только остановленной владельцем ссылке — не скрытой проверкой. */
export async function resumePayLink(target: PairingTarget, userId: string, actor: ActorFacts): Promise<boolean> {
  if (target.kind === "personal") {
    const done = await prisma.personalPayLink.updateMany({
      where: { userId, hiddenReason: OWNER_STOPPED },
      data: { hiddenAt: null, hiddenReason: null },
    });
    return done.count > 0;
  }
  const link = await prisma.companyPayLink.findUnique({ where: { companyId: target.companyId } });
  if (!link || link.hiddenReason !== OWNER_STOPPED) return false;
  await prisma.companyPayLink.update({
    where: { companyId: target.companyId },
    data: { hiddenAt: null, hiddenReason: null },
  });
  await logPayChange({
    companyId: target.companyId,
    action: "SET",
    before: { linkId: link.linkId, merchantId: link.merchantId },
    after: { linkId: link.linkId, merchantId: link.merchantId },
    note: "resumed",
    actor,
  });
  return true;
}
