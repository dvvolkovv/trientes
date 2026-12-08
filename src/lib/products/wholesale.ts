/**
 * Оптовый прайс производителя — чистые правила, без Prisma (ТЗ WPP 18, слайс EQ). Спека
 * `docs/superpowers/specs/2026-12-08-wpp-wholesale-price-design.md`.
 *
 * Прайс — **документ, а не платёж**: он говорит, по какой цене производитель готов
 * продать, а деньги идут мимо нас (та же развилка, что у заказа поставщику BI и чека
 * кассы CK). Пяти таблиц под пять уровней ТЗ нет: уровни — область, страна, порог объёма
 * и срок одной строки, а «применяется самый конкретный» разворачивается в один порядок
 * ключей. Правило выбора тут одно, и оно весь смысл раздела.
 */
import { OFFER_CURRENCIES, OFFER_UNITS, parseAmount } from "@/lib/products/offers-rules";
import { COUNTRIES } from "@/lib/countries";

export const WHOLESALE_SCOPES = ["ALL", "DEALERS", "COMPANY"] as const;
export type WholesaleScope = (typeof WHOLESALE_SCOPES)[number];

export function isWholesaleScope(raw: unknown): raw is WholesaleScope {
  return typeof raw === "string" && (WHOLESALE_SCOPES as readonly string[]).includes(raw);
}

/** Сторожа, а не нормы. */
export const MAX_WHOLESALE_ROWS = 60;
export const MAX_WHOLESALE_NOTE = 300;
export const MAX_REQUEST_NOTE = 2000;
export const MAX_REQUEST_ROUNDS = 20;
export const MAX_REQUEST_COUNTRIES = 20;

/** Скидка ниже — не скидка, выше — почти наверняка набрали 90 вместо 9 (приём CASHBACK_MAX). */
export const DISCOUNT_MIN = 0.1;
export const DISCOUNT_MAX = 90;

export type WholesaleRow = {
  id: string;
  scope: WholesaleScope;
  buyerCompanyId: string | null;
  country: string | null;
  minQty: number;
  price: number | null;
  currency: string | null;
  discountPercent: number | null;
  unit: string;
  validFrom: Date | null;
  validTo: Date | null;
  /** Строка родилась из согласования — руками её не правят. */
  requestId?: string | null;
  createdAt: Date;
};

export type ResolveContext = {
  /** Кто покупает. Пусто — смотрит сам производитель, тогда индивидуальные строки не в счёт. */
  buyerCompanyId: string | null;
  /** Покупатель в списке дилеров производителя. */
  isDealer: boolean;
  /** Страна поставки, ISO alpha-2. Пусто — страна неизвестна, страновые строки не в счёт. */
  country: string | null;
  qty: number;
  at: Date;
};

/** Строка действует сейчас: срок обеими границами включительно по дате начала. */
export function rowLive(row: WholesaleRow, at: Date): boolean {
  if (row.validFrom && row.validFrom.getTime() > at.getTime()) return false;
  if (row.validTo && row.validTo.getTime() < at.getTime()) return false;
  return true;
}

/** Строка относится к этому покупателю, этой стране и этому количеству. */
export function rowApplies(row: WholesaleRow, ctx: ResolveContext): boolean {
  if (!rowLive(row, ctx.at)) return false;
  if (row.minQty > ctx.qty) return false;
  if (row.country) {
    if (!ctx.country || row.country !== ctx.country) return false;
  }
  if (row.scope === "COMPANY") {
    if (!ctx.buyerCompanyId || row.buyerCompanyId !== ctx.buyerCompanyId) return false;
  }
  if (row.scope === "DEALERS" && !ctx.isDealer) return false;
  return true;
}

const SCOPE_RANK: Record<WholesaleScope, number> = { ALL: 0, DEALERS: 1, COMPANY: 2 };

/**
 * Конкретность строки. Порядок ключей и есть «применяется самый конкретный» из ТЗ:
 * область → страна названа → больший порог объёма → срок назван → позже заведённая.
 *
 * Срок назван конкретнее бессрочного нарочно: временная акция («−10 % с 1 по 15 число»)
 * обязана побеждать базу, иначе она ничего не значит. Последний ключ — время записи:
 * при полном равенстве побеждает та, что заведена позже, иначе «какая из двух» зависело
 * бы от порядка, который никто не выбирал.
 */
export function specificity(row: WholesaleRow): number[] {
  return [
    SCOPE_RANK[row.scope],
    row.country ? 1 : 0,
    row.minQty,
    row.validFrom || row.validTo ? 1 : 0,
    row.createdAt.getTime(),
  ];
}

function moreSpecific(a: WholesaleRow, b: WholesaleRow): number {
  const ka = specificity(a);
  const kb = specificity(b);
  for (let i = 0; i < ka.length; i += 1) {
    if (ka[i] !== kb[i]) return kb[i] - ka[i];
  }
  return 0;
}

export type PriceStep =
  | { kind: "price"; rowId: string; scope: WholesaleScope; country: string | null; minQty: number; dated: boolean; price: number; currency: string }
  | { kind: "discount"; rowId: string; scope: WholesaleScope; country: string | null; minQty: number; dated: boolean; percent: number; result: number };

export type Resolved = {
  price: number;
  currency: string;
  unit: string;
  /** Строка, которая дала итог — самая конкретная применимая. */
  rowId: string;
  /** Цепочка от цены к скидкам, в том порядке, в котором её читают глазами. */
  steps: PriceStep[];
  /**
   * Процентные строки, которые применить не удалось: под ними нет ни одной строки с
   * ценой. Молчать о них нельзя — продавец видел бы цену без обещанной скидки и считал
   * бы это ошибкой (правило BD: «не названо» и «ноль» разные вещи).
   */
  unusable: string[];
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Действующая цена и объяснение. Процент применяется к результату разрешения **хвоста**
 * списка — то есть к следующей по конкретности строке с ценой: у числа один автор, и
 * правка базовой цены тянет за собой дилерскую, как и хотел ТЗ.
 */
export function resolveWholesale(rows: WholesaleRow[], ctx: ResolveContext): Resolved | null {
  const applicable = rows.filter((row) => rowApplies(row, ctx)).sort(moreSpecific);
  const unusable: string[] = [];
  const pending: WholesaleRow[] = [];

  for (const row of applicable) {
    if (row.price !== null && row.currency) {
      let price = row.price;
      const steps: PriceStep[] = [
        {
          kind: "price",
          rowId: row.id,
          scope: row.scope,
          country: row.country,
          minQty: row.minQty,
          dated: Boolean(row.validFrom || row.validTo),
          price: round2(price),
          currency: row.currency,
        },
      ];
      // Скидки применяются от менее конкретной к более конкретной — так читается цепочка
      // («база → страна → дилеры»), и так же она считается.
      for (const disc of [...pending].reverse()) {
        if (disc.discountPercent === null) continue;
        price = round2(price * (1 - disc.discountPercent / 100));
        steps.push({
          kind: "discount",
          rowId: disc.id,
          scope: disc.scope,
          country: disc.country,
          minQty: disc.minQty,
          dated: Boolean(disc.validFrom || disc.validTo),
          percent: disc.discountPercent,
          result: price,
        });
      }
      const top = pending[0] ?? row;
      return { price, currency: row.currency, unit: top.unit || row.unit, rowId: top.id, steps, unusable };
    }
    if (row.discountPercent !== null) {
      pending.push(row);
      continue;
    }
    // Строка без цены и без процента — ничего не утверждает; такую запись не заводит ни
    // одна дверь, но прайс читается и из базы, где она могла остаться после правки.
  }

  for (const row of pending) unusable.push(row.id);
  return null;
}

export type WholesaleInput = {
  scope: string;
  buyerCompanyId: string | null;
  country: string | null;
  minQty: string;
  /** Цена **или** процент: одно из двух, и это проверяется вслух. */
  price: string;
  currency: string;
  discountPercent: string;
  unit: string;
  validFrom: string | null;
  validTo: string | null;
  note: string | null;
};

export type WholesaleReason =
  | "scope_invalid"
  | "buyer_required"
  | "buyer_unexpected"
  | "country_invalid"
  | "qty_invalid"
  | "amount_required"
  | "amount_conflict"
  | "price_invalid"
  | "currency_invalid"
  | "discount_invalid"
  | "unit_invalid"
  | "dates_backwards"
  | "too_many_rows";

export type WholesaleParsed = {
  scope: WholesaleScope;
  buyerCompanyId: string | null;
  country: string | null;
  minQty: number;
  price: number | null;
  currency: string | null;
  discountPercent: number | null;
  unit: string;
  validFrom: Date | null;
  validTo: Date | null;
  note: string | null;
};

function parseDate(raw: string | null): Date | "invalid" | null {
  if (!raw || !raw.trim()) return null;
  const d = new Date(`${raw.trim()}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? "invalid" : d;
}

export function parseWholesaleInput(
  input: WholesaleInput,
  ctx: { rowCount: number },
): { ok: true; value: WholesaleParsed } | { ok: false; reason: WholesaleReason } {
  if (ctx.rowCount >= MAX_WHOLESALE_ROWS) return { ok: false, reason: "too_many_rows" };
  if (!isWholesaleScope(input.scope)) return { ok: false, reason: "scope_invalid" };

  // Индивидуальный договор без названного продавца не договор, а названный продавец у
  // общей строки — обещание, которого строка не исполняет (правило BI об обманке).
  const buyer = input.buyerCompanyId?.trim() || null;
  if (input.scope === "COMPANY" && !buyer) return { ok: false, reason: "buyer_required" };
  if (input.scope !== "COMPANY" && buyer) return { ok: false, reason: "buyer_unexpected" };

  const country = input.country?.trim().toUpperCase() || null;
  if (country && !COUNTRIES.some((c) => c.code === country)) return { ok: false, reason: "country_invalid" };

  const qtyRaw = input.minQty.trim().replace(",", ".");
  const minQty = qtyRaw === "" ? 0 : Number(qtyRaw);
  if (!Number.isFinite(minQty) || minQty < 0 || minQty > 1_000_000_000) {
    return { ok: false, reason: "qty_invalid" };
  }

  const hasPrice = input.price.trim() !== "";
  const hasDiscount = input.discountPercent.trim() !== "";
  if (hasPrice && hasDiscount) return { ok: false, reason: "amount_conflict" };
  if (!hasPrice && !hasDiscount) return { ok: false, reason: "amount_required" };

  let price: number | null = null;
  let currency: string | null = null;
  let discountPercent: number | null = null;

  if (hasPrice) {
    const parsed = parseAmount(input.price);
    if (parsed === null) return { ok: false, reason: "price_invalid" };
    price = parsed;
    currency = input.currency.trim().toUpperCase();
    if (!(OFFER_CURRENCIES as readonly string[]).includes(currency)) {
      return { ok: false, reason: "currency_invalid" };
    }
  } else {
    const value = Number(input.discountPercent.trim().replace(",", "."));
    if (!Number.isFinite(value) || value < DISCOUNT_MIN || value > DISCOUNT_MAX) {
      return { ok: false, reason: "discount_invalid" };
    }
    discountPercent = Math.round(value * 100) / 100;
  }

  const unit = input.unit.trim() || "pcs";
  if (!(OFFER_UNITS as readonly string[]).includes(unit)) return { ok: false, reason: "unit_invalid" };

  const from = parseDate(input.validFrom);
  const to = parseDate(input.validTo);
  if (from === "invalid" || to === "invalid") return { ok: false, reason: "dates_backwards" };
  if (from && to && from.getTime() > to.getTime()) return { ok: false, reason: "dates_backwards" };

  return {
    ok: true,
    value: {
      scope: input.scope,
      buyerCompanyId: buyer,
      country,
      minQty,
      price,
      currency,
      discountPercent,
      unit,
      validFrom: from,
      validTo: to,
      note: input.note?.trim().slice(0, MAX_WHOLESALE_NOTE) || null,
    },
  };
}

/** Рекомендованная розничная цена: пара «число + валюта», и пустое поле её снимает. */
export function parseRrp(
  price: string,
  currency: string,
): { ok: true; value: { price: number; currency: string } | null } | { ok: false; reason: "price_invalid" | "currency_invalid" } {
  if (!price.trim()) return { ok: true, value: null };
  const parsed = parseAmount(price);
  if (parsed === null) return { ok: false, reason: "price_invalid" };
  const cur = currency.trim().toUpperCase();
  if (!(OFFER_CURRENCIES as readonly string[]).includes(cur)) return { ok: false, reason: "currency_invalid" };
  return { ok: true, value: { price: parsed, currency: cur } };
}

export type PriceSide = "BUYER" | "OWNER";
export type PriceRequestStatus = "OPEN" | "ACCEPTED" | "REJECTED" | "WITHDRAWN";

export type RequestRow = {
  status: PriceRequestStatus;
  /** Сторона последнего хода: ответа ждут от другой. */
  lastSide: PriceSide;
};

/** Торг идёт, пока он открыт. Решённый торг не оживляют ходом — это новая просьба. */
export function requestOpen(request: RequestRow): boolean {
  return request.status === "OPEN";
}

/**
 * Чей сейчас ход. Своим же ходом подряд торг не двигают: иначе одна сторона «уточняет»
 * предложение, пока другая читает первое, и непонятно, что принимают.
 */
export function canMove(request: RequestRow, side: PriceSide): boolean {
  return requestOpen(request) && request.lastSide !== side;
}

/**
 * Принять можно то, что предложила **другая** сторона, и только если в её ходе названа
 * цена: принимать слова «посмотрим» нечего.
 */
export function canAccept(
  request: RequestRow,
  side: PriceSide,
  lastRound: { side: PriceSide; price: number | null; currency: string | null } | null,
): boolean {
  if (!canMove(request, side)) return false;
  return Boolean(lastRound && lastRound.side !== side && lastRound.price !== null && lastRound.currency);
}
