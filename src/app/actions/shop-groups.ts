"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import { logCompanyAction } from "@/lib/company-team/journal";
import { SHOP_GROUP_MAX, moveInOrder, validateShopGroup, type ShopGroupInput } from "@/lib/shop-groups/rules";

type Result = { ok: true; id?: string } | { ok: false; reason: string };

async function gateFor(companyId: string) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { userId: null, gate: null };
  return { userId, gate: await editorCompany(companyId, userId) };
}

function refresh(companyId: string) {
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/groups`, "page");
  revalidatePath(`/[locale]/companies/${companyId}/showcase`, "page");
}

/**
 * Своя группа витрины (слайс JT). Правит тот, кто правит позиции (`products: EDIT`):
 * группа — способ показать свои же позиции, а не цена и не обещание покупателю.
 *
 * В ручную группу идут только позиции **этого** предприятия, у которых есть его
 * предложение: чужой паспорт без своей цены на его витрине не стоит вовсе, и отметка
 * такого была бы обещанием, которого полка не выполнит.
 */
export async function saveShopGroup(companyId: string, groupId: string | null, input: ShopGroupInput): Promise<Result> {
  const { userId, gate } = await gateFor(companyId);
  if (!userId) return { ok: false, reason: "unauth" };
  if (!canWrite(gate, "products")) return { ok: false, reason: "forbidden" };

  const parsed = validateShopGroup(input);
  if (!parsed.ok) return parsed;
  const data = parsed.data;

  if (groupId) {
    const own = await prisma.shopGroup.findFirst({ where: { id: groupId, companyId }, select: { id: true } });
    if (!own) return { ok: false, reason: "not_found" };
  } else {
    const count = await prisma.shopGroup.count({ where: { companyId } });
    if (count >= SHOP_GROUP_MAX) return { ok: false, reason: "too_many" };
  }

  let productIds: string[] = [];
  if (data.kind === "MANUAL") {
    const offers = await prisma.productOffer.findMany({
      where: { companyId, productId: { in: data.productIds } },
      select: { productId: true },
    });
    const known = new Set(offers.map((o) => o.productId));
    productIds = data.productIds.filter((id) => known.has(id));
    if (productIds.length === 0) return { ok: false, reason: "items_empty" };
  } else if (data.rule.rubricId) {
    const rubric = await prisma.rubric.findUnique({ where: { id: data.rule.rubricId }, select: { id: true } });
    if (!rubric) return { ok: false, reason: "rubric_invalid" };
  }

  // Ручная группа правила не несёт: переключение вида не должно оставлять в строке
  // прежнее правило, которое никто не читает.
  const rule = data.kind === "RULE" ? (data.rule as Prisma.InputJsonValue) : Prisma.DbNull;
  const id = await prisma.$transaction(async (tx) => {
    let gid = groupId;
    if (gid) {
      await tx.shopGroup.update({ where: { id: gid }, data: { name: data.name, kind: data.kind, rule } });
      await tx.shopGroupItem.deleteMany({ where: { groupId: gid } });
    } else {
      const last = await tx.shopGroup.findFirst({
        where: { companyId },
        orderBy: { sortOrder: "desc" },
        select: { sortOrder: true },
      });
      const created = await tx.shopGroup.create({
        data: { companyId, name: data.name, kind: data.kind, rule, sortOrder: (last?.sortOrder ?? -1) + 1 },
        select: { id: true },
      });
      gid = created.id;
    }
    if (productIds.length > 0) {
      await tx.shopGroupItem.createMany({
        data: productIds.map((productId) => ({ groupId: gid!, productId })),
        skipDuplicates: true,
      });
    }
    return gid;
  });

  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "SHOP_GROUP_SAVED",
    subject: data.name,
    meta: { groupId: id, kind: data.kind, items: data.kind === "MANUAL" ? productIds.length : null, created: !groupId },
  });
  refresh(companyId);
  return { ok: true, id };
}

/**
 * Удаление группы. Группа — раскладка полки, а не документ: обязательств перед
 * покупателем у неё нет, поэтому её не архивируют, а убирают; след — строка журнала.
 */
export async function deleteShopGroup(companyId: string, groupId: string): Promise<Result> {
  const { userId, gate } = await gateFor(companyId);
  if (!userId) return { ok: false, reason: "unauth" };
  if (!canWrite(gate, "products")) return { ok: false, reason: "forbidden" };
  const row = await prisma.shopGroup.findFirst({ where: { id: groupId, companyId }, select: { name: true } });
  if (!row) return { ok: false, reason: "not_found" };
  await prisma.shopGroup.delete({ where: { id: groupId } });
  await logCompanyAction({ companyId, actorUserId: userId, action: "SHOP_GROUP_DELETED", subject: row.name });
  refresh(companyId);
  return { ok: true };
}

/** Порядок полок на витрине: соседи меняются местами. */
export async function moveShopGroup(companyId: string, groupId: string, dir: -1 | 1): Promise<Result> {
  const { userId, gate } = await gateFor(companyId);
  if (!userId) return { ok: false, reason: "unauth" };
  if (!canWrite(gate, "products")) return { ok: false, reason: "forbidden" };
  const rows = await prisma.shopGroup.findMany({
    where: { companyId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { id: true },
  });
  const moved = moveInOrder(rows, rows.findIndex((r) => r.id === groupId), dir === -1 ? -1 : 1);
  if (!moved) return { ok: false, reason: "cannot_move" };
  await prisma.$transaction(moved.map((r, i) => prisma.shopGroup.update({ where: { id: r.id }, data: { sortOrder: i } })));
  refresh(companyId);
  return { ok: true };
}
