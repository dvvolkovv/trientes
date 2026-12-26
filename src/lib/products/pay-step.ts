/**
 * Шаг «Оплата» в мастере позиции (слайс IT, ТЗ «Путь продавца», шаг 4): «эквайринг
 * цепляется сам, если подключён, иначе выбор «Подключить» или «Без оплаты»».
 *
 * Здесь только **показ состояния**, а не настройка: ссылка оплаты принадлежит предприятию
 * (CP), кнопку «Купить» решает `buyable` (FU) — то же правило, что у карточки товара, и
 * второй копии его здесь нет (урок BX). «Без оплаты» в базу не пишется: такое
 * утверждение не читает ни одно правило, а продавать можно и кассой (CK).
 */
import { moduleBlocker, type ModuleFacts, type ModuleKey } from "@/lib/modules/registry";
import { unitPayable } from "@/lib/shop-orders/rules";
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";

export type PayLinkFacts = { unit: string; coinSymbol: string | null; hiddenAt: Date | null; merchantName: string };
export type OfferFacts = { currency: string; priceMode: string | null };

export type PayStepState =
  /** Модуль приёма платежей выключен владельцем (режим «только реклама», GT): шага нет. */
  | { kind: "off" }
  /** Модуль включён, но не работает: нужен одобренный KYB (GS). */
  | { kind: "blocked"; by: string }
  /** Ссылки нет: «Подключить» (только владелец) или «Без оплаты». */
  | { kind: "none"; canConnect: boolean }
  /** Ссылка есть, но снята суточной проверкой или службой. */
  | { kind: "hidden"; canConnect: boolean; merchant: string }
  /** Ссылка живая, цены ещё нет: кнопка появится, когда цена будет в единице ссылки. */
  | { kind: "no_offer"; merchant: string; linkUnit: string }
  /** У договорной цены и «по запросу» платить пока нечего (ER). */
  | { kind: "no_public_price"; merchant: string }
  /** Единица цены и единица ссылки разные — кнопки «Купить» не будет. */
  | { kind: "mismatch"; merchant: string; linkUnit: string; offerUnit: string }
  /** Всё сошлось: кнопка «Купить» встанет на карточке сама. */
  | { kind: "ready"; merchant: string; linkUnit: string };

/** Единица ссылки словами для экрана: `usd` → `USD`, монета — её тикер. */
export function linkUnitLabel(link: { unit: string; coinSymbol: string | null }): string {
  if (link.unit === "usd") return "USD";
  if (link.unit === "coin") return (link.coinSymbol ?? "").toUpperCase();
  return link.unit.toUpperCase();
}

/**
 * Валюта цены, в которой ссылка примет оплату (ТЗ: «цена в валюте отображения из
 * админ-панели эквайринга»). Монета ценой предложения не бывает (`OFFER_CURRENCIES` —
 * фиат), поэтому у ссылки в монете подсказки нет.
 */
export function payCurrencyOf(link: { unit: string; hiddenAt: Date | null } | null | undefined): string | null {
  if (!link || link.hiddenAt !== null) return null;
  const code = link.unit === "usd" ? "USD" : link.unit.toUpperCase();
  return (OFFER_CURRENCIES as readonly string[]).includes(code) ? code : null;
}

export function payStepState(input: {
  modules: readonly ModuleKey[];
  facts: ModuleFacts;
  payLink: PayLinkFacts | null;
  offer: OfferFacts | null;
  isOwner: boolean;
}): PayStepState {
  if (!input.modules.includes("payments")) return { kind: "off" };
  const link = input.payLink;
  // Живая ссылка старше зависимости: она уже стоит, и KYB её не снимает задним числом.
  if (!link) {
    const by = moduleBlocker("payments", input.modules, input.facts);
    if (by) return { kind: "blocked", by };
    return { kind: "none", canConnect: input.isOwner };
  }
  const merchant = link.merchantName;
  if (link.hiddenAt !== null) return { kind: "hidden", canConnect: input.isOwner, merchant };
  const linkUnit = linkUnitLabel(link);
  if (!input.offer) return { kind: "no_offer", merchant, linkUnit };
  if (input.offer.priceMode === "NEGOTIABLE" || input.offer.priceMode === "ON_REQUEST") {
    return { kind: "no_public_price", merchant };
  }
  if (unitPayable({ currency: input.offer.currency, priceMode: input.offer.priceMode, payLink: link })) {
    return { kind: "ready", merchant, linkUnit };
  }
  return { kind: "mismatch", merchant, linkUnit, offerUnit: input.offer.currency.toUpperCase() };
}

/** Есть ли шаг в мастере: при выключенном модуле оплата — решение владельца, а не вопрос. */
export function payStepApplies(modules: readonly ModuleKey[]): boolean {
  return modules.includes("payments");
}
