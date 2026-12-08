"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import { pointScopeAllows } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { parseSale, type SaleInput } from "@/lib/promos/offer-sale";
import { readSaleLimits } from "@/lib/promos/offer-sale-read";

type Fail = { ok: false; reason: string; limit?: number };
const fail = (reason: string, limit?: number): Fail => ({ ok: false, reason, limit });

async function requireUser() {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

/**
 * Запуск акции по своему предложению (ТЗ WPP 25.1), слайс EU.
 *
 * Право — `pricing: EDIT`: уценка это цена, и ставит её тот, кто ставит цену (BE).
 * Пределы задаёт производитель политикой паспорта, а предприятие — своим сотрудникам;
 * берётся пересечение (`readSaleLimits`). За пределом — отказ **вслух с числом**, а
 * согласование идёт существующей дверью торга прайса (EQ): второго пути к ней не
 * заводим (правило BI).
 */
export async function startOfferSale(companyId: string, productId: string, input: SaleInput) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "pricing")) return fail("forbidden");

  const offer = await prisma.productOffer.findFirst({
    where: { companyId, productId, status: "ACTIVE" },
    select: { id: true, product: { select: { slug: true, name: true } } },
  });
  // Акция без живого предложения — уценка того, что не продаётся: цены у неё нет.
  if (!offer) return fail("offer_missing");

  const now = new Date();
  const limits = await readSaleLimits(productId, companyId);
  const parsed = parseSale(input, limits, now);
  if (!parsed.ok) return fail(parsed.reason, parsed.limit);
  const value = parsed.value;

  // Привязка к складу: свой, живой и в участке сотрудника (правило BE). Чужой склад не
  // отвергается молча — иначе уценка действовала бы не там, где думает продавец.
  if (value.warehouseId) {
    const shelf = await prisma.warehouse.findFirst({
      where: { id: value.warehouseId, companyId, archivedAt: null },
      select: { id: true, pointId: true },
    });
    if (!shelf) return fail("warehouse_unknown");
    if (!pointScopeAllows(gate!.pointScope, shelf.pointId)) return fail("forbidden");
  }

  // Одна живая акция на предложение: две уценки одной вещи у одного продавца — и
  // покупатель не знает, какая настоящая (дословно правило BC об одном предложении).
  const running = await prisma.offerPromo.findFirst({
    where: { offerId: offer.id, stoppedAt: null, endsAt: { gt: now } },
    select: { id: true },
  });
  if (running) return fail("promo_active");

  const created = await prisma.offerPromo.create({
    data: {
      offerId: offer.id,
      companyId,
      productId,
      discountPercent: value.discountPercent === null ? null : new Prisma.Decimal(value.discountPercent),
      cashbackPercent: value.cashbackPercent === null ? null : new Prisma.Decimal(value.cashbackPercent),
      bulkDeal: value.bulkDeal,
      urgent: value.urgent,
      note: value.note,
      warehouseId: value.warehouseId,
      endsAt: value.endsAt,
      createdById: userId,
    },
    select: { id: true },
  });

  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "OFFER_SALE_STARTED",
    subject: offer.product.name,
    meta: {
      discountPercent: value.discountPercent,
      cashbackPercent: value.cashbackPercent,
      endsAt: value.endsAt.toISOString(),
      urgent: value.urgent,
      bulkDeal: value.bulkDeal,
      warehouseId: value.warehouseId,
    },
  });

  revalidatePath(`/[locale]/product/${offer.product.slug}`, "page");
  revalidatePath(`/[locale]/companies/${companyId}`, "page");
  return { ok: true as const, id: created.id };
}

/**
 * Досрочная остановка. Правки у акции нет: правка меняла бы обещание под покупателем, а
 * строка остаётся историей (ТЗ 25.3 «что и почему уценялось»).
 */
export async function stopOfferSale(companyId: string, saleId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  if (!canWrite(await editorCompany(companyId, userId), "pricing")) return fail("forbidden");

  const sale = await prisma.offerPromo.findFirst({
    where: { id: saleId, companyId },
    select: { id: true, stoppedAt: true, product: { select: { name: true, slug: true } } },
  });
  if (!sale) return fail("not_found");
  if (sale.stoppedAt) return fail("already_stopped");

  // Условным обновлением: два нажатия не остановят акцию дважды и не перепишут автора.
  const done = await prisma.offerPromo.updateMany({
    where: { id: saleId, stoppedAt: null },
    data: { stoppedAt: new Date(), stoppedById: userId },
  });
  if (done.count === 0) return fail("already_stopped");

  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "OFFER_SALE_STOPPED",
    subject: sale.product.name,
  });
  revalidatePath(`/[locale]/product/${sale.product.slug}`, "page");
  revalidatePath(`/[locale]/companies/${companyId}`, "page");
  return { ok: true as const };
}
