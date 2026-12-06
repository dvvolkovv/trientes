/**
 * Монеты ведущего продавца словами — блок 3 карточки покупателя (ТЗ WPP, раздел 10).
 *
 * Источник один: **служба оплаты** (решение владельца 6 декабря). Нет живой ссылки
 * оплаты или служба молчит — монет не называем вовсе: прежние отметки продавца были
 * обещанием, которое он исполнить не мог. Читается только у **ведущего** предложения:
 * пятьдесят продавцов означали бы пятьдесят запросов на одну страницу (дефект
 * производительности AD).
 */
import type { AcceptedCoin } from "@/lib/crypto-map";
import { readAcquiringTerms } from "@/lib/pay-link/terms-cache";
import { resolveAcquiringCoins } from "@/lib/pay-link/acquiring-coins";

export async function readOfferCoins(offer: { payLinkLive: boolean }): Promise<AcceptedCoin[]> {
  if (!offer.payLinkLive) return [];
  const acquiring = await readAcquiringTerms();
  return acquiring ? resolveAcquiringCoins(acquiring.terms.coins) : [];
}
