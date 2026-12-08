/**
 * Чтение оптового прайса (ТЗ WPP 18, слайс EQ).
 *
 * Весь прайс виден продавцу, **у которого есть основание покупать**: предложение к
 * паспорту, одобренная заявка EF или место в списке дилеров производителя. Иначе оптовая
 * цена была бы открыта каждому, кто нашёл карточку.
 *
 * Индивидуальную строку видят **двое** — производитель и тот, кому она назначена (так в
 * ТЗ): чужой договор не показывается даже тому, кто сам покупает у этого производителя.
 */
import { prisma } from "@/lib/prisma";
import { resolveWholesale, type Resolved, type WholesaleRow } from "@/lib/products/wholesale";

export type WholesaleRowView = WholesaleRow & {
  buyerName: string | null;
  note: string | null;
  fromRequest: boolean;
};

const ROW_SELECT = {
  id: true,
  scope: true,
  buyerCompanyId: true,
  country: true,
  minQty: true,
  price: true,
  currency: true,
  discountPercent: true,
  unit: true,
  validFrom: true,
  validTo: true,
  note: true,
  requestId: true,
  createdAt: true,
  buyerCompany: { select: { legalName: true, displayName: true } },
} as const;

type Raw = {
  id: string;
  scope: "ALL" | "DEALERS" | "COMPANY";
  buyerCompanyId: string | null;
  country: string | null;
  minQty: { toString(): string };
  price: { toString(): string } | null;
  currency: string | null;
  discountPercent: { toString(): string } | null;
  unit: string;
  validFrom: Date | null;
  validTo: Date | null;
  note: string | null;
  requestId: string | null;
  createdAt: Date;
  buyerCompany: { legalName: string; displayName: string | null } | null;
};

function view(raw: Raw): WholesaleRowView {
  return {
    id: raw.id,
    scope: raw.scope,
    buyerCompanyId: raw.buyerCompanyId,
    country: raw.country,
    minQty: Number(raw.minQty.toString()),
    price: raw.price === null ? null : Number(raw.price.toString()),
    currency: raw.currency,
    discountPercent: raw.discountPercent === null ? null : Number(raw.discountPercent.toString()),
    unit: raw.unit,
    validFrom: raw.validFrom,
    validTo: raw.validTo,
    note: raw.note,
    requestId: raw.requestId,
    createdAt: raw.createdAt,
    buyerName: raw.buyerCompany ? raw.buyerCompany.displayName || raw.buyerCompany.legalName : null,
    fromRequest: Boolean(raw.requestId),
  };
}

/** Весь прайс глазами производителя. */
export async function readWholesaleRows(productId: string): Promise<WholesaleRowView[]> {
  const rows = await prisma.wholesalePrice.findMany({
    where: { productId },
    select: ROW_SELECT,
    orderBy: [{ scope: "asc" }, { minQty: "asc" }, { createdAt: "asc" }],
  });
  return (rows as unknown as Raw[]).map(view);
}

/**
 * Основание покупать: своё предложение к паспорту, одобренная и не отозванная заявка EF
 * или место в списке дилеров. Без него прайс не показывается вовсе.
 */
export async function wholesaleVisibleTo(
  productId: string,
  buyerCompanyId: string,
  ownerCompanyId: string,
): Promise<{ allowed: boolean; isDealer: boolean }> {
  const [offer, access, dealer] = await Promise.all([
    prisma.productOffer.count({ where: { productId, companyId: buyerCompanyId } }),
    prisma.sellerAccessRequest.count({
      where: { productId, companyId: buyerCompanyId, status: "APPROVED", revokedAt: null },
    }),
    prisma.companyDealer.count({ where: { ownerCompanyId, dealerCompanyId: buyerCompanyId } }),
  ]);
  return { allowed: offer > 0 || access > 0 || dealer > 0, isDealer: dealer > 0 };
}

export type BuyerPriceView = {
  rows: WholesaleRowView[];
  isDealer: boolean;
  resolved: Resolved | null;
  rrp: { price: number; currency: string } | null;
};

/**
 * Прайс глазами покупателя. Количество и страна — то, что он спросил: цена уровня
 * «от 100 шт.» без количества ответа не имеет, поэтому `qty` приходит снаружи, а не
 * выдумывается единицей.
 */
export async function readBuyerPrice(input: {
  productId: string;
  buyerCompanyId: string;
  ownerCompanyId: string;
  qty: number;
  country: string | null;
  at?: Date;
}): Promise<BuyerPriceView | null> {
  const { allowed, isDealer } = await wholesaleVisibleTo(input.productId, input.buyerCompanyId, input.ownerCompanyId);
  if (!allowed) return null;

  const [rows, product] = await Promise.all([
    prisma.wholesalePrice.findMany({
      where: {
        productId: input.productId,
        // Чужой индивидуальный договор не показываем даже тому, кто сам покупает.
        OR: [{ scope: { in: ["ALL", "DEALERS"] } }, { scope: "COMPANY", buyerCompanyId: input.buyerCompanyId }],
      },
      select: ROW_SELECT,
      orderBy: [{ scope: "asc" }, { minQty: "asc" }, { createdAt: "asc" }],
    }),
    prisma.product.findUnique({ where: { id: input.productId }, select: { rrpPrice: true, rrpCurrency: true } }),
  ]);

  const list = (rows as unknown as Raw[]).map(view);
  const resolved = resolveWholesale(list, {
    buyerCompanyId: input.buyerCompanyId,
    isDealer,
    country: input.country,
    qty: input.qty,
    at: input.at ?? new Date(),
  });

  return {
    rows: list,
    isDealer,
    resolved,
    rrp:
      product?.rrpPrice && product.rrpCurrency
        ? { price: Number(product.rrpPrice.toString()), currency: product.rrpCurrency }
        : null,
  };
}

export type RoundView = {
  id: string;
  side: "BUYER" | "OWNER";
  price: number | null;
  currency: string | null;
  qty: number | null;
  validTo: Date | null;
  note: string | null;
  authorName: string | null;
  createdAt: Date;
};

export type RequestView = {
  id: string;
  productId: string;
  productName: string;
  productSlug: string;
  buyerCompanyId: string;
  buyerName: string;
  ownerCompanyId: string;
  qty: number | null;
  countries: string[];
  validTo: Date | null;
  status: "OPEN" | "ACCEPTED" | "REJECTED" | "WITHDRAWN";
  lastSide: "BUYER" | "OWNER";
  decisionReason: string | null;
  createdAt: Date;
  rounds: RoundView[];
  /** Заведённая принятием строка прайса — итог торга стал ценой. */
  resultRowId: string | null;
};

const REQUEST_SELECT = {
  id: true,
  productId: true,
  buyerCompanyId: true,
  ownerCompanyId: true,
  qty: true,
  countries: true,
  validTo: true,
  status: true,
  lastSide: true,
  decisionReason: true,
  createdAt: true,
  product: { select: { name: true, slug: true } },
  buyerCompany: { select: { legalName: true, displayName: true } },
  result: { select: { id: true } },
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
      createdAt: true,
      author: { select: { username: true, name: true } },
    },
  },
} as const;

/* eslint-disable @typescript-eslint/no-explicit-any */
function requestView(raw: any): RequestView {
  return {
    id: raw.id,
    productId: raw.productId,
    productName: raw.product?.name ?? "",
    productSlug: raw.product?.slug ?? "",
    buyerCompanyId: raw.buyerCompanyId,
    buyerName: raw.buyerCompany ? raw.buyerCompany.displayName || raw.buyerCompany.legalName : "",
    ownerCompanyId: raw.ownerCompanyId,
    qty: raw.qty === null ? null : Number(raw.qty.toString()),
    countries: raw.countries ?? [],
    validTo: raw.validTo,
    status: raw.status,
    lastSide: raw.lastSide,
    decisionReason: raw.decisionReason,
    createdAt: raw.createdAt,
    resultRowId: raw.result?.id ?? null,
    rounds: (raw.rounds ?? []).map((r: any) => ({
      id: r.id,
      side: r.side,
      price: r.price === null ? null : Number(r.price.toString()),
      currency: r.currency,
      qty: r.qty === null ? null : Number(r.qty.toString()),
      validTo: r.validTo,
      note: r.note,
      // Наружу человек виден `@именем-входа` (решение BT).
      authorName: r.author?.username ? `@${r.author.username}` : null,
      createdAt: r.createdAt,
    })),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Торги по паспорту глазами производителя. */
export async function readProductRequests(productId: string): Promise<RequestView[]> {
  const rows = await prisma.priceRequest.findMany({
    // Оптовые торги: розничные заявки человека (слайс ER) читает своя дверь, и смешать их
    // на экране производителя нельзя — там нет ни покупателя-предприятия, ни строки прайса.
    where: { productId, kind: "WHOLESALE" },
    select: REQUEST_SELECT,
    orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
    take: 50,
  });
  return rows.map(requestView);
}

/** Торги этого покупателя по этому паспорту. */
export async function readBuyerRequests(productId: string, buyerCompanyId: string): Promise<RequestView[]> {
  const rows = await prisma.priceRequest.findMany({
    where: { productId, buyerCompanyId, kind: "WHOLESALE" },
    select: REQUEST_SELECT,
    orderBy: { updatedAt: "desc" },
    take: 20,
  });
  return rows.map(requestView);
}

export async function readRequest(id: string): Promise<RequestView | null> {
  const row = await prisma.priceRequest.findFirst({ where: { id, kind: "WHOLESALE" }, select: REQUEST_SELECT });
  return row ? requestView(row) : null;
}

/**
 * Цена для заказа поставщику (пункт 4 ТЗ: «заявки на закупку автоматически считаются по
 * действующему прайсу продавца»).
 *
 * Считается только когда поставщик — **предприятие платформы** и прайс у товара его: у
 * внешнего поставщика прайса в наших данных нет вовсе, и подставлять ему чужую цену
 * значило бы придумать факт. Ссылка на строку и есть ответ «почему такая цена».
 */
export async function wholesalePriceForSupply(input: {
  productId: string;
  buyerCompanyId: string;
  supplierCompanyId: string | null;
  qty: number;
  country: string | null;
}): Promise<{ price: number; currency: string; rowId: string; unit: string } | null> {
  if (!input.supplierCompanyId) return null;
  const product = await prisma.product.findFirst({
    where: { id: input.productId, deletedAt: null },
    select: { ownerCompanyId: true, createdByCompanyId: true, publishedAt: true },
  });
  if (!product) return null;
  // Распоряжается прайсом стюард (`sellerAccessActor`, EF): у бесхозного опубликованного
  // паспорта прайса нет ни у кого.
  const steward = product.ownerCompanyId ?? (product.publishedAt ? null : product.createdByCompanyId);
  if (!steward || steward !== input.supplierCompanyId) return null;

  const view = await readBuyerPrice({
    productId: input.productId,
    buyerCompanyId: input.buyerCompanyId,
    ownerCompanyId: steward,
    qty: input.qty,
    country: input.country,
  });
  if (!view?.resolved) return null;
  return {
    price: view.resolved.price,
    currency: view.resolved.currency,
    rowId: view.resolved.rowId,
    unit: view.resolved.unit,
  };
}
