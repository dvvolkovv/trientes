/**
 * Монеты ведущего продавца словами — блок 3 карточки покупателя (ТЗ WPP, раздел 10).
 *
 * Откуда брать список, решает общее правило `coinSourceFor` (решение CU): живая ссылка
 * оплаты — спрашиваем службу, нет ссылки — берём отметки продавца, служба молчит —
 * не показываем ничего. Читается только у **ведущего** предложения: пятьдесят
 * продавцов означали бы пятьдесят запросов на одну страницу (дефект производительности
 * AD).
 */
import { prisma } from "@/lib/prisma";
import type { AcceptedCoin } from "@/lib/crypto-map";
import { coinSourceFor } from "@/lib/company-card/accepted-coins";
import { readAcquiringTerms } from "@/lib/pay-link/terms-cache";
import { resolveAcquiringCoins } from "@/lib/pay-link/acquiring-coins";

export async function readOfferCoins(offer: {
  payLinkLive: boolean;
  acceptedCoinIds: string[];
  acceptedCardIds: string[];
}): Promise<AcceptedCoin[]> {
  const acquiring = offer.payLinkLive ? await readAcquiringTerms() : null;
  const source = coinSourceFor({
    hasLivePayLink: offer.payLinkLive,
    acquiringKnown: acquiring !== null,
  });
  if (source === "none") return [];
  if (source === "acquiring") return resolveAcquiringCoins(acquiring!.terms.coins);
  if (offer.acceptedCoinIds.length === 0 && offer.acceptedCardIds.length === 0) return [];
  const [coins, cards] = await Promise.all([
    offer.acceptedCoinIds.length
      ? prisma.coin.findMany({
          where: { id: { in: offer.acceptedCoinIds }, isActive: true },
          select: { id: true, symbol: true, name: true, logoUrl: true, slug: true },
        })
      : Promise.resolve([]),
    offer.acceptedCardIds.length
      ? prisma.coinCard.findMany({
          where: { id: { in: offer.acceptedCardIds }, status: "APPROVED" },
          select: { id: true, symbol: true, name: true, logoUrl: true, slug: true },
        })
      : Promise.resolve([]),
  ]);
  return [
    ...coins.map((c) => ({
      key: c.id, symbol: c.symbol.toUpperCase(), name: c.name, logoUrl: c.logoUrl, slug: c.slug, own: false,
    })),
    ...cards.map((c) => ({
      key: c.id, symbol: c.symbol.toUpperCase(), name: c.name, logoUrl: c.logoUrl, slug: c.slug, own: true,
    })),
  ];
}
