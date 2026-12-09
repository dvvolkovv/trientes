/**
 * Прогон автозаказа. Спеки
 * `docs/superpowers/specs/2026-11-19-supplier-portal-autoorder-design.md` (BI) и
 * `docs/superpowers/specs/2026-12-08-wpp-purchase-request-design.md` (EV, ТЗ WPP 15.5).
 *
 * Прогон **формирует черновик**, а не отправляет заказ: ТЗ говорит «система формирует
 * заявку», и это ровно то, что мы делаем — отправка остаётся обещанием человека.
 *
 * Раз в сутки, а не в час: порог меряется днями поставки, и частый прогон ничего не
 * ускорит (тот же разбор, что у лестницы жалоб AQ).
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logCompanyAction } from "@/lib/company-team/journal";
import { notifySupplyEvent, supplyManagers } from "@/lib/supply/notify";
import { ensureProducerSupplier } from "@/lib/supply/producer-supplier";
import { producerTarget } from "@/lib/supply/passport";
import { availableStockWhere } from "@/lib/warehouse/lots";
import {
  reorderPlan,
  resolveResponsible,
  type ReorderCandidate,
  type ResponsibleEntry,
} from "@/lib/supply/reorder";

export type ReorderSweepStats = {
  rules: number;
  drafts: number;
  lines: number;
  skippedOpenOrder: number;
  /** Черновиков, адресованных живому товароведу (ТЗ 15.5). */
  assigned: number;
  /** Строк с поправкой: акция или тренд продаж. */
  suggestions: number;
  /** Правил «у производителя паспорта», которым адресата назвать нечем (слайс EW). */
  skippedNoProducer: number;
};

/** Окно темпа продаж: месяц, и предыдущий такой же — для тренда. */
const WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;

type SalesRow = { wid: string; pid: string; recent: Prisma.Decimal | number; prev: Prisma.Decimal | number };

/**
 * Продажи по паре «склад × товар» двумя окнами. Один запрос вместо выборки всех строк
 * чеков: сумма по складу живёт в `Sale`, а товар в `SaleLine`, и `groupBy` Prisma через
 * связь не считает. Отменённый чек продажей не является (решение CL).
 */
async function readSales(
  warehouseIds: readonly string[],
  productIds: readonly string[],
  now: Date,
): Promise<Map<string, { recent: number; prev: number }>> {
  const recentFrom = new Date(now.getTime() - WINDOW_DAYS * DAY_MS);
  const prevFrom = new Date(now.getTime() - 2 * WINDOW_DAYS * DAY_MS);
  const out = new Map<string, { recent: number; prev: number }>();
  if (warehouseIds.length === 0 || productIds.length === 0) return out;
  try {
    const rows = await prisma.$queryRaw<SalesRow[]>`
      SELECT s."warehouseId" AS wid,
             l."productId" AS pid,
             SUM(CASE WHEN s."createdAt" >= ${recentFrom} THEN l."qty" ELSE 0 END) AS recent,
             SUM(CASE WHEN s."createdAt" <  ${recentFrom} THEN l."qty" ELSE 0 END) AS prev
        FROM "SaleLine" l
        JOIN "Sale" s ON s."id" = l."saleId"
       WHERE s."status" = 'COMPLETED'
         AND s."createdAt" >= ${prevFrom}
         AND s."warehouseId" = ANY(${warehouseIds as string[]})
         AND l."productId" = ANY(${productIds as string[]})
       GROUP BY 1, 2`;
    for (const r of rows) {
      if (!r.wid || !r.pid) continue;
      out.set(`${r.wid}:${r.pid}`, { recent: Number(r.recent), prev: Number(r.prev) });
    }
  } catch (error) {
    // Темп продаж — уточнение, а не условие: без него прогон работает как до слайса EV.
    console.error("reorder_sales_failed", error);
  }
  return out;
}

type RawRule = {
  id: string;
  companyId: string;
  warehouseId: string;
  productId: string;
  supplierId: string | null;
  toProducer: boolean;
  product: { ownerCompanyId: string | null; createdByCompanyId: string | null; publishedAt: Date | null };
};

/**
 * Адресат правила «заказывать у производителя паспорта» (слайс EW, ТЗ 15.5: «позиции
 * группируются по производителю (владельцу паспорта) или поставщику»).
 *
 * Строку поставщика заводит та же функция, что нажатие человека (`ensureProducerSupplier`
 * в `lib`): у заведения один автор, и вторая копия разошлась бы с первой (правило BI).
 * Автора у прогона нет вовсе — в журнале это `by: "system"` (приём CO).
 */
async function resolveProducers<T extends RawRule>(rules: readonly T[]): Promise<{ rules: T[]; skipped: number }> {
  const out: T[] = [];
  let skipped = 0;
  // Производителей на прогон немного, и один обслуживает многие правила: карта
  // «предприятие-покупатель × производитель → поставщик» считается один раз.
  const cache = new Map<string, string | null>();
  for (const rule of rules) {
    if (!rule.toProducer) {
      if (rule.supplierId) out.push(rule);
      else skipped += 1;
      continue;
    }
    const target = producerTarget(rule.product, { buyerCompanyId: rule.companyId, producerLive: true });
    if (!target.ok) {
      skipped += 1;
      continue;
    }
    const cacheKey = `${rule.companyId}:${target.producerCompanyId}`;
    let supplierId = cache.get(cacheKey);
    if (supplierId === undefined) {
      const producer = await prisma.company.findFirst({
        where: { id: target.producerCompanyId, status: "APPROVED", suspendedAt: null, deletedAt: null },
        select: { displayName: true, legalName: true },
      });
      supplierId = producer
        ? ((
            await ensureProducerSupplier({
              buyerCompanyId: rule.companyId,
              producerCompanyId: target.producerCompanyId,
              producerName: producer.displayName || producer.legalName,
              actorUserId: null,
            })
          )?.id ?? null)
        : null;
      cache.set(cacheKey, supplierId);
    }
    if (!supplierId) {
      skipped += 1;
      continue;
    }
    out.push({ ...rule, supplierId });
  }
  return { rules: out, skipped };
}

export async function runReorderSweep(now: Date = new Date()): Promise<ReorderSweepStats> {
  const rules = await prisma.reorderRule.findMany({
    select: {
      id: true,
      companyId: true,
      warehouseId: true,
      productId: true,
      supplierId: true,
      // Адресат «производитель паспорта» (слайс EW): его называет сам паспорт, и строку
      // поставщика прогон находит или заводит сам.
      toProducer: true,
      minQty: true,
      targetQty: true,
      leadTimeDays: true,
      packSize: true,
      // Снятое надзором предприятие заказов не формирует: оно и в кабинете только читает.
      company: { select: { suspendedAt: true, deletedAt: true } },
      warehouse: { select: { archivedAt: true } },
      supplier: { select: { archivedAt: true } },
      // Категория — ось адресации черновика (ТЗ 15.5: «по позициям, категориям или складам»).
      // Стюард — адресат заявки у правила «заказывать у производителя» (слайс EW).
      product: {
        select: {
          deletedAt: true,
          category: true,
          ownerCompanyId: true,
          createdByCompanyId: true,
          // Опубликованный бесхозный паспорт производителя не имеет вовсе
          // (`sellerAccessActor`) — поймано живым прогоном EW.
          publishedAt: true,
        },
      },
    },
  });

  const alive = rules.filter(
    (r) =>
      !r.company.suspendedAt &&
      !r.company.deletedAt &&
      !r.warehouse.archivedAt &&
      !r.supplier?.archivedAt &&
      !r.product.deletedAt,
  );
  // Правило «у производителя паспорта» получает адресата здесь: прогон резолвит стюарда,
  // находит или заводит строку поставщика — и дальше работает прежняя группировка «одна
  // заявка — один получатель». Нет производителя, он не залистован или это мы сами —
  // правило **пропускается с названной причиной** (правило BK: no silent caps).
  const resolved = await resolveProducers(alive);
  const live = resolved.rules;
  if (live.length === 0) {
    console.log(`reorder sweep ok: 0 rules${resolved.skipped > 0 ? ` (no producer: ${resolved.skipped})` : ""}`);
    return {
      rules: 0,
      drafts: 0,
      lines: 0,
      skippedOpenOrder: 0,
      assigned: 0,
      suggestions: 0,
      skippedNoProducer: resolved.skipped,
    };
  }

  const warehouseIds = [...new Set(live.map((r) => r.warehouseId))];
  const productIds = [...new Set(live.map((r) => r.productId))];
  const companyIds = [...new Set(live.map((r) => r.companyId))];

  const [balances, transit, openLines, responsibles, promos, sales] = await Promise.all([
    prisma.stockBalance.findMany({
      // Доступный остаток (слайс EY): просроченную партию заказывать надо, а не считать
      // её запасом — иначе прогон молчит, пока на полке лежит то, что нельзя продать.
      where: { warehouseId: { in: warehouseIds }, productId: { in: productIds }, ...availableStockWhere() },
      select: { warehouseId: true, productId: true, qty: true },
    }),
    // Товар у перевозчика уже куплен: без этого прогон каждое утро заказывает то, что едет.
    prisma.stockMovement.findMany({
      where: { status: "IN_TRANSIT", toWarehouseId: { in: warehouseIds }, productId: { in: productIds } },
      select: { toWarehouseId: true, productId: true, qty: true },
    }),
    // Незакрытый заказ по этой паре молчит целиком — иначе за неделю молчания кладовщика
    // в очереди лежало бы семь одинаковых черновиков.
    prisma.supplyOrderLine.findMany({
      where: {
        productId: { in: productIds },
        order: { status: { in: ["DRAFT", "SENT", "CONFIRMED", "SHIPPED"] }, warehouseId: { in: warehouseIds } },
      },
      select: { productId: true, qty: true, receivedQty: true, order: { select: { warehouseId: true } } },
    }),
    prisma.supplyResponsible.findMany({
      where: { companyId: { in: companyIds } },
      select: { companyId: true, scope: true, scopeKey: true, userId: true },
    }),
    // Своя запланированная акция продавца (слайс EU) — «плановые акции» из ТЗ 15.5.
    // Чужая акция к нашему складу отношения не имеет, поэтому отбор по предприятию.
    prisma.offerPromo.findMany({
      where: {
        companyId: { in: companyIds },
        productId: { in: productIds },
        stoppedAt: null,
        endsAt: { gt: now },
      },
      orderBy: { startsAt: "asc" },
      select: {
        companyId: true,
        productId: true,
        warehouseId: true,
        startsAt: true,
        endsAt: true,
        discountPercent: true,
      },
    }),
    readSales(warehouseIds, productIds, now),
  ]);

  const key = (w: string, p: string) => `${w}:${p}`;
  // Партий у товара может быть несколько (слайс EY): остаток пары — их сумма.
  const onHand = new Map<string, number>();
  for (const b of balances) {
    const k = key(b.warehouseId, b.productId);
    onHand.set(k, (onHand.get(k) ?? 0) + Number(b.qty));
  }
  const inTransit = new Map<string, number>();
  for (const m of transit) {
    if (!m.toWarehouseId) continue;
    const k = key(m.toWarehouseId, m.productId);
    inTransit.set(k, (inTransit.get(k) ?? 0) + Number(m.qty));
  }
  const ordered = new Map<string, number>();
  const openPairs = new Set<string>();
  for (const l of openLines) {
    if (!l.order.warehouseId) continue;
    const k = key(l.order.warehouseId, l.productId);
    openPairs.add(k);
    ordered.set(k, (ordered.get(k) ?? 0) + Math.max(0, Number(l.qty) - Number(l.receivedQty)));
  }
  const byCompany = new Map<string, ResponsibleEntry[]>();
  for (const r of responsibles) {
    const list = byCompany.get(r.companyId) ?? [];
    list.push({ scope: r.scope, scopeKey: r.scopeKey, userId: r.userId });
    byCompany.set(r.companyId, list);
  }

  const candidates: ReorderCandidate[] = live.map((r) => {
    const k = key(r.warehouseId, r.productId);
    const sold = sales.get(k) ?? null;
    // Акция склада сильнее акции «везде»: цена и акция принадлежат месту (решение EU).
    const promo =
      promos.find(
        (p) => p.companyId === r.companyId && p.productId === r.productId && p.warehouseId === r.warehouseId,
      ) ??
      promos.find(
        (p) => p.companyId === r.companyId && p.productId === r.productId && p.warehouseId === null,
      ) ??
      null;
    return {
      ruleId: r.id,
      companyId: r.companyId,
      warehouseId: r.warehouseId,
      productId: r.productId,
      // После `resolveProducers` адресат есть у каждого живого правила: правило без него
      // пропущено с причиной.
      supplierId: r.supplierId as string,
      minQty: Number(r.minQty),
      targetQty: Number(r.targetQty),
      onHand: onHand.get(k) ?? 0,
      inTransit: inTransit.get(k) ?? 0,
      onOrder: ordered.get(k) ?? 0,
      hasOpenOrder: openPairs.has(k),
      leadTimeDays: r.leadTimeDays,
      packSize: r.packSize ? Number(r.packSize) : null,
      velocityPerDay: sold ? sold.recent / WINDOW_DAYS : null,
      soldRecent: sold ? sold.recent : null,
      soldPrev: sold ? sold.prev : null,
      promo: promo
        ? {
            startsAt: promo.startsAt,
            endsAt: promo.endsAt,
            discountPercent: promo.discountPercent ? Number(promo.discountPercent) : null,
          }
        : null,
      assigneeId: resolveResponsible(byCompany.get(r.companyId) ?? [], {
        productId: r.productId,
        categoryKey: r.product.category ?? null,
        warehouseId: r.warehouseId,
      }),
    };
  });

  const plans = reorderPlan(candidates, now);
  let lines = 0;
  let suggestions = 0;
  let assigned = 0;

  for (const plan of plans) {
    try {
      const order = await prisma.supplyOrder.create({
        data: {
          companyId: plan.companyId,
          supplierId: plan.supplierId,
          warehouseId: plan.warehouseId,
          status: "DRAFT",
          autoDrafted: true,
          assigneeId: plan.assigneeId,
          lines: {
            create: plan.lines.map((l) => ({
              productId: l.productId,
              qty: new Prisma.Decimal(l.qty),
              autoReason: l.reasons as unknown as Prisma.InputJsonValue,
              suggestedQty: l.suggestedQty === null ? null : new Prisma.Decimal(l.suggestedQty),
              suggestReason:
                l.suggestReasons.length > 0 ? (l.suggestReasons as unknown as Prisma.InputJsonValue) : undefined,
            })),
          },
        },
        select: { id: true, supplier: { select: { name: true } }, company: { select: { displayName: true } } },
      });
      lines += plan.lines.length;
      suggestions += plan.lines.filter((l) => l.suggestedQty !== null).length;
      if (plan.assigneeId) assigned += 1;
      await logCompanyAction({
        companyId: plan.companyId,
        // Автор — прогон, а не человек: `null` в журнале читается как «система».
        actorUserId: null,
        action: "ORDER_CREATED",
        subject: order.supplier.name,
        // `by: "system"` — потому что пустой автор в журнале означает «участника
        // удалили» (связь `SET NULL`), а здесь автора не было вовсе: это прогон.
        meta: { autoDrafted: true, lines: plan.lines.length, by: "system" },
      });
      // Весть адресная, если ответственный назначен: иначе черновик лежит в общем котле
      // и лично его не видит никто (ТЗ 15.5). Нет ответственного — зовём всех, кто
      // вправе вести заказы, как было до слайса.
      await notifySupplyEvent({
        kind: "autodraft",
        userIds: plan.assigneeId ? [plan.assigneeId] : await supplyManagers(plan.companyId),
        companyId: plan.companyId,
        companyName: order.company.displayName,
        orderId: order.id,
      });
    } catch (error) {
      // Сбой по одному предприятию не должен ронять прогон остальных.
      console.error("reorder_draft_failed", plan.companyId, plan.supplierId, error);
    }
  }

  const stats: ReorderSweepStats = {
    rules: live.length,
    drafts: plans.length,
    lines,
    skippedOpenOrder: candidates.filter((c) => c.hasOpenOrder).length,
    assigned,
    suggestions,
    skippedNoProducer: resolved.skipped,
  };
  console.log(`reorder sweep ok: ${JSON.stringify(stats)}`);
  return stats;
}
