"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import { logCompanyAction } from "@/lib/company-team/journal";
import { parseTermsItems } from "@/lib/terms/items";
import { checkAgainstMinimum } from "@/lib/terms/legal-minimum";
import { draftFromCompany, hasAnyRule, readCurrentTerms, readLegalMinimum } from "@/lib/terms/read";
import { pickLocale } from "@/lib/locales";

type Fail = { ok: false; reason: string; country?: string; minimum?: number };
const fail = (reason: string, extra?: { country?: string; minimum?: number }): Fail => ({
  ok: false,
  reason,
  ...extra,
});

const RETURN_DAYS_MAX = 3650;

async function requireUser() {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

function parseDays(raw: string): { ok: true; value: number | null } | { ok: false } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (!/^\d{1,4}$/.test(trimmed)) return { ok: false };
  const n = Number(trimmed);
  if (n <= 0 || n > RETURN_DAYS_MAX) return { ok: false };
  return { ok: true, value: n };
}

/**
 * Правила продажи предприятия: срок и текст возврата плюс пункты.
 *
 * Правит тот, кто правит карточку (`card`), а не только владелец: это не
 * получатель денег, как ссылка оплаты (CP), а свойство документа — дословно
 * решение DR о налоговых полях.
 *
 * Публикацию это сохранение **не делает**: версия — обещание покупателю, и её
 * создаёт отдельное нажатие.
 */
export async function saveSaleTerms(
  companyId: string,
  input: { returnDays: string; returnPolicy: string; items: unknown },
) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "card")) return fail("forbidden");

  const days = parseDays(input.returnDays);
  if (!days.ok) return fail("return_days_invalid");
  const items = parseTermsItems(input.items);
  if (!items.ok) return fail(items.reason);
  const policy = input.returnPolicy.trim();
  if (policy.length > 4000) return fail("return_policy_long");

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { displayName: true, returnDays: true, country: true, countryCode: true },
  });
  if (!company) return fail("not_found");

  // Законный минимум страны — и только у меняющегося значения: у живых
  // предприятий сроки стоят с BN, и ужесточение не должно запирать им правку
  // соседнего поля (приём ES).
  const minimum = await readLegalMinimum(company.countryCode ?? company.country ?? null);
  const check = checkAgainstMinimum(
    { returnDays: days.value },
    { returnDays: company.returnDays },
    minimum,
  );
  if (!check.ok) return fail(check.reason, { country: check.country, minimum: check.minimum });

  await prisma.company.update({
    where: { id: companyId },
    data: {
      returnDays: days.value,
      returnPolicy: policy || null,
      saleTermsItems: items.value as never,
    },
  });

  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "SALE_TERMS_SAVED",
    subject: company.displayName,
    meta: { returnDays: days.value, items: items.value.length },
  });

  revalidatePath(`/[locale]/cabinet/companies/${companyId}/terms`, "page");
  return { ok: true as const };
}

/**
 * Публикация версии документа.
 *
 * Снимок, а не ссылка на нынешние поля: покупка живёт по той версии, которую
 * покупатель принял, а продавец правит правила дальше (снимок ставки в чеке CK).
 * Пустой документ версией не становится: «правила № 1» без единого правила
 * ничего не обещают (правило BD).
 */
export async function publishSaleTerms(companyId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "card")) return fail("forbidden");

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: {
      displayName: true,
      returnDays: true,
      returnPolicy: true,
      saleTermsItems: true,
      country: true,
      countryCode: true,
    },
  });
  if (!company) return fail("not_found");

  const draft = draftFromCompany(company);
  if (!hasAnyRule(draft)) return fail("terms_empty");

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { preferredLocale: true },
  });

  const last = await prisma.companyTerms.findFirst({
    where: { companyId },
    orderBy: { version: "desc" },
    select: { version: true },
  });
  const version = (last?.version ?? 0) + 1;

  await prisma.companyTerms.create({
    data: {
      companyId,
      version,
      snapshot: draft as never,
      // Язык оригинала — язык кабинета публикующего: текст писал он, и машинного
      // перевода у документа нет (решение BB).
      language: pickLocale(user?.preferredLocale ?? null),
      country: (company.countryCode ?? company.country ?? null) || null,
      publishedById: userId,
    },
  });

  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "SALE_TERMS_PUBLISHED",
    subject: company.displayName,
    meta: { version },
  });

  revalidatePath(`/[locale]/cabinet/companies/${companyId}/terms`, "page");
  revalidatePath(`/[locale]/companies/${companyId}/terms`, "page");
  revalidatePath(`/[locale]/companies/${companyId}`, "page");
  return { ok: true as const, version };
}

/** Номер действующей версии — его пишут заказ и чек. */
export async function currentTermsVersion(companyId: string): Promise<number | null> {
  const current = await readCurrentTerms(companyId);
  return current?.version ?? null;
}
