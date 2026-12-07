"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { applyOfferHold } from "@/lib/export-control/apply";
import { applyLicenseHold } from "@/lib/products/license-hold";
import { sellerAccessAllows, sellerAccessFailCode } from "@/lib/products/seller-access";
import { readAccessProduct, readSellerAccess } from "@/lib/products/seller-access-read";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import { logCompanyAction } from "@/lib/company-team/journal";
import { validateOffer, type OfferInput } from "@/lib/products/offers-rules";
import {
  MAX_COUNTRY_TERMS,
  parseCountryTerms,
  type CountryTermsInput,
} from "@/lib/products/country-terms";
import { effectiveSellCountries } from "@/lib/export-control/rules";
import { notifyPassportEvent, stewardCompanyId } from "@/lib/products/notify";
import { courseOfferAllowed } from "@/lib/courses/rules";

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

  const v = validateOffer(input);
  if (!v.ok) return fail(v.reason);

  const product = await prisma.product.findFirst({
    where: { id: productId, deletedAt: null, suspendedAt: null, mergedIntoId: null },
    select: {
      id: true,
      slug: true,
      name: true,
      publishedAt: true,
      ownerCompanyId: true,
      createdByCompanyId: true,
      recallActiveAt: true,
    },
  });
  // Снятый надзором или слитый паспорт предложения не принимает: цена встала бы на
  // страницу, которой нет.
  if (!product) return fail("product_not_found");
  const steward = stewardCompanyId(product);
  // Цену своему черновику продавец ставит заранее — ТЗ 9.1: «при публикации на витрину он
  // одновременно публикуется в облаке». Чужому черновику — нет: его страницы этот
  // продавец не видит, но серверное действие вызывается прямым запросом (дыра BA).
  if (!product.publishedAt && steward !== companyId) return fail("product_not_found");

  // Курс продаёт только хозяин паспорта или тот, кто его создал (слайс EC): сосед,
  // подключившийся к курсу, продавал бы **чужое видео** и забирал деньги. Это
  // единственное место, где подключение к паспорту мира ограничено, и ограничено оно там,
  // где товар — сам файл.
  const course = await prisma.product.findUnique({
    where: { id: productId },
    select: { kind: true, _count: { select: { lessons: true } } },
  });
  if (
    course &&
    !courseOfferAllowed(
      {
        kind: course.kind,
        lessonCount: course._count.lessons,
        ownerCompanyId: product.ownerCompanyId,
        createdByCompanyId: product.createdByCompanyId,
      },
      companyId,
    )
  ) {
    return fail("course_not_yours");
  }

  // Сужение абонемента — только на занятие, которое это же предприятие и ведёт: ссылка
  // на чужое занятие обещала бы покупателю вход туда, куда продавец его не пустит.
  if (v.value.passAppliesToProductId) {
    const target = await prisma.productOffer.findFirst({
      where: {
        companyId,
        productId: v.value.passAppliesToProductId,
        product: { kind: "CLASS", deletedAt: null },
      },
      select: { id: true },
    });
    if (!target) return fail("pass_target_invalid");
  }

  // Новый продавец у паспорта — повод уведомить стюарда (ТЗ 9.1). Считаем до записи:
  // `upsert` уже не скажет, была ли строка.
  const existed = await prisma.productOffer.findUnique({
    where: { companyId_productId: { companyId, productId } },
    select: { id: true },
  });

  // Разрешение производителя на продажу (слайс EF, ТЗ WPP 9.2). Калитка стоит **перед
  // записью**, а не на экране: серверное действие вызывается прямым запросом (дыра BA), и
  // той же калиткой защищены шаг мастера DK и применение массовой загрузки DU — иначе
  // режим обходится файлом (дословно дефект DV, где отзыв обходился новой строкой цены).
  //
  // Правка **уже выданного** предложения проверку проходит: разрешение у продавца есть, а
  // отозванное держит `accessRevokedAt`, и цена отозванного на витрину всё равно не идёт.
  if (!existed) {
    const accessProduct = await readAccessProduct(productId);
    if (accessProduct) {
      const view = await readSellerAccess(accessProduct, companyId);
      if (!sellerAccessAllows(view.state)) return fail(sellerAccessFailCode(view.state));
    }
  }

  const data = {
    price: new Prisma.Decimal(v.value.price),
    currency: v.value.currency,
    unit: v.value.unit,
    cashbackPercent: v.value.cashbackPercent === null ? null : new Prisma.Decimal(v.value.cashbackPercent),
    // Ставка налога (слайс DR) — заявление продавца: платформа налогового права не
    // исполняет и консультаций не даёт, но арифметику считает и печатает в чеке.
    taxPercent: v.value.taxPercent === null ? null : new Prisma.Decimal(v.value.taxPercent),
    saleRules: v.value.saleRules,
    onlineUrl: v.value.onlineUrl,
    passVisits: v.value.passVisits,
    passValidDays: v.value.passValidDays,
    passAppliesToProductId: v.value.passAppliesToProductId,
    // Онлайн live (слайс DZ): комната продавца, платформа и окно раскрытия. Ссылка
    // конкретного занятия живёт у слота и сильнее этой.
    livePlatform: v.value.livePlatform,
    livePlatformCustom: v.value.livePlatformCustom,
    liveUrl: v.value.liveUrl,
    liveOpensMin: v.value.liveOpensMin,
    // Срок и правила отмены записи (слайс EA). У каждого вида услуги (DY) они свои: это
    // критерий приёмки ТЗ «правила отмены задаются по каждому формату отдельно».
    cancelCutoffHours: v.value.cancelCutoffHours,
    cancelPolicy: v.value.cancelPolicy,
    // Срок доступа и число устройств у видеокурса (слайс EC). Снимок этих чисел ложится
    // на выданный доступ: условие продавец меняет, обещание выданному остаётся.
    courseAccessDays: v.value.courseAccessDays,
    courseDeviceLimit: v.value.courseDeviceLimit,
    // Страны и каналы продаж (слайс EG, ТЗ WPP 9.3). Пустой список стран читается как
    // страна предприятия: требовать страны задним числом значило бы погасить живые
    // предложения, заведённые до слайса.
    sellCountries: v.value.sellCountries,
    sellChannels: v.value.sellChannels,
    // Гарантия, возврат и правила при отмене исполнителем (ТЗ WPP 12.6, слайс EJ).
    // Гарантия производителя живёт в паспорте: на карточке показываются обе, и ни одна
    // не переопределяет другую.
    warrantyMonths: v.value.warrantyMonths,
    warrantyTerms: v.value.warrantyTerms,
    returnDays: v.value.returnDays,
    returnPolicy: v.value.returnPolicy,
    providerCancelTerms: v.value.providerCancelTerms,
    // Согласие показать продажи производителю (ТЗ WPP 12.8, слайс EL). Выключено по
    // умолчанию и включается только продавцом: его выручка — его тайна.
    shareSalesWithOwner: v.value.shareSalesWithOwner,
  };

  // Предложение, заведённое **после** объявления отзыва, получает hold сразу: иначе
  // отзыв обходится новой строкой цены (слайс DV).
  const hold = product.recallActiveAt ? { recallHoldAt: product.recallActiveAt } : {};
  const offer = await prisma.productOffer.upsert({
    where: { companyId_productId: { companyId, productId } },
    create: { companyId, productId, ...data, ...hold },
    update: { ...data, ...hold },
    select: { id: true, status: true },
  });

  // Жёсткий фильтр по странам (слайс EG) считается **после** записи и одним автором:
  // предложение, заведённое в стране, которую производитель запретил, получает hold
  // сразу — иначе запрет обходится новой строкой цены (дословно дефект DV).
  const holdState = await applyOfferHold(productId, companyId);
  // Лицензия на ограниченную группу (слайс EH) — тем же правилом и в той же двери:
  // предложение алкоголя у продавца без опубликованной лицензии гаснет сразу.
  await applyLicenseHold(productId, companyId).catch((err: unknown) =>
    console.error("[restrictions] license hold failed:", err),
  );

  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "OFFER_SAVED",
    subject: product.slug,
    meta: {
      price: v.value.price,
      currency: v.value.currency,
      cashbackPercent: v.value.cashbackPercent,
      taxPercent: v.value.taxPercent,
      // Согласие на показ продаж производителю (слайс EL) — решение о раскрытии своих
      // данных, и в журнале «кто, что и когда» ему место (прецедент `PUBLIC_FIELDS_SET`).
      shareSalesWithOwner: v.value.shareSalesWithOwner,
    },
  });
  if (!existed && steward && steward !== companyId) {
    await notifyPassportEvent({
      kind: "seller_joined",
      companyId: steward,
      productId,
      productName: product.name,
      number: product.slug,
      actor: gate?.displayName ?? null,
      excludeUserId: userId,
    });
  }
  revalidatePath(`/[locale]/product/${product.slug}`, "page");
  revalidatePath(`/[locale]/companies/${companyId}`, "page");
  return {
    ok: true as const,
    id: offer.id,
    status: offer.status,
    // Форма говорит про жёсткий фильтр **словами** и сразу: погасшее предложение без
    // объяснения — тот же дефект, что кнопка рассылки в BG.
    exportHold: holdState.state?.hold ?? false,
    exportHoldReason: holdState.state?.reason ?? null,
  };
}

/** Пауза — слово самого продавца «сейчас не продаю»: модерации тут не место. */
export async function setOfferStatus(companyId: string, productId: string, status: "ACTIVE" | "PAUSED") {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  if (!canWrite(await editorCompany(companyId, userId), "pricing")) return fail("forbidden");

  const updated = await prisma.productOffer.updateMany({
    where: { companyId, productId },
    data: { status },
  });
  if (updated.count === 0) return fail("not_found");
  await logCompanyAction({ companyId, actorUserId: userId, action: "OFFER_STATUS_SET", subject: productId, meta: { status } });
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

  const product = await prisma.product.findUnique({ where: { id: productId }, select: { slug: true } });
  const deleted = await prisma.productOffer.deleteMany({ where: { companyId, productId } });
  if (deleted.count === 0) return fail("not_found");
  await logCompanyAction({ companyId, actorUserId: userId, action: "OFFER_DELETED", subject: product?.slug ?? productId });
  if (product) revalidatePath(`/[locale]/product/${product.slug}`, "page");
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
    select: { id: true },
  });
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
