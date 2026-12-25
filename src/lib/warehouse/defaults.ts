/**
 * Склады, которые предприятие получает само (слайс IP, ТЗ аналитика «Путь продавца»,
 * шаг 1: «склады создаются сами — основной склад и по одной полке на каждую точку»).
 *
 * Правило — чистая функция над тем, что уже есть: заводим **только недостающее**.
 * Повторный вызов ничего не плодит (идемпотентность по построению), а склад, который
 * человек завёл руками, не дублируется: полка на точке уже есть — второй не будет.
 * Архивный склад «есть» не считается: его убрали нарочно, и вернуть его — дело человека
 * (`restoreWarehouse`), а не наше.
 */
import { MAX_WAREHOUSES } from "@/lib/warehouse/rules";

export type ExistingWarehouse = {
  kind: "WHOLESALE" | "SHELF" | "THIRD_PARTY";
  pointId: string | null;
  online: boolean;
  archivedAt: Date | null;
};

export type ShelfPoint = { id: string; name: string; type: string };

export type PlannedWarehouse =
  | { kind: "WHOLESALE"; role: "main"; pointId: null; online: false }
  | { kind: "SHELF"; role: "point"; pointId: string; pointName: string; online: boolean };

export function defaultWarehousePlan(
  existing: readonly ExistingWarehouse[],
  points: readonly ShelfPoint[],
): PlannedWarehouse[] {
  const live = existing.filter((w) => !w.archivedAt);
  const plan: PlannedWarehouse[] = [];
  if (!live.some((w) => w.kind === "WHOLESALE")) {
    plan.push({ kind: "WHOLESALE", role: "main", pointId: null, online: false });
  }
  const shelved = new Set(live.filter((w) => w.kind === "SHELF" && w.pointId).map((w) => w.pointId));
  for (const p of points) {
    if (shelved.has(p.id)) continue;
    // Полка онлайн-точки — онлайн-полка: в «где взять» она говорит «онлайн», а не адрес.
    plan.push({ kind: "SHELF", role: "point", pointId: p.id, pointName: p.name, online: p.type === "ONLINE" });
  }
  // Потолок складов общий с ручным заведением: молча перешагнуть его нельзя, поэтому
  // план обрезается до остатка, а вызывающий называет, сколько не завелось (правило BK).
  const room = Math.max(0, MAX_WAREHOUSES - live.length);
  return plan.slice(0, room);
}

/** Сколько недостающего не влезло под потолок — число для честной строки на экране. */
export function defaultWarehouseOverflow(
  existing: readonly ExistingWarehouse[],
  points: readonly ShelfPoint[],
): number {
  const live = existing.filter((w) => !w.archivedAt);
  const full =
    (live.some((w) => w.kind === "WHOLESALE") ? 0 : 1) +
    points.filter((p) => !live.some((w) => w.kind === "SHELF" && w.pointId === p.id)).length;
  return Math.max(0, full - defaultWarehousePlan(existing, points).length);
}
