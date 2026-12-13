import { NextResponse } from "next/server";
import { redis } from "@/lib/redis";
import { readOwnerKey } from "@/lib/shop-orders/owner";
import { isFinal, readOrder, refreshOrder } from "@/lib/shop-orders/store";
import { prisma } from "@/lib/prisma";
import type { ShopOrderStatusValue } from "@/lib/shop-orders/rules";

export const dynamic = "force-dynamic";
/** Долгий опрос службы держится до 25 с; маршруту нужен запас. */
export const maxDuration = 60;

/**
 * Состояние заказа для страницы заказа (задание, § 2.6).
 *
 * **Один долгий опрос на счёт на весь сервер**, сколько бы вкладок ни смотрело: замок в
 * Redis на номер счёта. Вторая вкладка получает текущее состояние из базы сразу — ждать
 * её незачем, а второй долгий запрос в чужую службу был бы платой за ничто.
 *
 * Нет Redis — дверь не запираем (правило AR): опрос идёт без замка, то есть дороже, но
 * страница живая. Молчание службы прежний статус не стирает (правило AB).
 */
export async function GET(req: Request, { params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  const ownerKey = await readOwnerKey();
  const order = await readOrder(number, ownerKey);
  // Чужой заказ и несуществующий отвечают одинаково: знать, что номер занят, незачем.
  if (!order) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const wantWait = new URL(req.url).searchParams.get("wait") === "1";
  if (!wantWait || !order.invoice || isFinal(order.status as ShopOrderStatusValue)) {
    return NextResponse.json(view(order));
  }

  const key = `shop-order:poll:${order.invoice}`;
  let locked = false;
  try {
    locked = (await redis.set(key, "1", "EX", 40, "NX")) === "OK";
  } catch {
    // Redis молчит — опрашиваем сами: это дороже, но не отказ человеку.
    locked = true;
  }
  if (!locked) return NextResponse.json({ ...view(order), waited: false });

  const row = await prisma.shopOrder.findUnique({
    where: { number },
    select: { id: true, invoice: true, status: true, version: true, classBookingId: true, createdByUserId: true },
  });
  if (row) await refreshOrder(row, { wait: true });
  try {
    await redis.del(key);
  } catch {
    /* замок истечёт сам */
  }

  const fresh = await readOrder(number, ownerKey);
  return NextResponse.json({ ...view(fresh ?? order), waited: true });
}

function view(order: NonNullable<Awaited<ReturnType<typeof readOrder>>>) {
  return {
    number: order.number,
    status: order.status,
    amount: order.amount,
    unit: order.unit,
    payUrl: order.payUrl,
    expiresAt: order.expiresAt ? order.expiresAt.toISOString() : null,
    paidAt: order.paidAt ? order.paidAt.toISOString() : null,
    canRetry: order.canRetry,
  };
}
