"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { checkAgainstMinimum } from "@/lib/terms/legal-minimum";
import { readLegalMinimum } from "@/lib/terms/read";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import { logCompanyAction } from "@/lib/company-team/journal";
import { type OfferInput } from "@/lib/products/offers-rules";
import { removeOffer, writeOffer, writeOfferStatus } from "@/lib/products/offer-write";
import {
  MAX_COUNTRY_TERMS,
  parseCountryTerms,
  type CountryTermsInput,
} from "@/lib/products/country-terms";
import { effectiveSellCountries } from "@/lib/export-control/rules";

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

async function requireUser() {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

/**
 * Цена, единица, ставка кэшбэка и правила продажи — одно предложение на пару
 * «предприятие × товар». Модерацию предложение не проходит: его публикует уже
 * залистованное предприятие, а снимают надзор над предприятием, надзор над паспортом и
 * сам продавец паузой.
 */
export async function saveOffer(companyId: string, productId: string, input: OfferInput) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "pricing")) return fail("forbidden");

  // Вся работа — в единственной двери записи (`writeOffer`, слайс EN): тем же кодом
  // пишет `PUT /api/merchant/v1/offers/<ref>`, и вторая копия разошлась бы с первой
  // первым же охранником (правило BI).
  const r = await writeOffer({
    companyId,
    productId,
    offer: input,
    actor: { kind: "user", userId, name: gate?.displayName ?? null },
  });
  if (!r.ok) return fail(r.reason);

  revalidatePath(`/[locale]/product/${r.slug}`, "page");
  revalidatePath(`/[locale]/companies/${companyId}`, "page");
  return {
    ok: true as const,
    id: r.id,
    status: r.status,
    exportHold: r.exportHold,
    exportHoldReason: r.exportHoldReason,
  };
}

/** Пауза — слово самого продавца «сейчас не продаю»: модерации тут не место. */
export async function setOfferStatus(companyId: string, productId: string, status: "ACTIVE" | "PAUSED") {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  if (!canWrite(await editorCompany(companyId, userId), "pricing")) return fail("forbidden");

  const r = await writeOfferStatus({ companyId, productId, status, actor: { kind: "user", userId, name: null } });
  if (!r.ok) return fail(r.reason);
  revalidatePath(`/[locale]/companies/${companyId}`, "page");
  return { ok: true as const };
}

/**
 * Снятие предложения. Удаляется именно оно, а не остатки и не движения: продавец мог
 * перестать продавать товар, но его склад и история остаются.
 */
export async function deleteOffer(companyId: string, productId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  if (!canWrite(await editorCompany(companyId, userId), "pricing")) return fail("forbidden");

  const r = await removeOffer({ companyId, productId, actor: { kind: "user", userId, name: null } });
  if (!r.ok) return fail(r.reason);
  if (r.slug) revalidatePath(`/[locale]/product/${r.slug}`, "page");
  revalidatePath(`/[locale]/companies/${companyId}`, "page");
  return { ok: true as const };
}

/**
 * Условия предложения в одной стране (ТЗ WPP 12.5, слайс EI). Правка идёт тем же правом,
 * что цена (`pricing`): это и есть цена, только для другой страны.
 *
 * Список допустимых стран — объявленные страны предложения (`effectiveSellCountries`,
 * EG): пустой список в базе означает страну предприятия, поэтому своя страна в нём есть
 * всегда. Страна вне списка отвергается **вслух** — условия для страны, куда продавец не
 * продаёт, были бы обманкой (правило BI).
 */
export async function saveCountryTerms(companyId: string, productId: string, input: CountryTermsInput) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  if (!canWrite(await editorCompany(companyId, userId), "pricing")) return fail("forbidden");

  const offer = await prisma.productOffer.findUnique({
    where: { companyId_productId: { companyId, productId } },
    select: {
      id: true,
      sellCountries: true,
      company: { select: { countryCode: true, country: true } },
      product: { select: { slug: true } },
      _count: { select: { countryTerms: true } },
    },
  });
  // Условия без предложения не бывает: сперва цена, потом её страновые уточнения.
  if (!offer) return fail("offer_not_found");

  const allowed = effectiveSellCountries(offer, offer.company);
  const v = parseCountryTerms(input, allowed);
  if (!v.ok) return fail(v.reason);

  const existing = await prisma.offerCountryTerms.findUnique({
    where: { offerId_country: { offerId: offer.id, country: v.value.country } },
    // Прежние сроки — чтобы законный минимум (слайс HC) проверял только
    // меняющееся значение (приём ES).
    select: { id: true, returnDays: true, warrantyMonths: true },
  });

  // Законный минимум — страны **этих условий**, а не страны продавца: условия и
  // заведены затем, что в каждой стране свой закон (решение EI).
  const minimum = await readLegalMinimum(v.value.country);
  if (minimum) {
    const verdict = checkAgainstMinimum(
      { returnDays: v.value.returnDays, warrantyMonths: v.value.warrantyMonths },
      { returnDays: existing?.returnDays ?? null, warrantyMonths: existing?.warrantyMonths ?? null },
      minimum,
    );
    if (!verdict.ok) return fail(verdict.reason);
  }
  // Сторож, а не норма: шестьдесят стран в одном предложении — опечатка импорта.
  if (!existing && offer._count.countryTerms >= MAX_COUNTRY_TERMS) return fail("too_many_countries");

  const data = {
    price: v.value.price === null ? null : new Prisma.Decimal(v.value.price),
    currency: v.value.currency,
    taxPercent: v.value.taxPercent === null ? null : new Prisma.Decimal(v.value.taxPercent),
    cashbackPercent: v.value.cashbackPercent === null ? null : new Prisma.Decimal(v.value.cashbackPercent),
    deliveryDays: v.value.deliveryDays,
    deliveryNote: v.value.deliveryNote,
    returnDays: v.value.returnDays,
    returnPolicy: v.value.returnPolicy,
    // Гарантия по стране (слайс EJ): законные сроки различаются, и одно число на все
    // страны было бы обещанием, неверным в одной из них.
    warrantyMonths: v.value.warrantyMonths,
    warrantyTerms: v.value.warrantyTerms,
  };
  await prisma.offerCountryTerms.upsert({
    where: { offerId_country: { offerId: offer.id, country: v.value.country } },
    create: { offerId: offer.id, country: v.value.country, ...data },
    update: data,
  });

  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "OFFER_COUNTRY_TERMS_SET",
    subject: `${offer.product.slug} · ${v.value.country}`,
    meta: { country: v.value.country, price: v.value.price, currency: v.value.currency, taxPercent: v.value.taxPercent },
  });
  revalidatePath(`/[locale]/product/${offer.product.slug}`, "page");
  return { ok: true as const, country: v.value.country };
}

/** Снятие условий страны: дальше в ней действуют условия самого предложения. */
export async function deleteCountryTerms(companyId: string, productId: string, country: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  if (!canWrite(await editorCompany(companyId, userId), "pricing")) return fail("forbidden");

  const offer = await prisma.productOffer.findUnique({
    where: { companyId_productId: { companyId, productId } },
    select: { id: true, product: { select: { slug: true } } },
  });
  if (!offer) return fail("offer_not_found");
  const code = country.trim().toUpperCase();
  const removed = await prisma.offerCountryTerms.deleteMany({ where: { offerId: offer.id, country: code } });
  if (removed.count === 0) return fail("not_found");

  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "OFFER_COUNTRY_TERMS_CLEARED",
    subject: `${offer.product.slug} · ${code}`,
    meta: { country: code },
  });
  revalidatePath(`/[locale]/product/${offer.product.slug}`, "page");
  return { ok: true as const };
}
