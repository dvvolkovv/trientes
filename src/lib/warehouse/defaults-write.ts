/**
 * Запись складов «по умолчанию» (слайс IP). Одна дверь на две причины: кнопка «Завести
 * склады сами» на странице складов и выбор вида деятельности «Торговля» владельцем. Правило
 * плана — чистая `defaultWarehousePlan`, здесь только чтение фактов и запись.
 *
 * Имена складов пишутся словами языка того, кто нажал: имя склада — строка в базе, и
 * переводить её при показе было бы нечем (это обычное имя, которое потом правят руками).
 */
import { prisma } from "@/lib/prisma";
import { rawMessage } from "@/lib/messages-raw";
import { logCompanyAction } from "@/lib/company-team/journal";
import { defaultWarehouseOverflow, defaultWarehousePlan } from "@/lib/warehouse/defaults";

export async function ensureDefaultWarehouses(input: {
  companyId: string;
  actorUserId: string | null;
  locale: string;
}): Promise<{ created: number; overflow: number }> {
  const [existing, points] = await Promise.all([
    prisma.warehouse.findMany({
      where: { companyId: input.companyId },
      select: { kind: true, pointId: true, online: true, archivedAt: true },
    }),
    prisma.companyPoint.findMany({
      where: { companyId: input.companyId, status: "APPROVED", deletedAt: null, suspendedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true, type: true },
    }),
  ]);
  const plan = defaultWarehousePlan(existing, points);
  const overflow = defaultWarehouseOverflow(existing, points);
  if (plan.length === 0) return { created: 0, overflow };

  const mainName = await rawMessage(input.locale, "warehouses.defaults.main", {}, "Main warehouse");
  let created = 0;
  for (const p of plan) {
    const name =
      p.kind === "WHOLESALE"
        ? mainName
        : await rawMessage(input.locale, "warehouses.defaults.shelf", { point: p.pointName }, `Shelf · ${p.pointName}`);
    await prisma.warehouse.create({
      data: { companyId: input.companyId, kind: p.kind, name, pointId: p.pointId, online: p.online },
    });
    created++;
    await logCompanyAction({
      companyId: input.companyId,
      actorUserId: input.actorUserId,
      action: "WAREHOUSE_CREATED",
      subject: name,
      meta: { kind: p.kind, auto: true },
    });
  }
  return { created, overflow };
}
