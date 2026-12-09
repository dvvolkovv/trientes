import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { apiError, apiJson, authenticateApi } from "@/lib/merchant-api/auth";
import { resolveWriteProduct } from "@/lib/merchant-api/resolve";
import {
  emptyOfferInput,
  mergeOfferInput,
  offerInputFromRow,
  parseOfferPatch,
  type OfferRow,
} from "@/lib/products/offer-api";
import { removeOffer, writeOffer, writeOfferStatus } from "@/lib/products/offer-write";
import { offerVisible } from "@/lib/products/offers-rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Поля, которыми отвечают оба маршрута: состояние предложения после записи. */
const OFFER_SELECT = {
  id: true,
  sku: true,
  price: true,
  currency: true,
  unit: true,
  cashbackPercent: true,
  taxPercent: true,
  saleRules: true,
  onlineUrl: true,
  status: true,
  sellCountries: true,
  sellChannels: true,
  shareSalesWithOwner: true,
  recallHoldAt: true,
  accessRevokedAt: true,
  exportHoldAt: true,
  exportHoldReason: true,
  licenseHoldAt: true,
  passVisits: true,
  passValidDays: true,
  passAppliesToProductId: true,
  livePlatform: true,
  livePlatformCustom: true,
  liveUrl: true,
  liveOpensMin: true,
  cancelCutoffHours: true,
  cancelPolicy: true,
  courseAccessDays: true,
  courseDeviceLimit: true,
  warrantyMonths: true,
  warrantyTerms: true,
  returnDays: true,
  returnPolicy: true,
  providerCancelTerms: true,
  // Режим цены и ступени (слайс ER): API их не меняет, но частичная запись обязана их
  // сохранить — иначе первый же `PUT` сбросил бы режим и стёр ступени молча.
  priceMode: true,
  negotiateMinPrice: true,
  negotiateReplyHours: true,
  negotiateFromQty: true,
  priceTiers: { select: { minQty: true, price: true, discountPercent: true } },
  // Видимость остатка (слайс EX): её API меняет, и прежнее значение обязано дойти до
  // проверки — `PUT` без этих полей уровень не сбрасывает.
  stockVisibility: true,
  lotTracking: true,
  stockLowQty: true,
} as const;

const BODY_MAX = 64 * 1024;

async function readBody(req: Request): Promise<unknown | "too_big" | "not_json"> {
  const raw = await req.text();
  if (raw.length > BODY_MAX) return "too_big";
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return "not_json";
  }
}

/**
 * `PUT /api/merchant/v1/offers/<slug|id|gtin>` — цена, единица, ставки и условия продажи
 * этого продавца (ТЗ WPP 16.1, слайс EN).
 *
 * **Запись частичная: что не названо, не меняется.** Предложение несёт два с лишним
 * десятка полей (условия абонемента DJ, онлайн-занятия DZ, курса EC, гарантии EJ), о
 * которых внешняя система не знает; полное замещение стёрло бы их молча. Тело сливается с
 * текущей строкой и целиком идёт в то же `validateOffer`, что форма кабинета.
 *
 * Всю работу делает `writeOffer` — та же дверь, которой пишет кабинет (правило BI). Там же
 * остаются охранники: разрешение производителя (EF), жёсткий фильтр по странам (EG),
 * лицензия (EH), отзыв партии (DV), запрет продавать чужой курс (EC).
 */
export async function PUT(req: Request, ctx: { params: Promise<{ ref: string }> }) {
  const auth = await authenticateApi(req, "offers:write");
  if (!auth.ok) return apiError(auth.status, auth.error);

  const body = await readBody(req);
  if (body === "too_big") return apiError(413, "body_too_big");
  if (body === "not_json") return apiError(400, "body_invalid");

  const parsed = parseOfferPatch(body);
  if (!parsed.ok) {
    return new Response(
      JSON.stringify({ error: parsed.reason, ...(parsed.field ? { field: parsed.field } : {}) }),
      { status: 400, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } },
    );
  }

  const { ref } = await ctx.params;
  const product = await resolveWriteProduct(ref, auth.caller.companyId);
  if (!product) return apiError(404, "product_not_found");

  const current = await prisma.productOffer.findUnique({
    where: { companyId_productId: { companyId: auth.caller.companyId, productId: product.id } },
    select: OFFER_SELECT,
  });

  const offerFields = Object.keys(parsed.patch.offer).length > 0 || parsed.patch.sku !== undefined;
  if (offerFields) {
    const base = current ? offerInputFromRow(current as unknown as OfferRow) : emptyOfferInput();
    const written = await writeOffer({
      companyId: auth.caller.companyId,
      productId: product.id,
      offer: mergeOfferInput(base, parsed.patch.offer),
      actor: { kind: "key", keyId: auth.caller.keyId, name: auth.caller.companyName },
      ...(parsed.patch.sku === undefined ? {} : { sku: parsed.patch.sku }),
    });
    if (!written.ok) return apiError(422, written.reason);
  } else if (!current) {
    // Пауза у предложения, которого нет: заводить строку без цены нельзя, и молчать об
    // этом тоже (правило BI «обманка хуже отказа»).
    return apiError(422, "offer_not_found");
  }

  if (parsed.patch.status) {
    const status = await writeOfferStatus({
      companyId: auth.caller.companyId,
      productId: product.id,
      status: parsed.patch.status,
      actor: { kind: "key", keyId: auth.caller.keyId, name: auth.caller.companyName },
    });
    if (!status.ok) return apiError(422, status.reason);
  }

  const saved = await prisma.productOffer.findUnique({
    where: { companyId_productId: { companyId: auth.caller.companyId, productId: product.id } },
    select: {
      ...OFFER_SELECT,
      company: { select: { status: true, suspendedAt: true, deletedAt: true } },
      product: { select: { publishedAt: true, suspendedAt: true, deletedAt: true, mergedIntoId: true } },
    },
  });
  if (!saved) return apiError(500, "save_failed");

  // Витрина обновляется сразу: цена, поставленная учётной системой, должна быть видна
  // покупателю так же, как поставленная рукой в кабинете.
  revalidatePath(`/[locale]/product/${product.slug}`, "page");
  revalidatePath(`/[locale]/companies/${auth.caller.companyId}`, "page");

  return apiJson({ offer: offerPayload(product.slug, saved) });
}

/**
 * `DELETE /api/merchant/v1/offers/<ref>` — снять предложение. Остатки и движения остаются:
 * продавец мог перестать продавать товар, но его склад и история — его (решение BC).
 */
export async function DELETE(req: Request, ctx: { params: Promise<{ ref: string }> }) {
  const auth = await authenticateApi(req, "offers:write");
  if (!auth.ok) return apiError(auth.status, auth.error);

  const { ref } = await ctx.params;
  const product = await resolveWriteProduct(ref, auth.caller.companyId);
  if (!product) return apiError(404, "product_not_found");

  const removed = await removeOffer({
    companyId: auth.caller.companyId,
    productId: product.id,
    actor: { kind: "key", keyId: auth.caller.keyId, name: auth.caller.companyName },
  });
  if (!removed.ok) return apiError(422, removed.reason);

  revalidatePath(`/[locale]/product/${product.slug}`, "page");
  revalidatePath(`/[locale]/companies/${auth.caller.companyId}`, "page");
  return apiJson({ deleted: true, product: { slug: product.slug } });
}

type SavedOffer = {
  company: { status: "PENDING" | "APPROVED" | "REJECTED"; suspendedAt: Date | null; deletedAt: Date | null };
  product: { publishedAt: Date | null; suspendedAt: Date | null; deletedAt: Date | null; mergedIntoId: string | null };
};

/**
 * Ответ говорит не только «записано», но и **торгуется ли это сейчас**: четыре свёртки
 * (отзыв партии DV, отзыв разрешения EF, фильтр по странам EG, лицензия EH) гасят
 * торговлю молча, и внешняя система, не узнав причины, считала бы цену живой.
 */
function offerPayload(slug: string, row: Record<string, unknown> & SavedOffer) {
  const num = (value: unknown) => (value === null || value === undefined ? null : Number(value as number));
  const stamp = (value: unknown) => (value instanceof Date ? value.toISOString() : null);
  const sellable = offerVisible(
    {
      status: row.status as "ACTIVE" | "PAUSED",
      recallHoldAt: (row.recallHoldAt as Date | null) ?? null,
      accessRevokedAt: (row.accessRevokedAt as Date | null) ?? null,
      exportHoldAt: (row.exportHoldAt as Date | null) ?? null,
      licenseHoldAt: (row.licenseHoldAt as Date | null) ?? null,
    },
    row.company,
    row.product,
  );
  return {
    product: { slug },
    sku: row.sku ?? null,
    price: num(row.price),
    currency: row.currency,
    unit: row.unit,
    cashback_percent: num(row.cashbackPercent),
    tax_percent: num(row.taxPercent),
    sale_rules: row.saleRules ?? null,
    online_url: row.onlineUrl ?? null,
    status: row.status,
    sell_countries: row.sellCountries ?? [],
    sell_channels: row.sellChannels ?? [],
    share_sales_with_owner: Boolean(row.shareSalesWithOwner),
    sellable,
    holds: {
      recall: stamp(row.recallHoldAt),
      access_revoked: stamp(row.accessRevokedAt),
      export: stamp(row.exportHoldAt),
      export_reason: (row.exportHoldReason as string | null) ?? null,
      license: stamp(row.licenseHoldAt),
    },
  };
}
