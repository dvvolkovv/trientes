"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";

export async function toggleWatchlist(coinId: string): Promise<{ ok: boolean; watched?: boolean; reason?: string }> {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(coinId)) {
    return { ok: false, reason: "invalid_id" };
  }
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return { ok: false, reason: "unauth" };

  // Confirm the coin exists.
  const coin = await prisma.coin.findUnique({ where: { id: coinId }, select: { id: true } });
  if (!coin) return { ok: false, reason: "not_found" };

  const existing = await prisma.watchlist.findUnique({
    where: { userId_coinId: { userId, coinId } },
  });
  if (existing) {
    await prisma.watchlist.delete({
      where: { userId_coinId: { userId, coinId } },
    });
    revalidatePath("/", "layout");
    return { ok: true, watched: false };
  }
  await prisma.watchlist.create({ data: { userId, coinId } });
  revalidatePath("/", "layout");
  return { ok: true, watched: true };
}

export async function toggleExchangeWatchlist(
  exchangeId: string,
): Promise<{ ok: boolean; watched?: boolean; reason?: string }> {
  // CoinGecko exchange ids are lowercase alphanumerics with hyphens/underscores.
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(exchangeId)) {
    return { ok: false, reason: "invalid_id" };
  }
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return { ok: false, reason: "unauth" };

  const exchange = await prisma.exchange.findUnique({
    where: { id: exchangeId },
    select: { id: true },
  });
  if (!exchange) return { ok: false, reason: "not_found" };

  const existing = await prisma.exchangeWatchlist.findUnique({
    where: { userId_exchangeId: { userId, exchangeId } },
  });
  if (existing) {
    await prisma.exchangeWatchlist.delete({
      where: { userId_exchangeId: { userId, exchangeId } },
    });
    revalidatePath("/", "layout");
    return { ok: true, watched: false };
  }
  await prisma.exchangeWatchlist.create({ data: { userId, exchangeId } });
  revalidatePath("/", "layout");
  return { ok: true, watched: true };
}

/**
 * Закладка на монету, которая живёт одной карточкой. Отдельное действие, а не
 * ветка в `toggleWatchlist`: там `coinId` — внешний ключ на `Coin`, а у такой
 * монеты строки `Coin` нет, и закладка ложится в свою таблицу (`CardWatchlist`).
 */
export async function toggleCardWatchlist(
  cardSlug: string,
): Promise<{ ok: boolean; watched?: boolean; reason?: string }> {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(cardSlug)) {
    return { ok: false, reason: "invalid_id" };
  }
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return { ok: false, reason: "unauth" };

  // Закладка только на опубликованную карточку: ожидающая решения публике не
  // показана вовсе.
  const card = await prisma.coinCard.findFirst({
    where: { slug: cardSlug, status: "APPROVED" },
    select: { slug: true },
  });
  if (!card) return { ok: false, reason: "not_found" };

  const existing = await prisma.cardWatchlist.findUnique({
    where: { userId_cardSlug: { userId, cardSlug } },
  });
  if (existing) {
    await prisma.cardWatchlist.delete({
      where: { userId_cardSlug: { userId, cardSlug } },
    });
    revalidatePath("/", "layout");
    return { ok: true, watched: false };
  }
  await prisma.cardWatchlist.create({ data: { userId, cardSlug } });
  revalidatePath("/", "layout");
  return { ok: true, watched: true };
}

/**
 * Отложенная закладка мягкой стены (`src/lib/favorites/pending.ts`): гость
 * нажал звёздочку, вошёл или завёл учётку и вернулся. **Только добавляет** —
 * переключатель снял бы закладку у того, кто успел отметить её сам, а повторный
 * заход по тому же адресу не должен её гасить. Проверки существования объекта
 * те же, что у переключателей.
 */
export async function addPendingFavorite(
  raw: string,
): Promise<{ ok: boolean; reason?: string }> {
  const { parseFav } = await import("@/lib/favorites/pending");
  const fav = parseFav(raw);
  if (!fav) return { ok: false, reason: "invalid_id" };
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return { ok: false, reason: "unauth" };

  try {
    if (fav.kind === "coin") {
      const coin = await prisma.coin.findUnique({ where: { id: fav.id }, select: { id: true } });
      if (!coin) return { ok: false, reason: "not_found" };
      const has = await prisma.watchlist.findUnique({ where: { userId_coinId: { userId, coinId: fav.id } } });
      if (!has) await prisma.watchlist.create({ data: { userId, coinId: fav.id } });
    } else if (fav.kind === "card") {
      const card = await prisma.coinCard.findFirst({
        where: { slug: fav.id, status: "APPROVED" },
        select: { slug: true },
      });
      if (!card) return { ok: false, reason: "not_found" };
      const has = await prisma.cardWatchlist.findUnique({ where: { userId_cardSlug: { userId, cardSlug: fav.id } } });
      if (!has) await prisma.cardWatchlist.create({ data: { userId, cardSlug: fav.id } });
    } else {
      const ex = await prisma.exchange.findUnique({ where: { id: fav.id }, select: { id: true } });
      if (!ex) return { ok: false, reason: "not_found" };
      const has = await prisma.exchangeWatchlist.findUnique({
        where: { userId_exchangeId: { userId, exchangeId: fav.id } },
      });
      if (!has) await prisma.exchangeWatchlist.create({ data: { userId, exchangeId: fav.id } });
    }
  } catch (e) {
    // Гонка двух вкладок: уникальный индекс уже держит закладку — это успех.
    if ((e as { code?: string }).code !== "P2002") throw e;
  }
  return { ok: true };
}
