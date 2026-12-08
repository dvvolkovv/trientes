import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { apiError, apiJson, authenticateApi } from "@/lib/merchant-api/auth";
import { resolveWriteProduct } from "@/lib/merchant-api/resolve";
import { writeMovement } from "@/lib/warehouse/movement-write";
import { API_PAGE_MAX } from "@/lib/merchant-api/keys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Ключ идемпотентности: длиннее — это уже не ключ, а текст. */
const EXTERNAL_ID_MAX = 100;

/**
 * `GET /api/merchant/v1/stock` — остатки своих складов (слайс EN).
 *
 * Читается тем же правом, что запись (`stock:write`): для учётной системы сверка и запись
 * — две стороны одной работы, и шестое право под чтение означало бы, что для сверки надо
 * просить ещё одну галочку. Описание права говорит это словами.
 *
 * Своему предприятию остаток отдаётся **числом**: тайна продавца (решение BC) — это тайна
 * от покупателя и от соседа по витрине, а не от собственной кассы.
 */
export async function GET(req: Request) {
  const auth = await authenticateApi(req, "stock:write");
  if (!auth.ok) return apiError(auth.status, auth.error);

  const url = new URL(req.url);
  const productRef = url.searchParams.get("product");
  const warehouseId = url.searchParams.get("warehouse");
  const limitRaw = Number(url.searchParams.get("limit") ?? API_PAGE_MAX);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), API_PAGE_MAX) : API_PAGE_MAX;

  let productId: string | null = null;
  if (productRef) {
    const product = await resolveWriteProduct(productRef, auth.caller.companyId);
    // Негодная ссылка на товар — отказ, а не «все остатки»: сверка по чужому ключу
    // показала бы склад целиком там, где спрашивали одну строку (правило DC).
    if (!product) return apiError(404, "product_not_found");
    productId = product.id;
  }

  const rows = await prisma.stockBalance.findMany({
    where: {
      warehouse: { companyId: auth.caller.companyId, ...(warehouseId ? { id: warehouseId } : {}) },
      ...(productId ? { productId } : {}),
    },
    select: {
      qty: true,
      warehouse: { select: { id: true, name: true, kind: true, archivedAt: true } },
      product: { select: { id: true, slug: true, name: true, gtin: true } },
    },
    orderBy: [{ warehouseId: "asc" }, { productId: "asc" }],
    take: limit + 1,
  });

  const truncated = rows.length > limit;
  return apiJson({
    company: { id: auth.caller.companyId, name: auth.caller.companyName },
    // Потолок назван числом: молчаливое обрезание читалось бы как «это весь склад»
    // (правило BK о названных вслух пределах).
    truncated,
    limit,
    balances: rows.slice(0, limit).map((row) => ({
      product: { id: row.product.id, slug: row.product.slug, name: row.product.name, gtin: row.product.gtin },
      warehouse: {
        id: row.warehouse.id,
        name: row.warehouse.name,
        kind: row.warehouse.kind,
        archived: Boolean(row.warehouse.archivedAt),
      },
      qty: Number(row.qty),
    })),
  });
}

type MoveBody = {
  product?: unknown;
  kind?: unknown;
  warehouse?: unknown;
  qty?: unknown;
  note?: unknown;
  external_id?: unknown;
};

/** Виды, которые принимает API. Транзит — нет, и это решение, а не недоделка. */
const API_MOVE_KINDS = new Set(["RECEIPT", "ISSUE", "ADJUST"]);

/**
 * `POST /api/merchant/v1/stock` — приход, расход и поправка (ТЗ WPP 16.1 «остатки»).
 *
 * **Транзита через API нет.** Перемещение с перевозчиком — это три шага (отправка, приём,
 * отмена) и ответственный человек на каждом (BC); дверь, умеющая только первый, оставила
 * бы товар у перевозчика навсегда — приём нажать некому.
 *
 * **Повтор по `external_id` не записывает второе движение.** Сеть оборвалась после записи,
 * учётная система повторила запрос — и на полке вдвое больше товара, чем приехало; ключ
 * возвращает то же движение с `duplicate: true`.
 *
 * Всю работу делает `writeMovement` — та же дверь, которой пишет кабинет, и глубже неё
 * `applyDeltas`: у остатка один автор (правило BI). Оттуда же приходят получившиеся числа.
 */
export async function POST(req: Request) {
  const auth = await authenticateApi(req, "stock:write");
  if (!auth.ok) return apiError(auth.status, auth.error);

  let body: MoveBody;
  try {
    body = (await req.json()) as MoveBody;
  } catch {
    return apiError(400, "body_invalid");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return apiError(400, "body_invalid");

  const kind = typeof body.kind === "string" ? body.kind.trim().toUpperCase() : "";
  if (!kind) return apiError(400, "kind_required");
  // Транзит отвергается **своим** кодом: «такого вида нет» было бы неправдой — он есть, но
  // не здесь (правило BI о словах отказа).
  if (kind === "TRANSFER") return apiError(422, "transfer_not_supported");
  if (!API_MOVE_KINDS.has(kind)) return apiError(400, "kind_invalid");

  const ref = typeof body.product === "string" ? body.product : "";
  if (!ref.trim()) return apiError(400, "product_required");
  const product = await resolveWriteProduct(ref, auth.caller.companyId);
  if (!product) return apiError(404, "product_not_found");

  const warehouseId = typeof body.warehouse === "string" ? body.warehouse.trim() : "";
  if (!warehouseId) return apiError(400, "warehouse_required");

  const qty = typeof body.qty === "number" ? body.qty : Number(typeof body.qty === "string" ? body.qty : NaN);
  if (!Number.isFinite(qty)) return apiError(400, "qty_invalid");

  const note = typeof body.note === "string" ? body.note : null;
  const external = typeof body.external_id === "string" ? body.external_id.trim() : "";
  if (external.length > EXTERNAL_ID_MAX) return apiError(400, "external_id_too_long");

  const written = await writeMovement({
    companyId: auth.caller.companyId,
    actor: { kind: "key", keyId: auth.caller.keyId, name: auth.caller.companyName },
    // У ключа нет участка по точкам: он принадлежит предприятию целиком (`write-actor`).
    pointScope: [],
    movement: {
      kind,
      productId: product.id,
      // Склад у движения один, и внешняя система называет его одним полем. В какой конец
      // он встаёт, решают правила BC: расход списывает с источника, а приход **и
      // поправка** кладут дельту на названный склад (у поправки количество бывает
      // отрицательным — это и есть «нашлось на три меньше»). Живой прогон поймал это
      // сразу: поправка с тем же полем, что расход, отвечала `to_required`, то есть
      // поправить остаток через API было нельзя вовсе.
      fromWarehouseId: kind === "ISSUE" ? warehouseId : null,
      toWarehouseId: kind === "ISSUE" ? null : warehouseId,
      qty,
      carrierName: null,
      trackingCode: null,
      expectedAt: null,
      note,
      externalId: external || null,
    },
  });
  if (!written.ok) return apiError(422, written.reason);

  // Наличие на витрине считается по полкам (BC): записанный приход должен быть виден
  // покупателю так же, как записанный рукой.
  revalidatePath(`/[locale]/product/${product.slug}`, "page");

  // Остаток после записи — числа от единственного автора остатка. У повтора их нет:
  // движение то же, а пересчитывать его заново значило бы отдать сегодняшнее число как
  // «получившееся тогда».
  const balances =
    written.applied.length > 0
      ? written.applied.map((a) => ({ warehouse: { id: a.warehouseId }, qty: a.after, delta: a.delta }))
      : await currentBalances(auth.caller.companyId, product.id, warehouseId);

  return apiJson({
    movement: {
      id: written.id,
      kind,
      status: written.status,
      qty,
      product: { id: product.id, slug: product.slug },
      external_id: external || null,
      duplicate: written.duplicate,
    },
    balances,
  });
}

async function currentBalances(companyId: string, productId: string, warehouseId: string) {
  const rows = await prisma.stockBalance.findMany({
    where: { productId, warehouse: { companyId, id: warehouseId } },
    select: { qty: true, warehouseId: true },
  });
  return rows.map((row) => ({ warehouse: { id: row.warehouseId }, qty: Number(row.qty), delta: 0 }));
}
