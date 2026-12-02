import { describe, expect, it } from "vitest";

/**
 * Правило выбора знака монеты эквайринга — то же, что в `resolveAcquiringCoins`,
 * проверенное без базы. Живой прогон 2 декабря показал, зачем оно: у карточек
 * посева логотипа нет, и «карточка всегда первой» рисовала на витрине кружок
 * с двумя буквами рядом с полным тикером — «BT BTC».
 */
function pick<T extends { logoUrl: string | null }>(card: T | null, coin: T | null): T | null {
  return card?.logoUrl ? card : coin?.logoUrl ? coin : (card ?? coin);
}

const CARD = { id: "card", logoUrl: null as string | null };
const COIN = { id: "coin", logoUrl: "https://example.org/btc.png" as string | null };

describe("знак монеты эквайринга", () => {
  it("берётся у того, у кого он есть", () => {
    expect(pick(CARD, COIN)?.id).toBe("coin");
  });

  it("при знаке у карточки — у карточки (она проверена в сети)", () => {
    expect(pick({ id: "card", logoUrl: "x" }, COIN)?.id).toBe("card");
  });

  it("без знака у обоих остаётся карточка: у неё своя страница", () => {
    expect(pick(CARD, { id: "coin", logoUrl: null })?.id).toBe("card");
  });

  it("монеты без карточки — строка каталога", () => {
    expect(pick(null, COIN)?.id).toBe("coin");
  });

  it("у монеты без строки каталога (Taler) — карточка", () => {
    expect(pick({ id: "card", logoUrl: "x" }, null)?.id).toBe("card");
  });

  it("ни того, ни другого — ничего", () => {
    expect(pick(null, null)).toBeNull();
  });
});
