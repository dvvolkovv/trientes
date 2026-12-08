/**
 * Розничный торг о цене (ТЗ WPP 19.1, режимы «договорная» и «по запросу») — чтение и
 * правило доступа. Слайс ER, спека
 * `docs/superpowers/specs/2026-12-08-wpp-price-modes-design.md`.
 *
 * Механизм торга один и тот же, что у оптового прайса (EQ): раунды, чей ход, что можно
 * принять. Отличий два, и оба в концах: покупает **человек**, а итог остаётся
 * согласованной ценой в самой заявке, а не строкой прайса — прайс читают заказы
 * поставщику (BI), и розничная цена человека исказила бы закупку.
 */
import { prisma } from "@/lib/prisma";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import { VISIBLE_PRODUCT } from "@/lib/products/read";
import { SELLABLE_OFFER } from "@/lib/products/offers-rules";
import { canAccept, canMove, type PriceSide, type PriceRequestStatus } from "@/lib/products/wholesale";
import { allowsBuyerPrice, type PriceMode } from "@/lib/products/price-modes";

export type RetailRound = {
  id: string;
  side: PriceSide;
  price: number | null;
  currency: string | null;
  qty: number | null;
  validTo: Date | null;
  note: string | null;
  /** Наружу человек виден `@именем-входа` (решение BT); магазин — одним голосом (BQ). */
  authorLabel: string | null;
  createdAt: Date;
};

export type RetailRequest = {
  id: string;
  productId: string;
  productName: string;
  productSlug: string;
  offerId: string | null;
  sellerCompanyId: string;
  sellerName: string;
  buyerUserId: string;
  buyerLabel: string;
  priceMode: PriceMode | null;
  /** Вправе ли покупатель называть свою цену: при «по запросу» расчёт присылает продавец. */
  buyerMayPrice: boolean;
  qty: number | null;
  status: PriceRequestStatus;
  lastSide: PriceSide;
  replyBy: Date | null;
  decisionReason: string | null;
  agreedPrice: number | null;
  agreedCurrency: string | null;
  agreedQty: number | null;
  agreedUntil: Date | null;
  createdAt: Date;
  rounds: RetailRound[];
};

const REQUEST_SELECT = {
  id: true,
  productId: true,
  offerId: true,
  ownerCompanyId: true,
  buyerUserId: true,
  qty: true,
  status: true,
  lastSide: true,
  replyBy: true,
  decisionReason: true,
  agreedPrice: true,
  agreedCurrency: true,
  agreedQty: true,
  agreedUntil: true,
  createdAt: true,
  product: { select: { name: true, slug: true } },
  ownerCompany: { select: { displayName: true, legalName: true } },
  buyerUser: { select: { username: true, firstName: true } },
  offer: { select: { priceMode: true } },
  rounds: {
    orderBy: { createdAt: "asc" as const },
    select: {
      id: true,
      side: true,
      price: true,
      currency: true,
      qty: true,
      validTo: true,
      note: true,
      author: { select: { username: true } },
      createdAt: true,
    },
  },
} as const;

/* eslint-disable @typescript-eslint/no-explicit-any */
function view(raw: any): RetailRequest {
  const mode: PriceMode | null = raw.offer?.priceMode ?? null;
  return {
    id: raw.id,
    productId: raw.productId,
    productName: raw.product?.name ?? "",
    productSlug: raw.product?.slug ?? "",
    offerId: raw.offerId,
    sellerCompanyId: raw.ownerCompanyId,
    sellerName: raw.ownerCompany ? raw.ownerCompany.displayName || raw.ownerCompany.legalName : "",
    buyerUserId: raw.buyerUserId,
    buyerLabel: raw.buyerUser?.username ? `@${raw.buyerUser.username}` : "",
    priceMode: mode,
    buyerMayPrice: mode ? allowsBuyerPrice(mode) : false,
    qty: raw.qty === null ? null : Number(raw.qty.toString()),
    status: raw.status,
    lastSide: raw.lastSide,
    replyBy: raw.replyBy,
    decisionReason: raw.decisionReason,
    agreedPrice: raw.agreedPrice === null ? null : Number(raw.agreedPrice.toString()),
    agreedCurrency: raw.agreedCurrency,
    agreedQty: raw.agreedQty === null ? null : Number(raw.agreedQty.toString()),
    agreedUntil: raw.agreedUntil,
    createdAt: raw.createdAt,
    rounds: (raw.rounds ?? []).map((r: any) => ({
      id: r.id,
      side: r.side,
      price: r.price === null ? null : Number(r.price.toString()),
      currency: r.currency,
      qty: r.qty === null ? null : Number(r.qty.toString()),
      validTo: r.validTo,
      note: r.note,
      // Магазин отвечает одним голосом: имя сотрудника наружу не идёт (правило BQ), а
      // покупателя продавец видит `@именем-входа`.
      authorLabel:
        r.side === "OWNER" ? null : r.author?.username ? `@${r.author.username}` : null,
      createdAt: r.createdAt,
    })),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Заявки этого человека. */
export async function readBuyerPriceRequests(userId: string): Promise<RetailRequest[]> {
  const rows = await prisma.priceRequest.findMany({
    where: { kind: "RETAIL", buyerUserId: userId },
    select: REQUEST_SELECT,
    orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
    take: 50,
  });
  return rows.map((r) => view(r));
}

/** Заявки, пришедшие предприятию-продавцу. */
export async function readSellerPriceRequests(companyId: string): Promise<RetailRequest[]> {
  const rows = await prisma.priceRequest.findMany({
    where: { kind: "RETAIL", ownerCompanyId: companyId },
    select: REQUEST_SELECT,
    orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
    take: 100,
  });
  return rows.map((r) => view(r));
}

export async function readRetailRequest(id: string): Promise<RetailRequest | null> {
  const row = await prisma.priceRequest.findFirst({
    where: { id, kind: "RETAIL" },
    select: REQUEST_SELECT,
  });
  return row ? view(row) : null;
}

/**
 * Что покупатель или продавец вправе сделать сейчас. Правило одно и чистое, потому что
 * его читают и экран, и действие: вторая копия в браузере разошлась бы с первой (решение
 * BF), а экран без серверной проверки защитой не является (дыра BA).
 */
export function retailMoves(
  request: Pick<RetailRequest, "status" | "lastSide" | "buyerMayPrice" | "rounds">,
  side: PriceSide,
): { canMove: boolean; canAccept: boolean; canClose: boolean; mayPrice: boolean } {
  const last = request.rounds.length > 0 ? request.rounds[request.rounds.length - 1] : null;
  const row = { status: request.status, lastSide: request.lastSide };
  return {
    canMove: canMove(row, side),
    canAccept: canAccept(row, side, last),
    canClose: request.status === "OPEN",
    // Продавец цену называет всегда — он её и считает. Покупатель только там, где режим
    // это разрешает: при «по запросу» поле цены ему не показывается вовсе (правило BI).
    mayPrice: side === "OWNER" ? true : request.buyerMayPrice,
  };
}

/** Предложение, о цене которого торгуются: живое, продаваемое и видимое снаружи. */
export async function readTradableOffer(offerId: string) {
  return prisma.productOffer.findFirst({
    where: {
      id: offerId,
      ...SELLABLE_OFFER,
      company: { ...PUBLIC_COMPANY },
      product: { ...VISIBLE_PRODUCT },
    },
    select: {
      id: true,
      companyId: true,
      productId: true,
      price: true,
      currency: true,
      unit: true,
      priceMode: true,
      negotiateMinPrice: true,
      negotiateReplyHours: true,
      negotiateFromQty: true,
      // Живая акция продавца (слайс EU): отметка «обсужу весь остаток» открывает торг
      // при любом режиме цены — это инструмент ТЗ 25.3 «договорная цена на весь
      // остаток», а второго механизма торга мы не заводим (правило BI).
      offerPromos: {
        where: { stoppedAt: null, endsAt: { gt: new Date() }, bulkDeal: true },
        select: { id: true },
        take: 1,
      },
      product: { select: { name: true, slug: true } },
      company: { select: { displayName: true, legalName: true } },
    },
  });
}
