/**
 * Факты для стадий списка товаров (слайс IP). Три запроса на страницу, а не запрос на
 * строку (дефект производительности AD). «Продаётся» читается тем же условием, что
 * витрина (`SELLABLE_OFFER`), а «доступный остаток» — тем же, что касса и «где взять»
 * (`availableStockWhere`): своего правила об одном и том же здесь нет (урок BX).
 */
import { prisma } from "@/lib/prisma";
import { SELLABLE_OFFER } from "@/lib/products/offers-rules";
import { availableStockWhere } from "@/lib/warehouse/lots";
import { productStage, type ProductStage, type StageInput } from "@/lib/products/stages";

type StageRow = { id: string; kind: string; publishedAt: Date | null };

export async function readProductStages(
  companyId: string,
  rows: ReadonlyArray<StageRow>,
): Promise<Map<string, ProductStage>> {
  const facts = await readProductStageFacts(companyId, rows);
  const out = new Map<string, ProductStage>();
  for (const [id, f] of facts) out.set(id, productStage(f));
  return out;
}

/**
 * Факты стадии по каждой позиции. Их читает и список (плитки), и карточка товара
 * (полоса стадий, слайс IQ): одна выборка на оба места, иначе «на полке» в списке и
 * «на полке» в карточке разошлись бы.
 */
export async function readProductStageFacts(
  companyId: string,
  rows: ReadonlyArray<StageRow>,
): Promise<Map<string, StageInput>> {
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return new Map();
  const [offers, sellable, balances, slots] = await Promise.all([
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
    // Будущие занятия (слайс IY) — тем же условием, что публичное расписание: живой слот
    // в будущем. Один `groupBy` на страницу, а не запрос на строку.
    prisma.classSlot.groupBy({
      by: ["productId"],
      where: { companyId, productId: { in: ids }, status: "SCHEDULED", startsAt: { gt: new Date() } },
      _count: { _all: true },
    }),
  ]);
  const slotsBy = new Map(slots.map((s) => [s.productId, s._count._all]));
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
  const out = new Map<string, StageInput>();
  for (const r of rows) {
    const o = offerBy.get(r.id);
    const f = facts.get(r.id) ?? { shelf: 0, store: 0, ever: false };
    out.set(r.id, {
      published: r.publishedAt !== null,
      kind: r.kind,
      offer: o ? { sellable: sellableIds.has(r.id), lowQty: o.stockLowQty === null ? null : Number(o.stockLowQty) } : null,
      shelfQty: f.shelf,
      storeQty: f.store,
      everStocked: f.ever,
      futureSlots: slotsBy.get(r.id) ?? 0,
    });
  }
  return out;
}
