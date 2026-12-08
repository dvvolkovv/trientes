"use server";

/**
 * Паспорт как канал закупки: заявка производителю, его предложение по позициям и
 * переписка по заказу (ТЗ WPP 15.5 п. 4, слайс EW; спека
 * `docs/superpowers/specs/2026-12-09-wpp-passport-supply-channel-design.md`).
 *
 * Заказ остаётся `SupplyOrder` (BI) — у него уже две стороны, портал, статусы, приёмка и
 * утверждение. «Через паспорт» значит **как заявка находит адресата**: стюарда называет
 * сам паспорт, строка поставщика заводится по его названию сама, цена подставляется из
 * его же оптового прайса (EQ).
 */
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { editorCompany, type CompanyGate } from "@/lib/products/editor-company";
import { can, pointScopeAllows } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { listedPriceFor, type ListedPrice } from "@/lib/supply/line-price";
import { notifySupplyEvent, supplyManagers } from "@/lib/supply/notify";
import { openDraftTo } from "@/lib/supply/passport-read";
import { producerTarget } from "@/lib/supply/passport";
import { sellerAccessActor } from "@/lib/products/seller-access";
import { ensureProducerSupplier } from "@/lib/supply/producer-supplier";
import {
  DAILY_ORDERS,
  MAX_OPEN_ORDERS,
  MESSAGE_CHARS,
  applyProposal,
  canAcceptChanges,
  canProposeChanges,
  parseProposedQty,
  parseQty,
  validateMessage,
  validateOrderLine,
  validateProposal,
  type OrderSide,
  type OrderStatus,
} from "@/lib/supply/rules";

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

async function requireUser() {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

function touch(companyId: string, orderId?: string, productId?: string) {
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/supply`, "page");
  if (orderId) revalidatePath(`/[locale]/cabinet/companies/${companyId}/supply/${orderId}`, "page");
  if (productId) {
    revalidatePath(`/[locale]/cabinet/companies/${companyId}/products/${productId}/supply`, "page");
  }
}

/** Та же калитка, что у остальных действий закупки: право `supply: EDIT` и живое предприятие. */
async function supplyGate(companyId: string, userId: string): Promise<CompanyGate | null> {
  const gate = await editorCompany(companyId, userId);
  if (!gate) return null;
  if (gate.suspendedAt || gate.deletedAt) return null;
  if (!can(gate.permissions, "supply", "EDIT")) return null;
  return gate;
}

// ─────────────── Заявка производителю через паспорт ───────────────

export type PassportOrderInput = { qty: string; warehouseId: string | null };

/**
 * Заявка производителю паспорта. Строку поставщика **заводим сами** по названию
 * производителя: заставлять товароведа набирать идентификатор чужого предприятия руками и
 * значило бы, что паспорт каналом не является.
 *
 * Второго черновика тому же производителю не плодим («одна заявка — один получатель», так
 * в ТЗ): если черновик уже есть — дописываем строку в него и ведём туда же.
 */
export async function orderFromPassport(companyId: string, productId: string, input: PassportOrderInput) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await supplyGate(companyId, userId);
  if (!gate) return fail("forbidden");

  const qty = parseQty(input.qty);
  if (qty === null) return fail("qty_invalid");

  const product = await prisma.product.findFirst({
    where: { id: productId, deletedAt: null },
    select: { id: true, name: true, ownerCompanyId: true, createdByCompanyId: true, publishedAt: true },
  });
  if (!product) return fail("product_unknown");

  const producerId = sellerAccessActor(product);
  const producer = producerId
    ? await prisma.company.findFirst({
        where: { id: producerId, status: "APPROVED", suspendedAt: null, deletedAt: null },
        select: { id: true, displayName: true, legalName: true },
      })
    : null;
  const target = producerTarget(product, { buyerCompanyId: companyId, producerLive: producer !== null });
  if (!target.ok) return fail(target.reason);

  // Склад — свой, живой и в участке: склада вне участка человек не видит (правило BC).
  let warehouseId: string | null = null;
  if (input.warehouseId) {
    const w = await prisma.warehouse.findFirst({
      where: { id: input.warehouseId, companyId, archivedAt: null },
      select: { id: true, pointId: true },
    });
    if (!w || !pointScopeAllows(gate.pointScope, w.pointId)) return fail("warehouse_out_of_scope");
    warehouseId = w.id;
  }

  const supplier = await ensureProducerSupplier({
    buyerCompanyId: companyId,
    producerCompanyId: target.producerCompanyId,
    producerName: producer?.displayName || producer?.legalName || "",
    actorUserId: userId,
  });
  if (!supplier) return fail("supplier_failed");

  const draft = await openDraftTo({ companyId, supplierCompanyId: target.producerCompanyId });
  if (draft) {
    // Строка этой позиции уже в черновике — ведём туда, а не плодим вторую: два
    // количества одной вещи в одном документе неоднозначны (правило BC).
    if (draft.productIds.includes(product.id)) {
      return { ok: true as const, id: draft.id, existing: true as const };
    }
    const v = validateOrderLine(
      { qty, productId: product.id },
      { lineCount: draft.productIds.length, productIds: draft.productIds },
    );
    if (!v.ok) return fail(v.reason);
    await addLineWithPrice({
      orderId: draft.id,
      buyerCompanyId: companyId,
      supplierCompanyId: target.producerCompanyId,
      productId: product.id,
      qty,
      // Валюта у черновика уже выбрана: цена из прайса в другой валюте в него не идёт.
      orderCurrency: draft.currency,
    });
    await logCompanyAction({ companyId, actorUserId: userId, action: "ORDER_FROM_PASSPORT", subject: product.name });
    touch(companyId, draft.id, product.id);
    return { ok: true as const, id: draft.id, existing: false as const };
  }

  const [open, today] = await Promise.all([
    prisma.supplyOrder.count({ where: { companyId, status: { in: ["DRAFT", "SENT", "CONFIRMED", "SHIPPED"] } } }),
    prisma.supplyOrder.count({ where: { companyId, createdAt: { gte: new Date(Date.now() - 86_400_000) } } }),
  ]);
  if (open >= MAX_OPEN_ORDERS) return fail("too_many_open");
  // Счёт до работы — тот же приём, что `DAILY_MOVEMENTS` в BC.
  if (today >= DAILY_ORDERS) return fail("daily_limit");

  const order = await prisma.supplyOrder.create({
    data: { companyId, supplierId: supplier.id, warehouseId, createdById: userId },
    select: { id: true },
  });
  // Валюту нового документа задаёт прайс производителя: заказ по его цене в другой
  // валюте читался бы как другая цена (поймано живым прогоном — прайс в EUR вставал в
  // заказ, заведённый в USD).
  const listed = await addLineWithPrice({
    orderId: order.id,
    buyerCompanyId: companyId,
    supplierCompanyId: target.producerCompanyId,
    productId: product.id,
    qty,
    orderCurrency: null,
  });
  if (listed) {
    await prisma.supplyOrder.update({ where: { id: order.id }, data: { currency: listed.currency } });
  }
  await logCompanyAction({ companyId, actorUserId: userId, action: "ORDER_FROM_PASSPORT", subject: product.name });
  touch(companyId, order.id, product.id);
  return { ok: true as const, id: order.id, existing: false as const };
}

/**
 * Строка заказа с ценой из оптового прайса производителя (EQ): у цены один автор, и
 * валюта прайса обязана совпасть с валютой документа (`listedPriceFor`) — иначе строка
 * идёт без цены.
 */
async function addLineWithPrice(input: {
  orderId: string;
  buyerCompanyId: string;
  supplierCompanyId: string;
  productId: string;
  qty: number;
  orderCurrency: string | null;
}): Promise<ListedPrice | null> {
  const buyer = await prisma.company.findUnique({
    where: { id: input.buyerCompanyId },
    select: { countryCode: true },
  });
  const listed = await listedPriceFor({
    productId: input.productId,
    buyerCompanyId: input.buyerCompanyId,
    supplierCompanyId: input.supplierCompanyId,
    qty: input.qty,
    country: buyer?.countryCode ?? null,
    orderCurrency: input.orderCurrency,
  });
  await prisma.supplyOrderLine.create({
    data: {
      orderId: input.orderId,
      productId: input.productId,
      qty: new Prisma.Decimal(input.qty),
      price: listed ? new Prisma.Decimal(listed.price) : null,
      unit: listed?.unit || "pcs",
      wholesalePriceId: listed?.rowId ?? null,
    },
  });
  return listed;
}

// ─────────────── Предложение производителя по позициям ───────────────

/** Сторона смотрящего в заказе и его калитка. Черновик адресату не виден (правило BI). */
async function orderParties(orderId: string, userId: string) {
  const row = await prisma.supplyOrder.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      status: true,
      companyId: true,
      changesProposedAt: true,
      company: { select: { displayName: true } },
      supplier: { select: { name: true, supplierCompanyId: true } },
      warehouse: { select: { pointId: true } },
      warehouseId: true,
      lines: { select: { id: true, qty: true, supplierQty: true, product: { select: { name: true } } } },
    },
  });
  if (!row) return null;
  const hasPortal = Boolean(row.supplier.supplierCompanyId);
  const buyerGate = await supplyGate(row.companyId, userId);
  if (buyerGate) {
    if (row.warehouseId && !pointScopeAllows(buyerGate.pointScope, row.warehouse?.pointId ?? null)) return null;
    return { side: "BUYER" as OrderSide, gate: buyerGate, hasPortal, row };
  }
  if (row.supplier.supplierCompanyId && row.status !== "DRAFT") {
    const supplierGate = await supplyGate(row.supplier.supplierCompanyId, userId);
    if (supplierGate) return { side: "SUPPLIER" as OrderSide, gate: supplierGate, hasPortal: true, row };
  }
  return null;
}

export type ProposalInput = {
  /** По строке: сколько даёт поставщик и почему. Примечание — **у строки**, а не у
   *  заказа: «кофе только восемь, осталась одна партия» относится к кофе, и одна и та же
   *  фраза, размноженная по всем строкам, читалась бы как ошибка. */
  lines: { lineId: string; qty: string; note?: string | null }[];
  etaDate: string | null;
};

/**
 * Производитель называет, сколько он даёт по каждой строке и к какому сроку. Это
 * **предложение**: количество заказа меняет только принятие покупателя — иначе чужое
 * предприятие пишет в наш документ (правило BI).
 */
export async function proposeOrderChanges(orderId: string, input: ProposalInput) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const ctx = await orderParties(orderId, userId);
  if (!ctx) return fail("forbidden");
  const status = ctx.row.status as OrderStatus;
  if (!canProposeChanges({ status, side: ctx.side, hasPortal: ctx.hasPortal })) return fail("not_allowed");

  const known = new Map(ctx.row.lines.map((l) => [l.id, l]));
  const parsed: { lineId: string; qty: number | null; note: string | null }[] = [];
  for (const entry of input.lines) {
    if (!known.has(entry.lineId)) return fail("line_unknown");
    const qty = parseProposedQty(entry.qty);
    if (qty === "invalid") return fail("qty_invalid");
    parsed.push({ lineId: entry.lineId, qty, note: entry.note?.trim().slice(0, 200) || null });
  }
  const v = validateProposal(parsed, { lineCount: ctx.row.lines.length });
  if (!v.ok) return fail(v.reason);

  const eta = input.etaDate ? new Date(`${input.etaDate}T12:00:00.000Z`) : null;
  if (eta && Number.isNaN(eta.getTime())) return fail("date_invalid");

  await prisma.$transaction(async (tx) => {
    for (const entry of parsed) {
      await tx.supplyOrderLine.update({
        where: { id: entry.lineId },
        data: {
          supplierQty: entry.qty === null ? null : new Prisma.Decimal(entry.qty),
          supplierNote: entry.qty === null ? null : entry.note,
        },
      });
    }
    await tx.supplyOrder.update({
      where: { id: orderId },
      data: { changesProposedAt: new Date(), ...(eta ? { confirmedEta: eta } : {}) },
    });
  });

  await logCompanyAction({
    companyId: ctx.gate.id,
    actorUserId: userId,
    action: "ORDER_CHANGES_PROPOSED",
    subject: ctx.row.company.displayName,
    meta: { lines: parsed.filter((p) => p.qty !== null).length },
  });
  await notifyOther({
    companyId: ctx.row.companyId,
    orderId,
    actorUserId: userId,
    kind: "changes",
    extra: parsed.map((p) => p.note).filter(Boolean).join("\n") || null,
  });
  touch(ctx.row.companyId, orderId);
  touch(ctx.gate.id, orderId);
  return { ok: true as const };
}

/**
 * Принятие изменений покупателем. Ноль по строке её **удаляет**: «этой позиции не будет»
 * — не заказ на ноль (правило BD). Статус становится `CONFIRMED`: срок поставщик назвал,
 * согласие покупателя завершает согласование.
 */
export async function acceptOrderChanges(orderId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const ctx = await orderParties(orderId, userId);
  if (!ctx) return fail("forbidden");
  const status = ctx.row.status as OrderStatus;
  if (!canAcceptChanges({ status, side: ctx.side, changesProposed: ctx.row.changesProposedAt !== null })) {
    return fail("not_allowed");
  }

  const plan = applyProposal(
    ctx.row.lines.map((l) => ({
      id: l.id,
      qty: Number(l.qty),
      supplierQty: l.supplierQty === null ? null : Number(l.supplierQty),
    })),
  );
  if (plan.keep.length === 0) return fail("all_zero");

  await prisma.$transaction(async (tx) => {
    for (const line of plan.keep) {
      await tx.supplyOrderLine.update({
        where: { id: line.id },
        data: { qty: new Prisma.Decimal(line.qty), supplierQty: null },
      });
    }
    if (plan.drop.length > 0) {
      await tx.supplyOrderLine.deleteMany({ where: { id: { in: plan.drop }, orderId } });
    }
    await tx.supplyOrder.update({
      where: { id: orderId },
      data: { changesProposedAt: null, status: "CONFIRMED", confirmedAt: new Date() },
    });
  });

  await logCompanyAction({
    companyId: ctx.gate.id,
    actorUserId: userId,
    action: "ORDER_CHANGES_ACCEPTED",
    subject: ctx.row.supplier.name,
    meta: { kept: plan.keep.length, dropped: plan.drop.length },
  });
  const supplierCompanyId = ctx.row.supplier.supplierCompanyId;
  if (supplierCompanyId) {
    await notifySupplyEvent({
      kind: "changes_accepted",
      userIds: (await supplyManagers(supplierCompanyId)).filter((id) => id !== userId),
      companyId: supplierCompanyId,
      companyName: ctx.row.company.displayName,
      orderId,
    });
  }
  touch(ctx.row.companyId, orderId);
  if (supplierCompanyId) touch(supplierCompanyId, orderId);
  return { ok: true as const };
}

// ─────────────── Переписка по заказу ───────────────

export async function postOrderMessage(orderId: string, body: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const ctx = await orderParties(orderId, userId);
  if (!ctx) return fail("forbidden");
  const status = ctx.row.status as OrderStatus;
  const count = await prisma.supplyOrderMessage.count({ where: { orderId } });
  const v = validateMessage(body, { status, hasPortal: ctx.hasPortal, count });
  if (!v.ok) return fail(v.reason);

  await prisma.supplyOrderMessage.create({
    data: {
      orderId,
      side: ctx.side,
      authorId: userId,
      body: body.trim().slice(0, MESSAGE_CHARS),
      // Своё сообщение своей стороной прочитано по построению.
      ...(ctx.side === "BUYER" ? { readByBuyerAt: new Date() } : { readBySupplierAt: new Date() }),
    },
  });
  await logCompanyAction({
    companyId: ctx.gate.id,
    actorUserId: userId,
    action: "ORDER_MESSAGE_SENT",
    subject: ctx.side === "BUYER" ? ctx.row.supplier.name : ctx.row.company.displayName,
  });

  // Весть — второй стороне: автору своего действия не пишем (правило BF/BQ).
  const otherCompanyId = ctx.side === "BUYER" ? ctx.row.supplier.supplierCompanyId : ctx.row.companyId;
  if (otherCompanyId) {
    await notifySupplyEvent({
      kind: "message",
      userIds: (await supplyManagers(otherCompanyId)).filter((id) => id !== userId),
      companyId: otherCompanyId,
      companyName: ctx.side === "BUYER" ? ctx.row.company.displayName : ctx.row.supplier.name,
      orderId,
      extra: body.trim().slice(0, 300),
    });
  }
  touch(ctx.row.companyId, orderId);
  touch(ctx.gate.id, orderId);
  return { ok: true as const };
}

/**
 * Прочтение — **по стороне**, а не по человеку (решения AO и BQ): предприятие отвечает
 * одним голосом, и первый прочитавший гасит значок смене.
 */
export async function markOrderMessagesRead(orderId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const ctx = await orderParties(orderId, userId);
  if (!ctx) return fail("forbidden");
  const now = new Date();
  if (ctx.side === "BUYER") {
    await prisma.supplyOrderMessage.updateMany({
      where: { orderId, side: "SUPPLIER", readByBuyerAt: null },
      data: { readByBuyerAt: now },
    });
  } else {
    await prisma.supplyOrderMessage.updateMany({
      where: { orderId, side: "BUYER", readBySupplierAt: null },
      data: { readBySupplierAt: now },
    });
  }
  return { ok: true as const };
}

async function notifyOther(input: {
  companyId: string;
  orderId: string;
  actorUserId: string;
  kind: "changes";
  extra: string | null;
}) {
  const [targets, buyer] = await Promise.all([
    supplyManagers(input.companyId),
    prisma.company.findUnique({ where: { id: input.companyId }, select: { displayName: true } }),
  ]);
  await notifySupplyEvent({
    kind: input.kind,
    userIds: targets.filter((id) => id !== input.actorUserId),
    companyId: input.companyId,
    companyName: buyer?.displayName ?? "",
    orderId: input.orderId,
    extra: input.extra,
  });
}
