/**
 * Факты для мастера запуска (слайс GT). **Ни одного своего правила:** каждый факт читается
 * тем же условием, что рисует свой раздел, — `SELLABLE_OFFER` и `VISIBLE_PRODUCT` (BC, DH),
 * `availableStockWhere` (EY), `runningPromoWhere` (BG), `LIVE_POINT` (AR). Второй способ
 * посчитать то же число однажды разойдётся с экраном раздела (урок BX, правило BI).
 */
import { prisma } from "@/lib/prisma";
import { LIVE_POINT } from "@/lib/soft-delete";
import { SELLABLE_OFFER } from "@/lib/products/offers-rules";
import { VISIBLE_PRODUCT } from "@/lib/products/read";
import { availableStockWhere } from "@/lib/warehouse/lots";
import { runningPromoWhere } from "@/lib/promos/read";
import { companyModules, type CompanyModuleRow } from "@/lib/modules/company";
import type { LaunchInput, KybState } from "@/lib/modules/launch";

/** Поля компании, из которых собирается мастер. Ровно они и нужны в `select`. */
export type LaunchCompanyRow = CompanyModuleRow & {
  id: string;
  displayName: string;
  legalName: string;
  countryCode: string | null;
  city: string | null;
  description: string | null;
  logoUrl: string | null;
  status: string;
  suspendedAt: Date | null;
  cashbackBasePercent: unknown;
  booksTenantId: string | null;
};

function kybStateOf(status: string | null): KybState {
  if (status === "APPROVED") return "approved";
  if (status === "PENDING") return "waiting";
  if (status === "REJECTED") return "rejected";
  return "none";
}

export async function launchFacts(company: LaunchCompanyRow): Promise<LaunchInput> {
  const view = companyModules(company);
  const now = new Date();
  const companyId = company.id;

  const [livePoints, pricedItems, shelfTotals, futureSlots, promos, ads, cashbackRules, payLinks] =
    await Promise.all([
      // Онлайн-точка считается местом: предприятию без адреса булавку гнать незачем (CT).
      prisma.companyPoint.count({
        where: { companyId, status: "APPROVED", suspendedAt: null, ...LIVE_POINT },
      }),
      prisma.productOffer.count({
        where: { companyId, ...SELLABLE_OFFER, price: { gt: 0 }, product: { ...VISIBLE_PRODUCT } },
      }),
      // «Есть ли что на полке» считается по товару на полке, а не по строке остатка: с
      // партиями строк у товара столько, сколько партий (правило сводки CM).
      prisma.stockBalance.groupBy({
        by: ["warehouseId", "productId"],
        where: {
          warehouse: { companyId, kind: "SHELF", archivedAt: null },
          ...availableStockWhere(),
        },
        _sum: { qty: true },
      }),
      prisma.classSlot.count({
        where: { companyId, status: "SCHEDULED", startsAt: { gt: now } },
      }),
      prisma.merchantPromo.count({ where: { companyId, ...runningPromoWhere(now) } }),
      prisma.companyAd.count({ where: { companyId, status: "PUBLISHED" } }),
      prisma.cashbackRule.count({ where: { companyId } }),
      prisma.companyPayLink.count({ where: { companyId, hiddenAt: null } }),
    ]);

  const stockQty = shelfTotals.reduce((sum, row) => sum + Number(row._sum.qty ?? 0), 0);
  // Ставка кэшбэка, откуда бы она ни взялась: база предприятия, правило категории или
  // ставка предложения — лестница BD, и спрашивать её порядок тут незачем.
  const cashback = company.cashbackBasePercent !== null || cashbackRules > 0;

  return {
    modules: view.modules,
    moduleFacts: view.facts,
    profile: {
      displayName: company.displayName ?? "",
      legalName: company.legalName ?? "",
      countryCode: company.countryCode ?? "",
      city: company.city ?? "",
    },
    kyb: kybStateOf(company.kybStatus),
    activitiesNamed: !view.unset,
    card: { description: company.description ?? "", logoUrl: company.logoUrl ?? "" },
    livePoints,
    pricedItems,
    stockQty,
    futureSlots,
    marketing: { promos, ads, cashback },
    payLinkLive: payLinks > 0,
    booksConnected: company.booksTenantId !== null,
    listing: {
      status:
        company.status === "APPROVED"
          ? "APPROVED"
          : company.status === "REJECTED"
            ? "REJECTED"
            : "PENDING",
      suspended: company.suspendedAt !== null,
    },
  };
}
