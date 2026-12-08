import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { apiError, apiJson, authenticateApi } from "@/lib/merchant-api/auth";
import { resolveWriteProduct } from "@/lib/merchant-api/resolve";
import { requestAccess } from "@/lib/products/access-write";
import { readAccessProduct, readSellerAccess } from "@/lib/products/seller-access-read";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `GET /api/merchant/v1/seller-access?product=<ref>` — вправе ли это предприятие
 * торговать паспортом и в каком состоянии его заявка (ТЗ WPP 16.1 «запрос разрешения на
 * продажу по странам», слайс EN).
 *
 * Право — `offers:write`: заявка и есть просьба пустить на витрину, и просит тот, кто
 * вправе поставить цену (дословно разбор EF). Шестого права под чтение состояния не
 * заводим: состояние — обратная сторона того же действия.
 */
export async function GET(req: Request) {
  const auth = await authenticateApi(req, "offers:write");
  if (!auth.ok) return apiError(auth.status, auth.error);

  const ref = new URL(req.url).searchParams.get("product") ?? "";
  if (!ref.trim()) return apiError(400, "product_required");
  const product = await resolveWriteProduct(ref, auth.caller.companyId);
  if (!product) return apiError(404, "product_not_found");

  const access = await readAccessProduct(product.id);
  // Режим вообще что-то значит только там, где есть кому распоряжаться: у опубликованного
  // бесхозного паспорта им не управляет никто (решение EF).
  if (!access) return apiJson({ product: { slug: product.slug }, mode: "OPEN", state: "allow", request: null });

  const view = await readSellerAccess(access, auth.caller.companyId);
  // Состояние считает правило EF, а подробности заявки читаются своим запросом: правилу
  // они не нужны, и расширять его выборку ради ответа API значило бы менять его смысл.
  const row = await prisma.sellerAccessRequest.findUnique({
    where: { productId_companyId: { productId: product.id, companyId: auth.caller.companyId } },
    select: {
      status: true,
      countries: true,
      channels: true,
      decidedAt: true,
      decisionReason: true,
      conditions: true,
      revokedAt: true,
    },
  });
  return apiJson({
    product: { slug: product.slug },
    mode: access.sellerAccess,
    state: view.state,
    request: row
      ? {
          status: row.status,
          countries: row.countries,
          channels: row.channels,
          decided_at: row.decidedAt ? row.decidedAt.toISOString() : null,
          decision_reason: row.decisionReason,
          conditions: row.conditions,
          revoked_at: row.revokedAt ? row.revokedAt.toISOString() : null,
        }
      : null,
  });
}

type RequestBody = {
  product?: unknown;
  price?: unknown;
  currency?: unknown;
  unit?: unknown;
  cashback_percent?: unknown;
  note?: unknown;
  countries?: unknown;
  channels?: unknown;
  end_use_note?: unknown;
};

const text = (value: unknown): string | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" ? value : undefined;
};

const list = (value: unknown): string[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return undefined;
    const code = item.trim().toUpperCase();
    if (code) out.push(code);
  }
  return out;
};

/**
 * `POST /api/merchant/v1/seller-access` — попросить разрешение на продажу.
 *
 * Всю работу делает `requestAccess` — та же дверь, которой просит кабинет (правило BI).
 * Там же остаются решения EF: страну, запрещённую производителем, заявкой не обойти;
 * режим «только авторизованные» отвечает автоотказом, а не висящей заявкой; повторная
 * заявка после отказа разрешена и переписывает строку.
 */
export async function POST(req: Request) {
  const auth = await authenticateApi(req, "offers:write");
  if (!auth.ok) return apiError(auth.status, auth.error);

  let body: RequestBody;
  try {
    body = (await req.json()) as RequestBody;
  } catch {
    return apiError(400, "body_invalid");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return apiError(400, "body_invalid");

  const ref = text(body.product) ?? "";
  if (!ref.trim()) return apiError(400, "product_required");
  const product = await resolveWriteProduct(ref, auth.caller.companyId);
  if (!product) return apiError(404, "product_not_found");

  if ("countries" in body && body.countries !== undefined && list(body.countries) === undefined) {
    return apiError(400, "countries_invalid");
  }
  if ("channels" in body && body.channels !== undefined && list(body.channels) === undefined) {
    return apiError(400, "channels_invalid");
  }

  const r = await requestAccess({
    companyId: auth.caller.companyId,
    productId: product.id,
    actor: { kind: "key", keyId: auth.caller.keyId, name: auth.caller.companyName },
    ...(text(body.price) === undefined ? {} : { price: text(body.price)! }),
    ...(text(body.currency) === undefined ? {} : { currency: text(body.currency)!.toUpperCase() }),
    ...(text(body.unit) === undefined ? {} : { unit: text(body.unit)! }),
    ...(text(body.cashback_percent) === undefined ? {} : { cashbackPercent: text(body.cashback_percent)! }),
    ...(text(body.note) === undefined ? {} : { note: text(body.note)! }),
    ...(list(body.countries) === undefined ? {} : { countries: list(body.countries)! }),
    ...(list(body.channels) === undefined ? {} : { channels: list(body.channels)! }),
    ...(text(body.end_use_note) === undefined ? {} : { endUseNote: text(body.end_use_note)! }),
  });
  if (!r.ok) return apiError(422, r.reason);

  revalidatePath(`/[locale]/product/${product.slug}`, "page");
  return apiJson({ requested: true, product: { slug: product.slug } });
}
