"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { logCompanyAction } from "@/lib/company-team/journal";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import { readAccessProduct } from "@/lib/products/seller-access-read";
import { sellerAccessActor } from "@/lib/products/seller-access";
import { parseExportControl } from "@/lib/export-control/rules";
import { applyProductHolds } from "@/lib/export-control/apply";

/**
 * Блок «Экспортный контроль» паспорта (ТЗ WPP 9.3, слайс EG).
 *
 * Заполняет **стюард** — хозяин паспорта, а у черновика завёдшее его предприятие: тот же
 * распоряжающийся, что ставит режим доступа EF. У опубликованного бесхозного паспорта
 * распоряжаться некому: дать любому залистованному предприятию запретить странам продажу
 * чужого товара значило бы вручить оружие против конкурента (разборы DV и ED).
 */
export async function setExportControl(input: {
  companyId: string;
  productId: string;
  exportClass?: string;
  exportCodes?: string;
  bannedCountries?: string[];
  reviewCountries?: string[];
  minAge?: string;
  requiresLicense?: boolean;
  requiresKyc?: boolean;
  requiresEndUse?: boolean;
  note?: string;
}) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { ok: false as const, reason: "unauth" };

  const product = await readAccessProduct(input.productId);
  if (!product) return { ok: false as const, reason: "not_found" };
  const gate = await editorCompany(input.companyId, userId);
  if (!canWrite(gate, "products")) return { ok: false as const, reason: "forbidden" };
  if (sellerAccessActor(product) !== input.companyId) return { ok: false as const, reason: "not_steward" };

  const parsed = parseExportControl(input);
  if (!parsed.ok) return { ok: false as const, reason: parsed.reason };
  const v = parsed.value;

  await prisma.product.update({
    where: { id: input.productId },
    data: {
      exportClass: v.exportClass,
      exportCodes: v.exportCodes,
      exportBannedCountries: v.bannedCountries,
      exportReviewCountries: v.reviewCountries,
      exportMinAge: v.minAge,
      exportRequiresLicense: v.requiresLicense,
      exportRequiresKyc: v.requiresKyc,
      exportRequiresEndUse: v.requiresEndUse,
      exportNote: v.note,
    },
  });

  // Запрет страны меняет доступность у всех продавцов разом — считаем сразу, а не ночью:
  // оставить до прогона значило бы продавать там, где только что запретили.
  const { changed } = await applyProductHolds(input.productId);

  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: userId,
    action: "EXPORT_CONTROL_SET",
    subject: product.slug,
    meta: {
      exportClass: v.exportClass,
      banned: v.bannedCountries,
      review: v.reviewCountries,
      offersChanged: changed,
    },
  });

  revalidatePath(`/[locale]/product/${product.slug}`, "page");
  return { ok: true as const, offersChanged: changed };
}
