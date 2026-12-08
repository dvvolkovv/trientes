"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import {
  acceptPriceRequest,
  addPriceRound,
  closePriceRequest,
  openPriceRequest,
  removeWholesaleRow,
  setRrp,
  writeWholesaleRow,
  type RequestInput,
} from "@/lib/products/wholesale-write";
import { type WholesaleInput } from "@/lib/products/wholesale";

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

async function requireUser() {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

/**
 * Прайс ведёт `pricing: EDIT` стюарда паспорта: кто ставит цену, тот и объявляет условия
 * (правило BE). Торгуется со стороны покупателя `supply: EDIT` — кто вправе заказывать у
 * поставщика, тот и договаривается о закупочной цене (BI: «заказ это обещание заплатить»).
 * Своего, пятнадцатого раздела прав не заводим.
 */
export async function saveWholesaleRow(
  companyId: string,
  productId: string,
  rowId: string | null,
  row: WholesaleInput,
) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "pricing")) return fail("forbidden");

  const r = await writeWholesaleRow({ companyId, productId, rowId, row, userId });
  if (!r.ok) return fail(r.reason);
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/products/${productId}`, "page");
  return { ok: true as const, id: r.id };
}

export async function deleteWholesaleRow(companyId: string, productId: string, rowId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "pricing")) return fail("forbidden");

  const r = await removeWholesaleRow({ companyId, productId, rowId, userId });
  if (!r.ok) return fail(r.reason);
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/products/${productId}`, "page");
  return { ok: true as const };
}

export async function saveRrp(companyId: string, productId: string, price: string, currency: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "pricing")) return fail("forbidden");

  const r = await setRrp({ companyId, productId, price, currency, userId });
  if (!r.ok) return fail(r.reason);
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/products/${productId}`, "page");
  return { ok: true as const };
}

export async function askSpecialPrice(companyId: string, productId: string, move: RequestInput) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "supply")) return fail("forbidden");

  const r = await openPriceRequest({ companyId, productId, move, userId });
  if (!r.ok) return fail(r.reason);
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/products/${productId}`, "page");
  return { ok: true as const, id: r.id };
}

/**
 * Ход торга доступен обеим сторонам, и право спрашивается по роли: производитель отвечает
 * правом на цену, покупатель — правом на поставки. Какая сторона перед нами, решает ядро
 * (`requestContext`), а не браузер.
 */
export async function movePriceRequest(companyId: string, requestId: string, move: RequestInput) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "pricing") && !canWrite(gate, "supply")) return fail("forbidden");

  const r = await addPriceRound({ companyId, requestId, move, userId });
  if (!r.ok) return fail(r.reason);
  revalidatePath(`/[locale]/cabinet/companies/${companyId}`, "layout");
  return { ok: true as const };
}

export async function acceptPrice(companyId: string, requestId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "pricing") && !canWrite(gate, "supply")) return fail("forbidden");

  const r = await acceptPriceRequest({ companyId, requestId, userId });
  if (!r.ok) return fail(r.reason);
  revalidatePath(`/[locale]/cabinet/companies/${companyId}`, "layout");
  return { ok: true as const };
}

export async function closePrice(
  companyId: string,
  requestId: string,
  outcome: "REJECTED" | "WITHDRAWN",
  reason: string,
) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "pricing") && !canWrite(gate, "supply")) return fail("forbidden");

  const r = await closePriceRequest({ companyId, requestId, outcome, reason, userId });
  if (!r.ok) return fail(r.reason);
  revalidatePath(`/[locale]/cabinet/companies/${companyId}`, "layout");
  return { ok: true as const };
}
