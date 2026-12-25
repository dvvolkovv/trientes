/**
 * Факты для стадий списка товаров (слайс IP). Три запроса на страницу, а не запрос на
 * строку (дефект производительности AD). «Продаётся» читается тем же условием, что
 * витрина (`SELLABLE_OFFER`), а «доступный остаток» — тем же, что касса и «где взять»
 * (`availableStockWhere`): своего правила об одном и том же здесь нет (урок BX).
 */
import { prisma } from "@/lib/prisma";
import { SELLABLE_OFFER } from "@/lib/products/offers-rules";
import { availableStockWhere } from "@/lib/warehouse/lots";
import { productStage, type ProductStage } from "@/lib/products/stages";

export async function readProductStages(
  companyId: string,
  rows: ReadonlyArray<{ id: string; kind: string; publishedAt: Date | null }>,
): Promise<Map<string, ProductStage>> {
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return new Map();
  const [offers, sellable, balances] = await Promise.all([
    prisma.productOffer.findMany({
      where: { companyId, productId: { in: ids } },
      select: { productId: true, stockLowQty: true },
    }),
    prisma.productOffer.findMany({
      where: { companyId, productId: { in: ids }, ...SELLABLE_OFFER },
      select: { productId: true },
    }),
    // stock-all: «было ли когда-нибудь» требует и нулевые, и просроченные строки; доступный
    // остаток считается ниже тем же правилом, что у кассы.
    prisma.stockBalance.findMany({
      where: { productId: { in: ids }, warehouse: { companyId, archivedAt: null } },
      select: { productId: true, qty: true, expiresAt: true, recalledAt: true, warehouse: { select: { kind: true } } },
    }),
  ]);
  const sellableIds = new Set(sellable.map((o) => o.productId));
  const offerBy = new Map(offers.map((o) => [o.productId, o]));
  const avail = availableStockWhere();
  const facts = new Map<string, { shelf: number; store: number; ever: boolean }>();
  for (const b of balances) {
    const f = facts.get(b.productId) ?? { shelf: 0, store: 0, ever: false };
    f.ever = true;
    const usable = b.expiresAt.getTime() > avail.expiresAt.gt.getTime() && b.recalledAt === null;
    const qty = usable ? Number(b.qty) : 0;
    if (b.warehouse.kind === "SHELF") f.shelf += qty;
    else f.store += qty;
    facts.set(b.productId, f);
  }
  const out = new Map<string, ProductStage>();
  for (const r of rows) {
    const o = offerBy.get(r.id);
    const f = facts.get(r.id) ?? { shelf: 0, store: 0, ever: false };
    out.set(
      r.id,
      productStage({
        published: r.publishedAt !== null,
        kind: r.kind,
        offer: o ? { sellable: sellableIds.has(r.id), lowQty: o.stockLowQty === null ? null : Number(o.stockLowQty) } : null,
        shelfQty: f.shelf,
        storeQty: f.store,
        everStocked: f.ever,
      }),
    );
  }
  return out;
}
