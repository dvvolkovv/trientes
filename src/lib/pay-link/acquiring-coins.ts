/**
 * Монеты эквайринга словами и знаками (ТЗ от 29.11.2026, § 1).
 *
 * Служба оплаты называет монету **тикером** (`BTC`, `USDT`), а логотип и адрес
 * страницы монеты лежат в нашем каталоге. Опознаём по тикеру и только при
 * **единственном** совпадении — тот же порядок, которым починка CJ опознаёт
 * биржу, и тот же страх: под одним тикером на свете живёт не один актив, и
 * показать чужой логотип значило бы соврать о том, чем платят. Неоднозначный
 * тикер остаётся тикером без знака и без ссылки: это честно и ничего не ломает.
 */
import { prisma } from "@/lib/prisma";
import type { AcceptedCoin } from "@/lib/crypto-map";
import type { AcquiringCoin } from "@/lib/pay-link/terms";

/** Единственное совпадение по тикеру или ничего. */
function only<T extends { symbol: string }>(rows: T[], symbol: string): T | null {
  const found = rows.filter((r) => r.symbol.toUpperCase() === symbol);
  return found.length === 1 ? found[0] : null;
}

export async function resolveAcquiringCoins(coins: AcquiringCoin[]): Promise<AcceptedCoin[]> {
  if (coins.length === 0) return [];
  const symbols = coins.map((c) => c.symbol);
  const [catalog, cards] = await Promise.all([
    prisma.coin.findMany({
      where: { symbol: { in: symbols, mode: "insensitive" }, isActive: true },
      select: { id: true, symbol: true, name: true, logoUrl: true, slug: true },
    }),
    prisma.coinCard.findMany({
      where: { symbol: { in: symbols, mode: "insensitive" }, status: "APPROVED" },
      select: { id: true, symbol: true, name: true, logoUrl: true, slug: true },
    }),
  ]);
  return coins.map(({ symbol }) => {
    const card = only(cards, symbol);
    const coin = only(catalog, symbol);
    // Знак выбирается по тому, у кого он есть. Живой прогон показал, зачем это
    // правило: у карточек, посеянных нами (слайс V), логотипа нет — только у
    // Taler, — и «карточка первой» давала на витрине кружок с двумя буквами
    // рядом с полным тикером («BT BTC»). Адрес страницы монеты у карточки и у
    // строки каталога один и тот же (`slug`), так что выбор касается только
    // знака. У Taler строки в каталоге нет вовсе (решение AW) — его знак и
    // ссылку даёт карточка.
    const pick = card?.logoUrl ? card : coin?.logoUrl ? coin : (card ?? coin);
    if (pick) {
      return {
        key: pick.id,
        symbol,
        name: pick.name,
        logoUrl: pick.logoUrl,
        slug: pick.slug,
        own: pick === card,
      };
    }
    // Ни одного или несколько — тикер без знака и без ссылки.
    return { key: `sym:${symbol}`, symbol, name: symbol, logoUrl: null, slug: null, own: false };
  });
}
