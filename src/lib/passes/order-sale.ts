/**
 * Оплата абонемента по ссылке — это чек и выпущенный абонемент (слайс JD).
 *
 * До слайса кнопка «Купить» у абонемента брала деньги и **не выпускала ничего**: выпуск
 * абонемента умела только касса (DJ), а оплаченный заказ (FU) чека не писал вовсе —
 * «что покупатель получил товар, знает продавец». У абонемента это неверно: выпуск и
 * есть передача, и сделать её может только платформа.
 *
 * Поэтому подтверждение службы оплаты зовёт то же ядро кассы (`writeSale`), что запись
 * занятия (FZ): номер, налог, кэшбэк, абонемент, журнал и события — одной дверью
 * (правило BI). Заказ получает `saleId` условным `updateMany` внутри транзакции чека:
 * два подтверждения (страница заказа и прогон воркера) иначе выпустили бы два абонемента
 * за одну оплату.
 *
 * Покупатель вошёл всегда (заказ абонемента без входа отвергается — `needs_login`), и
 * абонемент **сразу активируется на него**: код активации нужен, когда покупатель кассе
 * неизвестен (DJ), а здесь он известен. Не вышло (потолок живых абонементов у человека)
 * — остаётся выпущенным, и код уходит ему вестью: показать его второй раз нечем.
 */
import { prisma } from "@/lib/prisma";
import { readTillProducts } from "@/lib/sales/read";
import { validateSale, type SalePayment } from "@/lib/sales/rules";
import { generateReceiptToken } from "@/lib/sales/token";
import { writeSale } from "@/lib/sales/write";
import { chargeAmount } from "@/lib/classes/payment";
import { activationAllowed, expiryFromActivation } from "@/lib/passes/rules";
import { logCompanyAction } from "@/lib/company-team/journal";
import { notifyInUserLocale } from "@/lib/notify-user-locale";

export type PassOrderOutcome =
  | { ok: true; saleId: string; passes: number; activated: number }
  | { ok: false; reason: "not_found" | "not_pass" | "no_buyer" | "already_recorded" | "offer_missing" | "sale_failed" };

/** Цена строки чека: снимок заказа, если он в валюте предложения, но не выше витрины. */
export function passOrderPrice(
  order: { amount: number; unit: string },
  offer: { currency: string; listPrice: number },
): number {
  const sameUnit = order.unit.toUpperCase() === offer.currency.toUpperCase();
  return sameUnit ? chargeAmount(order.amount, offer.listPrice) : offer.listPrice;
}

class AlreadyRecorded extends Error {}

export async function recordPassOrderSale(input: {
  orderId: string;
  serviceInvoice: string | null;
  coinSymbol: string | null;
}): Promise<PassOrderOutcome> {
  const order = await prisma.shopOrder.findUnique({
    where: { id: input.orderId },
    select: {
      id: true,
      companyId: true,
      productId: true,
      amount: true,
      unit: true,
      saleId: true,
      createdByUserId: true,
      product: { select: { kind: true, name: true, slug: true } },
    },
  });
  if (!order) return { ok: false, reason: "not_found" };
  if (order.product.kind !== "PASS") return { ok: false, reason: "not_pass" };
  if (order.saleId) return { ok: false, reason: "already_recorded" };
  if (!order.createdByUserId) return { ok: false, reason: "no_buyer" };
  const buyerUserId = order.createdByUserId;

  const offers = await readTillProducts(order.companyId, null);
  const offer = offers.find((o) => o.productId === order.productId);
  if (!offer) return { ok: false, reason: "offer_missing" };

  const price = passOrderPrice({ amount: Number(order.amount), unit: order.unit }, offer);
  const coin = (input.coinSymbol ?? "").trim().toUpperCase();
  // Монету называет служба, а не продавец (правило FZ). Не назвала — «иное».
  const payment: SalePayment = coin ? "CRYPTO" : "OTHER";

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const [salesToday, owner, buyer] = await Promise.all([
    prisma.sale.count({ where: { companyId: order.companyId, createdAt: { gte: startOfDay } } }),
    prisma.company.findUnique({ where: { id: order.companyId }, select: { taxRegime: true } }),
    prisma.user.findUnique({
      where: { id: buyerUserId },
      select: { name: true, firstName: true, lastName: true, username: true },
    }),
  ]);
  const parsed = validateSale(
    {
      lines: [{ productId: offer.productId, qty: "1", price: price.toFixed(2) }],
      payment,
      payCoin: coin || null,
      payRate: null,
      payCoinAmount: null,
      hasShelf: false,
    },
    { offers, salesToday, taxRegime: owner?.taxRegime ?? "UNSPECIFIED", warehouseId: null },
  );
  if (!parsed.ok) return { ok: false, reason: "sale_failed" };

  const buyerName =
    [buyer?.firstName, buyer?.lastName].filter(Boolean).join(" ").trim() ||
    buyer?.name?.trim() ||
    (buyer?.username ? `@${buyer.username}` : null);

  let written: Awaited<ReturnType<typeof writeSale>>;
  try {
    written = await writeSale({
      companyId: order.companyId,
      warehouse: null,
      sale: parsed.value,
      offers,
      actorUserId: null,
      receiptToken: generateReceiptToken(),
      payNote: null,
      serviceInvoice: input.serviceInvoice,
      buyerUserId,
      passName: buyerName,
      passEmail: null,
      inTransaction: async (tx, saleId) => {
        const claimed = await tx.shopOrder.updateMany({ where: { id: order.id, saleId: null }, data: { saleId } });
        if (claimed.count === 0) throw new AlreadyRecorded();
      },
    });
  } catch (e) {
    if (e instanceof AlreadyRecorded) return { ok: false, reason: "already_recorded" };
    throw e;
  }

  // Активация на покупателя — после коммита: чек и абонемент уже есть, и сбой активации
  // их не отменяет (абонемент просто остаётся выпущенным, код уходит вестью).
  let activated = 0;
  for (const pass of written.issuedPasses) {
    const now = new Date();
    const row = await prisma.pass.findUnique({
      where: { id: pass.id },
      select: { status: true, activationExpiresAt: true, validDays: true, totalVisits: true, usedVisits: true, expiresAt: true },
    });
    const holderActive = await prisma.pass.count({ where: { holderUserId: buyerUserId, status: "ACTIVE" } });
    const allowed = row ? activationAllowed(row, { now, holderActive }) : { ok: false as const };
    const taken =
      row && allowed.ok
        ? await prisma.pass.updateMany({
            where: { id: pass.id, status: "ISSUED" },
            data: {
              status: "ACTIVE",
              holderUserId: buyerUserId,
              activatedAt: now,
              expiresAt: expiryFromActivation(row.validDays, now),
            },
          })
        : { count: 0 };
    if (taken.count > 0) {
      activated += 1;
      await notifyInUserLocale({
        userId: buyerUserId,
        source: "orders",
        key: "notify.passes.bought",
        vars: { name: pass.productName },
        path: `/cabinet/passes/${pass.id}`,
        companyId: order.companyId,
      }).catch((e) => console.error("pass_bought_notify_failed", pass.id, e));
    } else {
      await notifyInUserLocale({
        userId: buyerUserId,
        source: "orders",
        key: "notify.passes.boughtCode",
        vars: { name: pass.productName, code: pass.code },
        path: `/pass/activate`,
        companyId: order.companyId,
      }).catch((e) => console.error("pass_code_notify_failed", pass.id, e));
    }
  }
  await logCompanyAction({
    companyId: order.companyId,
    actorUserId: null,
    action: "PASS_ISSUED",
    subject: `#${written.number}`,
    meta: { count: written.issuedPasses.length, online: true, activated },
  });
  return { ok: true, saleId: written.id, passes: written.issuedPasses.length, activated };
}
