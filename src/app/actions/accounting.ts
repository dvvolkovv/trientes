"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getViewerCompanyById, canEditSection } from "@/lib/business";
import { logCompanyAction } from "@/lib/company-team/journal";
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";
import { accountingEnabled } from "@/lib/accounting/gate";

/**
 * Настройка бухгалтерии (слайс HJ): валюта учёта.
 *
 * Право — `reports` (дословно решение CR: своего раздела прав не заводим): по ТЗ это
 * работа бухгалтера первичной документации, а не владельца; получателя денег по-прежнему
 * правит только владелец (CP), и это другое. Калитка спрашивается **в самом действии**,
 * а не только на экране: серверное действие вызывается прямым запросом (дыра BA).
 */
async function gate(companyId: string) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { userId: null, company: null };
  const { company, permissions } = await getViewerCompanyById(companyId);
  if (!company || company.suspendedAt || company.deletedAt) return { userId, company: null };
  if (!canEditSection(permissions, "reports")) return { userId, company: null };
  // Та же калитка, что у экрана и у выгрузки: настройка учёта у предприятия без модуля
  // бухгалтерии ничего не значит.
  if (!accountingEnabled(company)) return { userId, company: null };
  return { userId, company };
}

export type AccountingCurrencyReason = "unauth" | "forbidden" | "currency_invalid";

/**
 * Пустая строка снимает валюту учёта, а не пишет пустое значение (приём BD): «не
 * названа» — законное состояние, при котором итогов журнала нет, а документы видны.
 */
export async function setAccountingCurrency(input: {
  companyId: string;
  currency: string;
}): Promise<{ ok: true; currency: string | null } | { ok: false; reason: AccountingCurrencyReason }> {
  const g = await gate(input.companyId);
  if (!g.userId) return { ok: false, reason: "unauth" };
  if (!g.company) return { ok: false, reason: "forbidden" };

  const raw = input.currency.trim().toUpperCase();
  const currency = raw === "" ? null : raw;
  if (currency && !(OFFER_CURRENCIES as readonly string[]).includes(currency)) {
    return { ok: false, reason: "currency_invalid" };
  }

  await prisma.company.update({ where: { id: g.company.id }, data: { accountingCurrency: currency } });
  await logCompanyAction({
    companyId: g.company.id,
    actorUserId: g.userId,
    action: "ACCOUNTING_CURRENCY_SET",
    subject: currency ?? "—",
    meta: { currency },
  });

  revalidatePath(`/cabinet/companies/${g.company.id}/accounting`);
  return { ok: true, currency };
}
