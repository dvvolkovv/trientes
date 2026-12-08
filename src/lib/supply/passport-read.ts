/**
 * Вкладка «Закупки» паспорта (ТЗ WPP 15.5 п. 4, слайс EW).
 *
 * «История заказов по позиции» **выводится, а не хранится**: у строк заказа уже есть
 * `productId`, значит это выборка, а не новая связь. Своей колонки «через какой паспорт
 * пошла заявка» не заводим — заявка бывает на несколько позиций одного производителя
 * («одна заявка — один получатель»), и такая колонка врала бы у второй строки.
 */
import { prisma } from "@/lib/prisma";
import { unreadForSide, type OrderSide, type OrderStatus } from "@/lib/supply/rules";

export type PassportOrderRow = {
  id: string;
  status: OrderStatus;
  /** Сторона смотрящего в этом документе: кнопки и непрочитанное считаются по ней. */
  side: OrderSide;
  /** Вторая сторона словами: номер документа в журнале никому ничего не говорит (BI). */
  counterpartName: string;
  buyerCompanyId: string;
  /** Количество именно этой позиции в заказе, а не всех строк. */
  qty: number;
  receivedQty: number;
  /** Что предложил поставщик по этой строке (слайс EW): ноль — «позиции не будет». */
  supplierQty: number | null;
  unit: string;
  price: number | null;
  currency: string;
  warehouseName: string | null;
  expectedAt: Date | null;
  confirmedEta: Date | null;
  changesProposed: boolean;
  autoDrafted: boolean;
  createdAt: Date;
  unread: number;
  lastMessage: { body: string; side: OrderSide; createdAt: Date } | null;
};

/**
 * Заказы по позиции глазами одной из двух сторон. Покупатель видит свои, производитель —
 * адресованные ему и **не черновики**: черновик живёт у покупателя и адресату не виден
 * (правило BI).
 */
export async function readPassportOrders(input: {
  productId: string;
  companyId: string;
  actor: "PRODUCER" | "BUYER";
  take?: number;
}): Promise<PassportOrderRow[]> {
  const where =
    input.actor === "BUYER"
      ? { companyId: input.companyId }
      : { supplier: { supplierCompanyId: input.companyId }, status: { not: "DRAFT" as const } };

  const rows = await prisma.supplyOrder.findMany({
    where: { ...where, lines: { some: { productId: input.productId } } },
    orderBy: { createdAt: "desc" },
    take: input.take ?? 50,
    select: {
      id: true,
      status: true,
      currency: true,
      companyId: true,
      company: { select: { displayName: true } },
      supplier: { select: { name: true } },
      warehouse: { select: { name: true } },
      expectedAt: true,
      confirmedEta: true,
      changesProposedAt: true,
      autoDrafted: true,
      createdAt: true,
      lines: {
        where: { productId: input.productId },
        select: { qty: true, receivedQty: true, unit: true, price: true, supplierQty: true },
      },
      messages: {
        orderBy: { createdAt: "asc" },
        select: { side: true, body: true, createdAt: true, readByBuyerAt: true, readBySupplierAt: true },
      },
    },
  });

  const side: OrderSide = input.actor === "BUYER" ? "BUYER" : "SUPPLIER";
  return rows.map((r) => {
    const line = r.lines[0];
    const messages = r.messages.map((m) => ({
      side: m.side as OrderSide,
      body: m.body,
      createdAt: m.createdAt,
      readByBuyerAt: m.readByBuyerAt,
      readBySupplierAt: m.readBySupplierAt,
    }));
    const last = messages.length > 0 ? messages[messages.length - 1] : null;
    return {
      id: r.id,
      status: r.status as OrderStatus,
      side,
      counterpartName: side === "BUYER" ? r.supplier.name : r.company.displayName,
      buyerCompanyId: r.companyId,
      qty: line ? Number(line.qty) : 0,
      receivedQty: line ? Number(line.receivedQty) : 0,
      supplierQty: line?.supplierQty === null || line === undefined ? null : Number(line.supplierQty),
      unit: line?.unit ?? "pcs",
      price: line?.price === null || line === undefined ? null : Number(line.price),
      currency: r.currency,
      warehouseName: r.warehouse?.name ?? null,
      expectedAt: r.expectedAt,
      confirmedEta: r.confirmedEta,
      changesProposed: r.changesProposedAt !== null,
      autoDrafted: r.autoDrafted,
      createdAt: r.createdAt,
      unread: unreadForSide(messages, side),
      lastMessage: last ? { body: last.body, side: last.side, createdAt: last.createdAt } : null,
    };
  });
}

/**
 * Есть ли у покупателя основание покупать (то же правило, что открывает прайс в EQ) и
 * заказы по этой позиции. Второй вопрос нужен затем, что заказ — основание сам по себе:
 * он уже заведён, и прятать от покупателя его же документ незачем.
 */
export async function buyerGrounds(input: {
  productId: string;
  companyId: string;
  ownerCompanyId: string | null;
}): Promise<{ hasBuyingGround: boolean; hasOrders: boolean }> {
  const [offer, access, dealer, orders] = await Promise.all([
    prisma.productOffer.count({ where: { productId: input.productId, companyId: input.companyId } }),
    prisma.sellerAccessRequest.count({
      where: { productId: input.productId, companyId: input.companyId, status: "APPROVED", revokedAt: null },
    }),
    input.ownerCompanyId
      ? prisma.companyDealer.count({
          where: { ownerCompanyId: input.ownerCompanyId, dealerCompanyId: input.companyId },
        })
      : Promise.resolve(0),
    prisma.supplyOrder.count({
      where: { companyId: input.companyId, lines: { some: { productId: input.productId } } },
    }),
  ]);
  return { hasBuyingGround: offer > 0 || access > 0 || dealer > 0, hasOrders: orders > 0 };
}

/** Живой черновик этому производителю: второй заводить незачем — «одна заявка — один получатель». */
export async function openDraftTo(input: {
  companyId: string;
  supplierCompanyId: string;
}): Promise<{ id: string; currency: string; productIds: string[] } | null> {
  const row = await prisma.supplyOrder.findFirst({
    where: {
      companyId: input.companyId,
      status: "DRAFT",
      supplier: { supplierCompanyId: input.supplierCompanyId, archivedAt: null },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, currency: true, lines: { select: { productId: true } } },
  });
  if (!row) return null;
  return { id: row.id, currency: row.currency, productIds: row.lines.map((l) => l.productId) };
}
