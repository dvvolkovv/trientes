/**
 * Оплата записи на занятие: чек и штамп — одной транзакцией (слайс FZ).
 *
 * Чек пишет **касса** (правило 6 спеки): и у наличных, и у онлайна строки идут в те же
 * отчёты (CL), тот же API (EM) и те же события (CO) — отдельного журнала занятий не
 * заводим. Поэтому здесь нет ни своей нумерации, ни своего расчёта налога: цена, налог и
 * кэшбэк считает тот же `validateSale`, а запись делает то же ядро `writeSale`.
 *
 * Штамп оплаты ставится **внутри** транзакции чека: половина факта — чек без штампа или
 * штамп без чека — хуже, чем ни одной (приём `issuePassesTx` в CK).
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { readTillProducts } from "@/lib/sales/read";
import { validateSale, type SalePayment } from "@/lib/sales/rules";
import { generateReceiptToken } from "@/lib/sales/token";
import { writeSale } from "@/lib/sales/write";
import { chargeAmount, isPaid, type ClassPayMethodValue } from "@/lib/classes/payment";
import { sessionPrice, sessionUnits } from "@/lib/classes/rules";

export type PayWriteReason =
  | "not_found"
  | "already_paid"
  | "booking_cancelled"
  | "slot_cancelled"
  | "offer_missing"
  | "price_not_public"
  | "sale_failed";

export type PayWriteResult =
  | { ok: true; saleId: string; number: number; token: string; amount: number; currency: string }
  | { ok: false; reason: PayWriteReason };

/**
 * Записать оплату записи.
 *
 * `actorUserId` — тот, кто платёж **наблюдал**: человек у двери при наличных и `null`
 * при онлайне, где его подтвердила служба (приём задачи без автора в CO).
 */
export async function recordClassPayment(input: {
  bookingId: string;
  method: ClassPayMethodValue;
  payment: SalePayment;
  actorUserId: string | null;
  payCoin?: string | null;
  payNote?: string | null;
  /** Счёт службы оплаты: у онлайна платёж наблюдала она, и чек говорит это сам. */
  serviceInvoice?: string | null;
  /** Покупатель известен сразу: чек привязывается к нему, и письма не нужно (решение 8). */
  buyerUserId?: string | null;
}): Promise<PayWriteResult> {
  const booking = await prisma.classBooking.findUnique({
    where: { id: input.bookingId },
    select: {
      id: true,
      status: true,
      payMethod: true,
      paidAt: true,
      payAmount: true,
      payCurrency: true,
      slot: {
        select: {
          id: true,
          status: true,
          companyId: true,
          productId: true,
          pointId: true,
          startsAt: true,
          endsAt: true,
          spanCount: true,
          offer: { select: { id: true, priceMode: true, unit: true } },
        },
      },
    },
  });
  if (!booking) return { ok: false, reason: "not_found" };
  if (isPaid({ status: booking.status, payMethod: booking.payMethod, paidAt: booking.paidAt })) {
    return { ok: false, reason: "already_paid" };
  }
  if (booking.status === "CANCELLED") return { ok: false, reason: "booking_cancelled" };
  if (booking.slot.status !== "SCHEDULED") return { ok: false, reason: "slot_cancelled" };

  // Цены у договорного режима нет вовсе (ER): платить по позиции нечего.
  if (booking.slot.offer.priceMode === "NEGOTIABLE" || booking.slot.offer.priceMode === "ON_REQUEST") {
    return { ok: false, reason: "price_not_public" };
  }

  // Те же строки, по которым считает касса: второй копии цены и ставки не заводим.
  // Полки у занятия нет — место не лежит на складе (правило CK о служебных единицах).
  const offers = await readTillProducts(booking.slot.companyId, null);
  const offer = offers.find((o) => o.productId === booking.slot.productId);
  if (!offer) return { ok: false, reason: "offer_missing" };

  // Единиц цены в сеансе (JF): аренда «за час» на два часа — две единицы. Снимок хранит
  // цену сеанса целиком, касса — цену единицы, поэтому сравниваем за единицу.
  const units = sessionUnits(booking.slot.offer.unit, booking.slot.startsAt, booking.slot.endsAt, booking.slot.spanCount);
  const snapshotTotal = booking.payAmount === null ? sessionPrice(offer.listPrice, units) : Number(booking.payAmount);
  const perUnit = chargeAmount(Math.round((snapshotTotal / units) * 100) / 100, offer.listPrice);
  const amount = sessionPrice(perUnit, units);
  const currency = booking.payCurrency ?? offer.currency;
  // Валюта снимка разошлась с нынешней — значит продавец сменил валюту предложения; чек
  // пишется в нынешней, иначе сумма окажется «25» неизвестно чего.
  const chargeCurrency = currency === offer.currency ? currency : offer.currency;

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const [salesToday, taxOwner] = await Promise.all([
    prisma.sale.count({ where: { companyId: booking.slot.companyId, createdAt: { gte: startOfDay } } }),
    prisma.company.findUnique({
      where: { id: booking.slot.companyId },
      select: { taxRegime: true },
    }),
  ]);

  const parsed = validateSale(
    {
      lines: [{ productId: offer.productId, qty: String(units), price: perUnit.toFixed(2) }],
      payment: input.payment,
      payCoin: input.payCoin ?? null,
      payRate: null,
      payCoinAmount: null,
      hasShelf: false,
    },
    {
      offers,
      salesToday,
      taxRegime: taxOwner?.taxRegime ?? "UNSPECIFIED",
      warehouseId: null,
    },
  );
  if (!parsed.ok) return { ok: false, reason: "sale_failed" };

  const token = generateReceiptToken();
  try {
    const written = await writeSale({
      companyId: booking.slot.companyId,
      warehouse: null,
      sale: parsed.value,
      offers,
      actorUserId: input.actorUserId,
      receiptToken: token,
      payNote: input.payNote ?? null,
      serviceInvoice: input.serviceInvoice ?? null,
      buyerUserId: input.buyerUserId ?? null,
      inTransaction: async (tx, saleId) => {
        // Условие по прежнему состоянию: два одновременных подтверждения (страница и
        // прогон воркера) иначе родили бы два чека на одно место.
        const claimed = await tx.classBooking.updateMany({
          where: { id: booking.id, paidAt: null },
          data: {
            payMethod: input.method,
            paidAt: new Date(),
            paidById: input.actorUserId,
            payAmount: new Prisma.Decimal(amount.toFixed(2)),
            payCurrency: chargeCurrency,
            saleId,
          },
        });
        if (claimed.count === 0) throw new AlreadyPaid();
      },
    });
    return {
      ok: true,
      saleId: written.id,
      number: written.number,
      token,
      amount,
      currency: chargeCurrency,
    };
  } catch (e) {
    if (e instanceof AlreadyPaid) return { ok: false, reason: "already_paid" };
    throw e;
  }
}

class AlreadyPaid extends Error {}
