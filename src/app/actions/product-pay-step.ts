"use server";

/**
 * Шаг «Оплата» мастера позиции (слайс IT). Только чтение: ссылку оплаты ставит владелец на
 * экране приёма платежей (CP), и второй двери к ней этот шаг не открывает (правило BW).
 */
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { editorCompany } from "@/lib/products/editor-company";
import { can } from "@/lib/company-team/permissions";
import { companyModules } from "@/lib/modules/company";
import { payStepState, type PayStepState } from "@/lib/products/pay-step";

export async function wizardPayState(
  companyId: string,
  productId: string,
): Promise<{ ok: true; state: PayStepState } | { ok: false; reason: string }> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { ok: false, reason: "unauth" };
  const gate = await editorCompany(companyId, userId);
  if (!gate || gate.deletedAt) return { ok: false, reason: "not_found" };
  // Шаг стоит после цены: его видит тот, кто вправе видеть цену или паспорт.
  if (!can(gate.permissions, "pricing", "VIEW") && !can(gate.permissions, "products", "VIEW")) {
    return { ok: false, reason: "forbidden" };
  }
  const [company, link, offer] = await Promise.all([
    prisma.company.findUnique({
      where: { id: companyId },
      select: { activities: true, moduleOverrides: true, kybStatus: true },
    }),
    prisma.companyPayLink.findUnique({
      where: { companyId },
      select: { unit: true, coinSymbol: true, hiddenAt: true, merchantName: true },
    }),
    prisma.productOffer.findUnique({
      where: { companyId_productId: { companyId, productId } },
      select: { currency: true, priceMode: true },
    }),
  ]);
  if (!company) return { ok: false, reason: "not_found" };
  const view = companyModules(company);
  return {
    ok: true,
    state: payStepState({
      modules: view.modules,
      facts: view.facts,
      payLink: link,
      offer,
      isOwner: gate.role === "OWNER",
    }),
  };
}
