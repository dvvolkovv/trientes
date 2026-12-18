import { prisma } from "@/lib/prisma";
import { parseTermsItems, type TermsItem } from "./items";
import type { LegalMinimum } from "./legal-minimum";

export type TermsSnapshot = {
  returnDays: number | null;
  returnPolicy: string | null;
  items: TermsItem[];
};

export type TermsVersionView = {
  version: number;
  language: string;
  country: string | null;
  publishedAt: Date;
  snapshot: TermsSnapshot;
};

/** Снимок разбирается тем же кодом, что принимает форму (приём CC). */
export function readSnapshot(raw: unknown): TermsSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { returnDays?: unknown; returnPolicy?: unknown; items?: unknown };
  const items = parseTermsItems(r.items);
  if (!items.ok) return null;
  return {
    returnDays: typeof r.returnDays === "number" ? r.returnDays : null,
    returnPolicy: typeof r.returnPolicy === "string" ? r.returnPolicy : null,
    items: items.value,
  };
}

/**
 * Законный минимум страны предприятия.
 *
 * Профиля нет или он выключен — минимума нет (fail-open, EP): выдать наше
 * умолчание за закон страны нельзя, и на экране это сказано словами.
 */
export async function readLegalMinimum(country: string | null): Promise<LegalMinimum | null> {
  const code = (country ?? "").trim().toUpperCase();
  if (code.length !== 2) return null;
  const profile = await prisma.countryProfile.findUnique({
    where: { country: code },
    select: { active: true, minReturnDays: true, minWarrantyMonths: true },
  });
  if (!profile || !profile.active) return null;
  if (profile.minReturnDays === null && profile.minWarrantyMonths === null) return null;
  return { country: code, minReturnDays: profile.minReturnDays, minWarrantyMonths: profile.minWarrantyMonths };
}

/** Последняя опубликованная версия — её номер пишется в заказ и в чек. */
export async function readCurrentTerms(companyId: string): Promise<TermsVersionView | null> {
  const row = await prisma.companyTerms.findFirst({
    where: { companyId },
    orderBy: { version: "desc" },
    select: { version: true, language: true, country: true, publishedAt: true, snapshot: true },
  });
  if (!row) return null;
  const snapshot = readSnapshot(row.snapshot);
  if (!snapshot) return null;
  return { ...row, snapshot };
}

export async function readTermsVersion(companyId: string, version: number): Promise<TermsVersionView | null> {
  const row = await prisma.companyTerms.findUnique({
    where: { companyId_version: { companyId, version } },
    select: { version: true, language: true, country: true, publishedAt: true, snapshot: true },
  });
  if (!row) return null;
  const snapshot = readSnapshot(row.snapshot);
  if (!snapshot) return null;
  return { ...row, snapshot };
}

/** Все версии — списком в кабинете: по ним читается, что и когда обещали. */
export async function readTermsHistory(companyId: string) {
  return prisma.companyTerms.findMany({
    where: { companyId },
    orderBy: { version: "desc" },
    select: {
      version: true,
      language: true,
      publishedAt: true,
      publishedBy: { select: { username: true, name: true } },
    },
    take: 50,
  });
}

/** Черновик — то, что стоит в полях предприятия сейчас. */
export function draftFromCompany(company: {
  returnDays: number | null;
  returnPolicy: string | null;
  saleTermsItems: unknown;
}): TermsSnapshot {
  const items = parseTermsItems(company.saleTermsItems);
  return {
    returnDays: company.returnDays,
    returnPolicy: company.returnPolicy,
    items: items.ok ? items.value : [],
  };
}

/** Есть ли что публиковать: пустой документ версией не становится. */
export function hasAnyRule(draft: TermsSnapshot): boolean {
  if (draft.returnDays !== null) return true;
  if ((draft.returnPolicy ?? "").trim().length > 0) return true;
  return draft.items.length > 0;
}

/** Разошёлся ли черновик с опубликованной версией — тогда на экране «есть неопубликованные правки». */
export function draftDiffers(draft: TermsSnapshot, published: TermsSnapshot | null): boolean {
  if (!published) return hasAnyRule(draft);
  if ((draft.returnDays ?? null) !== (published.returnDays ?? null)) return true;
  if ((draft.returnPolicy ?? "").trim() !== (published.returnPolicy ?? "").trim()) return true;
  if (draft.items.length !== published.items.length) return true;
  return draft.items.some((item, i) => {
    const other = published.items[i];
    return !other || other.key !== item.key || (other.title ?? "") !== (item.title ?? "") || other.text !== item.text;
  });
}
