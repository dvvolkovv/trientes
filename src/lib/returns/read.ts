/**
 * Чтения возврата (слайс HN). Правила — в `rules.ts`, здесь только выборка.
 */
import { prisma } from "@/lib/prisma";
import { readCurrentTerms, readLegalMinimum, readTermsVersion } from "@/lib/terms/read";
import { sellerReturns } from "@/lib/products/warranty";
import { parseReturnPhotos, returnState, returnWindow, awaitsSeller, type ReturnState, type ReturnWindow } from "./rules";
import type { ReturnDecision, ReturnReason } from "@prisma/client";

export type ReturnView = {
  id: string;
  saleId: string;
  saleNumber: number;
  companyId: string;
  companyName: string;
  buyerUsername: string | null;
  reason: ReturnReason;
  comment: string | null;
  photos: { url: string }[];
  requestedAt: Date;
  respondBy: Date;
  decision: ReturnDecision | null;
  decisionNote: string | null;
  decidedAt: Date | null;
  disputeOpenedAt: Date | null;
  disputeOutcome: "RETURNED" | "KEPT" | null;
  disputeNote: string | null;
  state: ReturnState;
  total: number;
  currency: string;
  payment: string;
};

const SELECT = {
  id: true,
  saleId: true,
  companyId: true,
  reason: true,
  comment: true,
  photos: true,
  requestedAt: true,
  respondBy: true,
  decision: true,
  decisionNote: true,
  decidedAt: true,
  disputeOpenedAt: true,
  disputeOutcome: true,
  disputeNote: true,
  buyerUser: { select: { username: true } },
  company: { select: { displayName: true, legalName: true } },
  sale: { select: { number: true, total: true, currency: true, payment: true } },
} as const;

type Row = {
  id: string;
  saleId: string;
  companyId: string;
  reason: ReturnReason;
  comment: string | null;
  photos: unknown;
  requestedAt: Date;
  respondBy: Date;
  decision: ReturnDecision | null;
  decisionNote: string | null;
  decidedAt: Date | null;
  disputeOpenedAt: Date | null;
  disputeOutcome: "RETURNED" | "KEPT" | null;
  disputeNote: string | null;
  buyerUser: { username: string | null } | null;
  company: { displayName: string | null; legalName: string };
  sale: { number: number; total: unknown; currency: string; payment: string };
};

function shape(row: Row, now: Date): ReturnView {
  return {
    id: row.id,
    saleId: row.saleId,
    saleNumber: row.sale.number,
    companyId: row.companyId,
    companyName: row.company.displayName ?? row.company.legalName,
    buyerUsername: row.buyerUser?.username ?? null,
    reason: row.reason,
    comment: row.comment,
    photos: parseReturnPhotos(row.photos),
    requestedAt: row.requestedAt,
    respondBy: row.respondBy,
    decision: row.decision,
    decisionNote: row.decisionNote,
    decidedAt: row.decidedAt,
    disputeOpenedAt: row.disputeOpenedAt,
    disputeOutcome: row.disputeOutcome,
    disputeNote: row.disputeNote,
    state: returnState(row, now),
    total: Number(row.sale.total),
    currency: row.sale.currency,
    payment: row.sale.payment,
  };
}

/** Заявка по чеку — её видят обе стороны и сотрудник по делу спора. */
export async function readReturnBySale(saleId: string): Promise<ReturnView | null> {
  const row = await prisma.returnRequest.findUnique({ where: { saleId }, select: SELECT });
  return row ? shape(row as unknown as Row, new Date()) : null;
}

export async function readReturnById(id: string): Promise<ReturnView | null> {
  const row = await prisma.returnRequest.findUnique({ where: { id }, select: SELECT });
  return row ? shape(row as unknown as Row, new Date()) : null;
}

/** Заявки предприятия: ждущие продавца — первыми, просроченные выше прочих. */
export async function readCompanyReturns(companyId: string, take = 100): Promise<ReturnView[]> {
  const rows = await prisma.returnRequest.findMany({
    where: { companyId },
    orderBy: { requestedAt: "desc" },
    take,
    select: SELECT,
  });
  const now = new Date();
  const views = rows.map((r) => shape(r as unknown as Row, now));
  return views.sort((a, b) => {
    const aw = awaitsSeller(a.state) ? 0 : 1;
    const bw = awaitsSeller(b.state) ? 0 : 1;
    if (aw !== bw) return aw - bw;
    return b.requestedAt.getTime() - a.requestedAt.getTime();
  });
}

/** Сколько заявок ждёт ответа — число на плитке кабинета. */
export async function countReturnsAwaitingSeller(companyId: string): Promise<number> {
  const rows = await prisma.returnRequest.findMany({
    where: { companyId, decision: null, disputeOpenedAt: null },
    select: { respondBy: true, decision: true, decidedAt: true, disputeOpenedAt: true, disputeOutcome: true },
  });
  const now = new Date();
  return rows.filter((r) => awaitsSeller(returnState(r, now))).length;
}

/**
 * Окно возврата по этой покупке. Срок берётся **из снимка правил той покупки** (HC):
 * правка правил старые покупки не трогает. Снимка нет — нынешняя лестница продавца
 * (EJ/EI) по предприятию, и её нет — законный минимум страны (EP).
 */
export async function readReturnWindow(sale: {
  companyId: string;
  createdAt: Date;
  termsVersion: number | null;
}): Promise<ReturnWindow> {
  const terms = sale.termsVersion
    ? await readTermsVersion(sale.companyId, sale.termsVersion)
    : null;
  const company = await prisma.company.findUnique({
    where: { id: sale.companyId },
    select: { returnDays: true, returnPolicy: true, countryCode: true, country: true },
  });
  const ladder = sellerReturns({
    country: null,
    offer: { days: null, policy: null },
    company: { days: company?.returnDays ?? null, policy: company?.returnPolicy ?? null },
  });
  // Снимка правил у чека может не быть вовсе (чек старше HC) — тогда читается нынешняя
  // лестница. Законный минимум спрашиваем только когда ни одного срока не названо:
  // профиля может не быть, и это fail-open (EP).
  const legal =
    terms?.snapshot.returnDays || ladder.days
      ? null
      : await readLegalMinimum(company?.countryCode ?? company?.country ?? null);
  return returnWindow({
    soldAt: sale.createdAt,
    termsDays: terms?.snapshot.returnDays ?? null,
    sellerDays: ladder.days,
    legalDays: legal?.minReturnDays ?? null,
    now: new Date(),
  });
}

/** Нынешние правила продавца — ссылкой на документ рядом с формой (пункт 4 ТЗ). */
export async function readTermsVersionForSale(sale: { companyId: string; termsVersion: number | null }) {
  if (sale.termsVersion) return readTermsVersion(sale.companyId, sale.termsVersion);
  return readCurrentTerms(sale.companyId);
}

/**
 * Куда покупателю обратиться по закону своей страны (ТЗ: орган защиты потребителей).
 * Страна берётся у предприятия: спор идёт по месту продажи, а страны покупателя мы не
 * знаем ни одним полем (решение DR). Нет профиля — строки нет вовсе (fail-open EP).
 */
export async function readConsumerBody(companyId: string): Promise<{ country: string; body: string } | null> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { countryCode: true, country: true },
  });
  const code = (company?.countryCode ?? company?.country ?? "").trim().toUpperCase();
  if (code.length !== 2) return null;
  const profile = await prisma.countryProfile.findUnique({
    where: { country: code },
    select: { active: true, consumerBody: true },
  });
  if (!profile || !profile.active) return null;
  const body = (profile.consumerBody ?? "").trim();
  return body ? { country: code, body } : null;
}
