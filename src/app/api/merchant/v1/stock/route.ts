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

  // stock-all: своему предприятию отдаём **все** строки, включая просроченные, и
  // говорим это полем `expired`: внешняя система обязана различать «нет» и «есть, но
  // нельзя продавать».
  const rows = await prisma.stockBalance.findMany({
    where: {
      warehouse: { companyId: auth.caller.companyId, ...(warehouseId ? { id: warehouseId } : {}) },
      ...(productId ? { productId } : {}),
    },
    select: {
      qty: true,
      expiresAt: true,
      warehouse: { select: { id: true, name: true, kind: true, archivedAt: true } },
      product: { select: { id: true, slug: true, name: true, gtin: true } },
      lot: { select: { id: true, code: true, expiresAt: true } },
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
      // Партия (слайс EY). Пусто — остаток без партии; `expired` сказано отдельным полем,
      // потому что просроченный остаток существует, но не продаётся, и внешняя система
      // обязана различать «нет» и «есть, но нельзя».
      lot: row.lot
        ? { id: row.lot.id, code: row.lot.code, expires_at: row.lot.expiresAt?.toISOString() ?? null }
        : null,
      expired: row.expiresAt.getTime() <= Date.now(),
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
  lot?: unknown;
  lot_expires_at?: unknown;
  unit_cost?: unknown;
  cost_currency?: unknown;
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
  // Партия (слайс EY): учётная система называет её **кодом**, а не нашим идентификатором —
  // своих ключей у неё нет, а код партии есть на коробке. Код ищется без учёта регистра и
  // заводится, если такого ещё нет (`ensureLot` — та же дверь, что у кабинета).
  const lotCode = typeof body.lot === "string" ? body.lot.trim() : "";
  const lotExpiresRaw = typeof body.lot_expires_at === "string" ? body.lot_expires_at.trim() : "";
  let lotExpiresAt: Date | null = null;
  if (lotExpiresRaw) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lotExpiresRaw)) return apiError(400, "lot_expires_at_invalid");
    lotExpiresAt = new Date(`${lotExpiresRaw}T23:59:59.999Z`);
    if (Number.isNaN(lotExpiresAt.getTime())) return apiError(400, "lot_expires_at_invalid");
  }
  // Себестоимость партии (слайс HI): учётная система знает закупку, и переписывать её
  // руками в кабинете означало бы завести второго автора числа. Называет её **приход**;
  // разбор и отказы — те же, что у формы (`parseUnitCost`).
  const unitCost =
    typeof body.unit_cost === "number" || typeof body.unit_cost === "string" ? body.unit_cost : null;
  const costCurrency = typeof body.cost_currency === "string" ? body.cost_currency : null;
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
      lotCode: lotCode || null,
      lotExpiresAt,
      unitCost,
      costCurrency,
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
      ? written.applied.map((a) => ({
          warehouse: { id: a.warehouseId },
          qty: a.after,
          delta: a.delta,
          // Остаток партии и доступный остаток склада — разные числа, и оба названы:
          // учётная система сверяет первое, а порог заказа считается по второму.
          lot_id: a.lotId,
          warehouse_qty: a.warehouseAfter,
        }))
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
  // stock-all: ответ повтора — состояние склада как есть, по тем же правилам, что `GET`.
  const rows = await prisma.stockBalance.findMany({
    where: { productId, warehouse: { companyId, id: warehouseId } },
    select: { qty: true, warehouseId: true },
  });
  return rows.map((row) => ({ warehouse: { id: row.warehouseId }, qty: Number(row.qty), delta: 0 }));
}
