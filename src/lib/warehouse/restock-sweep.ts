/**
 * Прогон «доложить со склада» (слайс IQ). Чистое правило — `restock.ts`.
 *
 * Задача заводится **без автора** (`createdById = null`, приём правил CO): её поставил
 * не человек, и принять работу может носитель `tasks: EDIT` (решение BF). Без
 * исполнителя — «кто возьмёт»: кому из команды доложить полку, мы не знаем, а
 * безадресный звонок будил бы всех (правило AO).
 *
 * Дубля нет по построению: открытая задача с этим товаром и этой полкой — любая, хоть
 * поставленная человеком, — гасит прогон. Иначе за неделю молчания кладовщика лежало бы
 * семь одинаковых поручений (тот же разбор, что у черновиков автозаказа BI).
 *
 * Потолки задач BF главнее прогона: робот не должен обходить ограничитель, который
 * человек обойти не может (дословно правило CO).
 */
import { prisma } from "@/lib/prisma";
import { DAILY_TASKS, MAX_OPEN_TASKS } from "@/lib/company-tasks/rules";
import { availableStockWhere } from "@/lib/warehouse/lots";
import { countsPieces } from "@/lib/products/kinds";
import { rawMessage } from "@/lib/messages-raw";
import { restockNeeds, type RestockShelf } from "@/lib/warehouse/restock";

export type RestockStats = { offers: number; created: number; skippedLimit: number };

function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export async function runRestockSweep(now: Date = new Date()): Promise<RestockStats> {
  const stats: RestockStats = { offers: 0, created: 0, skippedLimit: 0 };
  const offers = await prisma.productOffer.findMany({
    where: {
      stockLowQty: { not: null },
      company: { deletedAt: null, suspendedAt: null },
      product: { deletedAt: null },
    },
    select: {
      companyId: true,
      productId: true,
      stockLowQty: true,
      product: { select: { name: true, kind: true } },
    },
    take: 2000,
  });
  const relevant = offers.filter((o) => countsPieces(o.product.kind));
  stats.offers = relevant.length;
  if (relevant.length === 0) return stats;

  const avail = availableStockWhere(now);
  const byCompany = new Map<string, typeof relevant>();
  for (const o of relevant) byCompany.set(o.companyId, [...(byCompany.get(o.companyId) ?? []), o]);

  for (const [companyId, list] of byCompany) {
    const productIds = list.map((o) => o.productId);
    const [balances, openTasks, owner, openCount, todayCount] = await Promise.all([
      // stock-all: строка нулевой полки нужна — «лежал здесь и кончился» и есть повод;
      // доступный остаток отбирается ниже тем же правилом, что у кассы.
      prisma.stockBalance.findMany({
        where: { productId: { in: productIds }, warehouse: { companyId, archivedAt: null } },
        select: {
          productId: true,
          qty: true,
          expiresAt: true,
          recalledAt: true,
          warehouse: { select: { id: true, name: true, kind: true, pointId: true } },
        },
      }),
      prisma.companyTask.findMany({
        where: {
          companyId,
          productId: { in: productIds },
          warehouseId: { not: null },
          status: { notIn: ["DONE", "CANCELLED"] },
        },
        select: { productId: true, warehouseId: true },
      }),
      prisma.companyMember.findFirst({
        where: { companyId, role: "OWNER" },
        orderBy: { createdAt: "asc" },
        select: { user: { select: { preferredLocale: true } } },
      }),
      prisma.companyTask.count({ where: { companyId, status: { notIn: ["DONE", "CANCELLED"] } } }),
      prisma.companyTask.count({ where: { companyId, createdAt: { gte: startOfUtcDay(now) } } }),
    ]);
    let open = openCount;
    let today = todayCount;
    const locale = owner?.user.preferredLocale ?? "en";

    for (const offer of list) {
      const shelves = new Map<string, RestockShelf>();
      let storeQty = 0;
      for (const b of balances) {
        if (b.productId !== offer.productId) continue;
        const usable = b.expiresAt.getTime() > avail.expiresAt.gt.getTime() && b.recalledAt === null;
        const qty = usable ? Number(b.qty) : 0;
        if (b.warehouse.kind === "SHELF") {
          const s = shelves.get(b.warehouse.id) ?? {
            warehouseId: b.warehouse.id,
            name: b.warehouse.name,
            pointId: b.warehouse.pointId,
            qty: 0,
          };
          s.qty += qty;
          shelves.set(b.warehouse.id, s);
        } else {
          storeQty += qty;
        }
      }
      const openTaskShelves = new Set(
        openTasks.filter((t) => t.productId === offer.productId).map((t) => t.warehouseId as string),
      );
      const needs = restockNeeds({
        lowQty: offer.stockLowQty === null ? null : Number(offer.stockLowQty),
        shelves: [...shelves.values()],
        storeQty,
        openTaskShelves,
      });
      for (const need of needs) {
        if (open >= MAX_OPEN_TASKS || today >= DAILY_TASKS) {
          stats.skippedLimit += 1;
          continue;
        }
        const vars = { product: offer.product.name, shelf: need.name };
        const details = await rawMessage(locale, "cabinetTasks.restock.details", {
          ...vars,
          qty: need.qty,
          low: need.lowQty,
          store: need.storeQty,
        });
        await prisma.companyTask.create({
          data: {
            companyId,
            title: (await rawMessage(locale, "cabinetTasks.restock.title", vars)).slice(0, 200),
            details: details.slice(0, 4000),
            priority: need.qty <= 0 ? "HIGH" : "NORMAL",
            createdById: null,
            productId: offer.productId,
            warehouseId: need.warehouseId,
            pointId: need.pointId,
          },
        });
        open += 1;
        today += 1;
        stats.created += 1;
      }
    }
  }
  return stats;
}
