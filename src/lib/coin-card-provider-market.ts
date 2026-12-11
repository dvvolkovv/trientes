import { formatCountCompact } from "@/lib/format";
import type { DeclaredProvider, DeclaredVolume } from "@/lib/coin-card-declared-volume";

/**
 * Провайдер ликвидности строкой рынка.
 *
 * Оборот, названный оператором (слайс FQ), принадлежит **не нашему обмену, а
 * тому, кто эти средства обменивает**: наш обмен видит сделки через книги
 * заявок и считает их сам (слайс CX), а 485 млн EUR делает провайдер. Поэтому
 * числа переезжают из блока «наш обмен» к своему автору, а в таблице рынков у
 * него появляется своя строка — ниже строки Trientes DEX (решение владельца
 * 11.12.2026).
 *
 * Строка **выводится, а не хранится** строкой `CoinCardMarket`: у рынков один
 * автор — прогоны сверки (слайсы C, AB), и чужая строка в той же таблице
 * означала бы второго автора, которого прогон однажды затрёт. Здесь это показ
 * заявления, и подписано оно соответственно.
 *
 * Пара выводится из валюты: оператор считает оборот в том, **чем
 * расплачивались**, значит EUR в заявлении — это обмен монеты на евро. Суммы
 * разных валют не складываются и не пересчитываются (правила CK, CL, EI): в
 * строке столько чисел, сколько валют назвали, и ни одного «всего».
 */
export type ProviderMarketLeg = {
  /** «TAL/EUR» — монета карточки против валюты расчёта. */
  pair: string;
  currency: string;
  amount: number;
  /** «485.78M» — для узкой колонки таблицы; полное число живёт в блоке ниже. */
  compact: string;
};

export type ProviderMarketRow = {
  provider: DeclaredProvider;
  legs: ProviderMarketLeg[];
  at: Date;
};

/**
 * Вид строки. Нет провайдера или нет чисел — строки нет вовсе: пустая строка с
 * логотипом обещала бы рынок, о котором нам ничего не сказали (правило BI).
 */
export function providerMarketRow(
  symbol: string,
  declared: DeclaredVolume | null,
  provider: DeclaredProvider | null,
): ProviderMarketRow | null {
  if (!declared || !provider || declared.legs.length === 0) return null;
  const ticker = symbol.toUpperCase();
  return {
    provider,
    at: declared.at,
    legs: declared.legs.map((leg) => ({
      pair: `${ticker}/${leg.currency}`,
      currency: leg.currency,
      amount: leg.amount,
      compact: formatCountCompact(leg.amount),
    })),
  };
}
