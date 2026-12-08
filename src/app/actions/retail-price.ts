"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import {
  acceptRetailRequest,
  addRetailRound,
  closeRetailRequest,
  openRetailRequest,
  type RetailMoveInput,
} from "@/lib/products/retail-price-write";

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

async function requireUser() {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

/**
 * Просьба о цене подаётся **вошедшим** человеком: анонимная дверь — дверь без обратного
 * адреса, ответ продавца некому доставить (дословно разбор BQ).
 */
export async function askOfferPrice(offerId: string, move: RetailMoveInput) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const r = await openRetailRequest({ offerId, userId, move });
  if (!r.ok) return fail(r.reason);
  revalidatePath("/[locale]/cabinet/price-requests", "page");
  return { ok: true as const, id: r.id };
}

/**
 * Ход и решение покупателя: своя заявка и ничего больше — сторону решает ядро, а не
 * браузер.
 */
export async function movePriceRequestAsBuyer(requestId: string, move: RetailMoveInput) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const r = await addRetailRound({ requestId, userId, companyId: null, move });
  if (!r.ok) return fail(r.reason);
  revalidatePath(`/[locale]/cabinet/price-requests/${requestId}`, "page");
  return { ok: true as const };
}

export async function acceptPriceAsBuyer(requestId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const r = await acceptRetailRequest({ requestId, userId, companyId: null });
  if (!r.ok) return fail(r.reason);
  revalidatePath(`/[locale]/cabinet/price-requests/${requestId}`, "page");
  return { ok: true as const };
}

export async function withdrawPriceAsBuyer(requestId: string, reason: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const r = await closeRetailRequest({ requestId, userId, companyId: null, outcome: "WITHDRAWN", reason });
  if (!r.ok) return fail(r.reason);
  revalidatePath(`/[locale]/cabinet/price-requests/${requestId}`, "page");
  return { ok: true as const };
}

/**
 * Сторона продавца: право `pricing: EDIT` — это цена, а не переписка с покупателем (BQ),
 * и раздел прав под розничный торг свой не заводим (правило BE).
 */
export async function movePriceRequestAsSeller(companyId: string, requestId: string, move: RetailMoveInput) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "pricing")) return fail("forbidden");
  const r = await addRetailRound({ requestId, userId, companyId, move });
  if (!r.ok) return fail(r.reason);
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/price-requests`, "page");
  return { ok: true as const };
}

export async function acceptPriceAsSeller(companyId: string, requestId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "pricing")) return fail("forbidden");
  const r = await acceptRetailRequest({ requestId, userId, companyId });
  if (!r.ok) return fail(r.reason);
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/price-requests`, "page");
  return { ok: true as const };
}

export async function rejectPriceAsSeller(companyId: string, requestId: string, reason: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "pricing")) return fail("forbidden");
  const r = await closeRetailRequest({ requestId, userId, companyId, outcome: "REJECTED", reason });
  if (!r.ok) return fail(r.reason);
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/price-requests`, "page");
  return { ok: true as const };
}
