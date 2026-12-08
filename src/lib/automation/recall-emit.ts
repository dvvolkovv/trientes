/**
 * Отзыв партии в оповещениях (слайс EO, ТЗ WPP 16.3).
 *
 * Отзыв объявляется у модели и каскадит на её варианты (DT), поэтому событие уходит **по
 * каждому затронутому паспорту**: продавец, у которого на витрине только размер M, обязан
 * узнать именно про M, а не про модель, которой у него нет в предложениях.
 */
import { prisma } from "@/lib/prisma";
import type { EventData } from "@/lib/automation/events";
import { emitPassportEvent, type PassportEventKind } from "@/lib/automation/passport-emit";

/** Сторож: вариантов у модели не больше 24 (DT), плюс сама модель. */
export const MAX_RECALL_PRODUCTS = 30;

export async function emitRecallEvents(input: {
  kind: Extract<PassportEventKind, "PASSPORT_RECALLED" | "PASSPORT_RECALL_LIFTED">;
  productIds: readonly string[];
  actorCompanyId: string | null;
  actorUserId: string | null;
  data: EventData;
}): Promise<void> {
  try {
    const ids = input.productIds.slice(0, MAX_RECALL_PRODUCTS);
    if (ids.length < input.productIds.length) {
      console.warn("recall_event_products_trimmed", input.productIds.length - ids.length);
    }
    const products = await prisma.product.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, name: true, slug: true },
    });
    for (const product of products) {
      await emitPassportEvent({
        productId: product.id,
        kind: input.kind,
        subject: product.name,
        actorCompanyId: input.actorCompanyId,
        actorUserId: input.actorUserId,
        data: {
          ...input.data,
          productId: product.id,
          productName: product.name,
          productSlug: product.slug,
        },
      });
    }
  } catch (error) {
    console.error("recall_event_failed", input.kind, error);
  }
}
