"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import { writeOffer } from "@/lib/products/offer-write";
import { offerInputFromRow, type OfferRow } from "@/lib/products/offer-api";
import { OFFER_SELECT } from "@/lib/products/offer-select";
import { writeMovement } from "@/lib/warehouse/movement-write";
import { readShelfOutOptions } from "@/lib/warehouse/read";
import {
  checkPriceChange,
  nextPrice,
  parseBulkIds,
  summarizeBulk,
  type BulkRowResult,
  type PriceChange,
} from "@/lib/products/bulk-rules";

/**
 * Массовые действия в списке товаров (слайс IS). Каждое — цикл по выбранным строкам через
 * **ту же дверь**, что карточка товара: цена и кэшбэк — `writeOffer`, приход и полка —
 * `writeMovement` (правило BI). Строки идут по одной, а не одной транзакцией: отказ одной
 * (нет предложения, партия не названа, отзыв партии) не должен отменять остальные, и
 * каждая строка получает свою причину (правило BK).
 */
type Fail = { ok: false; reason: string };
type Done = { ok: true; done: number; skipped: { productId: string; reason: string }[] };
const fail = (reason: string): Fail => ({ ok: false, reason });

async function requireUser() {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

function finish(companyId: string, rows: BulkRowResult[]): Done {
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/products`, "page");
  const s = summarizeBulk(rows);
  return { ok: true, done: s.done, skipped: s.skipped.map((r) => ({ productId: r.productId, reason: r.reason })) };
}

export type BulkOfferChange = { kind: "price"; change: PriceChange } | { kind: "cashback"; value: string };

/** Цена или ставка кэшбэка у выбранных товаров. Только у тех, где предложение уже есть. */
export async function bulkUpdateOffers(companyId: string, rawIds: unknown, change: BulkOfferChange): Promise<Done | Fail> {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "pricing")) return fail("forbidden");
  const parsed = parseBulkIds(rawIds);
  if (!parsed.ok) return fail(parsed.reason);
  if (change.kind === "price") {
    const c = checkPriceChange(change.change);
    if (!c.ok) return fail(c.reason);
  }

  const actor = { kind: "user" as const, userId, name: gate?.displayName ?? null };
  const rows: BulkRowResult[] = [];
  for (const productId of parsed.ids) {
    const current = await prisma.productOffer.findUnique({
      where: { companyId_productId: { companyId, productId } },
      select: OFFER_SELECT,
    });
    // Цену без предложения пачка не заводит: у нового предложения есть единица, валюта,
    // страны и правила, и выдумывать их за продавца нельзя — это работа карточки.
    if (!current) {
      rows.push({ productId, ok: false, reason: "no_offer" });
      continue;
    }
    const input = offerInputFromRow(current as unknown as OfferRow);
    if (change.kind === "price") {
      const price = nextPrice(input.price, change.change);
      if (price === null) {
        rows.push({ productId, ok: false, reason: "price_unchangeable" });
        continue;
      }
      input.price = price;
    } else {
      input.cashbackPercent = change.value.trim();
    }
    const r = await writeOffer({ companyId, productId, offer: input, actor });
    rows.push(r.ok ? { productId, ok: true } : { productId, ok: false, reason: r.reason });
  }
  return finish(companyId, rows);
}

/**
 * Склад для действий пачкой. Только тому, кто ведёт склады всего предприятия: участок
 * сужает склады по точкам, а оптовый склад точки не имеет (правило IP).
 */
async function stockGate(companyId: string, userId: string) {
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "warehouses")) return null;
  if (gate!.pointScope.length > 0) return null;
  return gate!;
}

/** Приход одного и того же числа на один склад для каждого выбранного товара. */
export async function bulkReceive(
  companyId: string,
  rawIds: unknown,
  input: { warehouseId: string; qty: string },
): Promise<Done | Fail> {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await stockGate(companyId, userId);
  if (!gate) return fail("forbidden");
  const parsed = parseBulkIds(rawIds);
  if (!parsed.ok) return fail(parsed.reason);
  const text = input.qty.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,3})?$/.test(text) || Number(text) <= 0) return fail("qty_invalid");
  const qty = Number(text);

  const actor = { kind: "user" as const, userId, name: gate.displayName ?? null };
  const rows: BulkRowResult[] = [];
  for (const productId of parsed.ids) {
    const r = await writeMovement({
      companyId,
      actor,
      pointScope: gate.pointScope,
      movement: {
        kind: "RECEIPT",
        productId,
        fromWarehouseId: null,
        toWarehouseId: input.warehouseId,
        qty,
        carrierName: null,
        trackingCode: null,
        expectedAt: null,
        note: null,
      },
    });
    rows.push(r.ok ? { productId, ok: true } : { productId, ok: false, reason: r.reason });
  }
  return finish(companyId, rows);
}

/**
 * «Выложить на полку» пачкой: всё, что лежит на складах (не на полках), уезжает на
 * выбранную полку, построчно по партии — тем же перемещением, что форма карточки (IP).
 */
export async function bulkShelfOut(companyId: string, rawIds: unknown, shelfId: string): Promise<Done | Fail> {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await stockGate(companyId, userId);
  if (!gate) return fail("forbidden");
  const parsed = parseBulkIds(rawIds);
  if (!parsed.ok) return fail(parsed.reason);

  const actor = { kind: "user" as const, userId, name: gate.displayName ?? null };
  const rows: BulkRowResult[] = [];
  for (const productId of parsed.ids) {
    const { sources, shelves } = await readShelfOutOptions(companyId, productId);
    if (!shelves.some((s) => s.id === shelfId)) return fail("shelf_invalid");
    if (sources.length === 0) {
      rows.push({ productId, ok: false, reason: "nothing_to_move" });
      continue;
    }
    let failed: string | null = null;
    for (const s of sources) {
      const r = await writeMovement({
        companyId,
        actor,
        pointScope: gate.pointScope,
        movement: {
          kind: "TRANSFER",
          productId,
          fromWarehouseId: s.warehouseId,
          toWarehouseId: shelfId,
          qty: s.qty,
          carrierName: null,
          trackingCode: null,
          expectedAt: null,
          note: null,
          lotId: s.lotId,
        },
      });
      if (!r.ok) {
        failed = r.reason;
        break;
      }
    }
    rows.push(failed ? { productId, ok: false, reason: failed } : { productId, ok: true });
  }
  return finish(companyId, rows);
}
