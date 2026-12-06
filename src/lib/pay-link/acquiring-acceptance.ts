/**
 * Приём монеты — факт службы оплаты, а не отметка продавца (решение владельца
 * 6 декабря).
 *
 * Прежде предприятие само отмечало монеты, и это было обещание, которое он
 * исполнить не мог: живая жалоба владельца — в карточке стояли SOL, XMR и XRP,
 * которых эквайринг не принимает вовсе. Поэтому правило теперь одно и общее:
 * **монету принимают там, где подключён приём платежей и где эта монета есть в
 * списке службы.** Один факт — один автор (то же правило, которым BI оставил
 * у остатка единственного автора).
 *
 * Правило живёт отдельно, потому что его читают пять мест: карточка
 * предприятия, карточка точки в навигаторе, фид карты с фильтром по монете,
 * раздел приёма на карточке монеты и блок цены карточки товара. Своя копия у
 * каждого разошлась бы с остальными (болезнь списка локалей из уборки AU).
 */
import { readAcquiringTerms } from "@/lib/pay-link/terms-cache";

/**
 * Условие Prisma «у предприятия живой приём платежей». То же, чем карточка
 * считает ссылку живой (`view.ts`): скрытая надзором или суточной проверкой
 * ссылка приёмом не является.
 */
export const LIVE_PAY_LINK = { payLink: { is: { hiddenAt: null } } } as const;

/** Живая ли ссылка оплаты у прочитанной строки предприятия. */
export function livePayLink(company: { payLink?: { hiddenAt: Date | null } | null }): boolean {
  return Boolean(company.payLink && company.payLink.hiddenAt === null);
}

/**
 * Тикеры, которые принимает служба. `null` — служба молчит и прежнего списка
 * нет вовсе: тогда о приёме конкретной монеты мы не знаем ничего и не
 * утверждаем ни «да», ни «нет».
 */
export async function acquiringSymbols(): Promise<Set<string> | null> {
  const read = await readAcquiringTerms();
  if (!read) return null;
  return new Set(read.terms.coins.map((c) => c.symbol.toUpperCase()));
}

/**
 * Принимает ли служба монету с этим тикером. Молчание службы считается «нет»:
 * сказать «тут принимают TAL», не зная списка, — это утверждение, которого
 * никто не делал (прецеденты BD и BN: молчание не выдаём за измерение).
 */
export async function acquiringAcceptsSymbol(symbol: string | null | undefined): Promise<boolean> {
  if (!symbol) return false;
  const set = await acquiringSymbols();
  return set ? set.has(symbol.toUpperCase()) : false;
}
