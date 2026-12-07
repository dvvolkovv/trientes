/**
 * Чтение доступа продавцов к паспорту (слайс EF, ТЗ WPP 9.2).
 *
 * Правило одно — `sellerAccessDecision` в `seller-access.ts`; здесь только выборки.
 * Состояние доступа читается из базы **на каждом запросе**: отозванное разрешение и
 * вычеркнутый дилер действуют тем же сеансом, без перезахода (дословно приём AS).
 */
import { prisma } from "@/lib/prisma";
import { parseCountryDecisions, type CountryDecision } from "@/lib/export-control/rules";
import {
  type AccessProduct,
  type AccessRequestRow,
  type SellerAccessState,
  sellerAccessActor,
  sellerAccessDecision,
} from "@/lib/products/seller-access";

export type AccessProductRow = AccessProduct & { id: string; slug: string; name: string };

export async function readAccessProduct(productId: string): Promise<AccessProductRow | null> {
  return prisma.product.findFirst({
    where: { id: productId, deletedAt: null },
    select: {
      id: true,
      slug: true,
      name: true,
      ownerCompanyId: true,
      createdByCompanyId: true,
      publishedAt: true,
      sellerAccess: true,
    },
  });
}

export async function isDealerOf(ownerCompanyId: string | null, dealerCompanyId: string): Promise<boolean> {
  if (!ownerCompanyId) return false;
  const row = await prisma.companyDealer.findUnique({
    where: { ownerCompanyId_dealerCompanyId: { ownerCompanyId, dealerCompanyId } },
    select: { id: true },
  });
  return row !== null;
}

export async function readAccessRequest(productId: string, companyId: string): Promise<(AccessRequestRow & { id: string }) | null> {
  return prisma.sellerAccessRequest.findUnique({
    where: { productId_companyId: { productId, companyId } },
    select: {
      id: true,
      status: true,
      decisionReason: true,
      conditions: true,
      revokedAt: true,
      revokeReason: true,
    },
  });
}

export type SellerAccessView = {
  state: SellerAccessState;
  mode: AccessProduct["sellerAccess"];
  /** Кто распоряжается доступом; `null` — опубликованный бесхозный паспорт. */
  actorCompanyId: string | null;
  request: (AccessRequestRow & { id: string }) | null;
};

/** Полное состояние доступа этого предприятия к этому паспорту — одним вызовом. */
export async function readSellerAccess(
  product: AccessProductRow,
  companyId: string,
): Promise<SellerAccessView> {
  const actorCompanyId = sellerAccessActor(product);
  // Сам распоряжающийся разрешения не просит — лишних запросов не делаем.
  if (actorCompanyId === companyId || actorCompanyId === null) {
    return { state: "allow", mode: product.sellerAccess, actorCompanyId, request: null };
  }
  const [request, dealer] = await Promise.all([
    readAccessRequest(product.id, companyId),
    product.sellerAccess === "AUTHORIZED" ? isDealerOf(actorCompanyId, companyId) : Promise.resolve(false),
  ]);
  return {
    state: sellerAccessDecision({ product, companyId, isDealer: dealer, request }),
    mode: product.sellerAccess,
    actorCompanyId,
    request,
  };
}

export type AccessQueueRow = {
  id: string;
  companyId: string;
  companyName: string;
  logoUrl: string | null;
  countryCode: string | null;
  pointCount: number;
  status: "PENDING" | "APPROVED" | "REJECTED";
  price: number | null;
  currency: string | null;
  unit: string | null;
  cashbackPercent: number | null;
  note: string | null;
  conditions: string | null;
  decisionReason: string | null;
  revokedAt: Date | null;
  revokeReason: string | null;
  createdAt: Date;
  /** Живое предложение этого продавца есть — значит он уже на витрине. */
  hasOffer: boolean;
  /**
   * Страны и каналы продаж, о которых он просит, и решения по каждой стране (слайс EG,
   * ТЗ 9.3: «запрос показывается в разрезе стран»). `endUseNote` — сведения о конечном
   * использовании по форме производителя.
   */
  countries: string[];
  channels: string[];
  endUseNote: string | null;
  decisions: CountryDecision[];
  /** Жёсткий фильтр платформы держит его предложение — видно и производителю. */
  exportHold: boolean;
};

/**
 * Очередь решений хозяина: кто просит, с какими условиями и чем кончилось.
 *
 * «Кто просит» — то, что у нас есть: предприятие, страна и число живых точек продаж.
 * Рейтинга и истории продаж в сети (ТЗ 9.2 их называет) в данных нет ни одним полем, и
 * показывать выдуманные числа нельзя (правило BD).
 */
export async function readAccessQueue(productId: string): Promise<AccessQueueRow[]> {
  const rows = await prisma.sellerAccessRequest.findMany({
    where: { productId },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    select: {
      id: true,
      companyId: true,
      status: true,
      price: true,
      currency: true,
      unit: true,
      cashbackPercent: true,
      note: true,
      conditions: true,
      decisionReason: true,
      revokedAt: true,
      revokeReason: true,
      createdAt: true,
      countries: true,
      channels: true,
      endUseNote: true,
      countryDecisions: true,
      company: {
        select: {
          displayName: true,
          logoUrl: true,
          // Страна — то поле, которое у предприятия заполнено: `country` ведётся с фазы
          // 10, `countryCode` появился при разборе адреса на части (BU), и живые записи
          // носят то одно, то другое. Пусто — так и пишем, а не угадываем.
          country: true,
          countryCode: true,
          _count: { select: { points: { where: { status: "APPROVED", deletedAt: null, suspendedAt: null } } } },
        },
      },
    },
  });
  const offers = await prisma.productOffer.findMany({
    where: { productId, companyId: { in: rows.map((r) => r.companyId) } },
    select: { companyId: true, exportHoldAt: true },
  });
  const withOffer = new Set(offers.map((o) => o.companyId));
  const held = new Set(offers.filter((o) => o.exportHoldAt !== null).map((o) => o.companyId));
  return rows.map((r) => ({
    id: r.id,
    companyId: r.companyId,
    companyName: r.company.displayName,
    logoUrl: r.company.logoUrl,
    countryCode: r.company.country ?? r.company.countryCode,
    pointCount: r.company._count.points,
    status: r.status,
    price: r.price === null ? null : Number(r.price),
    currency: r.currency,
    unit: r.unit,
    cashbackPercent: r.cashbackPercent === null ? null : Number(r.cashbackPercent),
    note: r.note,
    conditions: r.conditions,
    decisionReason: r.decisionReason,
    revokedAt: r.revokedAt,
    revokeReason: r.revokeReason,
    createdAt: r.createdAt,
    hasOffer: withOffer.has(r.companyId),
    countries: r.countries,
    channels: r.channels,
    endUseNote: r.endUseNote,
    decisions: parseCountryDecisions(r.countryDecisions),
    exportHold: held.has(r.companyId),
  }));
}

export type DealerRow = {
  id: string;
  companyId: string;
  companyName: string;
  logoUrl: string | null;
  note: string | null;
};

export async function readDealers(ownerCompanyId: string): Promise<DealerRow[]> {
  const rows = await prisma.companyDealer.findMany({
    where: { ownerCompanyId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      dealerCompanyId: true,
      note: true,
      dealerCompany: { select: { displayName: true, logoUrl: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    companyId: r.dealerCompanyId,
    companyName: r.dealerCompany.displayName,
    logoUrl: r.dealerCompany.logoUrl,
    note: r.note,
  }));
}
